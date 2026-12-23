//! The 440×360 window. Sizes are at 100% scale. Design: docs/agent/windows-setup.md.

use std::{
    mem, ptr,
    sync::{Mutex, OnceLock},
    thread,
    time::Instant,
};

use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Globalization::GetUserDefaultUILanguage,
    Graphics::{
        Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND},
        Gdi::*,
        GdiPlus::*,
    },
    System::{
        Com::{CoInitializeEx, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
        LibraryLoader::GetModuleHandleW,
    },
    UI::{
        HiDpi::{GetDpiForSystem, GetDpiForWindow},
        Input::KeyboardAndMouse::{VK_ESCAPE, VK_RETURN},
        Shell::SHCreateMemStream,
        WindowsAndMessaging::*,
    },
};

use crate::{
    install::{install, open_app, wide},
    state::{copy_for, Copy, State},
};

const WIDTH: i32 = 440;
const HEIGHT: i32 = 360;
const LOGO: &[u8] = include_bytes!("../logo.png");
const LOGO_SIZE: (i32, i32) = (104, 66);

// DESIGN.md tokens.
const PRIMARY: u32 = 0x101828;
const SECONDARY: u32 = 0x4a5565;
const MUTED: u32 = 0x6a7282;
const BORDER: u32 = 0xe5e7eb;
const SURFACE: u32 = 0xf3f4f6;
const ACTION: u32 = 0x000000;
const WHITE: u32 = 0xffffff;

const INSTALL_DONE: u32 = WM_APP + 1;
const ANIMATE: usize = 1;
const CLOSE_SOON: usize = 2;
const SLIDE_MS: u128 = 1500;

static STATE: Mutex<State> = Mutex::new(State::Installing);
/// Result of the worker thread, read when INSTALL_DONE arrives.
static RESULT: Mutex<State> = Mutex::new(State::Installing);
static STARTED: OnceLock<Instant> = OnceLock::new();
/// `*mut GpImage`, loaded once and freed with the process.
static LOGO_IMAGE: OnceLock<usize> = OnceLock::new();

fn state() -> State {
    *STATE.lock().unwrap()
}

fn copy() -> &'static Copy {
    copy_for(unsafe { GetUserDefaultUILanguage() })
}

