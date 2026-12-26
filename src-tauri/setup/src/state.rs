//! What the window shows, and how installer results map to it. No Windows calls, so it is tested on any OS.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Installing,
    Opening,
    /// Installed, but the app could not be started from here.
    Installed,
    AppRunning,
    PermissionDenied,
    OtherInstall,
    /// Windows Installer or Win32 error code.
    Failed(u32),
}

impl State {
    /// Closing mid-install would only hide it: Windows Installer keeps going.
    pub fn can_close(self) -> bool {
        !matches!(self, State::Installing | State::Opening)
    }

    pub fn can_retry(self) -> bool {
        self.can_close() && self != State::Installed
    }
}

/// Exit code of msiexec, or the Win32 error when it did not start.
pub fn from_code(code: u32) -> State {
    match code {
        // 1641 and 3010: installed, Windows wants a restart.
        0 | 1641 | 3010 => State::Opening,
        // 1223: "No" on the Windows permission prompt. 1602: cancelled.
        1223 | 1602 => State::PermissionDenied,
        1618 => State::OtherInstall,
        _ => State::Failed(code),
    }
}

/// `"C:\Program Files\First Crack\app.exe" "%1"` → the exe path.
pub fn exe_from_command(command: &str) -> Option<&str> {
    let path = command.strip_prefix('"')?.split('"').next()?;
    (!path.is_empty()).then_some(path)
}

pub struct Copy {
    pub font: &'static str,
    installing: &'static str,
    opening: &'static str,
    installed: [&'static str; 2],
    app_running: [&'static str; 2],
    permission_denied: [&'static str; 2],
    other_install: [&'static str; 2],
    failed: [&'static str; 2],
    pub close: &'static str,
    pub retry: &'static str,
}

impl Copy {
    /// Title and detail. The two progress states have no detail.
    pub fn text(&self, state: State) -> (String, String) {
        let [title, detail] = match state {
            State::Installing => [self.installing, ""],
            State::Opening => [self.opening, ""],
            State::Installed => self.installed,
            State::AppRunning => self.app_running,
            State::PermissionDenied => self.permission_denied,
            State::OtherInstall => self.other_install,
            State::Failed(code) => {
                let [title, detail] = self.failed;
                return (title.into(), detail.replace("{code}", &code.to_string()));
            }
        };
        (title.into(), detail.into())
    }
}

/// By primary language of a Windows LANGID. English for the rest, like the app.
pub fn copy_for(langid: u16) -> &'static Copy {
    match langid & 0x3ff {
        0x12 => &KO,
        0x11 => &JA,
        0x04 => &ZH_CN,
        _ => &EN,
    }
}

static KO: Copy = Copy {
    font: "Malgun Gothic",
    installing: "First Crack 설치 중…",
    opening: "First Crack을 여는 중…",
    installed: [
        "설치가 끝났습니다",
        "시작 메뉴에서 First Crack을 열어 주세요.",
    ],
    app_running: [
        "First Crack이 실행 중입니다",
        "로스팅을 마치고 앱을 완전히 종료한 뒤 다시 시도해 주세요.",
    ],
    permission_denied: [
        "설치 권한이 필요합니다",
        "다시 시도를 누르고 Windows 확인 창에서 ‘예’를 선택해 주세요.",
    ],
    other_install: [
        "다른 프로그램을 설치하고 있습니다",
        "그 설치가 끝난 뒤 다시 시도해 주세요.",
    ],
    failed: [
        "설치하지 못했습니다",
        "PC를 다시 시작한 뒤 설치 파일을 다시 열어 주세요. 원인: Windows 오류 {code}",
    ],
    close: "닫기",
    retry: "다시 시도",
};

static EN: Copy = Copy {
    font: "Segoe UI",
    installing: "Installing First Crack…",
    opening: "Opening First Crack…",
    installed: ["First Crack is installed", "Open it from the Start menu."],
    app_running: [
        "First Crack is running",
        "Finish your roast, quit the app completely, then try again.",
    ],
    permission_denied: [
        "Permission is needed to install",
        "Click Try again, then choose Yes when Windows asks.",
    ],
    other_install: [
        "Another program is being installed",
        "Wait for it to finish, then try again.",
    ],
    failed: [
        "Couldn’t install First Crack",
        "Restart your PC, then open this installer again. Cause: Windows error {code}",
    ],
    close: "Close",
    retry: "Try again",
};

static JA: Copy = Copy {
    font: "Yu Gothic UI",
    installing: "First Crackをインストール中…",
    opening: "First Crackを開いています…",
    installed: [
        "インストールが完了しました",
        "スタートメニューからFirst Crackを開いてください。",
    ],
    app_running: [
        "First Crackが起動中です",
        "焙煎を終えてアプリを完全に終了してから、もう一度お試しください。",
    ],
    permission_denied: [
        "インストールの許可が必要です",
        "再試行を押し、Windowsの確認画面で「はい」を選んでください。",
    ],
    other_install: [
        "別のプログラムをインストール中です",
        "完了してから、もう一度お試しください。",
    ],
    failed: [
        "インストールできませんでした",
        "PCを再起動してから、このファイルをもう一度開いてください。原因：Windowsエラー {code}",
    ],
    close: "閉じる",
    retry: "再試行",
};

static ZH_CN: Copy = Copy {
    font: "Microsoft YaHei UI",
    installing: "正在安装 First Crack…",
    opening: "正在打开 First Crack…",
    installed: ["安装完成", "请从“开始”菜单打开 First Crack。"],
    app_running: [
        "First Crack 正在运行",
        "请在烘焙结束后完全退出应用，然后重试。",
    ],
    permission_denied: [
        "需要安装权限",
        "请点击“重试”，并在 Windows 确认窗口中选择“是”。",
    ],
    other_install: ["正在安装其他程序", "请等待其安装完成后重试。"],
    failed: [
        "无法安装 First Crack",
        "请重启电脑，然后再次打开此安装文件。原因：Windows 错误 {code}",
    ],
    close: "关闭",
    retry: "重试",
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installer_codes() {
        for code in [0, 1641, 3010] {
            assert_eq!(from_code(code), State::Opening);
        }
        assert_eq!(from_code(1223), State::PermissionDenied);
        assert_eq!(from_code(1618), State::OtherInstall);
        assert_eq!(from_code(1603), State::Failed(1603));
        assert!(KO.text(State::Failed(1603)).1.ends_with("1603"));
    }

    #[test]
    fn only_a_finished_state_can_close() {
        assert!(!State::Installing.can_close());
        assert!(!State::Opening.can_close());
        assert!(State::Failed(1).can_retry());
        assert!(State::Installed.can_close() && !State::Installed.can_retry());
    }

    #[test]
    fn registered_command() {
        assert_eq!(
            exe_from_command(r#""C:\Program Files\First Crack\app.exe" "%1""#),
            Some(r"C:\Program Files\First Crack\app.exe")
        );
        assert_eq!(exe_from_command(""), None);
        assert_eq!(exe_from_command(r#""""#), None);
    }

    #[test]
    fn language() {
        assert_eq!(copy_for(0x0412).close, "닫기");
        assert_eq!(copy_for(0x0411).close, "閉じる");
        assert_eq!(copy_for(0x0804).close, "关闭");
        assert_eq!(copy_for(0x0407).close, "Close");
    }
}
