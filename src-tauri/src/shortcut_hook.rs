//! Takes the Drop shortcut back when another Windows program already registered it.
//!
//! `RegisterHotKey` is first come, first served: the other program gets the key even while our
//! window has focus. A low-level keyboard hook is expected to see the key earlier; Microsoft does not
//! document that order, and it is not confirmed on a real PC yet. The hook is installed only after a
//! normal registration was refused, and only while the roast can mark Drop. It compares each
//! key with one chord and lets everything else through; nothing is stored or logged.

use tauri::ipc::Channel;

#[cfg(any(target_os = "windows", test))]
mod chord {
    #[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
    pub struct Modifiers {
        pub ctrl: bool,
        pub alt: bool,
        pub shift: bool,
        pub win: bool,
    }

    /// Accelerator from `shortcutToAccelerator` (`CommandOrControl+Shift+D`) as a virtual key.
    pub fn parse(accelerator: &str) -> Option<(Modifiers, u32)> {
        let mut modifiers = Modifiers::default();
        let (names, key) = accelerator.rsplit_once('+')?;
        for name in names.split('+') {
            match name {
                "CommandOrControl" | "Control" => modifiers.ctrl = true,
                "Alt" => modifiers.alt = true,
                "Shift" => modifiers.shift = true,
                _ => return None,
            }
        }
        Some((modifiers, virtual_key(key)?))
    }

    fn virtual_key(key: &str) -> Option<u32> {
        if let [byte] = key.as_bytes() {
            // VK codes of A-Z and 0-9 are their ASCII codes.
            return (byte.is_ascii_uppercase() || byte.is_ascii_digit()).then_some((*byte).into());
        }
        Some(match key {
            "Backspace" => 0x08,
            "Tab" => 0x09,
            "Enter" => 0x0D,
            "Escape" => 0x1B,
            "Space" => 0x20,
            "PageUp" => 0x21,
            "PageDown" => 0x22,
            "End" => 0x23,
            "Home" => 0x24,
            "ArrowLeft" => 0x25,
            "ArrowUp" => 0x26,
            "ArrowRight" => 0x27,
            "ArrowDown" => 0x28,
            "Delete" => 0x2E,
            _ => {
                let number: u32 = key.strip_prefix('F')?.parse().ok()?;
                return (1..=12).contains(&number).then_some(0x6F + number);
            }
        })
    }

    pub struct Matcher {
        modifiers: Modifiers,
        key: u32,
        /// Key is down. A held key repeats its down event, and a repeat must not mark Drop.
        /// If Windows hides the release (lock screen), the next press is lost, never doubled.
        held: bool,
    }

    impl Matcher {
        /// `held`: the key is already down, so its repeats are not a new press.
        pub fn new((modifiers, key): (Modifiers, u32), held: bool) -> Self {
            Self {
                modifiers,
                key,
                held,
            }
        }

        /// Edge to report, and whether to keep the event from every other program.
        pub fn step(
            &mut self,
            key: u32,
            down: bool,
            modifiers: impl FnOnce() -> Modifiers,
        ) -> (Option<&'static str>, bool) {
            if key != self.key {
                return (None, false);
            }
            if !down {
                let released = std::mem::take(&mut self.held);
                return (released.then_some("Released"), false);
            }
            if self.held {
                return (None, true);
            }
            if modifiers() != self.modifiers {
                return (None, false);
            }
            self.held = true;
            (Some("Pressed"), true)
        }
    }
}

