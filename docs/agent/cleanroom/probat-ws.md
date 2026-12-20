# Probat WebSocket 통신 사양

## 목적

Probat G/UG WebSocket, P Series III, Sample Roaster에서 WebSocket JSON으로 측정값을 읽고 제어 값을 보낸다.

## 공개 인터페이스 (유지)

`adapters/probat_ws.py`의 `ProbatWSAdapter`.

- 생성자: `host`, `port`, `channel_nodes`, `write_map`, `ws_path`, `channel_scales`, `**_`
- 메서드: `connect()`, `disconnect()`, `read() -> Reading`, `control(heater, fan, drum)`, `connected`
- 기존 검증 규칙
  - `ws_path`: 공백 없는 문자열, `""` 허용
  - `channel_scales`: 역할별로 0이 아닌 유한한 숫자
  - `channel_nodes`가 비어 있으면 `connect()`에서 `ValueError`
- `_CORE_ROLES`, `_EXTRA_LABELS`의 의미(코어 역할 외 노드는 `extra_readings`로 전달)도 유지한다. 호출부: `manager.py`, `machine_capability.py`, `scanner.py`, `roaster_registry.py`의 `probat_*` 항목.

## 와이어 형식 (장비 트레이스로 재확인할 것)

- URL: `ws://<host>[:<port>]/<path>`. 포트 생략 여부는 직접 정한다. 표준 포트면 생략하는 것이 일반적이다.
- 읽기 요청: `{"command":"getData","id":<n>,"roasterID":0}`
- 읽기 응답: `{"id":<n>,"data":{<node>:<value>,...}}`. 다른 id의 메시지는 무시한다.
- 쓰기: `{"command":"setControlParams","id":<n>,"roasterID":0,"params":{<node>:<value>}}`

## 요구 동작

1. 연결
   - `websockets` 라이브러리를 쓴다.
   - keepalive, 압축, 헤더(User-Agent, Origin 포함 여부)는 장비가 요구하는 최소한으로 직접 정한다.
   - User-Agent를 보낸다면 First Crack 자체 형식으로 짓는다.
   - 연결 타임아웃을 둔다.
2. 요청 id: 응답 매칭이 가능한 방식이면 된다. 예: 세션 내 단조 증가 카운터.
3. `read()`
   - 요청을 보낸 뒤 제한 시간 안에 같은 id 응답을 기다린다.
   - 비 JSON 프레임과 다른 id 프레임은 건너뛴다.
   - 시간이 지나면 `TimeoutError`.
4. 값 변환
   - 역할별 node 값 × scale, 소수 1자리.
   - 비유한값이나 파싱 실패는 기본값으로 처리한다(BT/ET는 -1, 나머지는 None).
5. 송수신 예외 시 소켓을 닫고 상태를 정리한 뒤 `ConnectionError`로 변환한다. 소켓을 고아로 남기지 않는다.
6. `control()`
   - `write_map[role]["node"]`가 있는 역할만 쓴다. 없으면 `ControlUnavailable`.
   - 정수값은 정수로 보낸다.
7. `protocol_trace.TRACE`에 tx/rx/err를 기록한다(기존 진단 형식 유지).

## 테스트

가짜 websocket으로 아래를 확인한다.
- URL 조립(포트, 빈 path)
- id 매칭과 무관 프레임 무시
- 타임아웃
- scale·extra_readings
- 오류 시 정리
- 제어 가능 여부
