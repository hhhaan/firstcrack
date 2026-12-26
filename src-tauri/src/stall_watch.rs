//! Tells which layer stopped when the app goes quiet: the webview, this host process or the whole PC.
//!
//! A frozen webview cannot report itself, and its request timeouts look the same as a frozen PC.
//! A plain thread here checks four things: that it was scheduled itself, that the UI thread answers,
//! that the poll clock emits, and that webview JS acknowledges those ticks. The sidecar is a separate
//! process, so its own scheduling gaps separate a frozen host from a frozen PC.
//!
//! One report per stall, normally sent after it ends, so it carries the real length.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const CHECK_MS: u64 = 250;
/// Five missed ticks. The same limit as the webview's own observation gaps.
const STALL_MS: u64 = 2500;
/// Every signal must be this fresh before a stall counts as over.
const FRESH_MS: u64 = 1500;
/// A stall this long is reported while it is still going on; it may never end.
const ONGOING_MS: u64 = 60_000;
/// The host has no duplicate window of its own.
const REPORT_WINDOW: Duration = Duration::from_secs(600);

/// Upstream first: a stopped upper layer makes every lower one look stopped.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Layer {
    Sleep,
    /// This whole process was not scheduled. The sidecar decides between the app and the PC.
    Process,
    HostUi,
    HostTick,
    Webview,
}

const LAYERS: [Layer; 5] = [
    Layer::Sleep,
    Layer::Process,
    Layer::HostUi,
    Layer::HostTick,
    Layer::Webview,
];

#[derive(Default)]
struct Sample {
    now: u64,
    slept_ms: u64,
    ui_pending_since: Option<u64>,
    emitted_at: u64,
    /// None until the webview first answers, and after its process is gone.
    acked_at: Option<u64>,
}

#[derive(Clone, Debug, PartialEq)]
struct Stall {
    detected_at: u64,
    /// When the longest gap of this process ended. The webview may need seconds more to recover.
    process_resumed_at: u64,
    /// Longest silence per layer, in `LAYERS` order.
    silent_ms: [u64; 5],
    ongoing: bool,
}

impl Stall {
    /// The most upstream layer whose own silence explains at least half of the longest one.
    /// A short hiccup during a long webview freeze must not take the blame, nor the reverse.
    fn layer(&self) -> Layer {
        let longest = self.silent_ms.into_iter().max().unwrap_or(0);
        LAYERS
            .into_iter()
            .find(|layer| {
                let silent = self.silent_ms[*layer as usize];
                silent >= STALL_MS && silent * 2 >= longest
            })
            .unwrap_or(Layer::Webview)
    }

    fn duration_ms(&self) -> u64 {
        self.silent_ms[self.layer() as usize]
    }
}

#[derive(Default)]
struct Watch {
    previous: Option<u64>,
    stall: Option<Stall>,
    reported: bool,
}

impl Watch {
    fn observe(&mut self, sample: &Sample) -> Option<Stall> {
        let since = |at: u64| sample.now.saturating_sub(at);
        let late = self.previous.map_or(0, since);
        self.previous = Some(sample.now);
        let silent = [
            sample.slept_ms,
            late,
            sample.ui_pending_since.map_or(0, since),
            since(sample.emitted_at),
            sample.acked_at.map_or(0, since),
        ];

        let Some(stall) = &mut self.stall else {
            let stalled = silent.iter().any(|ms| *ms >= STALL_MS);
            self.stall = stalled.then_some(Stall {
                process_resumed_at: sample.now,
                detected_at: sample.now,
                silent_ms: silent,
                ongoing: false,
            });
            return None;
        };
        if late > stall.silent_ms[Layer::Process as usize] {
            stall.process_resumed_at = sample.now;
        }
        for (longest, now) in stall.silent_ms.iter_mut().zip(silent) {
            *longest = (*longest).max(now);
        }
        if silent.iter().all(|ms| *ms < FRESH_MS) {
            let ended = self.stall.take();
            return if std::mem::take(&mut self.reported) {
                None
            } else {
                ended
            };
        }
        if !self.reported && since(stall.detected_at) >= ONGOING_MS {
            self.reported = true;
            return Some(Stall {
                ongoing: true,
                ..stall.clone()
            });
        }
        None
    }
}

/// Zero is kept for "never".
fn now_ms() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64 + 1
}

