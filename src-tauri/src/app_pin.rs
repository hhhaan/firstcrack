//! 첫 실행 안내의 앱 고정: macOS는 Dock에 추가, Windows는 작업 표시줄에 고정하는 방법 안내.
//!
//! macOS에는 Dock 고정 공개 API가 없다. `com.apple.dock`의 `persistent-apps`에 항목을 더하고
//! Dock을 재시작하는 방법뿐이라 사용자가 버튼을 눌렀을 때만 실행한다.
//! Windows는 이미 고정됐는지만 보고 아무것도 바꾸지 않는다.

#[cfg(any(target_os = "macos", target_os = "windows", test))]
use std::path::Path;
#[cfg(any(target_os = "macos", all(test, unix)))]
use std::path::PathBuf;

/// 실행 파일이 든 `.app`. `/Applications` 밖(DMG, App Translocation, dev 빌드)이면 `None` —
/// 그 경로로 고정하면 나중에 깨진 아이콘이 남는다.
#[cfg(any(target_os = "macos", all(test, unix)))]
fn installed_bundle(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|path| path.extension().is_some_and(|ext| ext == "app"))
        .filter(|path| path.starts_with("/Applications"))
        .map(Path::to_path_buf)
}

/// `defaults write … -array-add`에 넘기는 plist 조각.
#[cfg(any(target_os = "macos", all(test, unix)))]
fn dock_tile(bundle: &Path, identifier: &str) -> Option<String> {
    // URL이 공백·`<`·비ASCII를 인코딩한다. XML에서 남는 특수 문자는 `&`뿐이다.
    let url = tauri::Url::from_directory_path(bundle).ok()?.as_str().replace('&', "&amp;");
    Some(format!(
        "<dict><key>tile-data</key><dict>\
         <key>bundle-identifier</key><string>{identifier}</string>\
         <key>file-data</key><dict>\
         <key>_CFURLString</key><string>{url}</string>\
         <key>_CFURLStringType</key><integer>15</integer>\
         </dict></dict><key>tile-type</key><string>file-tile</string></dict>"
    ))
}

#[cfg(target_os = "macos")]
mod native {
    use std::process::Command;

    fn run(program: &str, args: &[&str]) -> Result<String, String> {
        let output = Command::new(program).args(args).output().map_err(|error| error.to_string())?;
        if !output.status.success() {
            return Err(format!("{program} failed: {}", String::from_utf8_lossy(&output.stderr).trim()));
        }
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }

    /// 목록을 읽지 못하면 `Err`. 키가 없을 때 `-array-add`를 하면 우리 항목만 든 새 목록이
    /// 생겨 기본 Dock 아이콘이 사라질 수 있으므로, 읽기가 성공해야만 쓴다.
    fn is_pinned(identifier: &str) -> Result<bool, String> {
        run("/usr/bin/defaults", &["read", "com.apple.dock", "persistent-apps"])
            .map(|apps| apps.contains(&format!("\"{identifier}\"")))
    }

    fn bundle() -> Option<std::path::PathBuf> {
        super::installed_bundle(&std::env::current_exe().ok()?)
    }

    pub fn can_pin(identifier: &str) -> bool {
        bundle().is_some() && is_pinned(identifier) == Ok(false)
    }

    pub fn pin(identifier: &str) -> Result<(), String> {
        if is_pinned(identifier)? {
            return Ok(());
        }
        let tile = bundle()
            .and_then(|path| super::dock_tile(&path, identifier))
            .ok_or("app is not installed in /Applications")?;
        run("/usr/bin/defaults", &["write", "com.apple.dock", "persistent-apps", "-array-add", &tile])?;
        // 회사가 관리하는 Mac은 쓰기가 성공해도 관리 값이 이긴다. 그때는 Dock을 재시작하지 않는다.
        if !is_pinned(identifier)? {
            return Err("Dock settings did not change".into());
        }
        run("/usr/bin/killall", &["Dock"]).map(|_| ())
    }
}

/// Windows가 작업 표시줄에 고정한 앱마다 이 폴더에 바로 가기를 둔다. 이름이 겹치면 뒤에 번호가 붙는다.
/// 읽지 못하면 고정되지 않은 것으로 본다 — 안내만 하므로 틀려도 바뀌는 것이 없다.
#[cfg(any(target_os = "windows", test))]
fn on_taskbar(pinned_dir: &Path, product_name: &str) -> bool {
    std::fs::read_dir(pinned_dir).is_ok_and(|entries| {
        entries.flatten().any(|entry| {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            name.starts_with(&product_name.to_lowercase()) && name.ends_with(".lnk")
        })
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PinTarget {
    #[cfg(target_os = "macos")]
    Dock,
    #[cfg(target_os = "windows")]
    Taskbar,
}

/// 안내할 곳. 설치된 앱이 아니거나 이미 고정돼 있으면 `None`.
#[tauri::command(async)]
pub fn app_pin_target(app: tauri::AppHandle) -> Option<PinTarget> {
    #[cfg(target_os = "macos")]
    return native::can_pin(&app.config().identifier).then_some(PinTarget::Dock);
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        // dev 실행 파일을 고정하면 개발 서버 없이 빈 창이 뜬다.
        if cfg!(debug_assertions) {
            return None;
        }
        let pinned_dir = app
            .path()
            .data_dir()
            .ok()?
            .join("Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar");
        (!on_taskbar(&pinned_dir, &app.package_info().name)).then_some(PinTarget::Taskbar)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = app;
        None
    }
}

#[tauri::command(async)]
pub fn pin_to_dock(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return native::pin(&app.config().identifier);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Dock is macOS only".into())
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::{dock_tile, installed_bundle, on_taskbar};
    use std::path::Path;

    #[test]
    fn only_installed_apps_are_eligible() {
        let exe = |root: &str| format!("{root}/First Crack.app/Contents/MacOS/app");
        assert_eq!(
            installed_bundle(Path::new(&exe("/Applications"))).as_deref(),
            Some(Path::new("/Applications/First Crack.app"))
        );
        assert!(installed_bundle(Path::new(&exe("/Volumes/First Crack"))).is_none());
        assert!(installed_bundle(Path::new(&exe("/private/var/folders/x/AppTranslocation/y/d"))).is_none());
        assert!(installed_bundle(Path::new("/repo/src-tauri/target/debug/app")).is_none());
    }

    #[test]
    fn tile_escapes_the_path() {
        let tile = dock_tile(Path::new("/Applications/A & B.app"), "com.example").unwrap();
        assert!(tile.contains("<string>file:///Applications/A%20&amp;%20B.app/</string>"));
        assert!(tile.contains("<string>com.example</string>"));
    }

    #[test]
    fn finds_the_taskbar_shortcut() {
        let dir = tempfile::tempdir().unwrap();
        let add = |name: &str| std::fs::write(dir.path().join(name), "").unwrap();
        assert!(!on_taskbar(&dir.path().join("missing"), "First Crack"));
        add("Google Chrome.lnk");
        add("First Crack.txt");
        assert!(!on_taskbar(dir.path(), "First Crack"));
        add("First Crack (2).lnk");
        assert!(on_taskbar(dir.path(), "First Crack"));
    }
}