#[cfg(target_os = "windows")]
mod hook {
    use std::cell::RefCell;
    use std::sync::mpsc::{channel, Sender};
    use std::sync::Mutex;
    use std::thread::JoinHandle;

    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetMessageW, PeekMessageW, PostThreadMessageW, SetWindowsHookExW,
        UnhookWindowsHookEx, HC_ACTION, KBDLLHOOKSTRUCT, MSG, PM_NOREMOVE, WH_KEYBOARD_LL,
        WM_KEYDOWN, WM_QUIT, WM_SYSKEYDOWN,
    };

    use super::chord::{parse, Matcher, Modifiers};

    struct Held {
        thread_id: u32,
        thread: JoinHandle<()>,
    }

    static HELD: Mutex<Option<Held>> = Mutex::new(None);

    thread_local! {
        /// Windows calls the hook on the thread that installed it, so this needs no lock.
        static ACTIVE: RefCell<Option<(Matcher, Sender<&'static str>)>> = const { RefCell::new(None) };
    }

    fn is_down(key: u16) -> bool {
        unsafe { GetAsyncKeyState(key.into()) < 0 }
    }

    fn modifiers() -> Modifiers {
        Modifiers {
            ctrl: is_down(VK_CONTROL.0),
            alt: is_down(VK_MENU.0),
            shift: is_down(VK_SHIFT.0),
            win: is_down(VK_LWIN.0) || is_down(VK_RWIN.0),
        }
    }

    /// Every key press in Windows waits for this function: compare, hand off, return.
    unsafe extern "system" fn on_key(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code == HC_ACTION as i32 {
            let key = unsafe { (*(lparam.0 as *const KBDLLHOOKSTRUCT)).vkCode };
            let down = matches!(wparam.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
            let swallow = ACTIVE.with_borrow_mut(|active| {
                let Some((matcher, edges)) = active else {
                    return false;
                };
                let (edge, swallow) = matcher.step(key, down, modifiers);
                if let Some(edge) = edge {
                    let _ = edges.send(edge);
                }
                swallow
            });
            if swallow {
                return LRESULT(1);
            }
        }
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    pub fn hold(
        accelerator: &str,
        on_edge: impl Fn(&'static str) + Send + 'static,
    ) -> Result<(), String> {
        let chord = parse(accelerator).ok_or("unsupported accelerator")?;
        release();
        let (edges, received) = channel();
        let (ready, started) = channel();
        let thread = std::thread::spawn(move || unsafe {
            let mut message = MSG::default();
            // Creates the message queue, so a quit posted right after `ready` is not lost.
            let _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
            let held = is_down(chord.1 as u16);
            ACTIVE.set(Some((Matcher::new(chord, held), edges)));
            let hook = GetModuleHandleW(None).and_then(|module| {
                SetWindowsHookExW(WH_KEYBOARD_LL, Some(on_key), Some(module.into()), 0)
            });
            match hook {
                Ok(hook) => {
                    let _ = ready.send(Ok(GetCurrentThreadId()));
                    while GetMessageW(&mut message, None, 0, 0).0 > 0 {}
                    let _ = UnhookWindowsHookEx(hook);
                }
                Err(error) => {
                    let _ = ready.send(Err(error.to_string()));
                }
            }
            ACTIVE.set(None);
        });
        let thread_id = started.recv().map_err(|error| error.to_string())??;
        // Ends by itself when the hook thread drops its sender.
        std::thread::spawn(move || received.iter().for_each(on_edge));
        *HELD.lock().unwrap() = Some(Held { thread_id, thread });
        Ok(())
    }

    pub fn release() {
        let Some(held) = HELD.lock().unwrap().take() else {
            return;
        };
        let quit = unsafe { PostThreadMessageW(held.thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) };
        if quit.is_ok() {
            let _ = held.thread.join();
        }
    }
}

/// Sends `Pressed` and `Released`, like the global shortcut plugin. Fails outside Windows.
#[tauri::command]
pub(crate) fn hold_shortcut_hook(
    accelerator: String,
    on_edge: Channel<&'static str>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    return hook::hold(&accelerator, move |edge| {
        let _ = on_edge.send(edge);
    });
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (accelerator, on_edge);
        Err("unsupported platform".to_owned())
    }
}

#[tauri::command]
pub(crate) fn release_shortcut_hook() {
    #[cfg(target_os = "windows")]
    hook::release();
}

#[cfg(test)]
mod tests {
    use super::chord::{parse, Matcher, Modifiers};

    const D: u32 = 0x44;
    const CTRL_SHIFT: Modifiers = Modifiers {
        ctrl: true,
        alt: false,
        shift: true,
        win: false,
    };

    fn drop_matcher(held: bool) -> Matcher {
        Matcher::new(parse("CommandOrControl+Shift+D").unwrap(), held)
    }

    #[test]
    fn parses_accelerators_the_webview_sends() {
        assert_eq!(parse("CommandOrControl+Shift+D"), Some((CTRL_SHIFT, D)));
        assert_eq!(parse("Shift+Enter").unwrap().1, 0x0D);
        assert_eq!(parse("Control+Alt+F4").unwrap().1, 0x73);
        assert_eq!(parse("Alt+F13"), None);
        assert_eq!(parse("Super+D"), None);
        assert_eq!(parse("D"), None);
    }

    #[test]
    fn holding_the_key_is_one_press() {
        let mut matcher = drop_matcher(false);
        assert_eq!(
            matcher.step(D, true, || CTRL_SHIFT),
            (Some("Pressed"), true)
        );
        assert_eq!(matcher.step(D, true, || CTRL_SHIFT), (None, true));
        // Modifiers may come up first; the release still counts.
        assert_eq!(
            matcher.step(D, false, Modifiers::default),
            (Some("Released"), false)
        );
        assert_eq!(
            matcher.step(D, true, || CTRL_SHIFT),
            (Some("Pressed"), true)
        );
    }

    #[test]
    fn leaves_other_keys_and_other_chords_alone() {
        let mut matcher = drop_matcher(false);
        assert_eq!(matcher.step(0x45, true, || CTRL_SHIFT), (None, false));
        assert_eq!(matcher.step(D, true, Modifiers::default), (None, false));
        let with_alt = Modifiers {
            alt: true,
            ..CTRL_SHIFT
        };
        assert_eq!(matcher.step(D, true, || with_alt), (None, false));
        assert_eq!(matcher.step(D, false, || CTRL_SHIFT), (None, false));
    }

    #[test]
    fn a_key_already_down_when_the_hook_starts_is_not_a_press() {
        let mut matcher = drop_matcher(true);
        assert_eq!(matcher.step(D, true, || CTRL_SHIFT), (None, true));
        matcher.step(D, false, || CTRL_SHIFT);
        assert_eq!(
            matcher.step(D, true, || CTRL_SHIFT),
            (Some("Pressed"), true)
        );
    }
}
