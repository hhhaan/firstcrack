# DESIGN.md: First Crack Desktop

**프로젝트:** 로스터리 관리를 위한 데스크탑 애플리케이션 (Tauri v2 + React)

**Token SSoT:** `src/App.css` (`@theme` + `:root`). 이 문서의 값은 해당 파일과 동기화한다. UI 프리미티브는 `src/shared/ui/`.

레퍼런스: 제공된 **Polar 디자인 레퍼런스 HTML** (2026-10-19 CSSOM audit). PP Neue Montreal 파일은 포함되지 않았으므로 기존 Inter/SUIT를 사용한다. 로스팅 센서·단계·제어 채널의 색과 보정 로직은 별도 도메인 규칙을 유지한다.

---

## Design Philosophy

제공된 Polar 디자인 레퍼런스의 CSSOM 실측값을 기준으로 하는 차분한 엔터프라이즈 UI. 높은 가독성과 정확한 수치 표현이 핵심. 장시간 사용하는 도구이므로 눈의 피로를 최소화하고, 데이터에 집중할 수 있도록 장식은 배제한다.

- **분위기:** 조용하고 정확한, 장인적인
- **키워드:** 미니멀, 중성 회색, 명확한 상태 구분, 정밀함
- **No emoji** — 모든 아이콘은 Lucide (`lucide-react`) 사용
- **Affordance** — 조작 가능함은 아이콘을 더하지 않고 시그니파이어로 보여 준다. 밑줄, 커서, 테두리처럼 이미 있는 형태가 단서가 된다. 호버에만 숨기지 않는다.
- **No gradients** — 단색 + 미세한 그림자 레이어로 깊이감 표현
- **tw utility > style prop** — 예외는 동적 계산값만
- **테마 색 hex 하드코딩 금지** — `text-primary`, `bg-surface`, `border-border` 등 시맨틱 클래스 우선

## Frame

데스크톱 메인 창은 가로가 세로보다 길다. 기본 1260×810, 최소 1024×680 (`src-tauri/tauri.conf.json`). Windows는 1260:810 비율을 유지한다 (`src-tauri/src/window_chrome.rs`). 화면은 이 가로 프레임용 레이아웃 하나로 잡는다. 로스팅 모니터 창(248×248)은 별도다.

---

## Token layers (App.css)

| Layer | Role |
|---|---|
| `@theme` | Tailwind v4 토큰 등록 + light 기본 UI 색/그림자/폰트. 팔레트는 여기서 hex 베이스라인 선언 |
| `:root` | Light 런타임 오버라이드: 센서·페이즈·이벤트·컨트롤·차트 + 크로매틱 팔레트 → **oklch** |

**Effective value 규칙:** 런타임 값 = `@theme` 후 `:root` 덮어쓰기. 아래 표는 컴포넌트가 실제로 쓰는 값.

크로매틱 팔레트 `@theme` 베이스라인 (light 런타임 전에 hex; 참고용):

| Token | `@theme` hex |
|---|---|
| `--color-palette-yellow` | `#ffff54` |
| `--color-palette-green` | `#81fba5` |
| `--color-palette-teal` | `#72ebbc` |
| `--color-palette-blue` | `#44bffc` |
| `--color-palette-indigo` | `#5c41ff` |
| `--color-palette-purple` | `#756afc` |
| `--color-palette-violet` | `#8080f0` |
| `--color-palette-lavender` | `#a6b0ff` |

---

## Design Tokens

### Surfaces & text

| Token | Light | 용도 |
|---|---|---|
| `--color-main-bg` | `#ffffff` | 페이지/카드 배경 |
| `--color-roast-bg` | `#ffffff` | 로스팅 화면 전용 배경 |
| `--color-shell-bg` | `#f3f4f6` | 앱 헤더·사이드바 배경 |
| `--color-dashboard-card-bg` | `#ffffff` | 대시보드 카드 배경 |
| `--color-surface` | `#f3f4f6` | 버튼/인풋/서피스 배경 |
| `--color-surface-elevated` | `#f9fafb` | 카드·모달 내 상승 서피스 |
| `--color-surface-warm` | `rgba(249, 250, 251, 0.8)` | 따뜻한 톤 서피스 (호버 등) |
| `--color-surface-warm-solid` | `#f9fafb` | 따뜻한 톤 서피스 (불투명) |
| `--color-primary` | `#101828` | 주요 텍스트 |
| `--color-secondary` | `#4a5565` | 보조 텍스트 |
| `--color-muted` | `#6a7282` | 덜 중요한 텍스트, 플레이스홀더 |
| `--color-border` | `#e5e7eb` | 테두리 |
| `--color-border-subtle` | `#e5e7eb` | 매우 미세한 테두리 |
| `--color-divider` | `#e5e7eb` | 구분선 |
| `--color-action` | `#000000` | 주요 버튼 배경·강한 액센트 |
| `--color-on-action` | `#ffffff` | 주요 버튼 텍스트 |
| `--color-input-bg` | `#ffffff` | 입력·선택 필드 |
| `--color-surface-hover` | `#e5e7eb` | 보조 버튼 hover |
| `--color-strong-border` | `#d1d5dc` | 선택·hover 테두리 |
| `--color-focus` | `#99a1af` | 입력 중인 칸의 테두리 |
| `--color-focus-ring` | `rgba(16, 24, 40, 0.08)` | 입력 중인 칸의 3px 링 |
| `--color-danger` | `#dc2626` | 오류·삭제·위험 글자와 테두리 |
| `--color-danger-text` | `#b91c1c` | 위험 배지 문구 (danger-bg 위 AA 대비) |
| `--color-danger-bg` | `rgba(220, 38, 38, 0.1)` | 위험 배경 (오류 상자, danger 버튼) |
| `--color-warning` | `#b45309` | 경고·주의 글자와 점 |
| `--color-warning-bg` | `#fffbeb` | 경고 배경 |
| `--color-warning-solid` | `#fbbf24` | 경고 점·막대 (작은 채움) |
| `--color-success` | `#16a34a` | 성공·정상 글자 |
| `--color-success-text` | `#166534` | 정상 배지 문구 (success-bg 위 AA 대비) |
| `--color-success-bg` | `rgba(22, 163, 74, 0.12)` | 성공 배경 |
| `--color-grass-1` | `#c5ead2` | 로스팅 통계 잔디 1단계 |
| `--color-grass-2` | `#8ed6a8` | 로스팅 통계 잔디 2단계 |
| `--color-grass-3` | `#4fbb78` | 로스팅 통계 잔디 3단계 |