static EMITTED_AT: AtomicU64 = AtomicU64::new(0);
static ACKED_AT: AtomicU64 = AtomicU64::new(0);
static WEBVIEW_GONE: AtomicBool = AtomicBool::new(false);
static MINIMIZED: AtomicBool = AtomicBool::new(false);
static PHASE: Mutex<&'static str> = Mutex::new("idle");

pub fn tick_emitted() {
    EMITTED_AT.store(now_ms(), Ordering::Relaxed);
}

/// The exit is reported on its own; the silence that follows is not a second failure.
/// Returns whether the page was already gone.
#[cfg_attr(target_os = "linux", allow(dead_code))]
pub fn set_webview_gone() -> bool {
    WEBVIEW_GONE.swap(true, Ordering::Relaxed)
}

pub fn webview_gone() -> bool {
    WEBVIEW_GONE.load(Ordering::Relaxed)
}

pub fn phase() -> &'static str {
    PHASE.lock().map_or("unknown", |phase| *phase)
}

/// Webview JS ran after a tick. `async` keeps it off the UI thread, which is measured separately.
#[tauri::command(async)]
pub fn ack_poll_tick() {
    ACKED_AT.store(now_ms(), Ordering::Relaxed);
}

#[tauri::command]
pub fn set_roast_phase(phase: String) -> Result<(), String> {
    let known = ["idle", "preheating", "standby", "roasting", "ended"]
        .into_iter()
        .find(|known| *known == phase)
        .ok_or("unknown roast phase")?;
    *PHASE.lock().map_err(|error| error.to_string())? = known;
    crate::keep_awake::set(known != "idle");
    Ok(())
}

pub fn start(app: AppHandle) {
    tick_emitted();
    std::thread::spawn(move || {
        let ui_pending_since = Arc::new(AtomicU64::new(0));
        let mut watch = Watch::default();
        let mut sleeps = crate::power_diagnostics::power_clock_observation().sequence;
        loop {
            std::thread::sleep(Duration::from_millis(CHECK_MS));
            let power = crate::power_diagnostics::power_clock_observation();
            // A failed clock read answers with sequence 0. That is not a new sleep, and neither is the next read.
            let slept_ms = if power.sequence > sleeps {
                power.sleep_ms.unwrap_or(0)
            } else {
                0
            };
            sleeps = sleeps.max(power.sequence);
            let pending = ui_pending_since.load(Ordering::Acquire);
            let acked = ACKED_AT.load(Ordering::Relaxed);
            // Read the clock last, or a store in between would sit in the future.
            let stall = watch.observe(&Sample {
                now: now_ms(),
                slept_ms,
                ui_pending_since: (pending != 0).then_some(pending),
                emitted_at: EMITTED_AT.load(Ordering::Relaxed),
                acked_at: (acked != 0 && !webview_gone()).then_some(acked),
            });
            if let Some(stall) = stall {
                report(app.clone(), stall);
            }
            // One question at a time; a stuck UI thread must not collect a queue.
            if ui_pending_since.load(Ordering::Acquire) == 0 {
                ui_pending_since.store(now_ms(), Ordering::Release);
                let answered = ui_pending_since.clone();
                let window_app = app.clone();
                if app
                    .run_on_main_thread(move || {
                        if let Some(main) = window_app.get_webview_window("main") {
                            MINIMIZED.store(main.is_minimized().unwrap_or(false), Ordering::Relaxed);
                        }
                        answered.store(0, Ordering::Release);
                    })
                    .is_err()
                {
                    return; // The app is exiting.
                }
            }
        }
    });
}

/// At most one event per key in `REPORT_WINDOW`; the next one says how many were held back.
#[derive(Default)]
struct Limiter(HashMap<(&'static str, &'static str), (Instant, u32)>);

impl Limiter {
    fn admit(&mut self, key: (&'static str, &'static str), now: Instant) -> Option<u32> {
        match self.0.get_mut(&key) {
            Some((sent, held)) if now.duration_since(*sent) < REPORT_WINDOW => {
                *held += 1;
                None
            }
            entry => {
                let held = entry.map_or(0, |(_, held)| *held);
                self.0.insert(key, (now, 0));
                Some(held)
            }
        }
    }
}

