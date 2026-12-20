# 자동 Charge / Drop 감지 사양

## 목적

로스팅 중 생두 투입(Charge)과 배출(Drop)을 BT 곡선만으로 자동 감지한다.

- **Charge:** 예열된 드럼에 상온 생두가 들어가면 BT 프로브가 생두에 닿아 BT가 짧은 시간에 크게 떨어진다.
- **Drop:** 배출 문이 열려 원두가 빠지면 프로브가 공기에 노출돼 BT가 꾸준히 오르던 흐름이 끊기고 떨어진다.

두 이벤트 모두 "꾸준한 흐름(평탄 또는 상승) → 뚜렷한 하강"으로 기울기가 꺾이는 시점을 찾는 문제다. 감지된 시점은 꺾임이 **시작된** 샘플(onset)이어야 하고, 확정에 쓴 나중 샘플이면 안 된다.

## 공개 인터페이스 (유지)

`src/features/active-roast/lib/autoCharge.ts`에서 아래를 그대로 export 한다. 호출부는 `useAutoDetection.ts`, `autoDetectionReplay.ts`, `status.ts`, `roast-settings.ts`, `index.ts`다.

```ts
export type AutoDetectMode = 'standard' | 'sensitive';
export type AutoChargeMode = AutoDetectMode;
export type AutoDropMode = AutoDetectMode;
export type RawTemperatureSample = {
    timestamp: number;      // sidecar monotonic seconds
    receivedAtMs: number;   // frontend Date.now()
    bt: number;
    autoStatus?: number | null;
};
export type AutoDetectionTransition =
    | 'candidate_armed' | 'rebound' | 'invalid_sample' | 'sample_gap'
    | 'repeated_sample' | 'burst_sample' | 'spike' | 'collecting';
export const AUTO_DROP_MIN_BT_C: number;
export const createAutoChargeDetector(mode, pollIntervalMs: 500 | 1000, onTransition?, onInput?);
export const createAutoDropDetector(mode, pollIntervalMs: 500 | 1000, onTransition?, onInput?);
```

감지기 객체는 `push(sample): RawTemperatureSample | null`(감지 시 onset 샘플 반환)과 `reset()`을 가진다. `onTransition`, `onInput`은 진단용 콜백이다(`autoDetectionCapture`, Sentry 첨부). 호출 시점과 의미는 호출부를 보고 맞춘다.

## 요구 동작

1. **입력 위생**
   - 유한하지 않은 BT → `invalid_sample`. 이력을 비우지는 않는다.
   - timestamp가 같거나 뒤로 간 샘플 → `repeated_sample`, 무시한다.
   - 직전 샘플과 간격이 폴링 주기의 몇 배 이상 → `sample_gap`. 이력을 재시작하고 `details.sample_gap_ms`를 채운다.
   - 폴링 주기보다 훨씬 짧은 간격으로 몰려 온 샘플 → `burst_sample`.
   - 순간 스파이크는 `@shared/lib/btFilter`의 `createBtFilter`로 거른다. 보류된 샘플 → `spike`.
2. **기울기 기반 판정:** 최근 짧은 구간의 BT 기울기(°C/s)를 timestamp 기준으로 계산한다. 샘플 수가 아니라 실제 시간으로 정규화해서 500ms·1000ms 폴링에서 같은 물리적 꺾임이 같은 결과를 내야 한다. 아래 두 조건이 모두 성립하면 후보로 삼는다.
   - 앞 구간이 평탄하거나 상승 중이다.
   - 뒤 구간이 일정 기울기 이하로 하강한다.
   - 권장 방법(택일하거나 조합): 두 구간 최소제곱 기울기 비교, 또는 기울기 변화량(2차 차분) 임계값.
3. **후보 확정:** 후보가 생기면 `candidate_armed`. 이후 일정 시간 안에 추가 하강(확인 폭)이 나오면 확정하고 후보 onset을 반환한다. 그 전에 BT가 일정 폭 이상 되오르면 `rebound`로 후보를 버린다.
4. **급격한 계단 하강:** 한두 샘플 만에 큰 폭으로 떨어지고 그 수준이 유지되면 앞 구간 조건 없이 확정한다.
5. **최소 BT 게이트**
   - Charge: onset BT가 예열 상태로 볼 수 있는 하한보다 높아야 한다.
   - Drop: onset BT가 `AUTO_DROP_MIN_BT_C`보다 높아야 한다.
   - 하한 값은 아래 데이터로 정한다.
6. **모드:** `sensitive`는 `standard`보다 작은 하강도 잡는다. 오감지는 `standard`보다 늘어도 된다.

## 수치 결정 방법

- 아래 값은 모두 실측으로 정한다.
  - 기울기 임계값, 구간 길이, 확인 폭, 반등 폭, 계단 폭
  - 최소 BT 게이트
  - `sample_gap`과 `burst_sample` 배율
- 데이터 소스
  - `src-tauri/sidecar/adapters/recorded_curve.py`의 자체 녹화 곡선
  - `fc-repro` 스킬로 재생 가능한 Sentry 진단 첨부
  - 팀이 보유한 실기 로스팅 기록
- 정답 라벨: 사람이 수동으로 누른 Charge/Drop 시각과의 오차, 오감지 수, 미감지 수로 평가한다.
- 목표: standard 모드에서 미감지 0, Charge onset 오차 ±2초 이내, 정상 로스팅 중 오감지 0.
- 선택한 수치와 평가 결과를 모듈 docstring 또는 이 문서 하단에 기록한다.

## 테스트

- 합성 곡선
  - 예열 평탄 → 급강하(Charge)
  - 상승 → 하강(Drop)
  - 노이즈만 있음 / 단일 스파이크 / 반등 / 샘플 끊김
  - 위 시나리오 각각을 500ms·1000ms 두 폴링 주기로 확인
- 녹화 곡선 재생: `autoDetectionReplay.ts` 경로로 위 목표를 회귀 테스트한다.