### Palette (`--color-palette-*`)

| Token | Value (effective) | 용도 예시 |
|---|---|---|
| `--color-palette-black` | `#0b0b0b` | 강한 대비, 다크 악센트 |
| `--color-palette-yellow` | `oklch(0.78 0.18 88)` | RoR / Drying / Heat |
| `--color-palette-green` | `oklch(0.6 0.18 155)` | Ready / TP / 연결 상태 |
| `--color-palette-teal` | `oklch(0.62 0.16 165)` | Note / Drum |
| `--color-palette-blue` | `oklch(0.6 0.17 225)` | FC Start / Maillard / Fan |
| `--color-palette-indigo` | `oklch(0.58 0.18 280)` | 강한 보라 악센트 |
| `--color-palette-purple` | `oklch(0.58 0.18 280)` | 보라 악센트 |
| `--color-palette-violet` | `oklch(0.58 0.15 275)` | End / UI 악센트 |
| `--color-palette-lavender` | `oklch(0.64 0.14 275)` | Drop / pending / skipped |
| `--color-palette-gray-light` | `#e4e4e4` | 밝은 회색 보더 |
| `--color-palette-gray` | `#a3a2a2` | 중간 회색 |
| `--color-palette-gray-dark` | `#6c6a6b` | 어두운 회색 |

Tailwind: `bg-palette-blue`, `text-palette-green`, `bg-palette-lavender/15` 등.

### Compare colors

비교 곡선은 배치마다 다른 색이다. 순서는 파랑, 초록, 노랑이고 그다음은 인디고, 틸, 주황, 핑크, 브라운이다. 배치는 번호와 마커 모양도 유지하고, 숨겨도 번호와 모양은 그대로다.

| Token | Light |
|---|---|
| `--color-compare-blue` | `oklch(0.6 0.17 225)` |
| `--color-compare-green` | `oklch(0.6 0.18 155)` |
| `--color-compare-yellow` | `oklch(0.78 0.16 88)` |
| `--color-compare-purple` | `oklch(0.58 0.16 280)` |
| `--color-compare-teal` | `oklch(0.62 0.16 165)` |
| `--color-compare-orange` | `oklch(0.68 0.17 50)` |
| `--color-compare-pink` | `oklch(0.64 0.19 350)` |
| `--color-compare-brown` | `oklch(0.52 0.09 60)` |

### Sensor colors

| Token | Light | 의미 |
|---|---|---|
| `--color-sensor-bt` | `#1a73e8` | Bean Temperature |
| `--color-sensor-bt-target` | `rgba(26, 115, 232, 0.55)` | BT 참조 곡선 (같은 색, 낮은 알파, 점선) |
| `--color-sensor-et` | `#d93025` | Environmental Temp |
| `--color-sensor-et-target` | `rgba(217, 48, 37, 0.55)` | ET 참조 곡선 |
| `--color-sensor-et-ror` | `#0b8f2a` | ET Rate of Rise |
| `--color-sensor-et-ror-target` | `rgba(11, 143, 42, 0.55)` | ET RoR 참조 곡선 |
| `--color-sensor-ror` | `#f4b400` | Rate of Rise |
| `--color-sensor-ror-target` | `rgba(244, 180, 0, 0.55)` | RoR 참조 곡선 |

### Phase colors

| Token | Light | 의미 |
|---|---|---|
| `--color-phase-ready` | `oklch(0.6 0.18 155)` | Ready |
| `--color-phase-ready-bg` | `oklch(0.6 0.18 155 / 0.16)` | Ready 배경 |
| `--color-phase-drying` | `oklch(0.78 0.18 88)` | Drying |
| `--color-phase-drying-fill` | `oklch(0.78 0.18 88 / 0.26)` | Drying fill |
| `--color-phase-maillard` | `oklch(0.6 0.17 225)` | Maillard |
| `--color-phase-maillard-fill` | `oklch(0.6 0.17 225 / 0.26)` | Maillard fill |
| `--color-phase-development` | `oklch(0.6 0.18 155)` | Development |
| `--color-phase-development-fill` | `oklch(0.6 0.18 155 / 0.26)` | Development fill |
| `--color-fc-band-fill` | `oklch(0.6 0.18 155 / 0.09)` | FC band fill |
| `--color-bbp-fill` | `oklch(0.55 0 0 / 0.07)` | BBP 구간 배경 (격자 유지) |
| `--color-phase-danger` | `#dc2626` | Danger / 임계 |
| `--color-phase-danger-bg` | `rgba(220, 38, 38, 0.1)` | Danger 배경 |

> `--color-phase-danger`는 `#dc2626` (palette black 아님).

### Event marker colors

| Token | Light | 의미 |
|---|---|---|
| `--color-event-mark` | `oklch(0.55 0 0)` | Charge·Yellow·FC·Drop·End·TP·Note |
| `--color-event-control` | `oklch(0.55 0.2 25)` | committed 제어 조작 (Heater) |

### Control chart colors

