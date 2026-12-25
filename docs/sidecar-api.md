# First Crack Sidecar API

최초 작성 2026-05-08 · 온도 응답 검토 2026-12-13

HTTP API는 [사이드카 핸들러](../src-tauri/sidecar/main.py)에 정의되어 있다. 프론트엔드는 [사이드카 클라이언트](../src/shared/lib/sidecar.ts)에서 호출한다.

## Server

- Framework: `aiohttp`
- Base URL: `http://127.0.0.1:9999`
- Content-Type: JSON 요청은 `application/json`
- CORS: allowlist origin만 허용 — `tauri://localhost`(macOS 번들), `http://tauri.localhost`(Windows 번들), `http://localhost:1420`(dev). allowlist origin에는 `Access-Control-Allow-Private-Network: true`도 함께 반환 (Chromium PNA 정책 대응)
- Startup behavior: 서버 시작 시 아무 로스터에도 자동 연결하지 않는다. 프론트엔드가 `POST /connect`를 호출해야 연결이 시작된다.

### 인증 — `X-Sidecar-Token`

`127.0.0.1:9999`는 로컬 브라우저나 다른 로컬 프로세스도 호출할 수 있어 `/shutdown`·`/disconnect`가 로컬 CSRF 벡터가 된다. 이를 막기 위한 토큰 검증이 있다.

| 주체 | 동작 |
| ---- | ---- |
| `src-tauri/src/lib.rs` | 앱 프로세스당 토큰 1개 생성 → spawn/respawn 시 `SIDECAR_TOKEN` env로 주입. `RunEvent::Exit`의 `/shutdown` 요청에도 같은 토큰을 헤더로 실는다 |
| `main.py` | `SIDECAR_TOKEN`이 있으면 모든 요청에 `X-Sidecar-Token` 헤더를 요구하고 불일치 시 `401 {"error":"unauthorized"}`. **env가 없으면 검증을 건너뛴다** (venv 직접 실행 dev 호환) |
| `src/shared/lib/sidecar.ts` | Tauri 커맨드 `sidecar_token`으로 토큰을 받아 모든 요청 헤더에 첨부. 브라우저(web-only dev)에서는 invoke가 실패해 헤더 없이 호출한다 |

- `OPTIONS`는 토큰 없이 통과한다 — 브라우저 preflight에는 커스텀 헤더가 실리지 않는다.
- 401 응답에도 CORS 헤더가 붙는다 (토큰 미들웨어가 CORS 미들웨어 안쪽에 있다).

```py
web.run_app(create_app(), host="127.0.0.1", port=9999, print=None)
```

## Response Types

### SidecarStatus

`GET /status`, `POST /connect`, `POST /disconnect`가 반환한다.

```ts
interface SidecarStatus {
    connected: boolean;
    reconnecting: boolean;
    reconnect_attempt: number;
    incident_id?: string;
    roaster: string;
    display_name: string;
    brand: string;
    capabilities: string[];
    uptime: number;
    error: string | null;
}
```

### TemperatureReading

`GET /temperatures`가 반환한다. [응답 타입](../src/shared/types/sidecar.ts)과 [측정 처리](../src-tauri/sidecar/manager.py)를 함께 확인한다.

RoR은 채널별 센서 측정값의 시간에 따른 최소제곱 기울기에 RoR 평활화를 적용한 값이다. [앱 설정](../src/widgets/settings/ui/roast-settings/SensorSettingsSections.tsx)에서 15초, 30초, 60초를 선택할 수 있다. [사이드카 기본값](../src-tauri/sidecar/config.py)은 30초다. `ror_window_sec`에 유한한 숫자가 들어오면 5~120초로 제한한다. 기록을 해석할 때는 해당 표본의 `processing.ror_window_sec`를 우선한다. 앱의 온도 표시 단위는 이 계산에 영향을 주지 않는다.

```ts
interface TemperatureReading {
    bt: number | null; // display EMA
    bt_raw?: number | null; // validated, unsmoothed sensor BT; absent on older sidecars
    et: number | null; // display EMA
    et_raw?: number | null; // unsmoothed sensor ET; absent on older sidecars
    ror: number | null; // null during warmup (first reads after connect, reconnect, Charge)
    ror_et: number | null;
    heater: number | null;
    fan: number;
    drum: number;
    heater_set?: number | null;
    timestamp: number;
    sensor_clock?: string; // sidecar instance UUID + connection epoch
    extra_readings?: ExtraSensorReading[];
    processing?: {
        read_units?: ReadUnits;
        algorithm_version: string;
        temperature_unit: 'C';
        ror_unit: 'C/min';
        timestamp_clock: 'sidecar-monotonic-seconds';
        display_ema_alpha: number;
        et_display_ema_alpha?: number; // legacy records use display_ema_alpha for ET too
        ror_ema_alpha: number; // BT RoR EMA. Runtime default 1
        et_ror_ema_alpha?: number; // ET RoR EMA. Older recordings used ror_ema_alpha for both
        ror_window_sec: number;
        ror_warmup_reads: number;
    };
    stale?: boolean;
    reconnecting?: boolean;
    incident_id?: string;
}
```

필드 의미:

| Field       | Meaning                                                                          |
| ----------- | -------------------------------------------------------------------------------- |
| `bt`        | Bean Temperature, 표시용 EMA 원두 온도. 섭씨.                                               |
| `et`        | Exhaust Temperature, 표시용 EMA. 섭씨. 차트·기록의 배기 온도는 이 값이다. ET 미사용·읽기 오류·유효하지 않은 값은 `null`이며 직전 값으로 채우지 않는다. |
| `bt_raw`    | 평활화 전 BT (°C). [투입·배출·TP·Yellow 자동 감지](agent/auto-charge-detection.md)에 사용한다. `stale` 또는 연결 해제 응답에서는 null이다. 이전 사이드카에서 이 필드가 빠져도 표시용 BT로 대체하지 않는다. |
| `et_raw`    | 평활화 전 원시 ET (°C). 보관·이후 검증용이며 차트와 자동 감지에는 쓰지 않는다. `stale`, 연결 해제, `NaN`/`Inf`에서는 null이다. 프로브가 없으면 -1.0이 그대로 남는다. |
| `ror`       | BT의 RoR(°C/min). 계산 구간은 `processing.ror_window_sec`를 따른다. |
| `ror_et`    | ET의 RoR(°C/min). 계산 구간은 `processing.ror_window_sec`를 따른다. |
| `heater`    | 히터/버너 출력 값. adapter에 따라 0-100 또는 장비 raw 값. 화력 피드백 채널이 없는 머신(Phidget, heater 미매핑 Modbus/Probat WS)은 `null`. |
| `fan`       | 팬 출력 값. adapter에 따라 0-100 또는 장비 raw 값.                               |
| `drum`      | 드럼 속도 값. adapter에 따라 0-100, RPM %, 또는 raw speed.                       |
| `heater_set` | 사이드카가 이 연결에서 마지막으로 쓴 heater 세트포인트(클램프 후). 수동 `/control`·Replay 쓰기 모두 포함. 쓰기 전·쓰기 맵 없는 머신·해제 후는 `null`. 본체 조작반에서 돌린 값은 반영되지 않는다. |
| `timestamp` | Python `time.monotonic()` 값.                                                    |
| `stale`     | 직전 read가 실패해 이전 성공 값을 그대로 반환 중임 (fail-open, 최대 `STALE_TOLERANCE_READS`회). |
| `incident_id` | 연결 장애 중 상태·온도 응답에 포함될 수 있는 임시 32자리 소문자 16진수 값. 앱과 사이드카의 [Sentry 기록](agent/sentry.md)을 대조할 때만 쓴다. 기기 식별이나 연결·제어 판단에 사용하지 않는다. |
| `reconnecting` | 백그라운드 자동 재연결 태스크가 동작 중임.                                    |

연결이 없을 때의 응답 예시다. 일시적인 읽기 실패 시에는 직전 성공값을 제한적으로 재사용한다.

```json
{
    "bt": null,
    "bt_raw": null,
    "et": null,
    "et_raw": null,
    "ror": 0.0,
    "ror_et": 0.0,
    "heater": null,
    "fan": 0,
    "drum": 0,
    "heater_set": null,
    "stale": false,
    "reconnecting": false,
    "timestamp": 483729.129392
}
```

`timestamp`는 fallback에서도 `time.monotonic()`으로 채워지므로 호출마다 값이 다르다.

### SerialPort

`GET /serial-ports`가 반환한다.

```ts
interface SerialPort {
    device: string;
    description: string;
}
```

### RoastersResponse

`GET /roasters`가 반환한다.

```ts
type RoastersResponse = Record<string, RoasterDef>;

interface RoasterDef {
    display_name: string;
    brand: string;
    models: string[];
    protocol: string;
    capabilities: string[];
    form_fields: RoasterFormField[];
    default_params: Record<string, unknown>;
}

interface RoasterFormField {
    key: string;
    label: string;
    type: 'text' | 'number' | 'select';
    required: boolean;
    placeholder?: string;
    options?: { value: string; label: string }[];
}
```

