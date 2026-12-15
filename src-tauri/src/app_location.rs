//! macOS: 앱을 `/Applications`로 옮긴다.
//!
//! 업데이터는 설치된 `.app`을 같은 볼륨에서 rename으로 교체한다. DMG(`/Volumes/…`)나
//! App Translocation(격리된 앱을 읽기 전용 임시 경로에서 실행)에서 띄운 앱은 그 볼륨이 읽기
//! 전용이라 교체가 실패하고, 권한 오류가 아니므로 관리자 권한 요청도 뜨지 않는다.
//! 그런 경우에만 옮기기를 권한다 — `~/Applications`나 쓰기 가능한 외장 디스크는 업데이트가
//! 되므로 건드리지 않는다.
//!
//! 이동은 복사본을 서명 검증까지 마친 뒤에만 기존 앱과 바꾸고, 그 다음에만 종료한다.
//! 어느 단계든 실패하면 지금 위치에서 계속 실행된다.

#[cfg(any(target_os = "macos", test))]
use std::path::{Path, PathBuf};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppLocationStatus {
    /// 지금 위치에서는 업데이트를 설치할 수 없어 `/Applications`로 옮겨야 한다.
    needs_move: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveOutcome {
    /// 사용자가 관리자 암호 창을 취소했다. 앱은 그대로 실행된다.
    cancelled: bool,
}

#[cfg(any(target_os = "macos", test))]
const APPLICATIONS: &str = "/Applications";

/// 실행 파일이 든 `.app`.
#[cfg(any(target_os = "macos", test))]
fn bundle_of(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|path| path.extension().is_some_and(|ext| ext == "app"))
        .map(Path::to_path_buf)
}

#[cfg(any(target_os = "macos", test))]
fn is_translocated(bundle: &Path) -> bool {
    bundle
        .components()
        .any(|part| part.as_os_str() == "AppTranslocation")
}

/// 업데이터가 이 위치에서 앱을 교체할 수 없는 경우만 `true`.
#[cfg(any(target_os = "macos", test))]
fn needs_move(bundle: &Path, on_read_only_volume: bool) -> bool {
    !bundle.starts_with(APPLICATIONS) && (on_read_only_volume || is_translocated(bundle))
}

#[cfg(any(target_os = "macos", test))]
fn destination_for(bundle: &Path) -> Option<PathBuf> {
    Some(Path::new(APPLICATIONS).join(bundle.file_name()?))
}

#[cfg(any(target_os = "macos", test))]
fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', r"'\''"))
}

#[cfg(any(target_os = "macos", test))]
fn applescript_string(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', r"\\").replace('"', "\\\""))
}

/// 복사 → 격리 속성 제거 → 서명 검증 → 기존 앱과 교체. 교체에 실패하면 기존 앱을 되돌린다.
/// 격리 속성이 남아 있으면 옮긴 앱도 다시 Translocation되어 같은 문제가 반복된다.
#[cfg(any(target_os = "macos", test))]
fn install_script(source: &Path, destination: &Path) -> Option<String> {
    let parent = destination.parent()?;
    let name = destination.file_name()?.to_str()?;
    let staged = parent.join(format!(".{name}.moving"));
    let previous = parent.join(format!(".{name}.previous"));
    let [source, destination, staged, previous] =
        [source, destination, staged.as_path(), previous.as_path()]
            .map(|path| path.to_str().map(shell_quote));
    Some(format!(
        "set -e\n\
         src={}\ndest={}\nstaged={}\nprevious={}\n\
         trap '/bin/rm -rf \"$staged\"' EXIT\n\
         /bin/rm -rf \"$staged\" \"$previous\"\n\
         /usr/bin/ditto \"$src\" \"$staged\"\n\
         /usr/bin/xattr -dr com.apple.quarantine \"$staged\" 2>/dev/null || true\n\
         /usr/bin/codesign --verify --deep --strict \"$staged\"\n\
         if [ -e \"$dest\" ]; then /bin/mv \"$dest\" \"$previous\"; fi\n\
         if /bin/mv \"$staged\" \"$dest\"; then\n\
         /bin/rm -rf \"$previous\"\n\
         else\n\
         if [ -e \"$previous\" ]; then /bin/mv \"$previous\" \"$dest\"; fi\n\
         exit 1\n\
         fi\n",
        source?, destination?, staged?, previous?
    ))
}

/// 지금 프로세스가 끝난 뒤 옮긴 앱을 연다. 먼저 열면 single-instance가 새 앱을 바로 종료시킨다.
#[cfg(any(target_os = "macos", test))]
fn relaunch_script(pid: u32, destination: &Path) -> Option<String> {
    Some(format!(
        "while /bin/kill -0 {pid} 2>/dev/null; do /bin/sleep 0.2; done\n/usr/bin/open {}\n",
        shell_quote(destination.to_str()?)
    ))
}

#[cfg(target_os = "macos")]
mod native {
    use super::*;
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::process::{Command, Stdio};

    pub(super) fn current_bundle() -> Option<PathBuf> {
        bundle_of(&std::env::current_exe().ok()?)
    }

    fn is_read_only_volume(path: &Path) -> bool {
        let Ok(c_path) = CString::new(path.as_os_str().as_bytes()) else {
            return false;
        };
        let mut stats: libc::statvfs = unsafe { std::mem::zeroed() };
        // SAFETY: c_path는 NUL로 끝나는 경로이고 stats는 호출 동안 유효하다.
        let status = unsafe { libc::statvfs(c_path.as_ptr(), &mut stats) };
        status == 0 && stats.f_flag & libc::ST_RDONLY != 0
    }

    fn can_write(path: &Path) -> bool {
        let Ok(c_path) = CString::new(path.as_os_str().as_bytes()) else {
            return false;
        };
        // SAFETY: c_path는 NUL로 끝나는 경로다.
        unsafe { libc::access(c_path.as_ptr(), libc::W_OK) == 0 }
    }

