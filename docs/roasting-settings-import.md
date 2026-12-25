# 로컬 로스팅 설정 가져오기

설정 조회는 `main` 데스크톱 창의 Tauri IPC에서 실행한다. Python sidecar의 실행 상태·HTTP token·포트 9999에 의존하지 않는다. 장비 연결·센서 수집·제어는 기존 sidecar에 남는다.

| 명령 | macOS에서 읽는 위치 | Windows에서 읽는 위치 | 반환 필드 |
| --- | --- | --- | --- |
| `read_firescope_settings` | 홈의 `Library/Application Support/Firescope/IndexedDB/file__0.indexeddb.leveldb` | `%APPDATA%\Firescope`의 같은 LevelDB | `source`, `graphTemperatureUnit`, `graph`, `indicator`, `global`, `machines` |
| `read_artisan_settings` | 홈의 `Library/Preferences/org.artisan-scope.Artisan.plist` (예전 위치는 아래 표) | 레지스트리 `HKCU\Software\artisan-scope\Artisan` (예전 위치는 아래 표) | `source`, `settings` |
| `read_cropster_settings` | 홈의 `CropsterRoastingIntelligence/default/{machine,preferences}.json` | 지원 안 함 | `source`, `machine`, `preferences` |

세 명령은 인자가 없다. 홈 경로는 Tauri path resolver로 구한다. Linux와 Windows의 Cropster는 `unsupported` / `platform` snapshot을 반환하고, 브라우저에서는 조회를 실행하지 않는다. Cropster의 사용자 지정 디렉터리·다른 instance는 지원하지 않는다.

공통 snapshot 상태는 `found`, `not-found`, `needs-app-closed`, `unsupported`, `unreadable`이다. 기존 source/version/sourceId·nullable 필드와 제품별 reason을 유지한다. 파서 내부 오류·파일 경로는 응답에 넣지 않는다. 호출 오류는 `settings-scan-timeout` 또는 `settings-scan-failed`로 제한한다.

파일 I/O와 파싱은 blocking worker에서 실행하고 호출은 대기 시간을 포함해 20초에 제한한다. 제품별 스캔은 직렬화한다. 시간 초과가 이미 실행 중인 worker를 강제로 종료하지는 않으며, worker가 끝날 때까지 해당 제품의 다음 스캔은 대기한다.

원본은 읽기 전용으로 열며 심볼릭 링크·비정규 파일·크기 제한 초과를 거부한다. 파일 identity와 재조회 결과를 대조한다. Artisan·Cropster는 파일당 4MiB, Firescope는 파일당 32MiB·총 128MiB·512개로 제한한다. Firescope는 앱 실행 여부와 POSIX DB lock을 확인하고 임시 복사본에서 CURRENT/MANIFEST·SST/WAL·CRC32C·Snappy·IndexedDB/V8을 해석한다. sequence·tombstone을 적용하고 복구가 필요한 scopes 상태는 거부한다. 일반 LevelDB writer는 사용하지 않는다.

Windows의 Qt는 목록을 문자열 목록(`REG_MULTI_SZ`)으로 저장하므로 추가 장치 번호·`ChannelTares`·S7 목록만 숫자로 되돌린다. 이름과 수식 목록은 문자열로 둔다. Artisan 추가 센서는 읽기 전용 채널로만 가져온다.

Artisan 머신은 Modbus(장치 29번)와 S7(79번)을 가져온다. 최근 버전은 기본값과 같은 항목을 저장하지 않으므로 빠진 값은 1.6.2부터 5.0.0까지 같은 기본값으로 채우고, 미리보기에 포트·주소·통신 속도를 보여 준다. 설정 버전은 묻지 않는다.

예전 버전은 다음이 다르다. 1.6.2·2.0.0·2.4.6·2.8.4·2.10.4·3.0.2·3.1.4·3.4.0·4.0.2·4.2.0·5.0.0의 기본 설정 파일로 확인했다.

