//! Runs the embedded MSI and starts the installed app.

use std::{
    ffi::{c_void, OsStr},
    fs, io, mem,
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt},
    path::{Path, PathBuf},
    ptr,
    time::{SystemTime, UNIX_EPOCH},
};

use windows_sys::Win32::{
    Foundation::{
        CloseHandle, GetLastError, ERROR_ACCESS_DENIED, ERROR_INSTALL_PACKAGE_INVALID, HWND,
        MAX_PATH, WAIT_OBJECT_0,
    },
    Storage::FileSystem::{FILE_SHARE_READ, SYNCHRONIZE},
    System::{
        Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ},
        SystemInformation::GetSystemDirectoryW,
        Threading::{GetExitCodeProcess, OpenMutexW, WaitForSingleObject, INFINITE},
    },
    UI::{
        Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW},
        WindowsAndMessaging::SW_SHOWNORMAL,
    },
};

use crate::state::{exe_from_command, from_code, State};

/// Empty when built without SETUP_MSI. See build.rs.
static MSI: &[u8] = include_bytes!(env!("SETUP_MSI_PATH"));

/// tauri-plugin-single-instance names its mutex `{identifier}-sim`.
const APP_MUTEX: &str = "com.han.firstcrack-sim";
/// The MSI registers this for every user (`deep-link` in tauri.conf.json).
const APP_COMMAND: &str = r"Software\Classes\firstcrack\shell\open\command";

pub fn wide(text: impl AsRef<OsStr>) -> Vec<u16> {
    text.as_ref().encode_wide().chain([0]).collect()
}

/// Blocks until Windows Installer is done.
pub fn install(owner: HWND) -> State {
    // A silent install closes a running app, which would cut off a roast.
    if app_is_running() {
        return State::AppRunning;
    }
    if MSI.is_empty() {
        return State::Failed(ERROR_INSTALL_PACKAGE_INVALID);
    }
    let dir = temp_dir();
    let result = fs::create_dir(&dir).and_then(|()| run_msi(&dir.join("First Crack.msi"), owner));
    let _ = fs::remove_dir_all(&dir);
    match result {
        Ok(code) => from_code(code),
        Err(e) => from_code(e.raw_os_error().map_or(u32::MAX, |code| code as u32)),
    }
}

fn app_is_running() -> bool {
    let name = wide(APP_MUTEX);
    let mutex = unsafe { OpenMutexW(SYNCHRONIZE, 0, name.as_ptr()) };
    if mutex.is_null() {
        // An app started as administrator can refuse the handle, but it exists.
        return unsafe { GetLastError() } == ERROR_ACCESS_DENIED;
    }
    unsafe { CloseHandle(mutex) };
    true
}

fn temp_dir() -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |t| t.as_nanos());
    std::env::temp_dir().join(format!("first-crack-setup-{}-{nanos}", std::process::id()))
}

fn run_msi(msi: &Path, owner: HWND) -> io::Result<u32> {
    fs::write(msi, MSI)?;
    // Held open so nothing can replace the file while the permission prompt is up.
    let _lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(msi)?;

    let mut system = [0u16; MAX_PATH as usize];
    let len = unsafe { GetSystemDirectoryW(system.as_mut_ptr(), MAX_PATH) } as usize;
    let msiexec = format!(r"{}\msiexec.exe", String::from_utf16_lossy(&system[..len]));

    // Only msiexec is elevated. The app is started later without administrator rights.
    let mut args = wide(r#"/i ""#);
    args.pop();
    args.extend(msi.as_os_str().encode_wide());
    args.extend(wide(r#"" /qn /norestart"#));
    let process = shell_execute(owner, "runas", &msiexec, &args)?;
    let mut code = 0;
    let finished = unsafe {
        WaitForSingleObject(process, INFINITE) == WAIT_OBJECT_0
            && GetExitCodeProcess(process, &mut code) != 0
    };
    let error = io::Error::last_os_error();
    unsafe { CloseHandle(process) };
    if finished {
        Ok(code)
    } else {
        Err(error)
    }
}

/// False when the installed app could not be found or started.
pub fn open_app(owner: HWND) -> bool {
    let Some(command) = registered_command() else {
        return false;
    };
    let Some(exe) = exe_from_command(&command) else {
        return false;
    };
    match shell_execute(owner, "open", exe, &[0]) {
        Ok(process) => {
            unsafe { CloseHandle(process) };
            true
        }
        Err(_) => false,
    }
}

fn registered_command() -> Option<String> {
    let key = wide(APP_COMMAND);
    let mut value = [0u16; 1024];
    let mut bytes = mem::size_of_val(&value) as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            key.as_ptr(),
            ptr::null(),
            RRF_RT_REG_SZ,
            ptr::null_mut(),
            value.as_mut_ptr().cast::<c_void>(),
            &mut bytes,
        )
    };
    let end = value.iter().position(|&unit| unit == 0)?;
    (status == 0).then(|| String::from_utf16_lossy(&value[..end]))
}

/// `args` ends with a NUL. Returns the process handle, or null when Windows reused a running process.
fn shell_execute(owner: HWND, verb: &str, file: &str, args: &[u16]) -> io::Result<*mut c_void> {
    debug_assert_eq!(args.last(), Some(&0));
    let (verb, file) = (wide(verb), wide(file));
    let mut info: SHELLEXECUTEINFOW = unsafe { mem::zeroed() };
    info.cbSize = mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    info.hwnd = owner;
    info.lpVerb = verb.as_ptr();
    info.lpFile = file.as_ptr();
    info.lpParameters = args.as_ptr();
    info.nShow = SW_SHOWNORMAL;
    if unsafe { ShellExecuteExW(&mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(info.hProcess)
}
