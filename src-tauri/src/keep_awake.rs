//! Keeps Windows from idle-sleeping while a roast screen is live. macOS already does through `app_nap`.
//!
//! Idle sleep only. Closing the lid, choosing Sleep and forced restarts still win, and a laptop on
//! battery with Modern Standby can end the request early.

use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::OnceLock;
use std::time::Duration;

/// Every phase change renews the request. A machine left connected overnight must not hold the PC awake.
const LIMIT: Duration = Duration::from_secs(2 * 60 * 60);

/// Applies each change on the calling thread and releases the request after `limit` without a renewal.
fn run(requests: Receiver<bool>, limit: Duration, mut apply: impl FnMut(bool)) {
    let mut held = false;
    loop {
        let next = if held {
            match requests.recv_timeout(limit) {
                Ok(next) => next,
                Err(RecvTimeoutError::Timeout) => false,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        } else {
            match requests.recv() {
                Ok(next) => next,
                Err(_) => return,
            }
        };
        if next != held {
            apply(next);
            held = next;
        }
    }
}

#[cfg(target_os = "windows")]
fn apply(hold: bool) {
    use windows::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED,
    };
    let state = if hold {
        ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    } else {
        ES_CONTINUOUS
    };
    // SAFETY: no pointers. The state belongs to the calling thread, which `run` never leaves.
    if unsafe { SetThreadExecutionState(state) }.0 == 0 {
        eprintln!("[keep-awake] Windows refused the request (hold={hold})");
    }
}

#[cfg(not(target_os = "windows"))]
fn apply(_hold: bool) {}

pub fn set(hold: bool) {
    static REQUESTS: OnceLock<Sender<bool>> = OnceLock::new();
    let requests = REQUESTS.get_or_init(|| {
        let (sender, receiver) = channel();
        std::thread::spawn(move || run(receiver, LIMIT, apply));
        sender
    });
    let _ = requests.send(hold);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn applied(limit: Duration, drive: impl FnOnce(Sender<bool>)) -> Vec<bool> {
        let (sender, receiver) = channel();
        let worker = std::thread::spawn(move || {
            let mut calls = Vec::new();
            run(receiver, limit, |hold| calls.push(hold));
            calls
        });
        drive(sender);
        worker.join().unwrap()
    }

    #[test]
    fn repeated_requests_apply_once_and_release_once() {
        let calls = applied(LIMIT, |sender| {
            for hold in [false, true, true, false, false] {
                sender.send(hold).unwrap();
            }
        });
        assert_eq!(calls, [true, false]);
    }

    #[test]
    fn an_unrenewed_request_expires_and_can_be_made_again() {
        let calls = applied(Duration::from_millis(20), |sender| {
            sender.send(true).unwrap();
            std::thread::sleep(Duration::from_millis(200));
            sender.send(true).unwrap();
        });
        assert_eq!(&calls[..3], [true, false, true]);
    }
}