/// Length of the longest sidecar gap that covers at least half of the stall. Ages count back from the reply.
fn matching_sidecar_gap(body: &serde_json::Value, ended_age: u64, duration: u64) -> Option<u64> {
    body.get("gaps")?
        .as_array()?
        .iter()
        .filter_map(|gap| {
            let age = gap.get("age_ms")?.as_u64()?;
            let length = gap.get("duration_ms")?.as_u64()?;
            let overlap = (age + length)
                .min(ended_age + duration)
                .saturating_sub(age.max(ended_age));
            (overlap * 2 >= duration).then_some(length)
        })
        .max()
}

fn layer_name(layer: Layer, sidecar: Option<Option<u64>>) -> &'static str {
    match (layer, sidecar) {
        (Layer::Sleep, _) => "sleep",
        (Layer::Process, Some(Some(_))) => "pc",
        (Layer::Process, Some(None)) => "app",
        (Layer::Process, None) => "app_or_pc",
        (Layer::HostUi, _) => "host_ui",
        (Layer::HostTick, _) => "host_tick",
        (Layer::Webview, _) => "webview",
    }
}

fn sidecar_gaps(app: &AppHandle) -> Option<serde_json::Value> {
    let token = &app.state::<crate::SidecarToken>().0;
    let mut stream = TcpStream::connect_timeout(
        &"127.0.0.1:9999".parse().ok()?,
        Duration::from_millis(500),
    )
    .ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(1))).ok()?;
    stream
        .write_all(
            format!("GET /process-gaps HTTP/1.0\r\nHost: 127.0.0.1\r\nX-Sidecar-Token: {token}\r\nConnection: close\r\n\r\n")
                .as_bytes(),
        )
        .ok()?;
    let mut response = String::new();
    stream.take(16_384).read_to_string(&mut response).ok()?;
    if !crate::is_ready_response(response.as_bytes()) {
        return None;
    }
    serde_json::from_str(response.split_once("\r\n\r\n")?.1).ok()
}

