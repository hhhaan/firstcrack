//! Web bundle override (proof of concept, debug builds only).
//!
//! Serves the frontend from a directory on disk instead of the assets compiled into
//! the binary. The files still go through Tauri's own asset protocol, so the page
//! origin (`tauri://localhost`, `http://tauri.localhost` on Windows) and everything
//! stored under it stay the same.
//!
//! Scope of the proof: an operator places a built `dist` in
//! `<app local data>/web-bundles/active` by hand. Download, signature verification
//! and rollback are not part of it. See `docs/agent/web-bundle-poc.md`.

use std::borrow::Cow;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::utils::config::WebviewUrl;
use tauri::{App, Assets, Context, Manager, Runtime};

/// Location of the active bundle, relative to the app local data directory.
const ACTIVE_BUNDLE_DIR: [&str; 2] = ["web-bundles", "active"];

/// Why a directory was not used as the frontend.
#[derive(Debug, PartialEq, Eq)]
pub enum BundleRejection {
    /// No directory at the expected location. The normal case.
    Absent,
    /// A window's start document is not in the bundle.
    MissingEntry(String),
    Unreadable(String),
}

/// A frontend build read fully into memory.
///
/// Reading once at startup means every request in one run sees the same build, and a
/// request path is only ever a map lookup, never a filesystem path.
#[derive(Debug)]
pub struct WebBundle {
    files: HashMap<String, Vec<u8>>,
}

impl WebBundle {
    /// Reads `dir` and accepts it only if every key in `required_entries` is present.
    pub fn load(dir: &Path, required_entries: &[AssetKey]) -> Result<Self, BundleRejection> {
        if !dir.is_dir() {
            return Err(BundleRejection::Absent);
        }
        let mut files = HashMap::new();
        collect_files(dir, dir, &mut files)
            .map_err(|error| BundleRejection::Unreadable(error.to_string()))?;
        for entry in required_entries {
            if !files.contains_key(entry.as_ref()) {
                return Err(BundleRejection::MissingEntry(entry.as_ref().to_owned()));
            }
        }
        Ok(Self { files })
    }

    fn get(&self, key: &AssetKey) -> Option<&[u8]> {
        self.files.get(key.as_ref()).map(Vec::as_slice)
    }

    fn len(&self) -> usize {
        self.files.len()
    }
}

fn collect_files(
    root: &Path,
    dir: &Path,
    files: &mut HashMap<String, Vec<u8>>,
) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        // Links are skipped: a bundle must not pull in files from outside its directory.
        let file_type = fs::symlink_metadata(&path)?.file_type();
        if file_type.is_dir() {
            collect_files(root, &path, files)?;
        } else if file_type.is_file() {
            let relative = path.strip_prefix(root).unwrap_or(&path);
            let key: String = AssetKey::from(relative).into();
            files.insert(key, fs::read(&path)?);
        }
    }
    Ok(())
}

/// Start documents of the configured windows. A bundle without one of them would
/// leave that window blank.
fn required_entries(windows: &[tauri::utils::config::WindowConfig]) -> Vec<AssetKey> {
    windows
        .iter()
        .filter_map(|window| match &window.url {
            WebviewUrl::App(path) => Some(AssetKey::from(path)),
            _ => None,
        })
        .collect()
}

/// Asset provider that prefers a bundle on disk and otherwise serves the compiled-in
/// assets unchanged.
pub struct SwitchableAssets<R: Runtime> {
    embedded: Box<dyn Assets<R>>,
    bundle: OnceLock<WebBundle>,
}

impl<R: Runtime> SwitchableAssets<R> {
    fn new(embedded: Box<dyn Assets<R>>) -> Self {
        Self {
            embedded,
            bundle: OnceLock::new(),
        }
    }

    /// Switches to the bundle in `dir` when it is complete. Any rejection leaves the
    /// compiled-in assets in place.
    fn activate(&self, dir: &Path, required_entries: &[AssetKey]) -> Result<usize, BundleRejection> {
        let bundle = WebBundle::load(dir, required_entries)?;
        let count = bundle.len();
        // `set` fails only when a bundle is already active; the first one stays.
        let _ = self.bundle.set(bundle);
        Ok(count)
    }
}

impl<R: Runtime> Assets<R> for SwitchableAssets<R> {
    fn setup(&self, app: &App<R>) {
        self.embedded.setup(app);
        let dir: PathBuf = match app.path().app_local_data_dir() {
            Ok(base) => ACTIVE_BUNDLE_DIR.iter().fold(base, |dir, part| dir.join(part)),
            Err(error) => {
                eprintln!("[web-bundle] compiled-in assets: no app data directory ({error})");
                return;
            }
        };
        match self.activate(&dir, &required_entries(&app.config().app.windows)) {
            Ok(count) => eprintln!("[web-bundle] serving {count} files from {}", dir.display()),
            Err(BundleRejection::Absent) => {}
            Err(rejection) => eprintln!(
                "[web-bundle] compiled-in assets: rejected {} ({rejection:?})",
                dir.display()
            ),
        }
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        match self.bundle.get() {
            // No per-file fallback: one page must never mix two builds.
            Some(bundle) => bundle.get(key).map(Cow::Borrowed),
            None => self.embedded.get(key),
        }
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        match self.bundle.get() {
            Some(bundle) => Box::new(
                bundle
                    .files
                    .iter()
                    .map(|(key, bytes)| (Cow::Borrowed(key.as_str()), Cow::Borrowed(bytes.as_slice()))),
            ),
            None => self.embedded.iter(),
        }
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        match self.bundle.get() {
            // The compiled-in hashes describe the compiled-in scripts. A bundle relies on
            // `script-src 'self'` alone, so it must not contain inline scripts.
            Some(_) => Box::new(std::iter::empty()),
            None => self.embedded.csp_hashes(html_path),
        }
    }
}

