"""
config.py — 사이드카 전역 상수.
실기기 튜닝 시 이 파일만 수정한다. 타이밍 값의 출처는 Artisan 코드베이스
(artisan/src/artisanlib/modbusport.py, s7port.py) 기준.
"""

# ── RoR / 평활화 ────────────────────────────────────────────────────────
# EMA 계수: 낮을수록 더 부드럽고 lag 증가 (0 < α < 1)
# RoR·ET RoR EMA는 화면 설정이다. 기본 강도 0은 α 1(구간 안의 센서값).
BT_DISPLAY_ALPHA_MIN = 0.08
BT_DISPLAY_ALPHA_MAX = 1.0  # 1이면 표시값이 그 샘플의 센서값과 같다
ROR_WINDOW_SECS = 30.0     # RoR 최소제곱 슬라이딩 윈도우 길이
ROR_WARMUP_READS = 3       # 연결/Charge 후 RoR 표시 억제 BT 측정 횟수
MEASUREMENT_ALGORITHM_VERSION = "ema-least-squares-v2"  # 계산 방식 변경 시 버전도 변경

# ── 장애 허용 ───────────────────────────────────────────────────────────
# read 실패 시 이전 값을 유지하는 허용 횟수 (Artisan acceptable_errors=3)
STALE_TOLERANCE_READS = 3
# A read longer than the 1 s poll stretches every sample. When half of the last SLOW_READ_WINDOW
# reads are slower than SLOW_READ_S, report once per connection (slow_sensor_read).
SLOW_READ_S = 1.0
SLOW_READ_WINDOW = 20
# 자동 재연결 백오프(초). 소진 후에는 마지막 값 간격으로 무한 재시도.
RECONNECT_BACKOFFS = [2.0, 5.0, 10.0]

# adapter.read() 전역 타임아웃(초). 드라이버가 응답하지 않아도 /temperatures가
# 무기한 pending 되지 않게 한다. 프론트 요청 타임아웃(5s)보다 짧아야 하고,
# 최악 케이스 RTU read(채널 3개 × retry ≈ 1.8s)보다는 길어야 한다.
READ_TIMEOUT = 3.0

# BT 유효 범위(°C). 벗어난 값은 "읽기 실패"로 간주해 stale/재연결 경로를 태운다.
# 어댑터가 실패를 예외가 아니라 -1.0 같은 센티넬로 인코딩하는 경우(Phidget 분리,
# Kaleido 핸드셰이크 유실, Probat 노드 누락)를 공통 경로에서 잡기 위한 것이다.
# 기준은 프론트 btFilter(src/features/active-roast/lib/btFilter.ts)와 동일하게 맞춘다:
#   하한 0   — 센티넬(-1.0)과 열전대 단선 시 0 판독을 배제.
#              (0°C 이하 환경의 콜드스타트는 지원 범위 밖 — 필요하면 이 값을 낮춘다)
#   상한 400 — 로스팅 BT 실측 상한 ~260, K타입 단선 시 1372 등 오판독을 배제.
# 센서는 튀고 드리프트하므로 실기기 튜닝 시 이 두 값만 조정한다.
BT_VALID_MIN_C = 0.0
BT_VALID_MAX_C = 400.0
# ET 센티넬 필터(°C) — 물리 상한이 아니다. 단선·미연결 프로브의 컨트롤러 코드
# (0xFFFF→6553.5/65535, 0x8003→3277.1, 0x7FFF→32767 등)를 온도로 내보내지 않기 위한 값.
# 이 값 이상인 ET는 "ET ≤ 0 = 프로브 없음"과 같이 부재로 처리한다. 1000은 santoker_rx·TC4·Aillio 선례.
ET_SENTINEL_MIN_C = 1000.0

# ── 프로토콜 타이밍 (Artisan 공식 값) ───────────────────────────────────
MODBUS_TCP_TIMEOUT = 0.25       # min(delay/2000, 0.4), delay=500ms 기준
MODBUS_RTU_TIMEOUT = 0.3        # 시리얼 응답 지연 여유
MODBUS_RTU_CONNECT_DELAY = 0.5  # modbus_serial_connect_delay
MODBUS_CLOSE_TIMEOUT = 1.0      # 불량 포트에서 close() 행 방지
# Artisan은 샘플(1s)마다 재연결한다. 우리는 연결 요청 한 번에 이만큼만 다시 시도한다.
MODBUS_CONNECT_ATTEMPTS = 3
MODBUS_CONNECT_RETRY_DELAY = 1.0
# pymodbus는 접속 실패 원인을 버린다. 실패 뒤 소켓을 한 번 열어 원인을 남긴다.
# Windows는 RST를 받아도 ~1s SYN을 재시도하므로 거부가 드러나도록 3s.
MODBUS_TCP_PROBE_TIMEOUT = 3.0
S7_MIN_REQUEST_INTERVAL = 0.04  # PLC 과부하 방지 40ms
# snap7 connect 전 TCP 프로브 상한. Artisan isOpen()은 0.3s — 무선/VLAN 여유로 1s.
# snap7 Cli_ConnectTo는 도달 불가 호스트에서 커널 SYN 타임아웃(macOS 75s)까지
# 블로킹되고 PingTimeout으로도 못 끊는다(실측) — 이 프로브가 유일한 상한이다.
S7_PROBE_TIMEOUT_S = 1.0

# ── S7 I/O 예산 ─────────────────────────────────────────────────────────
# manager의 wait_for(READ_TIMEOUT)는 코루틴만 풀어주고 snap7 동기 호출이 도는
# executor 스레드는 중단시키지 못한다. 그 스레드가 _io_lock을 오래 쥐면 재연결
# disconnect가 락 대기열 뒤에 줄을 서 백오프와 무관하게 지연된다.
# → 읽기 경로 전체를 벽시계 예산으로 묶어 "스레드가 wait_for 만료 전에 반드시
#   락을 놓는다"를 보장한다 (좀비 스레드가 생기지 않는 조건).
S7_RECV_TIMEOUT_MS = 500          # snap7 RecvTimeout. 기본 3000 → 하향
S7_READ_BUDGET_S = 2.0            # _read_all 진입~반환 벽시계 예산(락 대기 포함)
S7_CONTROL_SESSION_WAIT_S = 0.4  # 원격 허용 대기. 읽기 락 상한(아래)보다 짧아야 샘플을 잃지 않는다
S7_IO_LOCK_TIMEOUT_S = 0.5        # 읽기/쓰기 락 획득 상한 — 실패 = 읽기 실패로 승격
S7_TEARDOWN_LOCK_TIMEOUT_S = 3.0  # connect 바인딩/disconnect 락 상한(최악 read보다 커야 함)
# 관계식: 마지막 시도는 예산 만료 직전에 시작될 수 있으므로
#   최악 = S7_READ_BUDGET_S + S7_MIN_REQUEST_INTERVAL + S7_RECV_TIMEOUT_MS/1000
#        = 2.0 + 0.04 + 0.5 = 2.54s < READ_TIMEOUT(3.0)
# 여유 0.46s가 좀비 방지 마진이다. 어느 값을 손대든 이 부등식을 먼저 확인할 것.

# ── 디버그 트레이스 ─────────────────────────────────────────────────────
# 링버퍼 항목 수. 5채널 × 2회/초 폴링(엔트리 3개/read) 기준 약 2~3분 분량.
TRACE_BUFFER_SIZE = 5000