/// Off the watch thread: asking the sidecar can take seconds.
fn report(app: AppHandle, stall: Stall) {
    static LIMITER: Mutex<Option<Limiter>> = Mutex::new(None);
    let phase = phase();
    let minimized = MINIMIZED.load(Ordering::Relaxed);
    std::thread::spawn(move || {
        let duration = stall.duration_ms();
        let sidecar = if stall.layer() == Layer::Process {
            // Both processes wake together. Let the sidecar notice its own gap first.
            std::thread::sleep(Duration::from_secs(1));
            sidecar_gaps(&app).map(|body| {
                let resumed_ago = now_ms().saturating_sub(stall.process_resumed_at);
                matching_sidecar_gap(&body, resumed_ago, duration)
            })
        } else {
            None
        };
        let layer = layer_name(stall.layer(), sidecar);
        let data: std::collections::BTreeMap<String, serde_json::Value> = [
            ("duration_ms", serde_json::json!(duration)),
            ("ongoing", serde_json::json!(stall.ongoing)),
            ("phase", serde_json::json!(phase)),
            ("main_window_minimized", serde_json::json!(minimized)),
            ("slept_ms", serde_json::json!(stall.silent_ms[0])),
            ("host_process_ms", serde_json::json!(stall.silent_ms[1])),
            ("host_ui_ms", serde_json::json!(stall.silent_ms[2])),
            ("host_tick_ms", serde_json::json!(stall.silent_ms[3])),
            ("webview_ms", serde_json::json!(stall.silent_ms[4])),
            ("sidecar_gap_ms", serde_json::json!(sidecar.flatten())),
        ]
        .into_iter()
        .map(|(key, value)| (key.to_owned(), value))
        .collect();
        eprintln!("[stall-watch] {layer} {data:?}");
        let hub = sentry::Hub::main();
        // Without a live roast screen a stall costs nothing. Keep it as context only.
        let held_back = if phase == "idle" {
            None
        } else {
            LIMITER.lock().ok().and_then(|mut limiter| {
                limiter
                    .get_or_insert_with(Limiter::default)
                    .admit((layer, phase), Instant::now())
            })
        };
        let Some(held_back) = held_back else {
            hub.add_breadcrumb(sentry::Breadcrumb {
                category: Some("app-stall".into()),
                message: Some(layer.into()),
                data,
                ..Default::default()
            });
            return;
        };
        hub.with_scope(
            |scope| {
                scope.set_tag("event", "app_stall");
                scope.set_tag("layer", layer);
                scope.set_tag("phase", phase);
                scope.set_fingerprint(Some(&["app-stall", layer]));
                scope.set_extra("reports_held_back", held_back.into());
                scope.set_context("app_stall", sentry::protocol::Context::Other(data));
            },
            || {
                hub.capture_message(
                    "app stall",
                    if phase == "roasting" {
                        sentry::Level::Warning
                    } else {
                        sentry::Level::Info
                    },
                )
            },
        );
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Healthy at `now` apart from what the caller overrides.
    fn healthy(now: u64) -> Sample {
        Sample {
            now,
            emitted_at: now - 100,
            acked_at: Some(now - 100),
            ..Default::default()
        }
    }

    fn drive(samples: impl IntoIterator<Item = Sample>) -> Vec<Stall> {
        let mut watch = Watch::default();
        samples
            .into_iter()
            .filter_map(|sample| watch.observe(&sample))
            .collect()
    }

    fn steps(from: u64, to: u64) -> impl Iterator<Item = u64> {
        (from..=to).step_by(CHECK_MS as usize)
    }

    #[test]
    fn silence_below_the_limit_or_before_the_first_answer_is_not_a_stall() {
        assert!(drive(steps(1000, 20_000).map(|now| Sample {
            acked_at: None,
            ..healthy(now)
        }))
        .is_empty());
        let short = steps(1000, 5000).map(|now| Sample {
            acked_at: Some(if (2000..4250).contains(&now) { 2000 } else { now }),
            ..healthy(now)
        });
        assert!(drive(short).is_empty());
    }

    #[test]
    fn a_stopped_webview_is_reported_once_with_its_length() {
        let stalls = drive(steps(1000, 12_000).map(|now| Sample {
            acked_at: Some(if (2000..8000).contains(&now) { 2000 } else { now }),
            ..healthy(now)
        }));
        assert_eq!(stalls.len(), 1);
        assert_eq!(stalls[0].layer(), Layer::Webview);
        assert_eq!(stalls[0].duration_ms(), 5750);
        assert!(!stalls[0].ongoing);
    }

    #[test]
    fn a_stuck_ui_thread_outranks_the_webview_it_silences() {
        // The webview's last answer is older than the unanswered question, so it crosses the limit first.
        let stalls = drive(steps(1000, 12_000).map(|now| {
            let stuck = (2000..8000).contains(&now);
            Sample {
                acked_at: Some(if stuck { 1500 } else { now }),
                ui_pending_since: stuck.then_some(2000),
                ..healthy(now)
            }
        }));
        assert_eq!(stalls.len(), 1);
        assert_eq!(stalls[0].layer(), Layer::HostUi);
        assert_eq!(stalls[0].duration_ms(), 5750);
    }

    #[test]
    fn a_late_poll_clock_is_not_blamed_on_the_webview() {
        let stalls = drive(steps(1000, 12_000).map(|now| {
            let at = if (2000..8000).contains(&now) { 2000 } else { now };
            Sample {
                emitted_at: at,
                acked_at: Some(at),
                ..healthy(now)
            }
        }));
        assert_eq!(stalls.len(), 1);
        assert_eq!(stalls[0].layer(), Layer::HostTick);
    }

    #[test]
    fn an_unscheduled_process_outranks_everything_but_sleep() {
        for (slept_ms, layer) in [(0, Layer::Process), (5500, Layer::Sleep)] {
            let mut samples: Vec<Sample> = steps(1000, 2000).map(healthy).collect();
            samples.push(Sample {
                now: 8000,
                slept_ms,
                ui_pending_since: Some(2000),
                emitted_at: 2000,
                acked_at: Some(2000),
            });
            samples.extend(steps(8250, 9000).map(healthy));
            let stalls = drive(samples);
            assert_eq!(stalls.len(), 1);
            assert_eq!(stalls[0].layer(), layer);
            assert_eq!(stalls[0].silent_ms[Layer::Process as usize], 6000);
        }
    }

    /// Healthy, then one gap of this process, then a webview that needs `recovery` more to answer.
    fn freeze(gap: u64, recovery: u64) -> Stall {
        let resumed = 2000 + gap;
        let mut samples: Vec<Sample> = steps(1000, 2000).map(healthy).collect();
        samples.extend(steps(resumed, resumed + recovery + 1000).map(|now| Sample {
            emitted_at: if now == resumed { 2000 } else { now },
            acked_at: Some(if now < resumed + recovery { 2000 } else { now }),
            ..healthy(now)
        }));
        let stalls = drive(samples);
        assert_eq!(stalls.len(), 1);
        stalls[0].clone()
    }

    #[test]
    fn a_slow_webview_recovery_keeps_the_time_the_process_resumed() {
        for (gap, recovery) in [(3000, 1750), (6000, 3500)] {
            let stall = freeze(gap, recovery);
            assert_eq!(stall.layer(), Layer::Process);
            assert_eq!(stall.duration_ms(), gap);
            assert_eq!(stall.process_resumed_at, 2000 + gap);
        }
    }

    #[test]
    fn a_short_process_gap_does_not_take_the_blame_for_a_long_webview_freeze() {
        // The gap comes first here, and in the middle of the freeze below.
        assert_eq!(freeze(2750, 30_000).layer(), Layer::Webview);
        let stalls = drive(
            steps(1000, 45_000)
                .filter(|now| !(20_000..22_750).contains(now))
                .map(|now| Sample {
                    acked_at: Some(if (2000..42_000).contains(&now) { 2000 } else { now }),
                    ..healthy(now)
                }),
        );
        assert_eq!(stalls.len(), 1);
        assert_eq!(stalls[0].layer(), Layer::Webview);
        assert!(stalls[0].silent_ms[Layer::Process as usize] >= STALL_MS);
    }

    #[test]
    fn a_stall_that_never_ends_is_reported_once_while_ongoing() {
        let mut watch = Watch::default();
        let mut stalls = Vec::new();
        for now in steps(1000, 200_000) {
            stalls.extend(watch.observe(&Sample {
                acked_at: Some(1000),
                ..healthy(now)
            }));
        }
        assert_eq!(stalls.len(), 1);
        assert!(stalls[0].ongoing);
        // Its end is not a second report, and the next stall is a new one.
        for now in steps(200_250, 210_000) {
            assert_eq!(watch.observe(&healthy(now)), None);
        }
        let later: Vec<_> = steps(210_250, 220_000)
            .filter_map(|now| {
                watch.observe(&Sample {
                    acked_at: Some(if now < 215_000 { 210_000 } else { now }),
                    ..healthy(now)
                })
            })
            .collect();
        assert_eq!(later.len(), 1);
    }

    #[test]
    fn only_a_sidecar_gap_over_the_same_time_means_the_whole_pc() {
        let gaps = |age: u64, length: u64| serde_json::json!({ "gaps": [{ "age_ms": age, "duration_ms": length }] });
        assert_eq!(matching_sidecar_gap(&gaps(1200, 5800), 1000, 6000), Some(5800));
        assert_eq!(matching_sidecar_gap(&gaps(60_000, 5800), 1000, 6000), None);
        assert_eq!(matching_sidecar_gap(&gaps(1200, 1600), 1000, 6000), None);
        assert_eq!(matching_sidecar_gap(&serde_json::json!({ "gaps": [] }), 1000, 6000), None);
        assert_eq!(layer_name(Layer::Process, Some(Some(5800))), "pc");
        assert_eq!(layer_name(Layer::Process, Some(None)), "app");
        assert_eq!(layer_name(Layer::Process, None), "app_or_pc");
        assert_eq!(layer_name(Layer::Webview, Some(Some(5800))), "webview");
    }

    #[test]
    fn repeats_inside_the_window_are_counted_on_the_next_report() {
        let mut limiter = Limiter::default();
        let start = Instant::now();
        let key = ("webview", "roasting");
        assert_eq!(limiter.admit(key, start), Some(0));
        assert_eq!(limiter.admit(key, start + Duration::from_secs(5)), None);
        assert_eq!(limiter.admit(key, start + Duration::from_secs(9)), None);
        assert_eq!(limiter.admit(("pc", "roasting"), start), Some(0));
        assert_eq!(limiter.admit(key, start + REPORT_WINDOW), Some(2));
        assert_eq!(limiter.admit(key, start + REPORT_WINDOW * 2), Some(0));
    }

    #[test]
    fn rejects_an_unknown_phase() {
        assert!(set_roast_phase("cooling".into()).is_err());
    }
}