    pub(super) fn bundle_needing_move() -> Option<PathBuf> {
        let bundle = current_bundle()?;
        needs_move(&bundle, is_read_only_volume(&bundle)).then_some(bundle)
    }

    pub(super) enum Install {
        Done,
        Cancelled,
    }

    /// `/Applications`에 쓸 수 없으면(관리자가 아닌 계정) 업데이터처럼 관리자 암호를 묻는다.
    pub(super) fn install(script: &str) -> Result<Install, String> {
        let output = if can_write(Path::new(APPLICATIONS)) {
            Command::new("/bin/sh").args(["-c", script]).output()
        } else {
            let apple_script = format!(
                "do shell script {} with administrator privileges",
                applescript_string(script)
            );
            Command::new("/usr/bin/osascript")
                .args(["-e", &apple_script])
                .output()
        }
        .map_err(|error| error.to_string())?;

        if output.status.success() {
            return Ok(Install::Done);
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        // osascript: "User canceled. (-128)"
        if stderr.contains("(-128)") {
            return Ok(Install::Cancelled);
        }
        Err(format!("install failed: {}", stderr.trim()))
    }

    pub(super) fn schedule_relaunch(script: &str) -> Result<(), String> {
        Command::new("/bin/sh")
            .args(["-c", script])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub fn app_location_status() -> AppLocationStatus {
    #[cfg(target_os = "macos")]
    let needs_move = !cfg!(debug_assertions) && native::bundle_needing_move().is_some();
    #[cfg(not(target_os = "macos"))]
    let needs_move = false;
    AppLocationStatus { needs_move }
}

/// 성공하면 앱을 종료하고 `/Applications`의 앱을 다시 연다. 사이드카는 `RunEvent::Exit`에서 정리된다.
/// 복사와 관리자 암호 창이 몇 초 걸리므로 메인 스레드 밖에서 실행한다.
#[tauri::command]
pub async fn move_to_applications(app: tauri::AppHandle) -> Result<MoveOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || move_and_relaunch(app))
        .await
        .map_err(|error| error.to_string())?
}

fn move_and_relaunch(app: tauri::AppHandle) -> Result<MoveOutcome, String> {
    #[cfg(target_os = "macos")]
    {
        let source = native::bundle_needing_move().ok_or("app does not need to move")?;
        let destination = destination_for(&source).ok_or("app path has no name")?;
        let install = install_script(&source, &destination).ok_or("app path is not UTF-8")?;
        if let native::Install::Cancelled = native::install(&install)? {
            return Ok(MoveOutcome { cancelled: true });
        }
        let relaunch =
            relaunch_script(std::process::id(), &destination).ok_or("app path is not UTF-8")?;
        native::schedule_relaunch(&relaunch)?;
        tauri_plugin_single_instance::destroy(&app);
        app.exit(0);
        Ok(MoveOutcome { cancelled: false })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("only supported on macOS".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXE: &str = "First Crack.app/Contents/MacOS/roastery-agent";

    fn bundle(dir: &str) -> PathBuf {
        bundle_of(&Path::new(dir).join(EXE)).unwrap()
    }

    #[test]
    fn finds_the_bundle_of_the_executable() {
        assert_eq!(
            bundle("/Volumes/First Crack"),
            Path::new("/Volumes/First Crack/First Crack.app")
        );
        assert!(bundle_of(Path::new("/usr/local/bin/roastery-agent")).is_none());
    }

    #[test]
    fn moves_only_where_the_updater_cannot_replace_the_app() {
        assert!(needs_move(&bundle("/Volumes/First Crack"), true));
        assert!(needs_move(
            &bundle("/private/var/folders/x/T/AppTranslocation/UUID/d"),
            false
        ));
        assert!(!needs_move(&bundle("/Applications"), false));
        // 업데이트가 되는 위치는 그대로 둔다.
        assert!(!needs_move(&bundle("/Users/a/Applications"), false));
        assert!(!needs_move(&bundle("/Users/a/Downloads"), false));
        assert!(!needs_move(&bundle("/Volumes/External"), false));
    }

    #[test]
    fn installs_under_the_same_name_in_applications() {
        assert_eq!(
            destination_for(&bundle("/Volumes/First Crack")).unwrap(),
            Path::new("/Applications/First Crack.app")
        );
    }

    #[test]
    fn quotes_paths_for_the_shell() {
        assert_eq!(
            shell_quote("/Volumes/It's/A.app"),
            r"'/Volumes/It'\''s/A.app'"
        );
        assert_eq!(applescript_string("a \"b\" \\c"), r#""a \"b\" \\c""#);
    }

    #[test]
    fn verifies_the_copy_before_replacing_the_installed_app() {
        let script = install_script(
            Path::new("/Volumes/First Crack/First Crack.app"),
            Path::new("/Applications/First Crack.app"),
        )
        .unwrap();
        assert!(script.contains("staged='/Applications/.First Crack.app.moving'"));
        let verify = script.find("codesign --verify").unwrap();
        let replace = script.find("/bin/mv \"$dest\" \"$previous\"").unwrap();
        assert!(script.find("ditto").unwrap() < verify);
        assert!(script.find("com.apple.quarantine").unwrap() < verify);
        assert!(verify < replace);
        assert!(script.starts_with("set -e\n"));
    }

    #[test]
    fn relaunches_after_this_process_exits() {
        let script = relaunch_script(42, Path::new("/Applications/First Crack.app")).unwrap();
        assert!(script.starts_with("while /bin/kill -0 42 "));
        assert!(script.ends_with("/usr/bin/open '/Applications/First Crack.app'\n"));
    }
}