/// Stand-in while the compiled-in provider is moved into [`SwitchableAssets`].
struct NoAssets;

impl<R: Runtime> Assets<R> for NoAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }

    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

/// Wraps the context's asset provider so a bundle on disk can take over at startup.
pub fn install<R: Runtime>(context: &mut Context<R>) {
    let embedded = context.set_assets(Box::new(NoAssets));
    context.set_assets(Box::new(SwitchableAssets::new(embedded)));
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::test::MockRuntime;

    /// Plays the compiled-in provider.
    struct Embedded;

    impl Assets<MockRuntime> for Embedded {
        fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
            match key.as_ref() {
                "/index.html" => Some(Cow::Borrowed(b"embedded index")),
                "/embedded-only.js" => Some(Cow::Borrowed(b"embedded script")),
                _ => None,
            }
        }

        fn iter(&self) -> Box<AssetsIter<'_>> {
            Box::new(std::iter::empty())
        }

        fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
            Box::new(std::iter::once(CspHash::Script("'sha256-embedded'")))
        }
    }

    fn entries() -> Vec<AssetKey> {
        vec![AssetKey::from("index.html"), AssetKey::from("roast-monitor.html")]
    }

    fn write_bundle(dir: &Path, files: &[(&str, &str)]) {
        for (relative, content) in files {
            let path = dir.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, content).unwrap();
        }
    }

    fn assets() -> SwitchableAssets<MockRuntime> {
        SwitchableAssets::new(Box::new(Embedded))
    }

    fn body(assets: &SwitchableAssets<MockRuntime>, path: &str) -> Option<Vec<u8>> {
        assets.get(&AssetKey::from(path)).map(Cow::into_owned)
    }

    #[test]
    fn serves_compiled_in_assets_when_no_bundle_directory_exists() {
        let root = tempfile::tempdir().unwrap();
        let assets = assets();

        let result = assets.activate(&root.path().join("active"), &entries());

        assert_eq!(result, Err(BundleRejection::Absent));
        assert_eq!(body(&assets, "index.html").unwrap(), b"embedded index");
        assert_eq!(assets.csp_hashes(&AssetKey::from("index.html")).count(), 1);
    }

    #[test]
    fn serves_a_complete_bundle_including_nested_files() {
        let root = tempfile::tempdir().unwrap();
        write_bundle(
            root.path(),
            &[
                ("index.html", "bundle index"),
                ("roast-monitor.html", "bundle monitor"),
                ("assets/app.js", "bundle script"),
            ],
        );
        let assets = assets();

        assert_eq!(assets.activate(root.path(), &entries()), Ok(3));

        assert_eq!(body(&assets, "index.html").unwrap(), b"bundle index");
        assert_eq!(body(&assets, "/roast-monitor.html").unwrap(), b"bundle monitor");
        assert_eq!(body(&assets, "/assets/app.js").unwrap(), b"bundle script");
        assert_eq!(assets.iter().count(), 3);
    }

    #[test]
    fn an_active_bundle_never_falls_back_to_a_compiled_in_file() {
        let root = tempfile::tempdir().unwrap();
        write_bundle(root.path(), &[("index.html", "a"), ("roast-monitor.html", "b")]);
        let assets = assets();
        assets.activate(root.path(), &entries()).unwrap();

        assert_eq!(body(&assets, "embedded-only.js"), None);
        assert_eq!(assets.csp_hashes(&AssetKey::from("index.html")).count(), 0);
    }

    #[test]
    fn rejects_a_bundle_missing_a_window_start_document() {
        let root = tempfile::tempdir().unwrap();
        write_bundle(root.path(), &[("index.html", "bundle index")]);
        let assets = assets();

        let result = assets.activate(root.path(), &entries());

        assert_eq!(
            result,
            Err(BundleRejection::MissingEntry("/roast-monitor.html".into()))
        );
        assert_eq!(body(&assets, "index.html").unwrap(), b"embedded index");
    }

    #[test]
    fn rejects_an_empty_bundle_directory() {
        let root = tempfile::tempdir().unwrap();

        let result = WebBundle::load(root.path(), &entries()).map(|bundle| bundle.len());

        assert_eq!(result, Err(BundleRejection::MissingEntry("/index.html".into())));
    }

    #[cfg(unix)]
    #[test]
    fn ignores_links_that_point_outside_the_bundle() {
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.txt"), "outside").unwrap();
        let root = tempfile::tempdir().unwrap();
        write_bundle(root.path(), &[("index.html", "a"), ("roast-monitor.html", "b")]);
        std::os::unix::fs::symlink(outside.path().join("secret.txt"), root.path().join("leak.txt"))
            .unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("linked-dir")).unwrap();

        let bundle = WebBundle::load(root.path(), &entries()).unwrap();

        assert_eq!(bundle.len(), 2);
        assert!(bundle.get(&AssetKey::from("leak.txt")).is_none());
        assert!(bundle.get(&AssetKey::from("linked-dir/secret.txt")).is_none());
    }

    #[test]
    fn required_entries_follow_the_configured_windows() {
        let windows: Vec<tauri::utils::config::WindowConfig> = serde_json::from_value(serde_json::json!([
            { "label": "main" },
            { "label": "roast-monitor", "url": "roast-monitor.html" },
            { "label": "docs", "url": "https://example.com" }
        ]))
        .unwrap();

        let keys: Vec<String> = required_entries(&windows).into_iter().map(Into::into).collect();

        assert_eq!(keys, ["/index.html", "/roast-monitor.html"]);
    }
}
