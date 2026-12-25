# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_all, collect_submodules, collect_dynamic_libs

datas = []
binaries = []
hiddenimports = []

for pkg in ('aiohttp', 'multidict', 'yarl', 'aiosignal', 'frozenlist',
            'bleak', 'pymodbus', 'websockets', 'Phidget22', 'usb', 'libusb_package'):
    d, b, h = collect_all(pkg)
    datas += d; binaries += b; hiddenimports += h

# snap7: python-snap7 wheel은 snap7.dll/libsnap7.so를 패키지 내부에 동봉한다.
# pyinstaller-hooks-contrib의 훅 버전에 따라 자동 수집이 누락될 수 있으므로 명시 (W7).
binaries += collect_dynamic_libs('snap7')

hiddenimports += [
    'serial.tools.list_ports',
    'serial.tools.list_ports_posix',
    # Windows 빌드에서 comports()가 ImportError로 빈 배열을 내는 것 방지 (H10)
    'serial.tools.list_ports_windows',
    'snap7',
    'adapters.virtual',
    'adapters.modbus',
    'adapters.phidget',
    'adapters.s7',
    'adapters.kaleido',
    'adapters.kaleido_link',
    'adapters.probat_ws',
    'adapters.aillio_r2',
    'adapters.santoker_rx',
    'adapters.phidget_modbus',
]

a = Analysis(
    ['main.py'],
    pathex=['.'],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    # onedir: 라이브러리는 실행 파일 옆 _internal/에 풀린 채 배포한다. onefile은 실행할 때마다
    # 임시 폴더에 풀고, 부트로더와 Python 두 프로세스로 돌아 부트로더만 죽는 좀비를 남겼다.
    exclude_binaries=True,
    name='sidecar',
    debug=False,
    strip=False,
    upx=False,
    # console=True 유지 필수: tauri-plugin-shell이 CREATE_NO_WINDOW로 스폰하므로
    # 창은 뜨지 않으며, stdout/stderr 드레인(lib.rs)이 이 설정에 의존한다.
    # False(windowed)로 바꾸면 PyInstaller가 sys.stdout/stderr를 None으로 만들어
    # logging.basicConfig 등에서 예외 발생 → 회귀 위험 (W1).
    console=True,
    target_arch=None,  # 빌드 머신 네이티브 아키텍처 사용 (CI 매트릭스에서 aarch64/x86_64 각자 빌드)
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name='sidecar',
)