| Token | Light |
|---|---|
| `--color-control-drum` | `oklch(0.6 0.15 155)` |
| `--color-control-drum-target` | `oklch(0.6 0.15 155 / 0.55)` |
| `--color-control-heat` | `oklch(0.74 0.16 80)` |
| `--color-control-heat-target` | `oklch(0.74 0.16 80 / 0.55)` |
| `--color-control-heat-area` | `oklch(0.74 0.16 80 / 0.22)` |
| `--color-control-fan` | `oklch(0.56 0.16 245)` |
| `--color-control-fan-target` | `oklch(0.56 0.16 245 / 0.55)` |
| `--color-control-fan-area` | `oklch(0.56 0.16 245 / 0.22)` |

### Chart chrome

| Token | Light |
|---|---|
| `--color-chart-grid` | `#f0f0f0` |
| `--color-chart-grid-stroke` | `#d0d0d0` |
| `--color-chart-axis-label` | `#202020` |
| `--color-chart-current-line` | `rgba(0, 0, 0, 0.45)` |
| `--color-chart-phaseline` | `rgba(0, 0, 0, 0.07)` |
| `--color-chart-phasebar-name` | `#444` |
| `--color-chart-phasebar-duration` | `#555` |
| `--color-chart-phasebar-drying` | `#f7eac4` |
| `--color-chart-phasebar-maillard` | `#bce2f0` |
| `--color-chart-phasebar-development` | `oklch(0.7 0.09 155)` |
| `--color-chart-tooltip-bg` | `#fff` |
| `--color-chart-tooltip-border` | `rgba(0, 0, 0, 0.08)` |
| `--color-chart-axis-pointer` | `#64748b` |
| `--color-chart-tooltip-time` | `#9ca3af` |
| `--color-chart-marker-label` | `#202020` |
| `--color-scrollbar-thumb` | `rgba(0, 0, 0, 0.1)` |
| `--color-scrollbar-thumb-hover` | `rgba(0, 0, 0, 0.16)` |

차트/센서 소비: `src/features/active-roast/lib/colors.ts` — `var(--color-…)` 로 참조.

#### Chart visual grammar

- PDF 시간 축 눈금은 45° 시계방향(Cropster). 화면·히스토리 report는 수평.
- History의 `report` 모드: 축 테두리·세로/보조 격자는 생략하고 수평 점선 격자만 표시한다. 온도 범위는 표시 중인 실측·참조 곡선에 맞추되 최소 40°C 폭을 유지한다. 온도 눈금은 범위에 따라 10·20·50°, RoR은 5°C/min 또는 10°F/min 간격이다. 짧은 기록의 시간 눈금은 5·15초 간격이다. 이벤트 가이드는 0.6px로 낮추며 센서 범례와 단계별 시간·비율을 카드 안에서 별도로 표시한다.

- 선 두께(px): 라이브 BT `1.2`, ET/RoR/ET RoR `0.9`, 제어 실측·Heat set `1.0`, Heat target `1.5` dotted, 참조 곡선 `0.8` dashed, 마킹 세로선 `0.6`, 제어 이벤트 세로선 `1.0`.
- 참조 곡선(BT·ET·RoR·Drum·Heater·Fan)은 라이브와 같은 채널 색의 `*-target` 토큰이다. 라이브보다 뒤에 그린다. 프로파일에 없는 채널과 저장되지 않은 ET RoR는 만들지 않는다. 결측 샘플은 null이며 0으로 채우거나 끊긴 구간을 잇지 않는다.
- Heat target(프로파일 화력 지시)과 Heat set(라이브 지시)은 참조 Heater와 다른 시리즈다. 지시값을 참조 곡선으로 복제하지 않는다. 순서: 참조 제어 → Heat target → Heat set → 실측 Heat.
- 주요 로스팅 이벤트(Charge·Yellow·FC·Drop·End·TP 및 사용자 정의 이벤트)는 BT 지점 근처에 `이름|mm:ss|온도` 라벨로 표시한다. `callout`은 짧은 연결선을 더하고, 그때 라벨의 기본 위치는 지점 오른쪽 `16px`, 위 `22px`이다. TP·Drop·End는 지점 아래, 나머지는 위에 둔다. 오른쪽 공간이 부족하면 라벨을 지점 왼쪽으로 옮긴다. 인접 라벨은 시간순으로 겹침을 피하고 온도 plot 안으로 제한한다. 연결선은 이동하지 않는 곡선 지점과 최종 라벨 박스 가장자리를 잇는다. 라이브 Charge 라벨 숨김 규칙은 유지한다.
- 메모·히터·배기·드럼 라벨은 차트 상단 `8px` 아래부터 시간순으로 위에서 아래로 쌓고, 같은 시각은 소스 순서를 유지한다. 각 이벤트의 시간축 위치 오른쪽 `4px`에서 왼쪽 정렬하며, 이벤트 점은 원래 위치에 유지한다. 복합 메모의 내부 줄바꿈은 유지한다. 모든 이벤트 라벨은 `600 12px Inconsolata`이며 글자 크기 설정에 따라 연결선 여백·배치·클릭 영역을 함께 확대한다. 축 눈금·페이즈 바 글씨는 이 크기를 따르지 않는다.
- 참조 이벤트는 원본 이벤트의 실선·색상·라벨을 유지하고, 선·라벨·점의 불투명도를 `0.3`으로 낮춘다.
- `eventMarkerStyle`: `callout`(BT 지점의 짧은 연결선과 이름·시간·온도), `tempLine`(온도 차트 세로선+상단 라벨), `line`(온도·컨트롤 차트 세로선+상단 라벨). 기본은 `line`. `callout`을 고르기 전에는 연결선을 그리지 않는다. 기존 `point` 설정은 `callout`으로 전환한다. `callout`의 마일스톤 라벨은 TP·Drop·End가 지점 아래, 나머지는 위이다.

### Shadows