pub fn run() {
    STARTED.get_or_init(Instant::now);
    unsafe {
        load_logo();
        let instance = GetModuleHandleW(ptr::null());
        let class = wide("FirstCrackSetup");
        let icon = LoadIconW(instance, 1 as _);
        let window_class = WNDCLASSW {
            style: CS_DROPSHADOW,
            lpfnWndProc: Some(on_message),
            hInstance: instance,
            hIcon: icon,
            hCursor: LoadCursorW(ptr::null_mut(), IDC_ARROW),
            lpszClassName: class.as_ptr(),
            ..mem::zeroed()
        };
        RegisterClassW(&window_class);

        let dpi = GetDpiForSystem() as i32;
        let (width, height) = (WIDTH * dpi / 96, HEIGHT * dpi / 96);
        let title = wide("First Crack");
        let hwnd = CreateWindowExW(
            WS_EX_APPWINDOW,
            class.as_ptr(),
            title.as_ptr(),
            WS_POPUP | WS_SYSMENU | WS_MINIMIZEBOX,
            (GetSystemMetrics(SM_CXSCREEN) - width) / 2,
            (GetSystemMetrics(SM_CYSCREEN) - height) / 2,
            width,
            height,
            ptr::null_mut(),
            ptr::null_mut(),
            instance,
            ptr::null(),
        );
        // Windows 11 only. Windows 10 keeps square corners.
        let corner = DWMWCP_ROUND;
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            ptr::from_ref(&corner).cast(),
            mem::size_of_val(&corner) as u32,
        );
        ShowWindow(hwnd, SW_SHOWNORMAL);
        start_install(hwnd);

        let mut message: MSG = mem::zeroed();
        while GetMessageW(&mut message, ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}

unsafe fn load_logo() {
    let input = GdiplusStartupInput {
        GdiplusVersion: 1,
        ..mem::zeroed()
    };
    let mut token = 0;
    GdiplusStartup(&mut token, &input, ptr::null_mut());
    let stream = SHCreateMemStream(LOGO.as_ptr(), LOGO.len() as u32);
    let mut image = ptr::null_mut();
    GdipLoadImageFromStream(stream, &mut image);
    LOGO_IMAGE.get_or_init(|| image as usize);
}

fn set_state(hwnd: HWND, next: State) {
    *STATE.lock().unwrap() = next;
    // The window has no native text, so its title carries the status for the taskbar and screen readers.
    let title = wide(copy().text(next).0);
    unsafe {
        SetWindowTextW(hwnd, title.as_ptr());
        if next == State::Installing {
            SetTimer(hwnd, ANIMATE, 16, None);
        } else {
            KillTimer(hwnd, ANIMATE);
        }
        InvalidateRect(hwnd, ptr::null(), 0);
    }
}

fn start_install(hwnd: HWND) {
    set_state(hwnd, State::Installing);
    let window = hwnd as usize;
    thread::spawn(move || unsafe {
        // ShellExecuteEx needs COM on its thread.
        CoInitializeEx(
            ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        );
        let result = install(window as HWND);
        *RESULT.lock().unwrap() = result;
        PostMessageW(window as HWND, INSTALL_DONE, 0, 0);
    });
}

unsafe extern "system" fn on_message(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let point = POINT {
        x: lparam as i16 as i32,
        y: (lparam >> 16) as i16 as i32,
    };
    match message {
        INSTALL_DONE => {
            let result = *RESULT.lock().unwrap();
            set_state(hwnd, result);
            if result == State::Opening {
                if open_app(hwnd) {
                    SetTimer(hwnd, CLOSE_SOON, 1500, None);
                } else {
                    set_state(hwnd, State::Installed);
                }
            }
        }
        WM_TIMER if wparam == CLOSE_SOON => {
            DestroyWindow(hwnd);
        }
        WM_TIMER => {
            InvalidateRect(hwnd, ptr::null(), 0);
        }
        WM_PAINT => paint(hwnd),
        WM_ERASEBKGND => return 1,
        WM_NCHITTEST => {
            // Any part without a button moves the window.
            let mut client = point;
            ScreenToClient(hwnd, &mut client);
            return if button_at(hwnd, client).is_some() {
                HTCLIENT
            } else {
                HTCAPTION
            } as LRESULT;
        }
        WM_SETCURSOR if (lparam & 0xffff) as u32 == HTCLIENT => {
            SetCursor(LoadCursorW(ptr::null_mut(), IDC_HAND));
            return 1;
        }
        WM_LBUTTONUP => press(hwnd, button_at(hwnd, point)),
        WM_KEYDOWN if wparam == VK_RETURN as usize => {
            press(
                hwnd,
                Some(if state().can_retry() {
                    Button::Retry
                } else {
                    Button::Close
                }),
            );
        }
        WM_KEYDOWN if wparam == VK_ESCAPE as usize => press(hwnd, Some(Button::Close)),
        WM_CLOSE => press(hwnd, Some(Button::Close)),
        WM_DPICHANGED => {
            let area = &*(lparam as *const RECT);
            SetWindowPos(
                hwnd,
                ptr::null_mut(),
                area.left,
                area.top,
                area.right - area.left,
                area.bottom - area.top,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
            InvalidateRect(hwnd, ptr::null(), 0);
        }
        WM_DESTROY => PostQuitMessage(0),
        _ => return DefWindowProcW(hwnd, message, wparam, lparam),
    }
    0
}

#[derive(Clone, Copy, PartialEq)]
enum Button {
    Close,
    Retry,
}

fn press(hwnd: HWND, button: Option<Button>) {
    let state = state();
    match button {
        Some(Button::Close) if state.can_close() => unsafe {
            DestroyWindow(hwnd);
        },
        Some(Button::Retry) if state.can_retry() => start_install(hwnd),
        _ => {}
    }
}

fn button_at(hwnd: HWND, point: POINT) -> Option<Button> {
    let state = state();
    if !state.can_close() {
        return None;
    }
    unsafe {
        let dc = GetDC(hwnd);
        let canvas = Canvas {
            dc,
            scale: scale(hwnd),
        };
        let buttons = canvas.buttons(state);
        ReleaseDC(hwnd, dc);
        let corner = (canvas.rect(WIDTH - 46, 0, WIDTH, 32), Button::Close);
        buttons
            .into_iter()
            .chain([corner])
            .find(|(area, _)| PtInRect(area, point) != 0)
            .map(|(_, button)| button)
    }
}

fn scale(hwnd: HWND) -> f32 {
    unsafe { GetDpiForWindow(hwnd) as f32 / 96.0 }
}

unsafe fn paint(hwnd: HWND) {
    let mut paint: PAINTSTRUCT = mem::zeroed();
    let screen = BeginPaint(hwnd, &mut paint);
    let mut client: RECT = mem::zeroed();
    GetClientRect(hwnd, &mut client);

    // Drawn off screen, so the moving bar does not flicker.
    let dc = CreateCompatibleDC(screen);
    let bitmap = CreateCompatibleBitmap(screen, client.right, client.bottom);
    let previous = SelectObject(dc, bitmap);
    FillRect(dc, &client, GetStockObject(WHITE_BRUSH));
    Canvas {
        dc,
        scale: scale(hwnd),
    }
    .draw(state());
    BitBlt(screen, 0, 0, client.right, client.bottom, dc, 0, 0, SRCCOPY);
    SelectObject(dc, previous);
    DeleteObject(bitmap);
    DeleteDC(dc);
    EndPaint(hwnd, &paint);
}

/// Takes sizes at 100% and draws them at the window's scale.
struct Canvas {
    dc: HDC,
    scale: f32,
}

impl Canvas {
    fn px(&self, value: i32) -> i32 {
        (value as f32 * self.scale).round() as i32
    }

    fn rect(&self, left: i32, top: i32, right: i32, bottom: i32) -> RECT {
        RECT {
            left: self.px(left),
            top: self.px(top),
            right: self.px(right),
            bottom: self.px(bottom),
        }
    }

    unsafe fn draw(&self, state: State) {
        let (title, detail) = copy().text(state);
        let finished = state.can_close();
        self.logo(if finished { 80 } else { 132 });

        if !finished {
            self.text(
                &title,
                self.rect(32, 292, WIDTH - 32, 312),
                13,
                FW_NORMAL,
                SECONDARY,
                DT_SINGLELINE | DT_VCENTER,
            );
            self.bar(state);
            return;
        }
        self.text(
            &title,
            self.rect(32, 218, WIDTH - 32, 240),
            15,
            FW_SEMIBOLD,
            PRIMARY,
            DT_SINGLELINE | DT_VCENTER,
        );
        self.text(
            &detail,
            self.rect(32, 244, WIDTH - 32, 284),
            13,
            FW_NORMAL,
            SECONDARY,
            DT_WORDBREAK,
        );
        for (area, button) in self.buttons(state) {
            let primary = button == Button::Retry || !state.can_retry();
            let (label, fill, color) = match (button, primary) {
                (Button::Retry, _) => (copy().retry, ACTION, WHITE),
                (Button::Close, true) => (copy().close, ACTION, WHITE),
                (Button::Close, false) => (copy().close, SURFACE, ACTION),
            };
            self.pill(area, fill);
            self.text(
                label,
                area,
                14,
                FW_MEDIUM,
                color,
                DT_SINGLELINE | DT_VCENTER,
            );
        }
        let (x, y) = (WIDTH - 23, 16);
        self.line((x - 5, y - 5), (x + 5, y + 5), 1, MUTED);
        self.line((x - 5, y + 5), (x + 5, y - 5), 1, MUTED);
    }

    /// Close, then Retry, centered together.
    unsafe fn buttons(&self, state: State) -> Vec<(RECT, Button)> {
        let mut labels = vec![(copy().close, Button::Close)];
        if state.can_retry() {
            labels.push((copy().retry, Button::Retry));
        }
        let widths: Vec<i32> = labels
            .iter()
            .map(|(label, _)| self.text_width(label) + self.px(40))
            .collect();
        let gap = self.px(8);
        let total = widths.iter().sum::<i32>() + gap * (widths.len() as i32 - 1);
        let mut left = (self.px(WIDTH) - total) / 2;
        let mut areas = Vec::new();
        for ((_, button), width) in labels.into_iter().zip(widths) {
            areas.push((
                RECT {
                    left,
                    top: self.px(288),
                    right: left + width,
                    bottom: self.px(328),
                },
                button,
            ));
            left += width + gap;
        }
        areas
    }

    unsafe fn bar(&self, state: State) {
        let (left, right) = (self.px(32) as f32, self.px(WIDTH - 32) as f32);
        let (y, height) = (326.0 * self.scale, 4.0 * self.scale);
        self.stroke((left, y), (right, y), height, BORDER);
        let (from, to) = if state == State::Installing {
            // Windows Installer reports no progress here, so a 30% piece moves across.
            let time = STARTED
                .get()
                .map_or(0, |start| start.elapsed().as_millis() % SLIDE_MS);
            let position = time as f32 / SLIDE_MS as f32;
            let eased = position * position * (3.0 - 2.0 * position);
            let width = right - left;
            let from = left + width * (1.3 * eased - 0.3);
            (from.max(left), (from + width * 0.3).min(right))
        } else {
            (left, right)
        };
        if to - from > height {
            self.stroke((from, y), (to, y), height, ACTION);
        }
    }

    unsafe fn pill(&self, area: RECT, color: u32) {
        let y = (area.top + area.bottom) as f32 / 2.0;
        self.stroke(
            (area.left as f32, y),
            (area.right as f32, y),
            (area.bottom - area.top) as f32,
            color,
        );
    }

    unsafe fn line(&self, from: (i32, i32), to: (i32, i32), width: i32, color: u32) {
        let at = |(x, y): (i32, i32)| (x as f32 * self.scale, y as f32 * self.scale);
        self.graphics(|graphics| {
            draw_line(graphics, at(from), at(to), width as f32 * self.scale, color)
        });
    }

    /// A horizontal bar with round ends inside `from`..`to`.
    unsafe fn stroke(&self, from: (f32, f32), to: (f32, f32), height: f32, color: u32) {
        let cap = height / 2.0;
        self.graphics(|graphics| {
            draw_line(
                graphics,
                (from.0 + cap, from.1),
                (to.0 - cap, to.1),
                height,
                color,
            )
        });
    }

    unsafe fn logo(&self, top: i32) {
        let Some(&image) = LOGO_IMAGE.get() else {
            return;
        };
        let (width, height) = LOGO_SIZE;
        let area = self.rect((WIDTH - width) / 2, top, (WIDTH + width) / 2, top + height);
        self.graphics(|graphics| {
            GdipSetInterpolationMode(graphics, InterpolationModeHighQualityBicubic);
            GdipDrawImageRect(
                graphics,
                image as *mut GpImage,
                area.left as f32,
                area.top as f32,
                (area.right - area.left) as f32,
                (area.bottom - area.top) as f32,
            );
        });
    }

    unsafe fn graphics(&self, draw: impl FnOnce(*mut GpGraphics)) {
        let mut graphics = ptr::null_mut();
        if GdipCreateFromHDC(self.dc, &mut graphics) != 0 {
            return;
        }
        GdipSetSmoothingMode(graphics, SmoothingModeAntiAlias);
        GdipSetPixelOffsetMode(graphics, PixelOffsetModeHalf);
        draw(graphics);
        GdipDeleteGraphics(graphics);
    }

    unsafe fn with_font<T>(&self, size: i32, weight: u32, draw: impl FnOnce() -> T) -> T {
        let face = wide(copy().font);
        let font = CreateFontW(
            -self.px(size),
            0,
            0,
            0,
            weight as i32,
            0,
            0,
            0,
            DEFAULT_CHARSET as u32,
            OUT_DEFAULT_PRECIS as u32,
            CLIP_DEFAULT_PRECIS as u32,
            CLEARTYPE_QUALITY as u32,
            DEFAULT_PITCH as u32,
            face.as_ptr(),
        );
        let previous = SelectObject(self.dc, font);
        let result = draw();
        SelectObject(self.dc, previous);
        DeleteObject(font);
        result
    }

    unsafe fn text(
        &self,
        text: &str,
        mut area: RECT,
        size: i32,
        weight: u32,
        color: u32,
        format: u32,
    ) {
        let text = wide(text);
        self.with_font(size, weight, || {
            SetBkMode(self.dc, TRANSPARENT as i32);
            SetTextColor(self.dc, color.swap_bytes() >> 8);
            DrawTextW(
                self.dc,
                text.as_ptr(),
                -1,
                &mut area,
                DT_CENTER | DT_NOPREFIX | format,
            );
        });
    }

    unsafe fn text_width(&self, text: &str) -> i32 {
        let text = wide(text);
        let mut area: RECT = mem::zeroed();
        self.with_font(14, FW_MEDIUM, || {
            DrawTextW(
                self.dc,
                text.as_ptr(),
                -1,
                &mut area,
                DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX,
            );
        });
        area.right - area.left
    }
}

unsafe fn draw_line(
    graphics: *mut GpGraphics,
    from: (f32, f32),
    to: (f32, f32),
    width: f32,
    color: u32,
) {
    let mut pen = ptr::null_mut();
    if GdipCreatePen1(0xff00_0000 | color, width, UnitPixel, &mut pen) != 0 {
        return;
    }
    GdipSetPenStartCap(pen, LineCapRound);
    GdipSetPenEndCap(pen, LineCapRound);
    GdipDrawLine(graphics, pen, from.0, from.1, to.0, to.1);
    GdipDeletePen(pen);
}
