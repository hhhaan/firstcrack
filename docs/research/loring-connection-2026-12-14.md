# Loring Smart Roast PC 연결 조사 (2026-12-14)

계기: 카우나스 신규 사용자(Windows 10, First Crack 1.3.40)의 Loring Modbus TCP 연결 6회가 모두 실패했다(Sentry FC-N). 모든 시도가 256ms 안에 실패했고, 이는 우리 TCP 접속 대기시간 0.25s 안에 SYN-ACK가 오지 않았다는 뜻이다.
범위: 외부 자료 조사와 사용자 가이드 초안만 다룬다. 코드는 바꾸지 않았고 실기에서 확인한 것도 없다.

표기: **미확인**은 출처를 찾지 못한 항목이다. **추론**은 출처 없이 네트워크 일반 지식으로 판단한 항목이다.

## 1. 출처

| 표기 | 출처 | 비고 |
|---|---|---|
| [CR-A] | [Cropster: Loring – Roasting Intelligence Setup](https://help.cropster.com/en/knowledge/loring-roasting-intelligence-ri-setup) | 2026-05-18 갱신. 물리 연결, 고정 IP, 문제 해결 |
| [CR-B] | [Cropster: How to identify the IP-address on Loring](https://help.cropster.com/en_US/plugplay-connectors/how-to-identify-the-ip-address-loring) | 2026-02-20 갱신. 패널에서 PLC IP를 찾는 경로 |
| [FS-EN] | [Firescope docs: Loring S (EN)](https://docs.firescope.io/en/connect/loring-s.md) | 프리셋 "Loring S", IP와 포트 502 |
| [FS-KO] | [Firescope docs: Loring S (KO)](https://docs.firescope.io/roasting-machine/loring-s.md) | 포트 언급 없음 |
| [FS-APP] | Firescope.app 1.0.2 번들(`com.cupnote.firescope`, app.asar SHA-256 `c842c66b…dff1`), modbus-serial 8.0.25 | 정적 분석만 했고 앱은 실행하지 않았다. 약관은 2026-12-03 같은 버전 조사에서 역설계 금지 조항이 없음을 확인했다(상호운용 목적). |
| [AR] | [Artisan docs: Loring](https://docs.artisan.tools/desktop/machines/loring) | "MODBUS TCP via the network"라고 프로토콜을 명시한 유일한 출처 |
| [LO] | [Loring Control System v2](https://loring.com/upgrades/v2-control-system-product-details/), [Roast Architect](https://loring.com/roast-architect/) | 연결 방법(IP, 포트, 프로토콜)은 없음. kb.loring.com은 본문이 비어 있었음 |

## 2. 확인된 사실

### 프로토콜, 주소
- **프로토콜**: Modbus TCP [AR]. Cropster는 커넥터 이름을 "Loring PLC"라고만 쓰고 프로토콜은 밝히지 않는다 [CR-A].
- **포트**: 502 [FS-EN]. "특수한 경우가 아니면" 그대로 둔다고 적혀 있다.
- **Unit ID**: 1. 출처는 Artisan `Smart_Roast.aset`과 우리 레지스트리뿐이다. Firescope는 프리셋을 서버(`roasting-machine/presets`)에서 받아 번들에 없으므로 **미확인**이다.
- **모델별 기본 PLC IP** [CR-A][CR-B][FS-EN][AR]
  - S15 Falcon, S35 Kestrel, S70 Peregrine: `192.168.1.199`
  - S7 Nighthawk: `192.168.1.69`
  - S135: 어느 출처에도 없다(**미확인**). 그런데 우리 레지스트리 `models`에는 S135가 있다.
  - 기본값과 다를 수 있다. Cropster는 "기본과 다를 수 있다"고 [CR-B], Artisan은 "보통"이라고 썼다 [AR]. 그래서 **패널에서 실제 값을 읽는 것이 원칙**이다.

### 물리 연결 [CR-A]
- 케이블: 일반 이더넷(랜) 케이블. 등급이나 크로스 여부는 출처에 없다. 최근 PC와 스위치는 Auto-MDIX라 일반 케이블로 충분하다(**추론**).
- 꽂는 곳: 컨트롤 타워 안의 **Moxa 스위치 2~5번 포트 중 아무 곳**.
  - 1번 포트의 용도는 출처에 없다(**미확인**). 이미 꽂힌 케이블(패널이나 PLC로 가는 선으로 추정)은 빼지 말라고 안내하는 편이 안전하다(**추론**).
  - Moxa 스위치의 위치는 "모델마다 다를 수 있다"고만 되어 있다. Cropster 그림은 개념도라 위치를 보여 주지 않는다(**미확인**).
- 연결 방식은 두 가지다.
  - (a) PC 직결: PC 이더넷 포트에 꽂고 고정 IP를 설정한다.
  - (b) 매장 라우터 경유: Moxa → 라우터 이더넷 포트. PC는 Wi-Fi나 유선으로 라우터에 붙는다.
  - (b)에서 라우터가 `192.168.1.x` 대역이어야 한다는 조건은 Cropster에 없다. PLC가 고정 IP이므로 대역이 다르면 닿지 않는다(**추론**).

### PC 고정 IP (직결)
- 값: IP `192.168.1.42`, 서브넷 `255.255.255.0`, 게이트웨이와 DNS는 비운다 [CR-A][FS-EN].
  - Cropster 규칙: 앞 세 자리는 패널에서 읽은 PLC IP와 같게 하고 마지막 자리만 42로 둔다.
  - Artisan은 `192.168.1.10`을 예로 든다 [AR]. PLC와만 겹치지 않으면 된다.
- Cropster Windows 10 본문은 서브넷을 `255.255.255.`로 잘못 적었다(원문 오타). Windows 11과 macOS 항목은 `255.255.255.0`이다.
- 경로
  - Windows 10: 제어판 › 네트워크 및 공유 센터 › 어댑터 설정 변경 › 로스터에 연결된 어댑터 › 속성 › IPv4 › 속성 [CR-A].
  - Windows 11: 설정 › 네트워크 및 인터넷 › 이더넷 › IP 할당 › 편집 › 수동 › IPv4 켜기 [CR-A].
  - macOS: 시스템 설정 › 네트워크 › 해당 이더넷(어댑터) › 세부사항… › TCP/IP › IPv4 구성: 수동 [CR-A][FS-EN].
  - 어느 어댑터가 로스터 쪽인지 모르면 케이블을 뺐다 꽂아 상태가 바뀌는 항목을 찾는다 [CR-A].

### 패널에서 PLC IP 읽기 [CR-B]
1. Loring 터치스크린 왼쪽 위 메뉴(줄 세 개)를 누른다.
2. **System** › **Configure touchscreens PLC IP Address**로 들어간다.
3. **Settings** › **Stations**에서 PLC IP를 확인한다.

- 사용자명과 비밀번호를 물으면 Cropster는 자기 지원팀 메일로 문의하라고 한다. 우리 사용자는 **Loring 지원(support.loring.com)**에 문의해야 한다(**추론**).
- 오류가 반복되면 PLC IP를 적어 두고 로스터를 재시작하라는 팁이 있다.
- Loring 제어 시스템 v2는 "네트워크 설정 쉽게 접근"을 내세운다 [LO]. v1과 v2의 메뉴 차이는 **미확인**이다.

### 문제 해결 [CR-A]
Cropster의 증상은 "No source connected"이다. 확인 순서는 아래와 같다.
1. 로스터가 네트워크(라우터나 PC)에 연결됐는가.
2. 직결이면 고정 IP가 맞는가.
3. 로스터 IP가 기본값과 같은가.

## 3. Firescope 1.0.2 구현 [FS-APP]

파일: `out-tsc/app/driver/drivers/modbus.driver.js`, `base.driver.js`, `driver.manager.js`, `dist/main.*.js`, `dist/694.*.js`, `assets/i18n/{en,ko}.json`, `node_modules/modbus-serial/ports/tcpport.js`.

| 항목 | Firescope 1.0.2 | 근거 |
|---|---|---|
| Loring 프리셋 | 번들에 없다. "loring"과 "192.168" 모두 0건이다. 서버 프리셋 "Loring S"를 쓴다 | grep, [FS-EN] |
| TCP 접속 대기 | **상한을 두지 않는다.** `connectTCP(ip, { port })`에 `timeout`을 넘기지 않는다. modbus-serial은 `options.timeout`이 있을 때만 `socket.setTimeout`을 건다. 그래서 OS 기본 SYN 타임아웃을 따른다(Windows 약 21s, macOS 약 75s, 이 값들은 **추론**) | tcpport.js:88, modbus.driver.js `connect()` |
| 응답(읽기) 대기 | 700ms(`client.setTimeout(700)`, Modbus 트랜잭션 타임아웃) | modbus.driver.js |
| 읽기 오류 허용 | 연속 오류 60회까지 빈 샘플로 넘긴다. 61회째에 끊는다. 성공 5회나 성공률 33% 이상이면 카운터를 리셋한다 | base.driver.js `FragileDriver` |
| 재연결 | 연결된 뒤 읽기가 끊기면 렌더러가 `reconnectActiveMachine()`을 반복한다(keepAlive 동안 실패하면 다시 호출). 첫 연결 실패는 한 번만 시도하고 대화상자를 띄운다 | main.*.js |
| 첫 연결 실패 안내 | "연동 실패 / 로스팅 머신과 연결할 수 없습니다…"와 [문제 해결] 버튼(외부 문서 링크). 연결 성공 후 값이 안 오면 "unstable" 안내를 띄운다 | 694.*.js, ko.json `account.page.onboarding.*` |
| 오류 문구 매핑 | `e.errno === 'ETIMEDOUT'`, `'ECONNREFUSED'`처럼 문자열로 비교한다. Node 13 이후 `errno`는 숫자이고 문자열은 `e.code`에 있다. 그래서 매칭되지 않고 원문 오류(`connect ETIMEDOUT …`)가 그대로 나올 가능성이 높다(**추론**, 실행 안 함) | modbus.driver.js |
| 기타 | 기기 편집 창 도움말 링크의 KO 버전(`/proxy/korean/guide/machine-connect`)은 Autonics 페이지로 리다이렉트된다(EN은 정상). Starter·Free 플랜은 6kg 이하 로스터만 쓸 수 있어 Loring S7(7kg) 이상은 Cropster Core 이상이 필요하다 | ko.json, en.json |

## 4. 우리 앱과의 차이

| 항목 | First Crack | Firescope 1.0.2 |
|---|---|---|
| IP 기본값 | 레지스트리 `192.168.1.199`. 모델 S7이면 `192.168.1.69`(`src/entities/machine/lib.ts` `LORING_MODEL_HOSTS`). S135는 `.199`로 들어간다(출처 없음) | 사용자가 문서를 보고 직접 입력 |
| 포트, Unit | 502, unit 1 | 502, unit **미확인**(서버 프리셋) |
| TCP 접속 대기 | **0.25s**(`config.MODBUS_TCP_TIMEOUT`, pymodbus connect/read 공용) | 상한 없음(OS 기본, 수십 초) |
| 접속 재시도 | 1.3.40은 1회. HEAD(`eb230e8c`, 아직 태그 없음)는 3회, 1s 간격(`MODBUS_CONNECT_ATTEMPTS`, `MODBUS_CONNECT_RETRY_DELAY`)이고, 실패 뒤 3s 소켓 프로브로 원인(타임아웃, 거부, 대역 오류)을 남긴다 | 1회, 이후 연결이 끊겼을 때만 반복 |
| 읽기 응답 대기 | 0.25s, 재시도 1회 | 700ms |

해석은 **추론**이다. 같은 대역 직결 LAN에서는 SYN-ACK가 보통 수 ms 안에 오므로 0.25s 자체가 주원인일 가능성은 낮다. 카우나스 건은 6회 모두 응답이 전혀 없었으므로 아래 둘 중 하나일 가능성이 크다.
- 물리 또는 IP 문제: 케이블 위치, PC 고정 IP 미설정, PLC IP가 기본값과 다름.
- 아래 5-6절의 같은 대역 Wi-Fi 함정.

다만 0.25s는 Firescope와 비교하면 여유가 전혀 없다. HEAD의 프로브 결과가 들어오면 판별할 수 있다.

## 5. 사용자 가이드 초안

> 아래는 사용자에게 보낼 초안이다. **미확인**으로 표시한 줄은 발송 전에 확인하거나 지운다.

### 5-KO. Loring 로스터를 PC에 연결하기

**준비물**: 일반 이더넷(랜) 케이블 1개. PC에 랜 포트가 없으면 USB 랜 어댑터가 필요하다.

**1. 로스터 패널에서 PLC IP를 확인하세요.**
1. 터치스크린 왼쪽 위 메뉴(≡)를 누르세요.
2. **System** › **Configure touchscreens PLC IP Address** › **Settings** › **Stations**로 들어가 IP를 적어 두세요.
   - 보통 S15, S35, S70은 `192.168.1.199`, S7은 `192.168.1.69`입니다. 다를 수 있으니 꼭 화면에서 확인하세요.
   - 비밀번호를 물으면 Loring 지원팀(support.loring.com)에 문의하세요.

**2. 케이블을 연결하세요.**
- 컨트롤 타워 안의 **Moxa 네트워크 스위치 2~5번 포트 중 빈 곳**에 케이블 한쪽을 꽂으세요.
- 다른 쪽은 PC 랜 포트에 꽂으세요.
- 스위치 위치는 모델마다 다릅니다(위치 그림은 **미확인**). 이미 꽂혀 있는 케이블은 빼지 마세요.

**3. PC에 고정 IP를 넣으세요.** 값은 아래와 같습니다.
- IP: `192.168.1.42`. 앞 세 자리는 1단계에서 본 PLC IP와 같게 하고 마지막만 42로 둡니다.
- 서브넷 마스크: `255.255.255.0`
- 게이트웨이와 DNS: 비워 두세요.

설정 위치:
- **Windows 10**: 제어판 › 네트워크 및 공유 센터 › 어댑터 설정 변경 › (로스터 쪽) 이더넷을 우클릭 › 속성 › 인터넷 프로토콜 버전 4(TCP/IPv4) › 속성 › "다음 IP 주소 사용"
- **Windows 11**: 설정 › 네트워크 및 인터넷 › 이더넷 › IP 할당 › 편집 › 수동 › IPv4 켜기 › 저장
- **macOS**: 시스템 설정 › 네트워크 › (로스터 쪽) 이더넷 › 세부사항… › TCP/IP › IPv4 구성: 수동

어느 어댑터인지 모르겠으면 케이블을 뺐다 꽂아 상태가 바뀌는 것을 고르세요.

**4. 연결을 확인하세요.**
Windows에서 PowerShell을 열고 아래 명령을 실행하세요(IP는 1단계 값).
```powershell
Test-NetConnection 192.168.1.199 -Port 502
```
- `TcpTestSucceeded : True`가 나오면 First Crack에서 연결하세요.
- `False`가 나오면 5단계를 보세요.

macOS에서는 터미널에서 `nc -vz 192.168.1.199 502`로 확인하세요.

**5. 그래도 안 될 때**
- **Wi-Fi를 잠시 끄고** 4단계를 다시 해 보세요. 이렇게 해서 되면 아래 "매장 Wi-Fi 주의"를 보세요.
- 1단계 IP와 First Crack 기기 설정의 IP가 같은지 확인하세요.
- PC IP가 `192.168.1.42`로 실제 적용됐는지 확인하세요(Windows: `ipconfig`).
- 패널에 오류가 여러 개 떠 있으면 IP를 적어 두고 로스터를 재시작하세요.

**매장 Wi-Fi 주의.** 매장 Wi-Fi가 `192.168.1.x`를 쓰면 PC가 로스터 쪽 신호를 Wi-Fi로 보내 연결이 안 될 수 있습니다. 해결 방법은 둘 중 하나입니다.
- (가장 쉬움) 로스팅 중에는 Wi-Fi를 끄세요.
- 인터넷도 필요하면 매장 라우터에 로스터를 연결하세요. Moxa 2~5번 포트 → 라우터 랜 포트로 잇고, PC는 그 Wi-Fi에 붙습니다. 이때 PC 고정 IP는 필요 없습니다.
  - 단, 라우터 대역이 `192.168.1.x`여야 하고 다른 기기가 PLC IP를 쓰고 있지 않아야 합니다.
  - 라우터 대역이 다르면 로스터 IP를 바꾸지 말고 직결 방식을 쓰세요.

### 5-EN. Connecting a Loring roaster to your computer

**You need** one standard Ethernet (LAN) cable. If your computer has no Ethernet port, you also need a USB Ethernet adapter.

**1. Find the PLC IP on the roaster panel.**
1. On the touchscreen, tap the menu (≡) at the top left.
2. Go to **System** › **Configure touchscreens PLC IP Address** › **Settings** › **Stations** and write down the IP.
   - It is usually `192.168.1.199` on S15, S35 and S70, and `192.168.1.69` on S7. It can differ, so always check the panel.
   - If the panel asks for a password, contact Loring support (support.loring.com).

**2. Plug in the cable.**
- Plug one end into any free port **2–5 of the Moxa network switch** inside the control tower.
- Plug the other end into your computer.
- The switch location differs by model (picture **unconfirmed**). Do not unplug cables that are already there.

**3. Give the computer a fixed IP.** Use these values:
- IP: `192.168.1.42`. The first three numbers must match the PLC IP from step 1; only the last becomes 42.
- Subnet mask: `255.255.255.0`
- Gateway and DNS: leave them empty.

Where to set it:
- **Windows 10**: Control Panel › Network and Sharing Center › Change adapter settings › right-click the Ethernet adapter for the roaster › Properties › Internet Protocol Version 4 (TCP/IPv4) › Properties › "Use the following IP address"
- **Windows 11**: Settings › Network & internet › Ethernet › IP assignment › Edit › Manual › turn on IPv4 › Save
- **macOS**: System Settings › Network › the roaster's Ethernet › Details… › TCP/IP › Configure IPv4: Manually

If you are not sure which adapter is the roaster's, unplug and replug the cable and pick the one whose status changes.

**4. Test the link.**
On Windows, open PowerShell and run this (use your IP from step 1):
```powershell
Test-NetConnection 192.168.1.199 -Port 502
```
- If you see `TcpTestSucceeded : True`, connect in First Crack.
- If you see `False`, go to step 5.

On macOS, run `nc -vz 192.168.1.199 502` in Terminal.

**5. If it still fails**
- **Turn Wi-Fi off** and repeat step 4. If that works, read "Shop Wi-Fi" below.
- Check that the IP in First Crack's machine settings matches the panel IP.
- Check that the computer really has `192.168.1.42` (Windows: `ipconfig`).
- If the panel shows several errors, write down the IP and restart the roaster.

**Shop Wi-Fi.** If your shop Wi-Fi also uses `192.168.1.x`, the computer may send roaster traffic over Wi-Fi instead of the cable. Do one of these:
- (Simplest) Keep Wi-Fi off while roasting.
- If you need internet too, connect the roaster to the shop router: Moxa port 2–5 → router LAN port, and join that Wi-Fi from the computer. You then need no fixed IP.
  - The router must use `192.168.1.x`, and no other device may use the PLC's IP.
  - If the router uses another range, do not change the roaster's IP. Use the direct cable instead.

### 5-6. 같은 대역 Wi-Fi 함정 근거 (**추론**, 출처 없음)

같은 `/24` 대역을 쓰는 인터페이스가 두 개면 OS는 라우팅 테이블에서 메트릭이 낮은 쪽으로 보낸다.
- macOS는 서비스 순서가 우선한다.
- Firescope Mac 가이드는 Wi-Fi를 서비스 순서 맨 위로 올리라고 한다 [FS-EN]. 같은 대역일 때는 이 설정이 오히려 직결을 막을 수 있다.
- Windows는 유선 메트릭이 보통 더 낮지만 보장되지 않는다.
- PC IP `.42`가 매장 Wi-Fi의 다른 기기와 겹칠 수도 있다.

그래서 가이드는 "Wi-Fi 끄고 재시험"을 먼저 안내하고, PLC IP 변경은 권하지 않는다. 다른 장비(Cropster, 패널)와의 연동이 깨질 수 있기 때문이다.
고급 우회책인 Windows `Set-NetIPInterface -InterfaceAlias "Ethernet" -InterfaceMetric 5`와 macOS 서비스 순서 변경은 지원 담당자가 원격으로 안내할 때만 쓴다.

## 6. 미확인 항목

- Moxa 스위치의 모델별 위치와 1번 포트의 용도(Cropster 그림은 개념도).
- S135의 기본 IP(출처 없음). 우리 레지스트리 `models`에 근거 없이 들어가 있다.
- Firescope 서버 프리셋 "Loring S"의 unit ID와 레지스터.
- PLC가 ping(ICMP)에 응답하는지. 그래서 가이드는 ping이 아니라 포트 502 시험을 쓴다.
- 패널 IP 메뉴의 비밀번호와 제어 시스템 v1/v2 메뉴 차이.
- Loring 공식 문서. kb.loring.com은 스크립트 렌더링이라 본문을 받지 못했고, support.loring.com은 읽지 않았다.
- Firescope 접속 오류 문구가 실제로 원문으로 나오는지(errno 숫자화 추론, 실행 안 함).
- 위 Windows OS SYN 타임아웃 값(21s, 75s)은 일반 지식이다.

## 후속 (2026-12-14 저녁)

이 문서를 쓴 뒤 확인된 내용이다. 현행 규칙은 [Machine connection](../agent/machine-connection.md)에 있다.

- **카우나스 원인 확정**: 고객 회신으로 대역 불일치가 확인됐다. PC는 `192.168.1.x`, PLC는 `192.168.0.x`였고 ping은 "destination host unreachable"이었다. 위 해석의 "PLC IP가 기본값과 다름"에 해당한다.
- **S135 삭제**: 어느 출처에도 없어 레지스트리 `models`에서 뺐다. 위 표의 S135 서술은 당시 상태다.
- **S7 미리 선택 제거**: 1.3.38~1.3.40은 Loring을 고르면 S7과 `192.168.1.69`를 넣었다. 지금은 모델과 IP가 비어 있고, 모델을 고르면 기본 IP가 들어간다.
- **Cropster 접속 대기**: `LoringPlcSource`는 j2mod `TCPMasterConnection.setTimeout(300)`, 포트 502, unit 0이다(RI 5.13.2 바이트코드).
- **가이드 5절 보완**: 대역이 다른 라우터 경유에서는 PC에 로스터 대역 주소를 하나 더 준다. Windows는 첫 주소가 수동이어야 고급 설정에서 추가할 수 있다(DHCP면 추가 버튼이 비활성).