`/roasters` 응답의 `default_params`에서는 내부 주소맵 필드가 제거된다.

제거되는 필드:

- `channels`
- `channel_nodes`
- `modbus_registers`

즉, 프론트엔드는 로스터 연결 폼에 필요한 기본값만 받고, 실제 BT/ET 주소값은 sidecar 내부 `roaster_registry.py`에 남는다.

## Endpoints

로컬 로스팅 설정 가져오기는 Tauri IPC로 실행한다. Python HTTP 엔드포인트는 없다. 명령과 snapshot 계약은 [로컬 설정 가져오기](roasting-settings-import.md)를 참조한다.

### GET /roasters

지원 로스터 목록과 프로토콜별 연결 폼 필드를 반환한다.

Request body: 없음

Response: `RoastersResponse`

Example:

```http
GET /roasters HTTP/1.1
Host: 127.0.0.1:9999
```

Response shape:

```json
{
    "virtual": {
        "display_name": "가상 머신",
        "brand": "Internal",
        "models": ["가상 머신"],
        "protocol": "virtual",
        "capabilities": [],
        "form_fields": [],
        "default_params": {
            "mode": "C"
        }
    }
}
```

Notes:

- 데이터 원천은 `ROASTER_REGISTRY`와 `PROTOCOL_FORM_FIELDS`다.
- 새 로스터를 `roaster_registry.py`에 추가하면 이 API에 자동 반영된다.

### GET /status

현재 sidecar 연결 상태를 반환한다.

Request body: 없음

Response: `SidecarStatus`

Phidget connection parameters (`phidget_tmp1101`, `phidget_tmp1200`, `phidget_tmp1202`, `phidget_1048`, `phidget_1046`, `custom_phidget`):

| Parameter | Values / default |
| --- | --- |
| `channel_bt`, `channel_et` | Integer 0–3 for TMP1101/1048/1046; 0 for TMP1100/TMP1200/TMP1202. `channel_et: null` explicitly disables ET. The 1046 preset defaults to BT 0 / ET 1. |
| `bt_device_type`, `et_device_type` | `TMP1100`, `TMP1101`, `1048`, `1046`, `TMP1200`, `TMP1202`; fall back to legacy `device_type`. TMP1202 has one RTD input; 1046 has four USB bridge inputs. |
| `bt_serial_number`, `et_serial_number` | Integer 1–2147483647 or `null` (automatic). VINT uses the hub serial. Omission inherits legacy `serial_number`; explicit `null` overrides it. |
| `bt_hub_port`, `et_hub_port` | Integer 0–5 or `null` (automatic). Do not set a hub port for USB 1048/1046. |
| `server_host`, `server_port` | Phidget Network Server for both probes, e.g. a Wi-Fi/Ethernet VINT hub (HUB5000). `server_host` is a hostname or IP; blank or `null` means local USB. `server_port` is 1–65535, default 5661. No password support. |
| `bt_thermocouple_type`, `et_thermocouple_type` | `K` (default), `J`, `E`, `T`; applied to TMP1100/TMP1101/1048. |
| `bt_rtd_type`, `et_rtd_type` | `PT100_3850`, `PT100_3920`, `PT1000_3850` (default), `PT1000_3920`; applied to TMP1200/TMP1202. For 1046, choose `PT100_3850` or `PT1000_3850`. Omission and `null` retain the original 1046 PT100 behavior. |
| `bt_rtd_wire_setup`, `et_rtd_wire_setup` | Integer 2, 3, or 4 (default); applied to TMP1200/TMP1202, not 1046. |
| `bt_bridge_type`, `et_bridge_type` | `divider` (default) or `wheatstone`; 1046 only. Both probes use fixed 1 kΩ reference resistors. |
| `bt_bridge_gain`, `et_bridge_gain` | Integer 1, 8, 16, 32, 64, or 128; 1046 only. Default 8 for a PT100 divider, 1 for PT1000 or a Wheatstone bridge. |
| `bt_bridge_polarity`, `et_bridge_polarity` | PT1000 Wheatstone only. `normal` (default) uses the signed voltage ratio from the Phidgets circuit diagram. `reversed` negates it for swapped measurement leads. |
| `bt_data_interval`, `et_data_interval` | Integer 1–1000ms, default 256; 1046 only. Raised to the SDK's minimum interval at attachment when needed. For channels on the same 1046_0/0B, BT and ET must request the same interval. A conflict fails connection. Legacy boards use a minimum of 8ms and round down to a multiple of 8ms. The 1046_1 and separate boards support independent requests. |

The local Phidget Manager collects available channels for one second, then matches the model, channel and optional serial/hub port. Discovery includes `TemperatureSensor` channels and 1046 `VoltageRatioInput` channels; other voltage-ratio devices are not eligible. Zero matches or multiple matches fail with an actionable error; BT and ET cannot share one physical channel. Discovery is bounded, so an unusually slow hub may need another connection attempt. Each selected channel has a five-second attach limit. First conversion retries `UNKNOWNVAL` for up to one second on temperature sensors; 1046 allows up to five seconds for the first voltage-ratio event and a valid SDK reading after attachment, including 1046_1 startup calibration. Other errors fail immediately. Requested ET attach/configuration/first-conversion failures fail the connection and close all opened handles. Auto-reconnect keeps the resolved physical addresses and reapplies probe settings, including bridge enable, gain, interval and SDK automatic reattachment. Replacing a module requires an explicit new connection. With `server_host`, the sidecar registers that server with Phidget22, keeps only remote channels, waits three seconds for them, and unregisters the server on disconnect or a failed attempt. Network discovery is unverified on a real hub. Control writes are unsupported. OS setup and revision-specific HID permissions are covered in [Phidget setup](phidget-driver-setup.md).

1046 reads the voltage ratio in V/V. A divider with two 1 kΩ reference resistors gives `R = 2000 × abs(q) / (1 − abs(q))`. A PT100 Wheatstone bridge retains the Artisan conversion `R = 1000 × (1 − 2 × abs(q)) / (1 + 2 × abs(q))` and its rounded temperature coefficients. For a PT1000 Wheatstone bridge, `R = 1000 × (1 + 2q) / (1 − 2q)`, where `q` is the signed voltage ratio after the selected polarity is applied. A balanced bridge reads 1000 Ω (0°C). PT1000 uses the IEC 60751 Callendar–Van Dusen curve. During reads, a BT conversion/SDK failure uses the existing stale/reconnect path; ET failure preserves BT and produces the missing-ET sentinel.

1046 BT uses the monotonic arrival time of its latest voltage-ratio event as its reading timestamp. Each 1046 channel updates its temperature filter and RoR once per observed sample. Polling a cached value preserves the timestamp and filter state. After three seconds without an event, the affected channel follows the same failure path as an SDK read error. Events that repeat the same temperature count as new measurements. The manager's normal BT/ET validity limits still apply after conversion.

Example response:

```json
{
    "connected": true,
    "roaster": "virtual",
    "display_name": "가상 머신",
    "brand": "Internal",
    "uptime": 12.4,
    "error": null
}
```

Notes:

- `uptime`은 현재 연결이 유지된 시간이며 초 단위다.
- 연결이 없으면 `connected=false`, `uptime=0`, `roaster=""`가 된다.
- 마지막 연결/읽기 오류가 있으면 `error`에 사용자 친화 메시지가 들어간다.
- `control.limits.<role>`는 write_map의 스케일(`min`/`max`/`unit`). `giesen_wxa_coarse` heater는 `max=10`, `unit=step`. 수렴·이탈 허용치는 이 `max`에서 같이 유도한다(이탈 ≥ 수렴).

### POST /connect

선택한 로스터에 연결한다. 이미 연결된 adapter가 있으면 먼저 disconnect 후 새 adapter를 만든다.

Request body:

```ts
{
  roaster: string;
  [connectionParam: string]: unknown;
}
```

Example:

```json
{
    "roaster": "giesen_standard",
    "host": "172.30.30.50",
    "port": 102,
    "rack": 0,
    "slot": 0
}
```

Response: `SidecarStatus`

Success response example:

```json
{
    "connected": true,
    "roaster": "giesen_standard",
    "display_name": "Giesen W6A / W15A / W30A / W45A / W60A",
    "brand": "Giesen",
    "uptime": 0.0,
    "error": null
}
```

Error responses:

```json
{ "error": "invalid JSON" }
```

Status: `400`

```json
{ "error": "roaster field required" }
```

Status: `400`

```json
{ "error": "알 수 없는 로스터: <roaster>" }
```

Status: `400`

Connection failure behavior:

- adapter 연결 중 예외가 발생해도 HTTP status는 현재 `200`이다.
- 이 경우 `SidecarStatus.connected`가 `false`가 되고 `error`에 실패 이유가 들어간다.

Read-only hardware presets (real-machine validation pending):

