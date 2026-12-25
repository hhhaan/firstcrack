//! The webview process can die while the window, this host and the sidecar live on. The page cannot say
//! so itself: report it here and tell the operator in a native dialog.
//!
//! Nothing reloads by itself. The live roast is in the page's memory, and the navigation guard refuses
//! a second load of the startup document anyway.

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_store::StoreExt;

struct Text {
    title: &'static str,
    body: &'static str,
    restart: &'static str,
    later: &'static str,
}

fn text(language: &str) -> Text {
    match language {
        "ko" => Text {
            title: "앱 화면이 종료됐습니다",
            body: "앱의 자동 동작과 기록이 멈췄습니다. 로스팅 중이면 로스터에서 직접 조작하세요. 화면을 다시 쓰려면 앱을 다시 시작해야 합니다.",
            restart: "앱 다시 시작",
            later: "나중에",
        },
        "ja" => Text {
            title: "アプリの画面が終了しました",
            body: "アプリの自動操作と記録が停止しました。焙煎中の場合は、焙煎機を直接操作してください。画面を再び使うには、アプリの再起動が必要です。",
            restart: "アプリを再起動",
            later: "後で",
        },
        "zh-CN" => Text {
            title: "应用界面已停止运行",
            body: "应用的自动操作和记录已停止。如果正在烘焙，请直接在烘焙机上操作。要重新使用界面，需要重启应用。",
            restart: "重启应用",
            later: "稍后",
        },
        _ => Text {
            title: "The app screen stopped working",
            body: "Automatic actions and recording in the app have stopped. If you are roasting, control the roaster directly. Restart the app to use the screen again.",
            restart: "Restart app",
            later: "Later",
        },
    }
}

fn language<R: Runtime>(app: &AppHandle<R>) -> String {
    app.get_store("settings.json")
        .and_then(|store| store.get("language"))
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// `label` is the window whose page died; `kind`, `reason` and `exit_code` are the platform's own facts.
pub fn exited<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    kind: &'static str,
    reason: &'static str,
    exit_code: Option<i32>,
) {
    let phase = crate::stall_watch::phase();
    let window = if label == "main" { "main" } else { "roast-monitor" };
    if window != "main" && kind == "browser" {
        // Both windows share one browser process; the main window reports it.
        return note(window, kind, reason);
    }
    eprintln!("[webview-exit] {window} {kind} {reason} code={exit_code:?} phase={phase}");
    if window == "main" && crate::stall_watch::set_webview_gone() {
        // Already reported and shown. The browser or the error page can die after the renderer.
        return note(window, kind, reason);
    }
    let hub = sentry::Hub::main();
    hub.with_scope(
        |scope| {
            scope.set_tag("event", "webview_process_exited");
            scope.set_tag("window", window);
            scope.set_tag("kind", kind);
            scope.set_tag("reason", reason);
            scope.set_tag("phase", phase);
            scope.set_fingerprint(Some(&["webview-process-exited", window, kind, reason]));
            scope.set_extra("exit_code", exit_code.into());
        },
        || hub.capture_message("webview process exited", sentry::Level::Error),
    );
    if window != "main" {
        return;
    }
    let text = text(&language(app));
    let mut dialog = app
        .dialog()
        .message(text.body)
        .title(text.title)
        .kind(MessageDialogKind::Error)
        .buttons(MessageDialogButtons::OkCancelCustom(
            text.restart.into(),
            text.later.into(),
        ));
    if let Some(main) = app.get_webview_window("main") {
        // The dialog belongs to this window and would stay hidden with it.
        let _ = main.unminimize();
        dialog = dialog.parent(&main);
    }
    let app = app.clone();
    dialog.show(move |restart| {
        if restart {
            crate::restart(&app);
        }
    });
}

/// Context only: a slow or helper process that WebView2 recovers itself, or a repeat of a reported exit.
pub fn note(label: &str, kind: &'static str, reason: &'static str) {
    sentry::Hub::main().add_breadcrumb(sentry::Breadcrumb {
        category: Some("webview-process".into()),
        level: sentry::Level::Warning,
        message: Some(format!("{label} {kind} {reason}")),
        ..Default::default()
    });
}

#[cfg(test)]
mod tests {
    use super::text;

    #[test]
    fn every_app_language_has_its_own_notice() {
        let titles: std::collections::HashSet<_> = ["en", "ko", "ja", "zh-CN"]
            .into_iter()
            .map(|language| text(language).title)
            .collect();
        assert_eq!(titles.len(), 4);
        assert_eq!(text("").title, text("en").title);
    }
}