| Token | Light |
|---|---|
| `--shadow-xs` | `0 1px 2px rgba(0, 0, 0, 0.05)` |
| `--shadow-selected` | `0 0 20px rgba(0, 0, 0, 0.04), 0 0 5px rgba(0, 0, 0, 0.06)` |
| `--shadow-inset` | `rgba(0, 0, 0, 0.075) 0px 0px 0px 0.5px inset` |
| `--shadow-outline` | `rgba(0, 0, 0, 0.06) 0px 0px 0px 1px` |
| `--shadow-elevation` | `rgba(0, 0, 0, 0.04) 0px 4px 4px` |
| `--shadow-card` | `rgba(0, 0, 0, 0.4) 0px 0px 1px, rgba(0, 0, 0, 0.04) 0px 4px 4px` |
| `--shadow-warm` | `rgba(78, 50, 23, 0.04) 0px 6px 16px` |
| `--shadow-ring` | `rgba(0, 0, 0, 0.06) 0px 0px 0px 1px, rgba(0, 0, 0, 0.04) 0px 1px 2px, rgba(0, 0, 0, 0.04) 0px 2px 4px` |
| `--shadow-edge` | `rgba(0, 0, 0, 0.08) 0px 0px 0px 0.5px` |

Tailwind 참조: `shadow-(--shadow-inset)`, `shadow-(--shadow-ring)`.

다중 레이어 저불투명도.

### Typography

| Token | Value |
|---|---|
| `--font-display` | `"Inter", "SUIT", system-ui, -apple-system, BlinkMacSystemFont, sans-serif` |
| `--font-body` | `"Inter", "SUIT", system-ui, -apple-system, BlinkMacSystemFont, sans-serif` |
| `--font-mono` | `var(--font-body)` — 숫자도 본문 글꼴(Inter). 한 화면에서 숫자 모양이 섞이지 않게 2026-12-14 통일. 새 코드에 `font-mono`를 붙일 필요 없음 |
| `--font-inconsolata` | `"Inconsolata", monospace` |
| `--font-heading` | `"FC Title", var(--font-display)` — 30px 이상 400 제목(`font-heading`). `FC Title`은 Inter를 wght 400·opsz 32로 고정한 정적 파일(`public/fonts/FC-Title-Regular.woff2`, 라이선스 `Inter-OFL.txt`). 구버전 WebKit이 가변 opsz 축을 큰 제목에서 얇게 그리는 차이를 막는다. 한글은 `--font-display` 폴백(SUIT) |

- **영문:** `html[lang='en']` → SUIT 제외: `"Inter", system-ui, -apple-system, BlinkMacSystemFont, sans-serif`
- **`font-variant-numeric: tabular-nums lining-nums`** — `body` + 전역 `*`. **컴포넌트에서 재선언 금지.**
- `font-kerning: normal`; `font-feature-settings: "kern" 1, "tnum" 1, "lnum" 1, "zero" 1`
- 로스팅 화면 숫자(축·이벤트 시각·온도·히터·로그 시간): Inconsolata, `letter-spacing: -0.03em`, `"zero" 0` (점 0 없음, 우측 패널과 동일). Phase 이름은 `--font-body`(Inter).
- body: `16px` / `font-weight: 450` / `line-height: 1.5` / `letter-spacing: 0.24px` / `color: var(--color-primary)` / `background: var(--color-shell-bg)`

#### Type scale (구현 관례)

| 요소 | Size | Weight | Tracking | 기타 |
|---|---|---|---|---|
| Page Title (h1) | `36px` | Normal (`400`) | `0.24px` | `line-height: 40px`. Settings page title stays `24px` / `32px` |
| 패널 타이틀 | `16px` | `450` | `0.24px` | `line-height: 24px` |
| 로스팅 통계 총 시간 | `48px` | Normal (`400`) | `-0.02em` | `font-heading`, `line-height: 56px`, `tnum` off |
| Dashboard KPI Value | `30px`, xl `48px` | `450`, xl `350` | `0.24px` | `36px`, xl `48px` line-height |
| 본문 | `14–16px` | Regular/Medium | `+0.14px` | |
| 작은 텍스트 | `13px` | Medium | `+0.14px` | 버튼, 테이블 셀 |
| 캡션/라벨 | `12px` / `11px` | Medium/Semi | `+0.14px` / uppercase | form labels |

### Spacing & Layout

| 토큰 | 값 |
|---|---|
| Base unit | `4px` (Tailwind spacing) |
| Page padding (X) | `24px`, 640px 이상 `32px` (`px-6 sm:px-8`) |
| Page padding (Y) | `32px` (`py-8`) |
| Page max-width | `1280px` (`PageLayout` 기본) |
| 제목 아래 여백 | `32px` (`mb-8`, PageHeader) |
| 섹션 간격 | `24–32px` |
| 그리드 갭 | `24px` (`gap-6`) |

The ten primary views share an inset content panel in `src/App.tsx`: 0px top and 8px right/bottom margin, 16px corners, `bg-main-bg`, and a 1px border and `shadow-xs`. The sidebar shares the shell background (`shell-bg`); its current item uses `main-bg` with a border and `shadow-xs`. Its logo header uses 12px top and 8px bottom padding. Settings applies the same panel geometry in `SettingsLayout`, using `shell-bg` for its navigation/frame and `main-bg` for content. Its navigation starts with 12px top padding. Active roast uses 18px top padding (`pt-4.5`), 24px side padding, 12px bottom padding and no extra header gap; its windowed chart frame has no extra horizontal padding and uses 20px vertical padding to clear the legends. The chart retains fixed height with independently scrolling control/sensor panels. Dashboard overview and supporting panels use `main-bg` with 16px corners and thin `border` dividers. Windows 11 keeps native window decorations and uses `shell-bg` (`#F3F4F6`) for the titlebar with `primary` (`#101828`) text, applied in `src-tauri/src/window_chrome.rs`; Windows 10 falls back to a native light titlebar. The main window hides the titlebar icon and title on Windows; the taskbar and Alt+Tab still show both. These native colors follow the current light-only app theme. On macOS 11–15 the main window adds an empty compact unified toolbar so the native title sits beside the window controls instead of centered (titlebar 28→38pt); macOS 26 already left-aligns it, so no toolbar is added there (`src-tauri/src/browser_defaults.rs`).