| 버전 | 다른 점 | FC 처리 |
| --- | --- | --- |
| 1.6.2 이하 | 저장 위치가 `com.google.code.p.Artisan.plist`, `HKCU\Software\YourQuest\Artisan`이다 | 새 위치에 `Mode`가 없을 때만 읽는다 |
| 2.1 이하 | 기종 이름이 `RoastProperties/roastertype`이고 `IMF`·`Giesen`처럼 짧다 | `roastertype_setup`이 비었을 때 쓴다 |
| 3.1.1 이하 | `littleEndianFloats`가 레지스터 안의 바이트를 바꾼다 | float·32비트 정수만 옮기고 나머지 형식은 막는다. 3.1.2부터는 남은 값을 무시한다 |
| 3.2 이하 | Modbus 장치 번호 키가 `slave`다 | `deviceId`가 없을 때 쓴다 |

요금제로 제한된 기종은 새 머신 추가와 같은 기준으로 가져오기에서도 고를 수 없다. 사용자가 Artisan에서 이름을 바꿔도 Machine 메뉴 이름(`machinesetup`)으로 기종을 알아본다. 주소가 프리셋과 달라 `custom_s7`이 되면 `planRoasterKey`에 원래 기종을 저장해, 요금제가 바뀐 뒤에도 연결할 때 같은 제한을 적용한다. 여러 브랜드가 쓰는 메뉴 이름 `PLC`와 `PLC control`로는 판단하지 않는다.

S7은 머신 이름(`roastertype_setup`)이 Artisan 기본 설정이고 BT·ET의 area·DB·offset·형식·단위가 FC 프리셋과 같으면 그 프리셋으로 추가하며, 저장된 host·port·rack·slot만 옮긴다. 나머지 채널과 제어 주소는 비교하지 않고 프리셋 값을 쓰므로 새 머신 추가에서 같은 기종을 고른 것과 같다. 이름이나 주소가 다르면 Artisan의 주소로 `custom_s7`을 만들고, 온도 읽기만 하며 제어는 켜지 않는다. 이름과 주소만으로 구분이 안 되는 경우는 다음과 같다.

- W140A v2 파일은 이름이 v1이라 BT·ET 주소로 구분한다.
- Bühler는 두 번째 곡선이 BT 목표값이라 FC의 ET(흡기 온도)를 input 3과 비교한다.
- Kirsch+Mausser 파일은 이름과 주소가 Probat G/UG와 같아 Probat 프리셋이 된다.
- Brambati 파일에는 이름이 없어 `custom_s7`이 된다.

Modbus는 요금제 제한이 걸린 기종만 이름으로 프리셋에 연결하고, 나머지는 Artisan의 주소로 `custom_modbus`를 만든다. 제한 기종을 프리셋에 새로 추가하면 `LOCKED_PRESET_BY_ARTISAN_SETUP`과 `LOCKED_SETUP_BY_MENU_LABEL`에도 Artisan 이름을 넣는다. 숫자 형식은 Artisan이 확인하는 순서대로 float → 32비트 정수(`FloatsAsInt`) → 32비트 BCD(`bcd`) → 16비트 BCD(`BCDsAsInt`) 중 먼저 켜진 하나를 쓴다. 워드 순서는 `wordorderLittle`을 따른다.

Artisan 수식은 코드로 실행하지 않고 센서 하나의 1차식(`a × 값 + b`)만 해석한다. Artisan은 소수점 배율 → 표시 단위 변환 → 수식 순서로, 추가 곡선 → ET → BT 순서로 계산하며, `Y1`·`Y2`·`Y3…`은 ET·BT·추가 곡선, `T1…`은 영점값이다. 영점값(`ChannelTares`)은 수식이 이름으로 쓸 때만 온도에 영향을 준다. 이를 FC의 `multiplier`·`raw_offset`·`compensation`으로 바꾸고, 다른 입력을 가리키는 수식은 그 입력의 주소를 읽는다. 프리셋 머신에는 주소 대신 `bt_calibration`·`et_calibration`만 저장한다. 이름으로만 맞춘 Modbus 프리셋은 배율을 비교할 수 없어 더하기·빼기만 옮긴다.

옮길 수 없는 BT·ET 수식은 빼고 가져오며 원래 수식과 함께 온도가 다를 수 있다고 알린다. 읽을 수 없는 추가 센서는 그 센서만 빼고 이름을 보여 준다.