| Preset | Connection | Temperature channels |
| --- | --- | --- |
| `aillio_r2` — Aillio Bullet R2 / R2 Pro | USB auto-detection; no connection parameters. Set the machine to **USB for RoasTime**, close RoasTime/other roast software, and connect by USB. On Windows, install Aillio's WinUSB driver through RoasTime settings if needed. | BT = IBTS bean temperature; ET = exhaust air temperature, both °C. Also read: power / fan / drum level ×10 (P7 → 70; unit unspecified). Shown extras: bean probe, hot air, inlet air °C, fan RPM, drum RPM, power W, voltage V. Record-only extras: both rates of rise, IBTS ambient, humidity, energy, air pressures, power setpoint, current, line frequency. |
| `aillio_r1` — Aillio Bullet R1, `aillio_r1_ibts` — Bullet R1 IBTS (V1.5 / V2) | USB auto-detection (0483:5741, rev3 0483:a27e); no connection parameters. Close RoasTime/other roast software and connect by USB. On Windows, install Aillio's WinUSB driver through RoasTime settings if needed. | `aillio_r1`: BT = bean probe; ET = drum temperature. `aillio_r1_ibts`: BT = IBTS; ET = bean probe. Both °C. Also read: heater / fan / drum level ×10 (P7 → 70; unit unspecified), and extras exhaust °C, probe RoR °C/min, fan RPM, voltage V. |
| `hb_standard` — HB-Roaster Standard (M2, M6, L2, L6), `hb_model_s` — HB-Roaster Model S (M2S, M6S, L2S, L3S, L6S) | Serial port (`comport`, required). Standard 9600 8N1, Model S 115200 8N1 (CH34x USB serial driver). Arduino TC4 ASCII: `CHAN;1300` / `CHAN;3400` before every `READ`. | Standard: BT = channel 3; ET = channel 1 (inlet). Model S: BT = channel 3; ET = channel 4 (drum). `UNITS;C` is sent once on connect. Extras: board ambient sensor, plus the other two channels from a second `CHAN;2400` (Standard: CH2, CH4) / `CHAN;1200` (Model S: exhaust, inlet) round; that round runs only when the BT/ET round took under 0.45 s, so both fit in the 1 s poll, and is dropped after three failures in a row. A reply ending in the unit field `F` is converted to °C; a line without its line ending is discarded. |
| `santoker_rx` — Santoker RX5 Master | `mode: "ble"` (default) discovers a unique matching Bluetooth LE device. If several match, set `address` to its Bluetooth MAC/UUID. Allow Bluetooth access on macOS. For WiFi, use `mode: "tcp"`, `host` (default `10.10.100.254`), and `port` (default `20001`). | BT = RX `F3`; ET = RX `F4`, decoded to °C. |

These presets are read-only: empty capabilities and no machine control. `santoker_rx` exposes BT/ET only.
Use the machine panel for heater, fan, and drum changes. Connection settings are available
under the Aillio, HB, and Santoker brands in Add Machine.

### POST /disconnect

현재 연결을 해제한다.

Request body: 없음

Response: `SidecarStatus`

Example response:

```json
{
    "connected": false,
    "roaster": "",
    "display_name": "",
    "brand": "",
    "uptime": 0,
    "error": null
}
```

Notes:

- 내부 adapter의 `disconnect()`에서 예외가 발생해도 무시하고 상태를 초기화한다.
- RoR 계산 window도 함께 초기화한다.

### GET /temperatures

`processing.read_units`의 키는 실제 피드백 채널 존재를 뜻한다. 값은 `%` / `Pa` / `Hz` / `RPM`, 단위가 명시되지 않은 채널은 `""`이다. 키가 없으면 해당 채널은 없으며, 측정된 `0`과 구분한다. 쓰기 맵은 물리 채널의 존재나 단위를 대신하지 않는다.

현재 연결된 로스터 adapter에서 live reading을 읽고, sidecar가 RoR 값을 계산해 반환한다.

Request body: 없음

Response: `TemperatureReading`