Settings content is centered at a maximum of 680px, or 760px for roasting controls. In Sensor and RoR, each segmented control sits beside its label. Sections use 16px/24px medium headings, 32px spacing, and 16px rounded cards with thin row dividers. Row labels are 14px with 12px muted descriptions. Independent preferences use right-aligned switches; multi-selection uses left-aligned checkboxes and exclusive choices use radios. Profile forms place labels above inputs and pair business fields on wider screens.

Roasting stats is one card with 22px padding and a single divider above the records. The total uses `font-heading` at 48px with 18px units. Time added since the last visit, a reached goal and a new record are plain `success-text`, never badges. The goal bar is one 8px `success` track. The day grid has 9px cells, 3px gaps and `rounded-xs`, Monday first and without weekday labels, in five levels: `surface`, `grass-1`, `grass-2`, `grass-3`, `success`. Reached goals and the notes of the records appear on hover. Levels are quarters of the workspace's own roasting days, never fixed minutes. Weeks that do not fit drop off from the oldest side. The count, the bar and the new cells animate once per new total and not at all with reduced motion.

Authentication screens use the neutral `shell-bg` frame and a white `main-bg` inset panel with 16px corners. The panel is flush to the top of the window, with 8px on the left, right, and bottom, matching the content panel inset. Its header uses the sidebar logo spacing: 20px horizontal, 12px top, 8px bottom, and a 36px row. A slim header pairs the 24px FC logo and brand with a text-style language selector. The form is centered at a maximum of 340px; the outer screen scrolls on short windows. Login and signup share pill buttons and bordered rounded-xl fields, with no marketing panel or trial subtitle. The language selector uses the existing persisted locale preference before authentication.

---

## Components / primitives

패턴 소스는 `src/shared/ui/`. 아래는 outcome-level 규칙 — 구현 시 해당 파일 우선.

### PageLayout / PageHeader

```tsx
<PageLayout maxWidth={1280}>
  <PageHeader title="..." subtitle="..." actions={...} />
  {/* content */}
</PageLayout>
```

- **PageLayout:** `mx-auto w-full px-6 py-8 sm:px-8`, maxWidth 기본 `1280` (inline style — 동적 값 예외)
- **PageHeader:** `mb-8 flex flex-wrap items-end justify-between gap-4`
  - h1: `font-heading text-4xl font-normal leading-10 tracking-[0.24px] text-primary` (`mb-2` with a subtitle, `mb-0` without)
  - subtitle: `text-sm font-[450] leading-5 text-muted`
  - actions: `flex flex-wrap items-center gap-2`

### Button (the one text button)

`src/shared/ui/Button.tsx`. Screens pass layout classes only (`flex-1`, `min-w-24`, `w-full`); every look is a prop.

- `variant="primary"` (default): `bg-action text-on-action`, no border, `hover:opacity-85`.
- `variant="secondary"`: `bg-surface text-action`, 4% border, `hover:bg-surface-hover`.
- `variant="outline"`: `border-border bg-main-bg text-primary`, `hover:bg-surface`. Low-emphasis actions on the page background.
- `variant="danger"`: `bg-danger-bg text-danger`. Destructive actions.
- `size="md"` (default) `h-10 px-5 text-sm` | `size="sm"` `h-8 px-3 text-xs`.
- `shape="pill"` (default) `rounded-full` | `shape="rect"` `rounded-lg` — the form-modal footers that were square before.
- `font-[550]`, optional leading `icon` with `gap-2`, focus outline 2px, disabled 50% opacity.
- `PillButton` = `Button variant="primary"`. `SurfaceButton` = `Button variant="secondary"` with `size="sm"` default. New code uses `Button`.
- `ModalFooter` renders its cancel/primary pair from `Button`.

### IconButton (the one icon-only button)

`src/shared/ui/IconButton.tsx`. Give it an `aria-label`.

- `variant="ghost"` (default): transparent, `text-muted`, hover `bg-surface text-primary`. `variant="surface"`: `bg-surface`, hover `bg-surface-hover`.
- `size="sm"` 28px | `md` 32px (default) | `lg` 36px. One radius: `rounded-lg`.
- `tone="danger"`: red on hover — delete and remove actions.
- Disabled 50% opacity. Machine-control, roast screen and chart overlay buttons stay custom.

### LinkButton (the one text-only button)

`src/shared/ui/LinkButton.tsx`. No background, no padding.

- `variant="muted"` (default): `text-muted`, hover `text-primary`. Back links, "add item", "view all".
- `variant="underline"`: `text-secondary underline`. An inline link inside text or a form.
- `size="md"` 13px (default) | `sm` 12px. Leading icon goes in as a child.

### Chip (the one selectable chip)

`src/shared/ui/Chip.tsx`. A toggle, not an action: a filter ("show archived") or a suggested value in a form. Sets `aria-pressed`.

- `selected`: `border-action bg-action text-on-action`. Off: `border-border bg-input-bg text-secondary`.
- `rounded-full px-2.5 py-1 text-xs font-medium`. Leading icon goes in as a child.

### SegmentedControl (the one "pick one of N")

`src/shared/ui/SegmentedControl.tsx`, built on the Radix `ToggleGroup` wrapper. Takes `value`, `onValueChange`, `options`. Arrow keys move, Space/Enter selects.

- `variant="pill"` (default): gray `bg-surface` track, selected item `bg-main-bg text-action shadow-selected`, `h-7 text-xs`. `fill` stretches it across the container (form-modal modes).
- `variant="underline"`: page-level tabs on a bottom rule, selected `border-primary text-primary`, `text-[13px]`. The selected rule is as wide as its label, so the first tab lines up with the page title.
- Roast-screen toggles keep their own `ToggleGroup` styling.

