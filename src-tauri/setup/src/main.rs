//! First-install window for Windows. Carries the release MSI and runs it without the Windows wizard.
//! App updates do not use this: the updater still runs the MSI itself.
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod install;
#[cfg_attr(not(windows), allow(dead_code))]
mod state;
#[cfg(windows)]
mod window;

fn main() {
    #[cfg(windows)]
    window::run();
}
