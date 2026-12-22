use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, PoisonError,
    },
};

use tauri::{AppHandle, Manager, Runtime};

// Serializes stale-temp cleanup with in-flight replaces so cleanup never removes a live temp.
static REPLACE_LOCK: Mutex<()> = Mutex::new(());
static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

// One safe path component. Deliberately not UUID-only: a legacy or restored session id that fails
// this check would stop its recording, which is worse than the crash window this command closes.
fn is_safe_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// The names tsv-writer.ts writes: `session_<id>.tsv` and `bbp_<id>.tsv`.
pub fn is_roast_file_name(name: &str) -> bool {
    name.strip_suffix(".tsv")
        .and_then(|stem| {
            stem.strip_prefix("session_")
                .or_else(|| stem.strip_prefix("bbp_"))
        })
        .is_some_and(is_safe_id)
}

/// `<name>.<pid>-<n>.tmp` never matches `session_*.tsv` / `bbp_*.tsv`.
fn write_temp(dir: &Path, name: &str, contents: &[u8]) -> io::Result<PathBuf> {
    let temp = dir.join(format!(
        "{name}.{}-{}.tmp",
        std::process::id(),
        NEXT_TEMP.fetch_add(1, Ordering::Relaxed)
    ));
    let written = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .and_then(|mut file| {
            file.write_all(contents)?;
            file.sync_all()
        });
    match written {
        Ok(()) => Ok(temp),
        Err(error) => {
            let _ = fs::remove_file(&temp);
            Err(error)
        }
    }
}

fn commit_temp(dir: &Path, temp: &Path, name: &str) -> io::Result<()> {
    if let Err(error) = fs::rename(temp, dir.join(name)) {
        let _ = fs::remove_file(temp);
        return Err(error);
    }
    // Persist the rename itself; best effort because not every filesystem allows it.
    #[cfg(unix)]
    if let Ok(directory) = fs::File::open(dir) {
        let _ = directory.sync_all();
    }
    Ok(())
}

/// Temps left behind by a crash during an earlier replace of the same file.
fn remove_stale_temps(dir: &Path, name: &str) {
    let prefix = format!("{name}.");
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        if file_name
            .to_str()
            .is_some_and(|file| file.starts_with(&prefix) && file.ends_with(".tmp"))
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Replaces `dir/name` so a crash leaves either the old or the new contents, never a truncated file.
pub fn replace_in_dir(dir: &Path, name: &str, contents: &[u8]) -> Result<(), String> {
    if !is_roast_file_name(name) {
        return Err(format!("invalid roast file name: {name:?}"));
    }
    let _guard = REPLACE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    remove_stale_temps(dir, name);
    write_temp(dir, name, contents)
        .and_then(|temp| commit_temp(dir, &temp, name))
        .map_err(|error| format!("roast file replace failed: {name}: {error}"))
}

/// Same directory as plugin-fs `BaseDirectory.AppLocalData` (both use `app_local_data_dir`).
#[tauri::command]
pub async fn replace_roast_file<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    contents: String,
) -> Result<(), String> {
    if !is_roast_file_name(&name) {
        return Err(format!("invalid roast file name: {name:?}"));
    }
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("roast file replace failed: {name}: {error}"))?;
    tauri::async_runtime::spawn_blocking(move || replace_in_dir(&dir, &name, contents.as_bytes()))
        .await
        .map_err(|error| format!("roast file replace failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";

    fn rows(n: usize) -> String {
        format!("time\tbt\n{}", "1.00\t150\n".repeat(n))
    }

    fn entries(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn replaces_contents_without_leaving_a_temp() {
        let dir = tempfile::tempdir().unwrap();
        let name = format!("session_{ID}.tsv");
        replace_in_dir(dir.path(), &name, rows(3600).as_bytes()).unwrap();
        replace_in_dir(dir.path(), &name, rows(10).as_bytes()).unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join(&name)).unwrap(),
            rows(10)
        );
        assert_eq!(entries(dir.path()), vec![name]);
    }

    #[test]
    fn crash_before_rename_keeps_old_rows_and_next_replace_removes_the_temp() {
        let dir = tempfile::tempdir().unwrap();
        let name = format!("session_{ID}.tsv");
        replace_in_dir(dir.path(), &name, rows(3600).as_bytes()).unwrap();
        // Process dies after the temp is synced but before the rename.
        let temp = write_temp(dir.path(), &name, rows(10).as_bytes()).unwrap();
        assert!(temp.exists());
        assert_eq!(
            fs::read_to_string(dir.path().join(&name)).unwrap(),
            rows(3600)
        );

        replace_in_dir(dir.path(), &name, rows(20).as_bytes()).unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join(&name)).unwrap(),
            rows(20)
        );
        assert_eq!(entries(dir.path()), vec![name]);
    }

    #[test]
    fn failed_rename_returns_an_error_and_removes_the_temp() {
        let dir = tempfile::tempdir().unwrap();
        let name = format!("bbp_{ID}.tsv");
        // A non-empty directory at the target makes the rename fail on every platform.
        fs::create_dir(dir.path().join(&name)).unwrap();
        fs::write(dir.path().join(&name).join("keep"), "x").unwrap();
        let error = replace_in_dir(dir.path(), &name, b"new").unwrap_err();
        assert!(error.starts_with("roast file replace failed:"), "{error}");
        assert_eq!(entries(dir.path()), vec![name]);
    }

    #[test]
    fn leaves_other_files_and_their_temps_alone() {
        let dir = tempfile::tempdir().unwrap();
        let other_temp = format!("bbp_{ID}.tsv.1-1.tmp");
        fs::write(dir.path().join(&other_temp), "other").unwrap();
        replace_in_dir(dir.path(), "bbp_inprogress.tsv", b"wait").unwrap();
        assert_eq!(
            entries(dir.path()),
            vec![other_temp, "bbp_inprogress.tsv".to_string()]
        );
    }

    #[test]
    fn accepts_only_names_the_app_writes() {
        for name in [
            format!("session_{ID}.tsv"),
            format!("bbp_{ID}.tsv"),
            "bbp_inprogress.tsv".to_string(),
            "session_legacy-ID_1.tsv".to_string(),
        ] {
            assert!(is_roast_file_name(&name), "{name}");
        }
        for name in [
            String::new(),
            "..".to_string(),
            format!("../session_{ID}.tsv"),
            format!("session_{ID}.tsv/.."),
            format!("sub/session_{ID}.tsv"),
            format!("sub\\session_{ID}.tsv"),
            format!("/tmp/session_{ID}.tsv"),
            format!("C:\\session_{ID}.tsv"),
            format!("session_{ID}.tsv\0"),
            format!("session_{ID}.TSV"),
            format!("session_{ID}.csv"),
            format!("session_{ID}.tsv.tmp"),
            "session_.tsv".to_string(),
            "session_a.b.tsv".to_string(),
            "session_a b.tsv".to_string(),
            format!("session_{}.tsv", "a".repeat(65)),
            format!("profile_{ID}.tsv"),
            format!("Session_{ID}.tsv"),
            "bbp_inprogress.tsv.tmp".to_string(),
            "settings.json".to_string(),
        ] {
            assert!(!is_roast_file_name(&name), "{name:?}");
            assert!(replace_in_dir(Path::new("/nonexistent"), &name, b"x").is_err());
        }
    }
}