### MenuItem (the one menu row)

`src/shared/ui/popover/MenuItem.tsx`. A row inside `PopoverContent`: icon, label, optional trailing mark.

- `rounded-lg px-2.5 py-2 text-[13px] text-primary`, hover `bg-surface`. `tone="danger"` for delete rows.
- Menus are a `Popover` with `MenuItem` rows; there is no separate dropdown-menu package.

### Status colors

State is colored with three token pairs, never with Tailwind's `red-*`, `amber-*`, `green-*` or `emerald-*`.

- Danger (error, delete, over limit): `text-danger`, `border-danger`, `bg-danger-bg`. Bad badges use `text-danger-text` for AA contrast on the tinted background.
- Warning (needs attention, low stock, unmapped): `text-warning`, `border-warning/40`, `bg-warning-bg`. A solid dot or bar is `bg-warning-solid`.
- Success (connected, saved): `text-success`, `bg-success-bg`. Good badges use `text-success-text` for AA contrast on the tinted background.
- Increase/decrease rule: positive KPI percentage changes are green (`text-success-text`), negative changes are red (`text-danger-text`), and zero/unavailable changes are neutral. Keep the existing percentage format and caption styling.
- Signed target differences: every nonzero positive value uses the default green `Badge` (`good`), and every nonzero negative value uses the same rounded `Badge` in red (`bad`), regardless of magnitude or metric. No separate tolerance-band styling. Zero (including values rounded to zero) and unavailable values use plain neutral text with no colored background. Preserve signs and formatting; do not add delta icons.
- Recurrence labels use a neutral badge with a small leading Lucide `Repeat2` icon.
- Completed fulfillment (except cancelled/refunded), delivered orders, confirmed dispatch, and completed schedule batches use a green `good` badge with a leading Lucide `CircleCheck` (11px, stroke 1.75). Shipped, pending, and in-progress states get no completion icon. Failed/delayed dispatch stays first with its attention icon. Numeric deltas and connection icons keep their own rules; green badges do not receive a check by default.
- `--color-phase-danger` belongs to the roast screen. It lives in `:root`, so only the `bg-(--color-phase-danger)` form generates CSS.

### Card (the one bordered surface)

`src/shared/ui/Card.tsx`: `rounded-2xl border border-border bg-main-bg`. `as="section"` for a titled region. Screens pass layout classes only.

- `padding="none"`: the content draws its own edges (tables, grids). Add `overflow-hidden` at the call site when rows must clip to the corners.
- `padding="sm"` (default) `p-4` · `md` `p-5` · `lg` `px-8 py-7` (detail panels) · `xl` `px-6 py-20` (empty and locked states).
- `SectionCard` is `Card as="section"` with a vertical stack.

### Small text styles (`src/shared/ui/form-styles.ts`)

- `inputCls`: the standard field, 40px, `rounded-xl`, `text-sm`. `inputSmCls`: the compact field for dense rows and inline editors, `rounded-md`, `text-[13px]`, same border and focus.
- `checkboxCls`: the one checkbox, 16px. `src/App.css` draws every checkbox and radio itself, so macOS and Windows match; do not use `accent-*` on them.
- `capsLabelCls`: the one small caps label, `text-[11px] font-semibold uppercase tracking-[0.4px] text-muted`. Table heads, stat captions, group names. `sectionLabelCls` is the same with `mb-1.5`.
- `formErrorCls`: field-level error text, `text-[11px] text-danger mt-1`. Pass margins through `cn(formErrorCls, 'm-0')`.
- `modalTitleCls`: the 20px (`text-xl`) title of a form modal without `ModalHeader` chrome.
- Loading indicator: `Spinner`. A refresh icon that turns while refreshing keeps its own `animate-spin`.

### Focus and auto-advance (`src/shared/lib/form-focus.ts`)

- A dialog opens with the cursor in its first empty field (`ModalShell`). `data-autofocus` overrides it; `focusFirstField={false}` turns it off for a dialog that opens by itself mid-roast.
- Picking a value moves to the next field inside a `form`, a dialog or `data-advance`. `SuggestInput`, `BeanCombobox`, `FormSelect`, `DateField` and `SearchableSelect` already do it. Typing and Enter in a plain input do not.
- A picker built from a button marks it `data-form-field` with `data-value` so it counts as a field.

### SearchField

`src/shared/ui/SearchField.tsx`: the one search box. 40px frame (`rounded-xl border border-border bg-input-bg`, same focus ring as `inputCls`), a 14px Lucide `Search` icon, and a borderless `text-sm` input. Props are the input's own (`value`, `onChange`, `placeholder`, `type`, `ref`, `aria-label`); `className` styles the frame, so pass width and margin only.

- Pass `type="search"` where the field is a search landmark. The browser's clear button is hidden.
- `disabled` dims the whole frame.
- Do not hand-build an icon plus input in a bordered div.

### ModalShell

- Overlay: `fixed inset-0 bg-[rgba(23,23,23,0.32)] backdrop-blur-sm flex items-center justify-center p-6 z-1000`
- Overlay click → close (`dismissable`, default true); content `stopPropagation`
- `role="dialog"` + `aria-labelledby` + `aria-modal`
- Panel chrome: `modalPanel` sizes in `src/shared/ui/modal-shell/modalPanel.ts` (`sm` ~420px confirm, `formSm`/`formMd`/`formLg`, `compare`, `settings`)
- Prefer `bg-main-bg` / `border-border` 시맨틱 토큰. 폼 모달은 `form-styles.ts`의 `modalHeaderChrome` / `modalFooterChrome`, 하단 버튼은 `ModalFooter`(`Button`)

### Badge

