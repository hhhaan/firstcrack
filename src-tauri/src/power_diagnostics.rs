//! Passive OS-clock evidence, sampled on host ticks and by `stall_watch`; no power callbacks.
use serde::Serialize;
use std::sync::{Mutex, OnceLock};

const MAX_MS: u64 = 86_400_000;
const RETAIN_MS: u64 = 300_000;

#[derive(Default)]
struct History {
    previous: Option<(u64, u64)>,
    sleep: Option<(u64, u64, u64)>,
    sequence: u32,
}

#[derive(Clone, Serialize)]
pub(crate) struct PowerObservation {
    supported: bool,
    source: &'static str,
    pub(crate) sequence: u32,
    pub(crate) sleep_ms: Option<u64>,
    observed_age_ms: Option<u64>,
    observation_window_ms: Option<u64>,
}

impl History {
    fn record(&mut self, inclusive: u64, awake: u64, source: &'static str) -> PowerObservation {
        if let Some((before_inclusive, before_awake)) = self.previous {
            if inclusive < before_inclusive || awake < before_awake {
                self.sleep = None;
            } else {
                let window = inclusive - before_inclusive;
                let slept = window.saturating_sub(awake - before_awake);
                // Ignore clock granularity/sampling noise; an ordinary stalled thread advances both clocks.
                if slept >= 1000 {
                    self.sequence = self.sequence.saturating_add(1);
                    self.sleep = Some((inclusive, slept.min(MAX_MS), window.min(MAX_MS)));
                }
            }
        }
        self.previous = Some((inclusive, awake));
        let recent = self
            .sleep
            .filter(|(at, _, _)| inclusive.saturating_sub(*at) <= RETAIN_MS);
        PowerObservation {
            supported: true,
            source,
            sequence: self.sequence,
            sleep_ms: recent.map(|(_, slept, _)| slept),
            observed_age_ms: recent.map(|(at, _, _)| inclusive.saturating_sub(at)),
            observation_window_ms: recent.map(|(_, _, window)| window),
        }
    }
}

#[cfg(target_os = "macos")]
fn clocks() -> Option<(u64, u64, &'static str)> {
    fn read(id: libc::clockid_t) -> Option<u64> {
        let mut value = libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        if unsafe { libc::clock_gettime(id, &mut value) } != 0
            || value.tv_sec < 0
            || value.tv_nsec < 0
        {
            return None;
        }
        Some((value.tv_sec as u64).saturating_mul(1000) + value.tv_nsec as u64 / 1_000_000)
    }
    let before = read(libc::CLOCK_MONOTONIC_RAW)?;
    let awake = read(libc::CLOCK_UPTIME_RAW)?;
    let after = read(libc::CLOCK_MONOTONIC_RAW)?;
    let span = after.checked_sub(before)?;
    (span <= 50).then_some((before + span / 2, awake, "macos_clock_pair"))
}

#[cfg(target_os = "windows")]
fn clocks() -> Option<(u64, u64, &'static str)> {
    // Kernel32 APIs are available on every supported Windows version; no extra crate feature is needed.
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount64() -> u64;
        fn QueryUnbiasedInterruptTime(value: *mut u64) -> i32;
    }
    let before = unsafe { GetTickCount64() };
    let mut awake = 0_u64;
    if unsafe { QueryUnbiasedInterruptTime(&mut awake) } == 0 {
        return None;
    }
    let after = unsafe { GetTickCount64() };
    let span = after.checked_sub(before)?;
    (span <= 50).then_some((before + span / 2, awake / 10_000, "windows_clock_pair"))
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn clocks() -> Option<(u64, u64, &'static str)> {
    None
}

pub(crate) fn power_clock_observation() -> PowerObservation {
    static HISTORY: OnceLock<Mutex<History>> = OnceLock::new();
    if let Ok(mut history) = HISTORY
        .get_or_init(|| Mutex::new(History::default()))
        .lock()
    {
        // Two threads sample. Read inside the lock, or a late one would look like a clock reset.
        if let Some((inclusive, awake, source)) = clocks() {
            return history.record(inclusive, awake, source);
        }
    }
    PowerObservation {
        supported: false,
        source: "unavailable",
        sequence: 0,
        sleep_ms: None,
        observed_age_ms: None,
        observation_window_ms: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stalled_scheduler_does_not_claim_sleep_but_clock_divergence_does() {
        let mut history = History::default();
        history.record(1000, 1000, "test");
        let stalled = history.record(31_000, 31_000, "test");
        assert_eq!(stalled.sleep_ms, None);
        let resumed = history.record(91_000, 32_000, "test");
        assert_eq!(resumed.sleep_ms, Some(59_000));
        assert_eq!(resumed.observed_age_ms, Some(0));
        assert_eq!(resumed.observation_window_ms, Some(60_000));
        assert_eq!(resumed.sequence, 1);
        let later = history.record(92_000, 33_000, "test");
        assert_eq!(later.observed_age_ms, Some(1000));
        assert_eq!(later.sequence, 1);
        assert_eq!(history.record(400_000, 341_000, "test").sleep_ms, None);
    }

    #[test]
    fn noise_clock_reset_and_extreme_durations_are_bounded() {
        let mut history = History::default();
        history.record(1000, 1000, "test");
        assert_eq!(history.record(2100, 2000, "test").sleep_ms, None);
        let huge = history.record(MAX_MS * 2, 3000, "test");
        assert_eq!(huge.sleep_ms, Some(MAX_MS));
        assert_eq!(huge.observation_window_ms, Some(MAX_MS));
        assert_eq!(history.record(10, 10, "test").sleep_ms, None);
    }

    #[test]
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    fn supported_platform_reads_live_clocks_without_user_identifiers() {
        let (inclusive, awake, source) = clocks().expect("OS clocks available");
        assert!(inclusive > 0 && awake > 0);
        assert!(matches!(source, "macos_clock_pair" | "windows_clock_pair"));
    }
}