Artisan의 binary/XML plist 및 QSettings 형식, Cropster의 재귀적 JSON 중복 키 거부·두 파일 버전 일치 검증을 유지한다. 반환값은 기존 설정 허용 목록으로 제한한다. 계정·인증·재고·프로파일·명령·제어 상태는 가져오지 않는다.

프런트엔드는 기존 Zod 계약·ReactQuery·변환·미리보기·선택·저장·중복·quota 검사를 유지한다. 설정 저장은 장비에 연결하지 않는다.

Artisan과 Cropster는 머신을 한 대만 저장하고 `sourceId`가 고정값이라, 이미 가져온 머신인지는 기종(`roasterKey`)·연결 방식·주소(host·port 또는 COM 포트)·BT 주소가 모두 같은지로 판단한다. 하나라도 다르면 새 머신으로 가져올 수 있다. 이름·보정값·통신 속도만 바뀌면 같은 머신이다. BT 주소는 프리셋이 아닌 머신에서만 비교한다. FC에서 비교 항목을 고친 머신도 다시 가져올 수 있게 되며, 기존 머신은 바뀌지 않는다. Firescope는 머신마다 다른 ID로 판단한다.

Firescope 가져오기는 읽기 설정만 허용한다. 원본의 쓰기 함수·`write_map` 등 쓰기 설정은 native snapshot과 저장할 머신 설정에서 제외한다. 온도·화력·팬·드럼과 추가 센서의 읽기 주소, 이름, 단위, 배율, 보정값과 시리얼 ASCII를 포함한 연결 설정을 유지하며, 가져오기에서 장비 제어를 활성화하지 않는다.

Modbus integer는 signed 16-bit, BCD는 한 레지스터, float32/float32-le는 각각 big/little word order와 big byte order로 읽는다. 모든 형식에 decimalPlace 배율을 적용한다. Firescope가 온도를 변환한 다음 보정하는 순서를 유지하며, 화씨 온도·보정은 FC의 섭씨 수집 기준으로 변환한다. 추가 센서는 `extra_<원본 순번>` 읽기 채널로 수집·표시하고 로스팅/BBP TSV와 기록 CSV에 보존한다. 기존 TSV도 읽을 수 있다. 재가져오기는 없는 채널만 추가하며 기존 편집값을 덮어쓰지 않는다. 원본 센서 순서가 바뀐 경우 기존 채널은 유지된다.

Firescope 그래프 가져오기는 온도 범위·단위, 시간 범위·눈금 외에 시간·온도 보조 눈금, BT/ET RoR·화력·드럼·풍량·제어 그래프·기준 프로파일 표시와 제어 곡선 색상도 적용한다. 온도 숫자 눈금은 보조 눈금의 정수 배수여야 하며 시간 보조 눈금은 주 눈금을 균등 분할해야 한다. 맞지 않는 값은 기존 설정을 유지한다. FC에 대응되는 표시 설정이 없는 센서·이벤트 및 자동 축 연장 등은 미지원으로 남는다.

검증: `cargo test --locked --lib`, `cargo clippy --locked --all-targets -- -D warnings`, `pnpm verify:all`, 세 가져오기 Playwright 시나리오. 2026-10-11 macOS에서 실제 Firescope·Artisan(`found`)과 Cropster(`not-found`)의 Rust 결과를 이관 전 Python과 대조해 snapshot 전체 일치 및 원본 9개 파일의 SHA-256 불변을 확인했다. Cropster `found` 결과는 fixture로 검증했다. CI는 Ubuntu 및 macOS arm64/x86_64·Windows에서 native 단위 테스트를 실행하도록 구성했다. 태그 전 전체 데스크톱 빌드·실행 검증은 별도로 수행한다.

Windows에서 사이드카 폴더 없이 native 단위 테스트를 돌릴 때는 `TAURI_CONFIG='{"bundle":{"resources":[]}}'`를 지정한다. CI의 native 테스트에도 이 설정을 적용하고, PR에서는 기존 Rust 변경 경로 gate를 재사용한다. 앱 패키징은 원래 사이드카 번들 설정을 사용한다.