- `src/shared/ui/Badge.tsx` — read-only status pill (`rounded-full`)
- Tones: `neutral`, `soft`, `good`, `bad`, `warn`, `lavender`, `lavenderSoft`, `blue`, `yellow`, `muted`
- 크기: 11px/500, `py-0.5`; `sm`은 `px-1.5`, `md`는 `px-2`.
- 정상(`good`): `bg-success-bg text-success-text`. 위험(`bad`): `bg-danger-bg text-danger-text`.
- 그 외 시맨틱: `text-palette-*` / `bg-palette-*/12|15` 우선; 동적 색만 `color`/`bg` style 예외

### Icons (Lucide)

모든 아이콘 `lucide-react`, 기본 `strokeWidth={1.5}`. 색은 `currentColor` — 부모에 시맨틱 `text-*`.

| Variant | 박스 | 아이콘 색 | 용도 |
|---|---|---|---|
| **default** | `w-8.5 h-8.5 rounded-lg bg-surface` | `text-secondary` | KPI, 리스트 |
| **compact** | `w-8 h-8 rounded-lg bg-main-bg` | `text-muted` | 모달 옵션 행 |
| **accent** | `w-10 h-10 rounded-xl bg-palette-blue/12` | `text-palette-blue` | 모달 헤더 강조 |

### Dashboard metric panel

- 위치: `src/views/dashboard/components/KpiSection.tsx`, `KpiCard.tsx`
- 하나의 `bg-main-bg rounded-2xl border border-border` 패널. 큰 화면에서 로스팅량 2열 + 배치 수 1열, 다음 행에 평균 시간·선물가·월별 배치 3칸
- 각 셀 `p-6 lg:p-8`, 얇은 구분선. 값 `30px / 450 / 36px`, xl `48px / 350 / 48px`, 라벨 `16px / 450 / 24px`, 날짜 `12px`
- 전월/전일 종가 비교는 중성 텍스트. 증감을 성공·실패 색으로 단정하지 않음
- `MetricTrendChart`: 실제 기록 기반 일별/월별 선 차트. 로스팅 없는 날은 수량 0, 누락된 시간은 null; 단일 유효 관측값은 점으로 표시
- 날짜 범위는 이번 달 1일~오늘. 월별 배치는 최근 6개월 합계와 추이. 대시보드 제목은 24px / 500 / 32px

### Navigation / segmented controls

- 블렌드 구성 비율은 기존 색상 55%와 `main-bg` 45%를 섞은 부드러운 색상으로 구분한다. 목록·상세·원가 계산기에 같은 팔레트를 쓰고, 재고 부족 안내는 중성 톤으로 표시한다.
- 서비스 전체에서 스크롤바를 숨긴다. 휠·트랙패드·키보드 스크롤은 유지한다.
- Sidebar: 큰 화면 224px, 좌우 16px, 메뉴 192px. 항목 높이 32px, 반경 7.6px, 간격 4px. 글자 14px / 450, 선택 500 + `border-border bg-main-bg shadow-xs`
- 기간·타입 선택: `bg-surface-elevated` 36px track (p4/gap4), 28px pill (6px 12px). 선택 `bg-main-bg text-action shadow-selected`
- 테이블: 헤더 48px / 14px·500, 본문 14px·450 / py16, `border-divider`, hover `surface-elevated`
- `primary`는 본문 foreground이다. 주요 버튼의 검정/흰색은 `action`/`on-action`을 사용한다

### Form fields

- Shared: `src/shared/ui/form-styles.ts` — `inputCls`, `labelCls`, `selectCls`. 칩은 `Chip`, 탭은 `SegmentedControl`
- Label: `text-sm font-medium leading-5 text-primary`, 아래 여백 8px. 원래 대소문자 유지
- Input: 최소 40px, `rounded-xl border border-border bg-input-bg px-3 py-2 shadow-xs`, 14px / 450 / 20px. 포커스 `border-focus ring-3 ring-focus-ring`, 열린 Select도 같다. 오류는 `aria-invalid`로 표시하면 `border-danger`
- Select: Radix `src/shared/ui/select/Select.tsx` — `h-10 rounded-xl border border-border bg-input-bg text-sm font-[450] shadow-xs`, content `shadow-ring`
- Calendar: `src/shared/ui/calendar/Calendar.tsx` — day `w-9 h-9 rounded-lg text-[13px]`

---

## Page Patterns

1. **PageLayout**으로 페이지 감싸기
2. **PageHeader**로 제목 + 액션
3. 페이지 패널·카드·로딩/빈 상태: `rounded-2xl border border-border bg-main-bg`. 검색 필드: `h-10 rounded-xl border border-border bg-input-bg shadow-xs`
4. Primary CTA: **Button**; soft secondary: **Button variant="secondary"**; dashed “추가” 패턴은 로컬 dashed border
5. 아이콘: **Lucide** only, `strokeWidth={1.5}`
6. 로딩: **Spinner** (`src/shared/ui/Spinner.tsx`)
7. Body tracking 기본: `0.24px`. 버튼은 레퍼런스의 `0.14px`

**Dashboard** — 통합 지표·추이 패널 + 전체 너비 최근 로스팅 + 예정 배치/재고 알림 분할 패널
**History** — 필터/검색/CSV/테이블/페이지네이션. 목록 카드는 행 수에 맞춰 줄어들고 하단 페이지 컨트롤은 마지막 행 바로 아래에 붙는다. 목록이 남은 화면 높이를 넘을 때만 테이블 내부를 스크롤한다. 열 헤더와 하단 페이지 컨트롤은 계속 보인다. 페이지당 25개가 기본이며 하단에서 10/25/50/100개로 바꾸면 첫 페이지로 돌아간다. 검색·필터·정렬에도 같은 페이지 크기를 적용하며 화면을 떠나면 기본값으로 돌아간다.\
**Active Roast** — 센서 차트(ECharts) + 이벤트 + 머신 컨트롤  
**Bean / Profiles / Machines** — 마스터-디테일 (`MasterDetailLayout`): 1024px 미만 한 열, 이후 300px 목록 + 유동 상세, 1280px 이상 목록 350px. 상세는 큰 화면에서만 sticky
**Schedule** — 공통 페이지 제목 + 일·주·월 토글, 테두리 패널 안 날짜 탐색·캘린더. 배치 목록은 패널 안에서 독립 스크롤

