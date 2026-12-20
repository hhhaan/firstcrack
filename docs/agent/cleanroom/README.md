# Clean-room 재작성 — 외부 GPL/AGPL 코드 의존 제거

> **Status:** Spec ready · 2026-12-20
> **Scope:** 아래 4개 모듈을 기능 사양만 보고 다시 구현한다.

| 사양 | 대상 파일 | 우선순위 |
|---|---|---|
| [auto-charge-drop.md](auto-charge-drop.md) | `src/features/active-roast/lib/autoCharge.ts` | 1 |
| [kaleido.md](kaleido.md) | `src-tauri/sidecar/adapters/kaleido_link.py`, `kaleido.py` | 2 |
| [probat-ws.md](probat-ws.md) | `src-tauri/sidecar/adapters/probat_ws.py` | 3 |
| [center301.md](center301.md) | `src-tauri/sidecar/adapters/center301.py` | 4 |

## 구현자 규칙

1. **기존 구현 파일을 열지 않는다.** 위 대상 파일의 현재 본문, 그 git 이력, 외부 로스팅 소프트웨어 소스를 읽지 않는다. `docs/agent/auto-charge-detection.md`의 판정 규칙·수치 부분과 `docs/research/` 문서도 기존 구현의 유래를 담고 있으므로 읽지 않는다. 다른 모듈은 필요한 만큼 읽어도 된다.
2. **입력은 이 사양서, 호출부, 실측 데이터뿐이다.** 호출부(`useAutoDetection.ts`, `autoDetectionReplay.ts`, `manager.py`, `roaster_registry.py`의 해당 항목)는 인터페이스를 맞추기 위해 읽는다.
3. **수치는 직접 정한다.** 사양에 "실측으로 정한다"고 적힌 값은 녹화 데이터나 장비 트레이스로 정하고, 근거를 커밋 메시지나 모듈 docstring에 남긴다.
4. **테스트는 사양에서 새로 쓴다.** 기존 테스트 파일은 기존 구현 구조를 담고 있을 수 있으므로 새 테스트로 교체한다. 공개 인터페이스 계약만 유지한다.
5. **주석에 외부 프로젝트 이름이나 "ported/based on/same as" 표현을 쓰지 않는다.** 근거는 사양 문서, 장비 트레이스, 녹화 파일로 남긴다.
6. 재작성 후 `docs/agent/auto-charge-detection.md`의 판정 규칙·수치·참고 링크를 새 구현 기준으로 다시 쓴다. 끝나면 이 표의 상태를 갱신하고 `pnpm verify:sidecar` 또는 `pnpm test <suite>`, `pnpm typecheck`를 돌린다.

## 남은 정리 (별도 작업)

- 레지스트리·어댑터 주석의 외부 프로젝트 인용 정리 (`roaster_registry.py`, `config.py`, `modbus.py`, `s7.py` 등).
- `tests/fixtures/giesen_artisan_io.json` 등 외부 설정 추출본을 장비 매뉴얼·실측 기반 데이터로 교체.
- 프리셋 주소의 출처를 제조사 문서 또는 실기 확인으로 재검증.