정상 응답의 주요 필드 예시다. 계산 설정과 센서 시계는 [전체 응답 타입](#temperaturereading)을 참조한다.

```json
{
    "bt": 184.2,
    "bt_raw": 184.2,
    "et": 215.8,
    "et_raw": 215.8,
    "stale": false,
    "reconnecting": false,
    "ror": 7.24,
    "ror_et": -0.12,
    "heater": 65,
    "fan": 42,
    "drum": 50.0,
    "heater_set": 65,
    "timestamp": 483729.129392
}
```

Notes:

- `bt`, `et`는 표시용 EMA를 소수점 한 자리로 반올림한다.
- `ror`, `ror_et`는 소수점 2자리로 반올림한다.
- `processing.read_units`에 단위가 기록된 채널은 측정 정밀도를 유지한다. 그 외에는 `heater`, `fan`은 정수로, `drum`은 소수점 한 자리로 반올림한다. 화력 채널이 없으면 `heater`는 `null`이다.
- BT/ET가 0보다 큰 경우만 RoR window에 추가한다.
- [RoR 계산 구간](#temperaturereading)은 BT와 ET에 공통으로 적용한다.

읽기 실패 판정 (manager 공통 경로):

- `adapter.read()`는 `config.READ_TIMEOUT`(3.0s) 전역 타임아웃 안에서 await한다. 초과하면 읽기 실패로 처리한다. 단, executor 스레드에서 도는 동기 드라이버 자체는 중단되지 않는다 — HTTP 핸들러만 풀려난다.
- BT가 `config.BT_VALID_MIN_C` 이하이거나 `config.BT_VALID_MAX_C` 이상, 또는 NaN/Inf면 **예외 없이 반환됐더라도 읽기 실패로 승격**한다. 어댑터가 실패를 `-1.0` 같은 센티넬로 인코딩하는 경우(Phidget 분리, Kaleido 핸드셰이크 유실, Probat 노드 누락)를 잡기 위한 것이다.
- ET 부재/오류는 BT 연결을 끊지 않는다. ET가 양의 유한수가 아니면 표시·기록용 `et=null`, `ror_et=0`으로 반환하고 ET EMA/RoR 이력을 비운다. `et_raw`는 기존 계약대로 `-1.0` 센티넬을 보존하고 NaN/Inf만 null로 바꾼다. 복구 후 첫 ET 샘플은 공백 이전 값과 이어서 평활화하거나 RoR을 계산하지 않는다.
- 실패가 `STALE_TOLERANCE_READS`회 이하이고 직전 성공 값이 있으면 그 값을 `stale=true`로 반환한다. 이때 `bt_raw`와 `et_raw`는 null이다. 허용 횟수를 넘기거나 직전 성공값이 없으면 `connected=false`로 전환하고 재연결을 시작하며 `bt=null`을 반환한다.
- read await 도중 `/disconnect` 등으로 어댑터가 교체되면 그 응답(성공/실패 모두)은 버리고 null payload를 반환한다 — 사라진 머신의 값이 `stale`로 새어나오지 않게 한다.

Adapter별 원천:

| Protocol    | BT/ET source                                                  | Heater/Fan/Drum source                          |
| ----------- | ------------------------------------------------------------- | ----------------------------------------------- |
| `virtual`   | 내부 profile `temp2`/`temp1`                                  | 가상 값                                         |
| `s7`        | `roaster_registry.py`의 `channels`에서 `role=BT/ET` DB/offset | `role=heater/fan/drum` 채널                     |
| `modbus`    | `modbus_registers.BT/ET`                                      | `heater/fan/drum` 레지스터, 읽기 실패는 None    |
| `phidget`   | `channel_bt`, `channel_et` 센서 채널                          | 없음(None)                                      |
| `kaleido`   | `KaleidoPort.getBTET()`                                       | `HP`, `SM`, `RL` 상태값                         |
| `probat_ws` | `channel_nodes.BT/ET`가 가리키는 WebSocket data field         | `channel_nodes.heater/fan/drum`                 |

### POST /standby

READY 버튼과 연동되는 대기 진입 신호다.

Request body: 없음

Response:

```json
{ "ok": true }
```

Behavior:

- 현재 adapter에 `enter_standby()` 메서드가 있으면 호출한다.
- virtual adapter는 이 호출 시점을 기준으로 `_BEAN_LOAD_DELAY`(기본 8초) 후 생두 투입 시뮬레이션(BT 급강하)을 시작한다.
- 프론트엔드는 standby 단계 진입 시 이 엔드포인트를 호출해 자동 Charge 감지 루프를 활성화한다.

### POST /start

Charge 버튼과 연동되는 시작 신호다.

Request body: 없음

Response:

```json
{ "ok": true }
```

Behavior:

- BT RoR window를 초기화한다.
- ET RoR window를 초기화한다.
- 현재 adapter에 `start_roast()` 메서드가 있으면 호출한다.
- virtual adapter는 이 호출 시 profile 재생 시작 시간을 현재 시각으로 리셋한다.

### POST /reset

로스트 종료/리셋 신호다. 배치 계산 상태를 초기화한다. 실제 장비 연결은 유지하고, 가상 머신만 재연결해 예열 상태로 되돌린다.

Request body: 없음

Response:

```json
{ "ok": true }
```

Behavior:

- `manager.reset_roast()`를 호출한다.

### POST /settings

프론트엔드 설정 변경을 사이드카 런타임에 반영한다.

Request body:

```ts
{
  ror_window_sec?: number;
  bt_display_ema_alpha?: number; // 0.08–1; runtime default 1 (raw sample)
  et_display_ema_alpha?: number; // 0.08–1; runtime default 1 (raw sample)
  ror_ema_alpha?: number; // 0.08–1; BT RoR EMA. Runtime default 1 (sensor samples inside the span)
  et_ror_ema_alpha?: number; // 0.08–1; ET RoR EMA. Runtime default 1
}
```

BT and ET display EMA changes take effect on the next fresh sample without resetting accumulated state. RoR and ET RoR EMA are independent of the display settings and of each other. The least-squares span stays `ror_window_sec`. The sample's `processing` metadata records the actual display and RoR coefficients.

Response:

```json
{ "ok": true }
```

Error response: `{ "error": "invalid JSON" }` (status 400)

Notes:

- 지원 키는 `ror_window_sec`, `bt_display_ema_alpha`, `et_display_ema_alpha`, `ror_ema_alpha`, `et_ror_ema_alpha`다. 알 수 없는 키는 무시된다.
- 숫자로 변환 불가한 값은 조용히 무시된다.

### POST /control

장비 제어값을 adapter로 전달한다.

Request body:

```ts
{
  heater?: number;
  fan?: number;
  drum?: number;
}
```

Example:

```json
{
    "heater": 70,
    "fan": 35,
    "drum": 50
}
```

Response:

```json
{ "ok": true }
```

Error response:

```json
{ "error": "invalid JSON" }
```

Status: `400`

Notes:

- 상태 코드: `400` 형식 오류(JSON이 객체가 아님, 비수치, NaN/Inf), `409` 미연결·쓰기 미지원.
  값이 없는 빈 요청 `{}`만 연결 여부와 무관하게 `200` no-op이다.
- 응답의 `applied`는 클램프 이후의 논리값이다 — PLC 인코딩 값과 구분한다.
- 클래식 Giesen DB2 기본 화력 맵은 `verify_readback=true`로 전송 뒤 같은 설정 셀을
  새로 읽고 인코딩 바이트가 일치해야 `applied`를 반환한다. 불일치·읽기 실패는 `502`이며
  마지막 성공 명령을 갱신하지 않는다. 한 API 요청 안에서는 자동 재전송하지 않는다. raw 1은 논리 0 설정 확인이고
  raw 0(AUTO)은 성공이 아니다. 검증은 쓰기와 같은 I/O 잠금·연결 세대에서 수행한다.
  이 응답은 실측 화력이나 소화 확인이 아니며 다른 장비·커스텀 맵에는 검증을 일괄 적용하지 않는다.
- Replay 및 재시도 가능한 수동 제어는 단일 role의 같은 값과 `retry_epoch`(최초 명령의 연결 세대, 0 이상의 정수)를 보낸다.
  해당 연결·role의 마지막 요청과 같아야 하며 role별 최대 2회 추가 요청만 허용한다.
  Giesen 검증 맵은 새 설정값이 이미 일치하면 쓰지 않고 성공 응답한다. 불일치일 때만 1회 재전송하고
  확인한다. 읽기 실패는 `502`, 연결·제어권 교체·횟수 초과는 `409`, 잘못된 `retry_epoch`는 `400`이다.
  동일 role의 새 명령이 I/O 대기·재확인 중에 끼어들면 이전 S7 재시도는 쓰지 않는다.
  확인 미지원 어댑터의 기존 Replay 화력은 동일한 논리 명령을 다시 쓰며 응답 의미는 기존 전송 계약을 따른다.
  fan은 `verify_readback`과 어댑터의 확인 기능이 있어야 재시도할 수 있다. drum 재시도 요청은 허용하지 않는다.
- 수동 화력·팬 슬라이더는 `/status.control.limits.<role>.verify_readback=true`와 연결 세대가 있을 때만
  실패 후 500ms 간격으로 최초 포함 최대 3회 확인/전달을 시도한다. 혼합 요청 실패 시 role별로 직렬 재시도한다.
  새 드래그 입력은 커밋 전이라도 해당 role의 이전 재시도를 취소한다. 연결 세대 변경·재연결·해제는 모든 role을 취소하고,
  Replay 시작·배출은 화력 재시도를 취소한다. 늦은 응답은 변경된 지시값에 적용하지 않는다.
  이미 전송한 요청은 회수할 수 없으므로 같은 전송 큐에서 완료를 기다린 뒤 새 확정값을 보낸다.
  수동 명령은 기기가 클램프한 성공 응답을 수락하며, 재시도가 사용자 명령 기록을 중복 생성하지 않는다.
- 클래식 Giesen DB2.14 계열(Standard W6A/W6E/W15A, W1, Sample, W15E,
  W30A/PRO, W45A/W60A, W140A v1/v2, WxA/+)은 논리 화력 0~100%를 사용하며,
  S7 쓰기 경계에서 `value_offset=1`을 더해 DB2.14에 1~101을 전송한다.
  0%는 raw 1이고 raw 0(AUTO)은 보내지 않는다. `applied`/`heater_set`은 논리 0%를 유지한다.
  `value_offset`은 byte 주소 `offset`과 별개이며, 생략 시 0이다. 실측 피드백에는 적용하지 않는다.
  WxA coarse는 논리 0~10 step을 raw 1~11로 전송한다. W6A PRO(DB1001.42)는 오프셋 없이 0~100을 쓴다.
  저장된 heater 맵이 해당 모델의 구형 기본 맵 또는 읽기 검증 추가 전 기본 맵과 정확히 일치할 때 새 기본 맵으로 업그레이드한다.
  커스텀 주소·스케일·오프셋은 보존한다. 논리 0 입력·저장·Replay는 AUTO를 요청하지 않으며,
  raw 1에서 실제 버너/히터가 정지하는지는 모델별 실기 검증이 필요하다.
- 변경 안내 (#679): 기존 프로파일을 W45A/W60A 외 클래식 DB2 모델에서 Replay하면,
  1~100% 명령은 이전보다 1%p 높은 설정값으로 전달된다(누락된 +1 보정 복구).
  WxA coarse는 1~10 step 명령이 한 단계 높아진다. 커스텀 맵과 이미 보정된 W45A/W60A는 제외한다.
- 성공한 쓰기의 `applied`는 role별로 기억돼 `GET /temperatures`의 `heater_set`으로 나간다(해제 시 초기화).
- **쓰기는 `write_map`이 있는 로스터에서만 일어난다.** `write_map`은 레지스트리
  `default_params` 안에 있고, 읽기용 `channels`와 별도로 정의한다. Giesen 화력은
  피드백 DB2.48(읽기 전용)과 duty 세트포인트 DB2.14(쓰기 대상)가 다르다.
  W1A/W1E, W6A/W6E/W15A 및 클래식 W45A/W60A 드럼은 DB2.18을 읽고 쓴다.
- `write_map`에 없는 role 요청은 `400`, 쓰기 맵이 없는 로스터는 `409`를 반환한다.
  현재 쓰기 맵이 있는 것은 Giesen S7 계열(db2 계열 `DB2.14`, W6A PRO `DB1001.42`)의
  `heater`, `giesen_w1`·`giesen_standard`·클래식 `giesen_w45a_w60a`의 `fan`/`drum`, 가상 머신이다.
  W1A/W1E는 배기압 80~150 Pa, 드럼 35~60 Hz이고 W45A/W60A는 100~170 Pa, 40~55 Hz다.
  `giesen_standard`(W6A/W6E/W15A)는 80~150 Pa, 드럼은 W6A/W6E 36~51 Hz와 W15A 34~49 Hz의 겹치는 범위 36~49 Hz다.
  배기압 명령은 DB2.16 INT, 드럼 명령은 DB2.18 INT이며 두 명령 모두 값 오프셋은 0이다.
  배기압은 `verify_readback=true`로 DB2.16 설정값을 확인한다. DB2.52 실제 압력이 따라오는 속도는 재시도 기준이 아니다.
  드럼은 Artisan 방식대로 DB2.18에 한 번 쓰며 추가 readback 검증·자동 재시도를 적용하지 않는다.
  읽기 값이 목표값에 도달하는 시간은 실패 기준이 아니다. 쓰기 실패는 기존 오류 경로로 알린다.
  드럼의 `applied`는 전달한 명령값이며 실제 회전수 도달을 뜻하지 않는다. 별도 실측 회전수 채널은 확인되지 않았다.
  `/status.control.limits`가 이 범위와 단위를 제공한다. 범위는 Artisan의 Sliders 기준이며
  Quantifiers 상한이나 PRO 모델의 범위와 구분한다.
  세 프리셋의 기본 `fan` 읽기는 DB2.52의 실제 압력(Pa)이고 `drum` 단위는 Hz다.
  팬 모터 출력 DB2.54(%)는 `extra_readings` 배열의 `id=fan_output` 항목으로 별도 제공한다.
  추가 읽기는 배기압 설정 DB2.16(`airflow_setpoint`, Pa), 온도 설정 DB2.10
  (`temperature_setpoint`, °C), 기기 화력 설정 DB2.14(`heater_setpoint`, raw−1 %)이다.
  raw 0의 화력 설정은 −1(AUTO)이며 화력 피드백이나 앱의 마지막 성공 명령 `heater_set`과 다르다.
  추가 채널은 기존 optional read 예산을 사용하므로 실패·시간 초과 시 해당 값은 null이다.
  프리셋 채널에 `record_only: true`가 있으면 `extra_readings` 항목에도 같은 값이 붙는다. 기록에는 남고
  로스팅 화면의 읽기 값 줄에는 나오지 않는다. Giesen 프리셋의 설정값 3개(풍압·공기 온도·가스)가 그렇다.
  저장된 기본 읽기/쓰기 맵은 정확히 일치하는 경우에만 갱신하며 커스텀 맵은 보존한다.
  커스텀 팬 읽기의 단위가 %이거나 없으면 Pa 조절기의 피드백으로 사용하지 않는다.
  `fan_db`/`fan_offset`으로 읽기 주소를 변경하면 최종 주소와 디코딩에 맞춰 단위를 확인한다.
  DB2.54 기본 INT 읽기는 %로 표시하며, 알 수 없는 주소·스케일에는 Pa를 상속하지 않는다.
  주소 변경이 없는 커스텀 채널의 명시 단위와 보정값은 보존한다.
  다른 Giesen 키의 쓰기 맵은 heater만 유지한다. 팬·드럼 Replay는 지원하지 않는다.
  `giesen_standard`만 DB2.10 공기 온도 SP 쓰기가 있다(아래 Giesen W6A 절). 장비 ON/OFF 및 AUTO 인계는 포함하지 않는다.
  근거: [Artisan 16455e39e1f6의 W1A/W1E/W45A/W60A 설정] (W6A/W6E/W15A는 Artisan master의 같은 폴더)(https://github.com/artisan-roaster-scope/artisan/tree/16455e39e1f6964f5578391afd8ff0cab830b2f1/src/includes/Machines/Giesen).
  주소·단위·허용 범위와 PLC 전송은 모의 장비로 검증하며 실제 로스터 동작 검증은 별도다.
- Probat `probat_gug_control_s7`는 heater(DB200.80, 0–100%), fan(DB200.64, 25–100%),
  drum(DB200.72, 25–60 RPM)을 지원한다. `probat_gug_s7`는 읽기 전용이다.
  `probat_ws`는 `burner`/`exhaustFan`/`drum` 노드를 0–100%로 쓰고, `probat_sample_ws`는
  `burner`만 지원한다. WebSocket 쓰기 맵은 유효한 `node`가 있어야 하며 범위만 있으면 쓰기 미지원이다.
  `setControlParams` 성공은 소켓 전송 완료를 뜻하며, 기기의 수락 응답이나 실제 동작을 확인하지 않는다.
- 어댑터 쓰기 순서: `min`/`max` 클램프 → `div` 역스케일(읽기의 ÷10/÷100 반대) → `value_offset` 추가 →
  INT16 반올림·범위 검사 → `db_write`. 유한하지 않은 값(NaN/Inf)과 INT16 초과는
  `ValueError`로 거부한다.
- S7은 읽기와 쓰기가 같은 snap7 클라이언트를 쓰므로 어댑터 내부 스레드 락으로 직렬화한다.
- Kaleido/Phidget adapter는 제어 쓰기를 지원하지 않는다. Modbus는 `write_map`이 있으면 쓴다. Virtual은
  명령값을 저장해 이후 판독에 반영한다(실기 없이 제어 UI를 확인하는 용도).

### Coffee-Tech Ghibli 15 · POST /temperature-setpoint

`coffeetech_ghibli_usb`와 `coffeetech_ghibli_touch`를 구분한다. 아래 주소는 0부터 시작하는 Modbus 주소다.
읽기 맵·연결값·제어 범위는 Artisan commit `4f08875d09dde81484f97156d2c57d6dd274047e`의
[Ghibli_USB.aset](https://github.com/artisan-roaster-scope/artisan/blob/4f08875d09dde81484f97156d2c57d6dd274047e/src/includes/Machines/Coffee-Tech/Ghibli_USB.aset)와
[Ghibli_Touch.aset](https://github.com/artisan-roaster-scope/artisan/blob/4f08875d09dde81484f97156d2c57d6dd274047e/src/includes/Machines/Coffee-Tech/Ghibli_Touch.aset) 기준이다.

| 항목 | USB | Touch |
| --- | --- | --- |
| 연결 기본값 | RTU, 포트 직접 선택, 9600/8/N/1, 2초 | TCP, `192.168.1.27:502`, 1초 |
| 읽기 형식 | 아래 FC/device 구분, INT16 | 모두 FC3/device 1, FLOAT32 상위 워드 먼저 |
| BT / ET | FC4/device 11·12/register 0, 각각 ÷10 °C | register 3 / 1, °C |
| 드럼 온도 제한 SV | FC3/device 12/register 4, ÷10 °C | register 13, °C |
| 화력 피드백 | 없음 | register 15, % |
| 에어 / 드럼 피드백 | FC3/register 8451, device 2 / 1, ÷100, 단위 미확인 | register 11 / 9, Hz |
| 화력 / 에어 / 드럼 쓰기 | 없음 | FC16/device 1, FLOAT32 상위 워드 먼저: register 7 (0–100%) / 11 (30–70 Hz) / 9 (30–70 Hz) |
| SV 쓰기 | FC6/device 12/register 5, °C ×10 | preset에 없음 |

Touch의 Hz/% 단위는 제조사 [Ghibli R15 조작 설명서](https://www.coffee-tek.com/wp-content/uploads/2023/12/operation-software-v44.pdf)의 로스팅 화면과 대조했다.
[Artisan Coffee-Tech 문서](https://artisan-scope.org/machines/coffeetech/)에 따라 Touch 제어에는 최신 기기 펌웨어와 같은 `192.168.1.x` 서브넷이 필요하다. USB에는 RS485 시리얼 드라이버가 필요하다.
일부 Ghibli는 ET에 드럼 온도를 보고한다. USB의 별도 DT 입력은 device 0으로 비활성화되어 있어 추가하지 않는다.

USB SV는 Gas가 아닌 **드럼 온도 제한**이다. 빈 입력란에 값을 입력하고 적용을 눌러야 전송한다. 연결·초기화·Replay·Drop은 이 값을 쓰지 않는다.
0–480 °C는 Artisan의 SV 슬라이더 범위이며 제조사가 인증한 안전 한계가 아니다. preset의 저장값 390은 적용하지 않는다.

- `/status.control.temperature_setpoint`: USB에만 `{min:0,max:480,unit:"C"}`를 제공한다. 일반 `limits.heater`는 없다.
- `POST /temperature-setpoint`: `{ "sv": 210.5, "connection_epoch": 7 }` → `{ "ok": true, "sv": 210.5 }`. SV는 소수 첫째 자리로 반올림한다.
- 형식·범위 오류 400, 미지원·미연결·연결 세대 불일치 409, 기기 전송 실패 502. 주소·배율·범위는 신뢰된 레지스트리에서만 가져오며 저장된 연결값으로 덮어쓸 수 없다. 앱 자동 재시도나 인터넷 오프라인 대기는 없다. 응답은 프로토콜 확인이며 물리 동작 확인은 아니다.

Artisan 설정 가져오기의 추가 채널·FLOAT 제한은 유지한다. 이 연결은 기기 목록의 Ghibli preset으로 선택한다. 실기기·펌웨어 검증은 미실시다.

### Giesen W6A / W6E / W15A · POST /temperature-setpoint

`giesen_standard`의 공기 온도 설정(SET AIR TEMP)이다. Artisan `Giesen/W6A.aset`·`W6E.aset`·`W15A.aset`의
슬라이더 `setDBint(2,10,{})`와 같다: S7 DB2.10 INT, 배율·오프셋 없음, 0–250 °C.

- `/status.control.temperature_setpoint`: `{min:0,max:250,unit:"C",label:"Air temperature setpoint"}`. `label`이 있으면 앱은 그 이름을 쓴다.
- 요청·응답·오류 코드는 Ghibli와 같다. DB2.10에 한 번 쓰며 readback 확인·자동 재시도는 없다. 원격 허용 비트가 있는 프리셋이면 화력과 같은 제어 세션을 연다.
- 화력·Replay·Drop은 이 값을 쓰지 않는다. DB2.10은 Artisan의 PID SV 레지스터이기도 하다. 수동 화력(DB2.14 raw ≥ 1) 중 기기가 이 값을 어떻게 쓰는지는 실기 미확인이다.
- 같은 셀의 읽기는 `extra_readings`의 `temperature_setpoint`다. W1·W30A·W45A/W60A 등 다른 Giesen 키에는 쓰기가 없다.

### 앱 강제 종료 시 화력

Tauri 앱이 SIGKILL 등으로 죽으면 `parent_watchdog`(`main.py`)이 감지해
`manager.disconnect()` 후 sidecar를 종료한다. 이 경로는 어댑터 연결을 끊을 뿐
**heater 0을 쓰지 않는다**. 머신에는 마지막으로 써진 화력이 그대로 남아 계속 가열하므로
사용자가 머신 패널에서 직접 화력을 내려야 한다.

### GET /serial-ports

OS에서 감지된 serial port 목록을 반환한다.

Request body: 없음

Response: `SerialPort[]`

Example response:

```json
[
    {
        "device": "/dev/cu.usbserial-XXXX",
        "description": "USB Serial"
    }
]
```

Notes:

- `pyserial`의 `serial.tools.list_ports.comports()`를 사용한다.
- `hwid`와 `description`이 모두 비어 있거나 `n/a`인 포트는 제외한다. 이 로직은 Bluetooth 가상 포트 필터링 목적이다.
- `pyserial` import에 실패하면 빈 배열을 반환한다.

### GET /scan-network

로컬 IPv4 `/24` 서브넷에서 프로토콜 기본 포트가 열린 호스트를 TCP connect로 열거한다 (handshake 없음).

Query:

| Param | Values |
| ----- | ------ |
| `protocol` | `s7` (102), `modbus_tcp` (502), `kaleido` (80), `probat_ws` (80) |

Response: `NetworkHost[]` — `[{ "host": "192.168.1.10" }, ...]`

Status:

- `400` — missing/unknown `protocol`
- Soft OS/scan failure → `200 []` (serial-ports와 동일)

Notes:

- 구현: `scanner.py` (`asyncio.open_connection`, semaphore ~100, timeout 0.5s)
- Windows 방화벽이 첫 스캔 시 프롬프트를 띄울 수 있음 → 거부 시 빈 목록
- Phase 1: 오픈 포트만 표시 (로스터 식별 없음)

## Debug & Lifecycle

### GET /debug/trace

프로토콜 트레이스 버퍼를 덤프한다.

Response:

```ts
{
  enabled: boolean;
  count: number;
  entries: TraceEntry[];
}
```

### POST /debug/trace

트레이스 on/off 및 버퍼 클리어.

Request body:

```ts
{
  enabled?: boolean;
  clear?: boolean;
}
```

Response: `{ "enabled": boolean }` · invalid JSON은 status 400.

### GET /debug/probe

단발 원시 읽기 + 그 동안의 트레이스를 반환한다 (Artisan A/B 비교용).

Behavior:

- probe 동안 트레이스를 일시 활성화하고, 완료 후 이전 활성화 상태로 복원한다 (best-effort — 동시 `POST /debug/trace`가 있으면 그 값이 우선).
- Response는 `manager.probe()` 결과에 `trace` 배열(probe 구간 트레이스)을 덧붙인 형태다.

### POST /shutdown

Graceful shutdown. Tauri Exit 핸들러에서 호출한다.

Response: `ok` (text) 반환 후 ~50ms 뒤 `os._exit(0)`.

## OPTIONS

모든 path에 대해 `OPTIONS /{path}`를 받는다.

Response:

- Empty response
- CORS header 포함

Headers:

```http
Access-Control-Allow-Origin: <allowlist origin echo>
Access-Control-Allow-Private-Network: true
Access-Control-Allow-Methods: GET, POST, OPTIONS
Access-Control-Allow-Headers: Content-Type, X-Sidecar-Token
```

`Access-Control-Allow-Origin`은 요청 Origin이 allowlist(`tauri://localhost`, `http://tauri.localhost`, `http://localhost:1420`)에 있을 때만 반환된다.

## Frontend Usage

프론트엔드 wrapper는 `src/shared/lib/sidecar.ts`에 있다.

```ts
const BASE = 'http://127.0.0.1:9999';
```

요청 타임아웃: 기본 5s, `connect`/`disconnect`는 25s. 사이드카 내부 핸드셰이크(Kaleido 15s, Phidget 1046은 탐색 1s + BT/ET 각각 attach 5s·최초 변환 5s)와 취소 후 정리가 끝나기 전에 UI가 실패로 단정하지 않도록 한 것이다.

현재 wrapper:

| Function                              | Endpoint            |
| ------------------------------------- | ------------------- |
| `sidecar.getRoasters()`               | `GET /roasters`     |
| `sidecar.getStatus()`                 | `GET /status`       |
| `sidecar.connect(roasterKey, params)` | `POST /connect`     |
| `sidecar.disconnect()`                | `POST /disconnect`  |
| `sidecar.getTemperatures()`           | `GET /temperatures` |
| `sidecar.updateSettings(settings)`    | `POST /settings`    |
| `sidecar.enterStandby()`              | `POST /standby`     |
| `sidecar.startRoast()`                | `POST /start`       |
| `sidecar.resetRoast()`                | `POST /reset`       |
| `sidecar.getSerialPorts()`            | `GET /serial-ports` |
| `sidecar.scanNetwork(protocol)`       | `GET /scan-network` |

`POST /control`, `/shutdown`, `/debug/*`는 wrapper에 없다 — control은 현재 프론트에서 미사용, shutdown은 Tauri Rust 셸이 직접 호출, debug는 수동 진단용.

## Implementation Notes

- API handler 파일: `src-tauri/sidecar/main.py`
- 연결 상태 관리자: `src-tauri/sidecar/manager.py`
- 로스터별 주소맵: `src-tauri/sidecar/roaster_registry.py`
- Adapter factory: `src-tauri/sidecar/adapters/__init__.py`
- 공통 reading shape: `src-tauri/sidecar/adapters/base.py`
- 프론트 타입: `src/shared/types/machine.ts`
- 프론트 API wrapper: `src/shared/lib/sidecar.ts`

## Packaging & Deployment

프로덕션 배포 시 Python 런타임 없이 동작하도록 PyInstaller로 단일 바이너리를 빌드한다.

```bash
npm run build:sidecar   # → src-tauri/binaries/sidecar-aarch64-apple-darwin
npm run tauri build     # Tauri가 위 바이너리를 앱 번들에 포함
```

빌드 관련 파일:

| 파일 | 역할 |
| ---- | ---- |
| `src-tauri/sidecar/sidecar.spec` | PyInstaller spec — `main.py` 기준, arm64 타겟, 의존성 전체 포함 |
| `scripts/build-sidecar.sh` | `pyinstaller sidecar.spec` 실행 후 rustc target triple 이름으로 `src-tauri/binaries/`에 복사 |
| `src-tauri/src/lib.rs` | Tauri 앱 시작 시 `tauri_plugin_shell`로 sidecar 프로세스 spawn, stdout/stderr drain. spawn 실패는 비치명 — 앱은 정상 기동하고 워치독이 백오프 재시도하며, 모두 실패하면 `sidecar-dead` 이벤트를 emit한다 |

Rust Sentry는 `apply_defaults`로 전송 기능을 활성화한다. 사이드카 최초 실행 실패와 재시도 소진은 `runtime=tauri` 오류로 보고한다. 재시도 중 종료 코드(10진수·16진수), 시그널, 생존 시간, 이전 실패 횟수는 같은 Hub의 breadcrumb에 모아 최종 오류에 첨부한다. 프로세스 감시 오류와 종료 상태 없이 이벤트 스트림이 닫힌 경우도 구분해서 기록한다.

바이너리(`src-tauri/binaries/sidecar-*`)는 `.gitignore`에 등록되어 있으므로 배포 전 반드시 `npm run build:sidecar`를 먼저 실행해야 한다.

## Known Behavior To Preserve

- Tauri IPC가 아니라 localhost HTTP API를 사용한다.
- preset 내부 BT/ET 주소맵은 공개하지 않는다. 사용자 정의 연결과 설정 import는 명시적인 주소를 프론트에서 검증·전달한다.
- 기기별 BT/ET 주소 분기는 `roaster_registry.py`의 `channels`, `modbus_registers`, `channel_nodes`, 또는 Phidget channel 설정으로 처리한다.
- `/roasters`는 내부 주소맵을 숨기고 폼 입력에 필요한 연결 파라미터만 반환한다.
- 연결 실패는 HTTP error로 던지지 않고 `SidecarStatus.error`에 담기는 경우가 있다.

### TSV measurement archive

The first line stays the column header. Columns 9–13 are `et_raw`, `bt_raw`, `ror_et`, `sensor_timestamp`, and `sensor_clock`. Missing columns in older recordings read as null. `sensor_timestamp` is the adapter sample time (the BT event arrival time for a 1046 BT channel) from Python `time.monotonic()`, in seconds, not UTC or Charge-relative time. Preserve its full precision. `sensor_clock` identifies the sidecar instance and connection epoch; do not compare sample times or carry filter state across different epochs. A synthetic Charge point has no sensor timestamp or clock.

`# processing\t{JSON}` lines describe the calculation settings for following samples. They are written at the first archived sample with known settings and whenever settings change, and retained during Drop clipping and BBP saving. `# processing\tnull` clears the context when a sidecar supplies no settings. The archive reader validates these records and skips malformed metadata without discarding temperature samples. External TSV readers must skip comment lines.

The metadata records the actual sidecar RoR window, BT RoR EMA, ET RoR EMA, display EMA alphas, warmup read count, units, timestamp clock, and algorithm version. Older archives omit `et_ror_ema_alpha`; those curves used `ror_ema_alpha` for both rates. Bump `MEASUREMENT_ALGORITHM_VERSION` when changing the sidecar measurement algorithm. Recorded samples are the frontend polling subset; this metadata does not promise exact recomputation of every sidecar read. ET/RoR visibility settings affect only the live chart and tooltip; collection and archive writing continue.


## Registry-only connection parameters

These live in `roaster_registry.py`, are not returned by `GET /roasters`, and have no TypeScript mirror. None of them is verified on a real machine.

- `control_session` (S7): `{db, offset, bit, value, release?, active_bit?}`. The adapter writes the bit before the first control value and again on every read after that. A connection that only reads never writes it. With `active_bit`, a value is sent only after that bit turns on (up to `S7_CONTROL_SESSION_WAIT_S`); otherwise the command returns 409. With `release`, disconnect writes that value. Other bits of the byte are kept. Used by `probat_gug_control_s7` (DB200.116.0, active bit 1) and `giesen_w6a_pro` (DB1003.0.0 watchdog).
- `requires_bit` (Modbus write spec): the register bit that must hold before the write. `imf_rm_auto` / `imf_rm_control` refuse the temperature setpoint (409) while register 51 bit 8 says manual.
- `temperature_unit_bit` (Modbus): read once at connect. When set, Celsius channels and Celsius setpoints are converted. An unreadable bit keeps Celsius. Shapes: `{register, unit_id, bit}` reads bit `bit` of a holding register (func 3, the default); `{func: 2, register, unit_id}` reads one discrete input. `fahrenheit_when` (0 or 1, default 1) is the bit value that means °F; Primo uses `{func: 2, register: 2065, unit_id: 1, fahrenheit_when: 0}` (1 = °C). A malformed spec fails the adapter construction.
- Modbus scaling, one pair for both directions: `raw = value × multiplier + raw_offset`. (The write-spec fields below live in `write_map`, which `GET /roasters` does return in `default_params`; a client that rebuilds write specs must keep `raw_offset`, `int32` and `fc16_single`.)
  - Write spec (`single` or `int32`): the user value is clamped to `min`/`max` first, then converted and rounded with Python `round()` (Artisan's slider `factor·x + offset`). A result outside UINT16 (`single`) or INT32 (`int32`) raises `ValueError`; nothing is wrapped. `multiplier` must be finite and nonzero (negative allowed); `raw_offset` finite. `float` specs take no `raw_offset` and keep ignoring `multiplier`. A spec that breaks these rules is not a write address, so the role is not writable.
  - Read channel (`modbus_registers.<role>`): `value = (raw − raw_offset) / multiplier`, where raw is the decoded number after `div`. °F conversion and `compensation` come after. Invalid values fail the adapter construction.
  - S7 read channels (`channels[]`) take the same `multiplier` and `raw_offset` with the same order. S7 writes do not.
  - `control()` converts and range-checks every requested role before the first write.
- `bt_calibration` / `et_calibration` (connect params, S7 and Modbus presets): an imported sensor correction merged onto the preset's own BT or ET channel after address overrides. Only `multiplier`, `raw_offset`, `compensation` and `preserve_precision` are accepted; any other key fails the connect, so a client cannot change an address or a write through it.
- `int32` (Modbus): a read channel (func 3/4) takes two registers as a 32-bit integer, INT32 with `signed`, otherwise UINT32, with the same `word_order`/`byte_order` rule as float; block planning counts two registers. A write spec with `int32: true` (instead of `single`/`float`, register ≤ 65534) is Artisan `writeLong`: FC16, two registers, signed INT32.
- `fc16_single` (Modbus write spec, only with `single: true`): the value goes out as FC16 Write Multiple Registers with one register (Artisan `writem`) instead of FC6.
- Modbus `unit_id` 255 is accepted on TCP/UDP read channels and the unit bit; serial modes keep 0–247. Generic func 2 read channels report 0 or 1 and are never read in blocks.
- Phidget `device_type: "1051"`: legacy USB 1× thermocouple board. Only channel 0 (the TC input); channel 1 is the board's ambient chip and is not offered. No VINT hub port. A 1051 preset sends `channel_et: null` (`hive_data_dome`). The Add Machine form offers it as a single-input model.
- Phidget `analog_channels` (read only, no UI yet): a list of optional analog inputs opened beside BT/ET. Each item has `kind` and exactly one of `role` (`heater`/`fan`/`drum`, filling that feedback field) or `id` (+ optional `label`, an extra reading). Optional `serial_number`, `hub_port` (0–5; the port's one input is channel 0), `channel` (0–7 on an InterfaceKit).
  - `current_4_20`: Phidget 1132, % of `min_current`–`max_current` (default 4–20 mA), not clamped.
  - `pressure_pa` / `pressure_percent`: `sensor` 1136, 1137 or 1138 (required). Pa, or % of `min_pressure`–`max_pressure` (default 0–2000 Pa).
  - `diedrich_gas`: `gas_pressure` WC6, WC7, WC11 or VOLTAGE_DIVIDER (required, no default, as in Cropster). Default input 0.
  - `diedrich_air`: two switch inputs, `air100_channel` (default 1) and `air0_channel` (default 3): 100, 50 or 0 %. No hub port.
  - `/status` `read_units` publishes each `role` entry: `Pa` for `pressure_pa`, otherwise `%`. A malformed list fails the adapter construction.
- `probat_ws` `ws_path`: URL path after `host:port` (Artisan `path`). Default `"WebSocket"`; `""` connects to `ws://host:port/` (`prisma_plc`). No whitespace.
- `probat_ws` `channel_scales`: `{role: factor}` applied to a `channel_nodes` value as it is read, e.g. `{"BT": 0.1, "ET": 0.1}` for a PLC that sends tenths (Prisma PLC, Artisan `x/10`). Writes are not scaled.
- `phidget_modbus` protocol: Phidget BT/ET plus Modbus RTU feedback on one machine (Mill City Roasters Phidget presets). Read only: never in `WRITABLE_PROTOCOLS`, so `/control` returns 409 even with a forged `write_map`. Connect params are flat: the Phidget fields (`device_type`, `channel_bt`, `channel_et`, `serial_number`, …), the Modbus serial fields (`comport`, `baudrate`, `bytesize`, `parity`, `stopbits`, mode `rtu`) and `modbus_registers` from the registry. The Add Machine form shows only `serial_number` and the serial fields; it never sends a Modbus map, because a client `modbus_registers` replaces the registry map wholesale.
  - `modbus_registers` may not hold BT. ET comes from either the Phidget (`channel_et`) or Modbus (`ET`, with `channel_et: null`), not both.
  - Optional third probe: `channel_it` (+ `it_label`, `it_thermocouple_type`, `it_serial_number`) adds an extra reading `IT`.
  - A Modbus failure keeps BT/ET: its channels go blank, one warning is logged, and Modbus reconnects in the background. A Phidget failure fails the read.
- `superseded_bt` (S7): the previous default BT cell. A saved machine that still holds exactly this cell gets the current default; an edited address is kept.

## POST /door-probe — W45A/W60A and W30A PRO actuator commands

The application's shared `sidecar.doorProbe` entry point permits `fill_open` only while the live roast store is connected, not reconnecting, and in preheat or Charge wait (`preheating` / `standby`, including BBP after Drop). The hopper Open button uses the same admission predicate; `fill_close` remains available during roasting, subject to the normal connection, read-only and in-flight command gates. Manual and automatic opening callers are checked again after authentication resolves, immediately before HTTP dispatch. This is an application guard: raw authenticated HTTP requests bypass it, and a command already dispatched to the sidecar/PLC cannot be revoked by a subsequent Charge.

Requires a connected S7 machine (or simulator) whose preset sets `door_control` in `roaster_registry.py`; the app shows its buttons from the same field. `doors` is `giesen_w45a_w60a` and `giesen_w30a_pro`. `cooling_bits` is the classic keys `giesen_w1`, `giesen_standard`, `giesen_w15a`, `giesen_w15e` and `giesen_w30a` (Artisan W1A/W1E, W6A/W6E/W15A, W15E, W30A), which have no door commands in Artisan: they accept only the four cooling and stirrer actions and refuse doors and `read`. W30A PRO uses the same command sequences; its door movement and the `DB2.82.6` discharge bit are not verified on a real machine. Body: `{ "action": "fill_open" }`.

The door card's automatic discharge uses `{ "action": "discharge_open", "connection_epoch": 7 }`, with the current nonnegative integer from `/status`. Automatic `fill_open` and its delayed `fill_close` also accept this field; other actions reject it. A mismatched epoch returns 409. Untagged manual commands retain their existing contract. The sidecar checks connection and request liveness again under the S7 I/O lock immediately before writing; cancellation prevents a queued write but cannot undo a command already sent. The frontend requires a stable live Charge session, at least 180 seconds of roast time, confirmed actual TP, valid current BT at or above the card's target, and latches the attempt before dispatch. It never automatically retries a discharge command, even after failed or uncertain delivery, reconnect, view remount or Drop undo. An acknowledged response marks Drop in the frontend at the issuing sample's roast time and raw BT, including the existing heat-off policy. A failed, timed-out, or aborted attempt does not mark Drop. The action does not confirm physical door movement.

Sidecar interlock. The sidecar keeps, per machine, the sidecar-monotonic time of the last `fill_open` and `discharge_open` that may have reached it, from any caller. Automation marks its opens with `"automatic": true` beside `connection_epoch` (only `true`, only on `fill_open` / `discharge_open`, only with an epoch; anything else is 400). An automatic `fill_open` within 60 seconds of the last `discharge_open`, or an automatic `discharge_open` within 180 seconds of the last `fill_open`, returns 409 `{ "error": "..." }` before any hardware I/O. The rule is checked after the existing connection and machine checks, and again under the S7 I/O lock before the command register is read. Under that same lock, immediately before the write, it is checked a last time and the open is stamped. Nothing is checked against the rule after the write: an open that reached the write is never refused by this rule, and a connection or request change after it returns the usual stale 409. So a stamp exists exactly when the command may have reached the PLC. A failure before the write (lock timeout, read failure, refusal) starts no floor; a failure at or after the write (502 or stale 409) keeps it. Stamps survive disconnect, auto-reconnect and a new connection epoch on the same machine. `/connect` to a different roaster or host clears them, as does the simulator `/reset`; a real machine's `/reset` keeps them. Commands without the `automatic` flag are never blocked by this rule: the manual hopper Open button sends an epoch but no flag, and manual discharge sends neither. The 60 s and 180 s floors are duplicated from the frontend (`TURNAROUND_FLOOR_MS`, `DISCHARGE_FLOOR_SEC`) in `control_guard.py`; change both together. The simulator follows the same interlock.

The door card's automatic hopper opens only during preheat or Charge wait. Within one waiting period the frontend requires a valid BT below the card's target, then BT at or above it for one second, and at least 60 seconds since the period started; a Charge clears the period, including after Drop undo. A successful acknowledgement may mark Charge using the captured command send time and raw BT, while the same waiting period remains current. Failure, timeout, abort, reconnect or uncertain delivery neither marks Charge nor retries automatically. Saved `heater_events` may still contain retired `fill_open` / `discharge_open` rows from earlier versions; the frontend skips them, and a history Heater edit rewrites the plan without them. No schema migration.

| action | Artisan W60A / W30A PRO command sequence |
| --- | --- |
| `fill_open` / `fill_close` | `setDBint(2,30,1/2)` |
| `discharge_open` / `discharge_close` | `setDBint(2,30,5/6)` |
| `cooling_on` / `cooling_off` | `setDBint(2,30,8/10)` → `setDBbool(3,0,0,1/0)` → `setDBint(2,30,0)` |
| `stirrer_on` / `stirrer_off` | `setDBint(2,30,7/9)` → `setDBbool(2,83,1,1/0)` → `setDBint(2,30,0)` |
| `cooling_on` / `cooling_off` on the classic keys | `setDBbool(3,0,0,1/0)` only (`W30A.aset:113`). `wrote` and `command_before` are `null` |
| `stirrer_on` / `stirrer_off` on the classic keys | `setDBbool(3,0,1,1/0)` only |
| `read` | Explicit DB2.30 and DB2.82.6 diagnostic reads, no writes |

Reference: Artisan commit `5be39f640bced5e1e555d645f864daeae66ac11f`, `src/includes/Machines/Giesen/W60A.aset:113`, `W30A_PRO.aset:114` and `src/artisanlib/s7port.py:407–502`.
Each command uses `read_area(Area.DB, ...)` then `write_area(Area.DB, ...)` under one I/O lock. The lock is released between commands, allowing polling between them. Every request uses the shared 40ms start-based throttle. INT writes preserve the same two-byte buffer; BOOL writes modify one bit of the one-byte buffer. No additional preflight or readback requests run on command actions. Door actions do not reset the command to zero. MACHINE ON is not implicitly sent.

On successful delivery, `wrote` is the requested command code and `command_before` comes from the first mandatory RMW read. Cooling/stirrer `*_before` comes from that command's RMW read, not a simultaneous preflight snapshot. Unobserved `command_after`, `command_held`, `discharge_open_before/after`, and cooling/stirrer `*_after/held` are `null`; a 200 response does not confirm physical movement. The explicit `read` action returns observations. The simulator follows the same response contract.

Like Artisan, an individual I/O error does not skip subsequent command tokens in the same session. FC reports the failure as HTTP 502 after attempting the remaining tokens, including the final zero. A connection/session change or lock acquisition timeout aborts the request immediately; remaining commands are never transferred to a replacement connection. Controls are not retried or reconnected automatically by this path.

The parity scope is the eight button command sequences, not full application or wire timing. FC retains its monotonic clock, 500ms receive timeout, bounded lock wait, session fencing and its own polling schedule. These safeguards and actual hardware behavior are not claimed identical to Artisan.

## POST /door-shadow — facts for the shadow door judgment

The sidecar judges the two automatic door opens itself, beside the frontend, and writes nothing (`door_shadow.py`). The frontend still decides and sends every open through `/door-probe`. This endpoint only supplies what the frontend alone knows. It performs no machine I/O and adds no reads: the shadow sees each reading `/temperatures` already takes.

```json
{
  "connection_epoch": 7,
  "poll_interval_ms": 500,
  "fill": { "id": "<wait id>", "target_bt": 200, "enabled": true, "age_s": 12.5 },
  "discharge": { "id": "<session id>", "target_bt": 215, "enabled": true, "after_tp": false, "age_s": 30 }
}
```

All four keys are required. `fill` is the Charge wait and `discharge` the live roast; each is `null` when there is none. `enabled` is every frontend-only gate at once (switch armed on this connection, roast state, writable door). `age_s` is seconds since the wait or the Charge started at the moment of sending, so the sidecar places that start on its own clock. `target_bt` may be `null` (switch off); the hopper's bottom is still tracked. A malformed body is 400. The response is `{ "ok": true }`. Each post replaces the previous facts.

The shadow applies the door rules on the sidecar read clock alone: the hopper after the wait's first 60 seconds, a bottom below the target that two consecutive readings reached, and BT back at the target and 5°C above that bottom; the discharge after actual TP, 180 seconds since Charge and BT at or above the target. Either must hold for one second across readings no further apart than 1.5 polling intervals. A stale, failed or repeated read restarts the hold, and readings from another connection epoch than the posted one are ignored. The epoch is the sidecar's own. It does not apply the frontend's raw-BT spike filter or its receipt-clock checks.

One comparison is recorded per wait or roast, as a log line and a Sentry message (`event:door_shadow`, tags `action` and `outcome`, plus `delivery` when a frontend open arrived):

| outcome | meaning |
| --- | --- |
| `match` | The frontend's automatic open arrived within two polling intervals of the shadow decision. `delta_ms` = arrival minus the shadow's reading. |
| `apart` | Both decided, further apart than that. |
| `shadow_only` | The shadow decided and the wait or roast ended with no automatic open. `ended_after_ms` = that end minus the shadow's reading. |
| `actual_only` | An automatic open arrived and the shadow had not decided. `reason` is what held it back (`floor`, `fall`, `rise`, `tp`, `off`, `below`, `bt`, `spent`, `no_reading`, `due`, or `no_context` when no facts were posted). `due` means the one-second hold was not complete: `hold_ms` is its length, `null` when a bad reading had just restarted it. |

When the shadow decided, `target_bt` and `shadow_bt` are the ones it decided on, and `changed_after` lists what the frontend changed later (`target_bt`, `enabled`, `after_tp`, `connection_epoch`). A late `apart` with a change listed is not a disagreement about the same facts. `reason` describes the last reading the shadow judged. Stale, failed, repeated and other-epoch readings do not update it.

The arrival is counted before the door command's own checks, so a refused automatic open is still compared. `delivery` says what became of it and is absent from `shadow_only`, where no open arrived: `sent`, `refused` (nothing was written) or `uncertain` (the write started and the command then failed). A Drop undo can give one roast two records: `shadow_only` at the Drop, then `actual_only` with `spent` for the same `id`. Manual buttons are never compared. A sidecar restart loses the facts until the frontend next posts a change.