**Inventory** (생두·블렌드·원두·완제품, 주문의 완제품 탭) — 네 탭이 같은 규칙을 쓴다. 탭 줄 오른쪽에 검색과 `⋯`(보관·숨김 보기), 제목 아래에 합계 한 줄. 목록은 `DenseList` + `denseRowCls`(38px, 숫자는 우측 정렬), 행 안에 버튼을 두지 않는다. 행을 누르면 `InspectorLayout` 옆 패널이 열리고 조정·입고·삭제·이력(`LedgerHistory`)은 모두 그 안에 있다. 패널 안 입력은 `InlineForm`(Enter 저장, Escape 닫기). 목록이 비어 있으면 빈 화면 대신 `FirstEntry`를 쓴다. 왼쪽은 추가 창과 같은 입력 칸과 저장 버튼 하나, 오른쪽은 적는 대로 채워지는 행 미리 보기다. 이때 제목 옆 추가 버튼과 검색은 숨긴다. 먼저 있어야 할 것이 없으면 `EntryBlocked`로 그 한 가지만 안내한다.

Machine cards and week-view days support Tab focus and Enter/Space selection, announce their selected state, and show an inset outline only for keyboard focus. History compare checkboxes identify the roast, date/time and batch numbers and announce selection while preserving the colored indicators.

**Pricing** — 16px 패널 제목·30px/48px 결과 수치. 1280px 이상 원가/판매가 2열, 작은 화면 한 열

---

## History PDF

- `@react-pdf/renderer`, A4 portrait, white paper. Title and right-aligned date share one row above the chart, compact BT/ET/BT RoR/ET RoR legend aligned to the right inside the top of the temperature plot; no summary cards, notes, or footer. Center the logo on the paper as a 5% opacity watermark in a separate background layer behind transparent chart imagery.
- Print axes and event labels use SUIT at 8pt. Label every time axis and the temperature, RoR, and control value axes. Control sections use horizontal grid lines without vertical borders, with their name only on the left value axis and value ticks every 10 units. The gap between complete sections, including axis labels, equals half the horizontal page margin; shared point dimensions live in `src/shared/lib/roast-pdf-layout.ts`.
- Include stored ET RoR when available; do not reconstruct missing historical samples. Fit both RoR channels in the shared display-unit range. Export all graph curves and matching legend swatches as solid lines. Use thin dashed horizontal grid lines at 50% opacity.
- Print the saved roast from Charge to Drop with Charge, TP, Yellow, FC Start/End, and Drop curve callouts when recorded. Use a PDF-specific callout renderer that measures SUIT text before placing labels and leader endpoints and separates overlapping labels. Omit reference curves and phase fills. Each recorded machine control gets its own plot and value axis; omit absent channels and retain recorded zeros. Preserve physical units and missing samples. Gas uses recorded Heat set when present; otherwise label measured heating as Heat. If feedback is absent, show acknowledged control writes as set values, beginning at the first recorded command. Never substitute measured heating for a recorded command.
- Use bundled static SUIT with Noto CJK fallback for PDF text. Load the renderer only when exporting; keep the existing raster chart and native save flow.

## Dark Mode

Removed on 2026-11-29: no `html.dark` token block and no `dark:` classes. Do not add `dark:` variants. When dark mode comes back it is one token block in `src/App.css`; components keep using semantic classes (`text-primary`, `bg-surface`, `border-border`).

---

## CSS Architecture

- **Tailwind CSS v4** (`@import "tailwindcss"`, `@tailwindcss/vite`)
- **shadcn-style** `cn()` 클래스 병합 (`@shared/lib/cn`)
- 스타일: Tailwind utility 우선. **인라인 `style` 금지** (예외: 동적 maxWidth, 동적 Badge 색 등)
- **테마 인식 색 hex 하드코딩 금지** — `text-palette-blue`, `border-border` 사용
- `@theme`에 커스텀 토큰 등록; `:root`에서 런타임 값 오버라이드
- `shadow-(--shadow-inset)`, `font-(--font-display)` 문법
- `font-variant-numeric` 전역 — 재선언 금지

---

## Asset References

| 리소스 | 위치 |
|---|---|
| Inter (Latin primary) | `public/fonts/InterVariable.woff2` |
| SUIT (한글 폴백) | `public/fonts/SUIT-Variable.woff2` |
| Inconsolata (로스팅 숫자) | `public/fonts/Inconsolata-Variable.woff2` |
| Icons | `lucide-react` |

---

## Code map

| What | Where |
|---|---|
| CSS variables (SSoT values) | `src/App.css` |
| This doc (agent design SSoT) | `DESIGN.md` |
| UI primitives | `src/shared/ui/` |
| Sensor/phase CSS var consumers | `src/features/active-roast/lib/colors.ts` |
| PageLayout / PageHeader | `src/shared/ui/PageLayout.tsx`, `PageHeader.tsx` |
| Button (PillButton / SurfaceButton aliases) | `src/shared/ui/Button.tsx` |
| ModalShell / modalPanel | `src/shared/ui/modal-shell/` |
| Badge / form-styles | `src/shared/ui/Badge.tsx`, `form-styles.ts` |
| SearchField | `src/shared/ui/SearchField.tsx` |
| KPI card | `src/views/dashboard/components/KpiCard.tsx` |
| Calendar / Select | `src/shared/ui/calendar/`, `src/shared/ui/select/` |
