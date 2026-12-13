# Raw BT automatic event detection

For a suspected missed mark, see [automatic Charge and Drop replay](sentry.md#automatic-charge-and-drop-replay).
Compare the recorded raw inputs, resets and machine signal with the detector result.
The displayed curve has already been smoothed and cannot establish which samples the detector accepted.

## Input and clocks

- `/temperatures.bt_raw` is the unsmoothed sensor input; `bt` is the independently configurable display EMA. Automatic event detection never uses the display smoothing setting.
- Charge/Drop consume each `rawTemperature` response synchronously. Sensor timestamps, including repeated integer temperatures with a new timestamp, supply elapsed time. Duplicate/out-of-order timestamps and bursts shorter than half a poll interval are ignored.
- Invalid/stale/missing raw data, phase/connection/machine changes and gaps longer than three nominal poll intervals reset Charge/Drop. A new batch resets fired latches; manual marks disable automatic marks for that batch. Undo Drop does not re-arm it.
- TP/Yellow use recorded `btRaw`, retain missing/rejected readings as discontinuities, and use `sensorTimestamp`/`sensorClock` to exclude duplicates and clock changes. Older raw recordings without these fields use recording time. Neither event can confirm across a gap longer than 1.5 poll intervals, while disconnected/reconnecting, or from an old last observation.
- The shared BT range/rate filter rejects invalid values and single large spikes. A held downward step followed by a consistent raw reading can be restored to Charge/Drop history; recording remains unchanged.
- Sidecars without raw BT cannot auto-detect events; manual marks remain available.

## Charge / Drop

Artisan `checkTop`/`BTbreak` supplies the bend comparison: two falling legs after a bend must beat the previous slope, with tight and every-second-sample checks for quantized probes. Actual timestamps normalize rates, rather than relying only on Artisan's sampling buckets.

- Standard Charge falling leg: approximately 0.67°C/s; onset BT >77°C.
- Standard Drop falling leg: 0.34°C/s at both polling rates; onset BT >160°C. Only samples after `elapsed > autoDropStartMin * 60` can arm a candidate (default seven minutes).
- Sensitive mode retains the existing weaker slope thresholds. Display units never change these Celsius decisions.
- Require at least one second after the slope candidate is armed and a total fall of 2°C (Standard) or 1°C (Sensitive) from its onset. Recovery by more than 0.5°C from the lowest observed candidate temperature cancels it. This confirmation is an application-specific noise guard, not a verbatim Artisan rule.
- A rapid step of at least 8°C can also confirm after one second without recovery. It must be an adjacent-sample slope break stronger than the preceding rate, not an accumulated fall from an arbitrary high point. This applies to both Charge and Drop, including events that pass below the onset temperature floor during confirmation.
- No cap on the previous-slope comparison: a steep steady fall must not masquerade as a new bend.
- Event time/temperature remain those of the original bend. Confirmation delay does not move the recorded event forward. Sensor-time lag is converted to the current response's reception wall clock; transport latency is not removed.
- After Drop, auto Charge waits for two raw readings rebounding at least 2°C (Standard) or 1°C (Sensitive) from the post-Drop minimum. Manual Charge covers machines without this rebound.

## TP / Yellow

Artisan `checkTPalarmtime` compares later temperatures with the first temperature in its recent window; it does not require each reading to exceed its immediate predecessor.

- Earliest TP confirmation is 20 seconds after Charge. Compare a continuous three-second window against its first temperature, allowing 0.3°C noise and requiring net rise. Require a 0.5°C rebound from the valley for this short confirmation; a six-second rising window can confirm gentler valleys without waiting for a fixed degree gain.
- Select the post-Charge global raw minimum, ignoring isolated dips more than 1°C below both adjacent valid readings. Preserve the existing Artisan-derived 50–150°C sanity range and the original raw valley time/temperature.
- The first real TP stays fixed. A 120-second fallback is provisional, uses the latest fresh valid raw sample's own time/temperature, and can be replaced by a later real TP. It opens Yellow marking, but never opens Replay's BT-trigger gate.
- Yellow requires a rising raw crossing followed by one continuous second at/above `yellowTempC`, after real or fallback TP. Record the original crossing sample. A dip below the threshold or invalid observation clears the crossing. FC remains manual.

## Settings and validation

`autoChargeMode`/`autoDropMode` select Standard or Sensitive. `autoDropStartMin` supports positive fractional minutes (UI 1–30); invalid persisted values retain the previous valid value, or seven minutes. Legacy degree-confirm settings remain ignored; there are no new persisted settings.

References: [Artisan canvas.py](https://github.com/artisan-roaster-scope/artisan/blob/master/src/artisanlib/canvas.py) (`checkTPalarmtime`, sampling/event gates), [Artisan main.py](https://github.com/artisan-roaster-scope/artisan/blob/master/src/artisanlib/main.py) (`checkTop`, `BTbreak`), [Artisan curves](https://artisan-scope.org/docs/curves/) (raw input filtering versus display smoothing).

Regression checks cover 500ms/1s polling, slow and abrupt onsets, integer probes, jitter, small recoverable dips, steep steady cooling, repeated raw noise around TP, temporary rebounds, isolated troughs, Yellow overshoots, missing/repeated observations, freshness/connection gates and manual-event latches. They establish synthetic behavior, not field accuracy: validate thresholds against actual raw recordings, batch weights and manual event marks for each roaster.

## 로스팅 온도 단위

**설정 → 로스팅 → 온도 단위**에서 °C 또는 °F를 선택한다. 선택한 단위는 로스팅 화면, 알림 설정, 그래프 범위, 장비의 측정 온도, 로스팅 요약과 기록 편집에 적용된다. 표시 단위를 바꿔도 센서 통신 설정과 기존 기록은 유지된다.

### 화씨로 설정하기

화씨를 선택한 뒤 원하는 값을 직접 입력한다. 온도 범위와 알림 기준은 Enter를 누르거나 입력칸을 벗어나면 적용된다.

| 항목 | 섭씨 | 화씨 |
| --- | --- | --- |
| 자동 투입 감지의 하강 시작 온도 | 77°C 초과 | 170.6°F 초과 |
| 자동 배출 감지의 하강 시작 온도 | 160°C 초과 | 320°F 초과 |
| Auto Yellow 기본값 | 150°C | 302°F |
| BT 상한 알림 기본값 | 250°C | 482°F |
| RoR 급락 알림 입력 범위 | −20~20°C/min | −36~36°F/min |
| 그래프 온도 축 입력 범위 | 0~500°C | 32~932°F |
| 그래프 RoR 축 입력 범위 | −100~300°C/min | −180~540°F/min |

- **자동 배출**은 투입 후 설정한 대기 시간(기본 7분)이 지난 뒤 원두 온도 하강을 확인해 배출 시점을 기록한다. 정확히 320°F에서 시작한 하강은 제외한다. 320°F를 통과하는 것만으로는 배출을 기록하지 않는다.
- **RoR 급락 알림**을 −9°F/min으로 설정하면 −5°C/min과 같다. 온도 변화량에는 32를 더하지 않는다.
- **그래프 온도 축**에 200°F와 500°F를 입력하면 내부 값은 약 93.333333°C와 260°C다. 그래프는 눈금 정렬이나 투입 대기 중 측정값에 따라 표시 범위를 넓힐 수 있다.

### 구현 원칙

1. 센서 측정값과 기록, 설정의 물리량은 °C 또는 °C/min으로 보관한다. 자동 투입·배출, 터닝 포인트, Yellow와 경보는 동일한 내부값을 사용한다. 자동 배출 안내에는 판정에 사용하는 `AUTO_DROP_MIN_BT_C`를 변환해 넣는다.
2. 표시와 입력 경계에서 [공통 변환 함수](../../src/shared/lib/temperature.ts)를 사용한다. 절대 온도는 `°F = °C × 9/5 + 32`, 역변환은 `°C = (°F − 32) × 5/9`다. 온도 차이와 RoR은 각각 9/5, 5/9만 곱한다.
3. 입력값, 하한·상한, 예시, 단위 기호와 오류 메시지를 함께 변환한다. 번역 문구에는 변환한 값을 전달한다. 사용자가 값을 수정했을 때만 역변환한다. 표시용으로 반올림한 숫자를 단위 전환이나 포커스 이동만으로 다시 저장하지 않는다.
4. 그래프 보조선 간격과 RoR 숫자 간격은 처음 입력한 단위에서 정수여도 다른 단위에서는 소수가 될 수 있다. 재시작해도 그 간격을 보존한다. 온도 축 숫자 간격(`tempLabelInterval`)은 표시 단위에서의 눈금 개념이므로 숫자를 유지한다.
5. 실내 온도 편집은 기존 DB 열의 소수점 한 자리 정밀도에 맞춰 저장한다. 기존 로그는 숫자 온도(`tempC`)가 있을 때 현재 단위로 표시한다. 원본 숫자가 없는 이전 기록은 원래 표시 문자열을 유지한다.

### 단위가 별도로 정해지는 곳

- 장비 제어 패널의 수동 온도 설정값(SV)은 장비 명령 단위인 °C를 사용한다.
- 로스터가 전송하는 값의 단위는 장비 통신 설정을 따른다. 화씨를 보내는 Modbus·S7 채널은 해당 채널을 화씨 입력으로 지정해야 한다. 앱에서 표시 단위를 바꿔도 장비 설정은 바뀌지 않는다.
- 외부 설정 가져오기에서는 원본 파일의 단위를 확인한다. 로스팅 기록 CSV의 `Drop Temp (°C)` 열은 기존 내보내기 형식을 유지한다.

### 검증

`pnpm test RoastSettingsTab.temperature useAutoDetection display-derivatives RoastSummaryModal HistoryQcEditor MachineControlPanel`로 단위 전환, 입력 범위, 감지 경계, 기록 표시와 제어값 유지 여부를 확인한다.
