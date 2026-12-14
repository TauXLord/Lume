//! While the screen is shared, keep Lume ahead of a game in the foreground.
//! The WebView2 processes that capture and encode the screen run under this
//! app, so every process of the tree gets high CPU priority, high GPU
//! scheduling priority and no efficiency mode (EcoQoS). Applied again every
//! few seconds, since the engine adjusts its processes on its own and starts
//! new ones. Everything returns to normal when sharing stops.

#[cfg(windows)]
mod imp {
    use std::{
        collections::BTreeMap,
        sync::{
            Arc, Mutex,
            atomic::{AtomicBool, Ordering},
        },
        time::Duration,
    };

    static RUNNING: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

    static APPLY: Mutex<()> = Mutex::new(());

    fn tree() -> Vec<u32> {
        use sysinfo::{ProcessRefreshKind, ProcessesToUpdate};
        let Ok(mut sys) = sysinfo::System::new() else {
            return vec![std::process::id()];
        };
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().without_tasks(),
        );
        let parents: BTreeMap<u32, Option<u32>> = sys
            .processes()
            .iter()
            .map(|(pid, p)| (pid.as_u32(), p.parent().map(|x| x.as_u32())))
            .collect();
        let own = std::process::id();
        parents
            .keys()
            .copied()
            .filter(|&pid| {
                let mut current = Some(pid);
                for _ in 0..16 {
                    match current {
                        Some(p) if p == own => return true,
                        Some(p) => current = parents.get(&p).copied().flatten(),
                        None => return false,
                    }
                }
                false
            })
            .collect()
    }

    fn apply(pid: u32, on: bool) {
        use windows_sys::{
            Wdk::Graphics::Direct3D::{
                D3DKMT_SCHEDULINGPRIORITYCLASS_HIGH, D3DKMT_SCHEDULINGPRIORITYCLASS_NORMAL,
                D3DKMTSetProcessSchedulingPriorityClass,
            },
            Win32::{Foundation::CloseHandle, System::Threading::*},
        };
        unsafe {
            let handle = OpenProcess(
                PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION,
                0,
                pid,
            );
            if handle.is_null() {
                return;
            }
            SetPriorityClass(
                handle,
                if on { HIGH_PRIORITY_CLASS } else { NORMAL_PRIORITY_CLASS },
            );
            // ControlMask on with StateMask off: never throttle; both off:
            // the system decides again.
            let state = PROCESS_POWER_THROTTLING_STATE {
                Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
                ControlMask: if on { PROCESS_POWER_THROTTLING_EXECUTION_SPEED } else { 0 },
                StateMask: 0,
            };
            SetProcessInformation(
                handle,
                ProcessPowerThrottling,
                (&state as *const PROCESS_POWER_THROTTLING_STATE).cast(),
                std::mem::size_of_val(&state) as u32,
            );
            // Real-time GPU priority needs an administrator; high does not.
            D3DKMTSetProcessSchedulingPriorityClass(
                handle,
                if on {
                    D3DKMT_SCHEDULINGPRIORITYCLASS_HIGH
                } else {
                    D3DKMT_SCHEDULINGPRIORITYCLASS_NORMAL
                },
            );
            CloseHandle(handle);
        }
    }

    pub fn set(on: bool) {
        let mut running = RUNNING.lock().unwrap();
        match (on, running.as_ref()) {
            (true, Some(_)) | (false, None) => {}
            (true, None) => {
                let stop = Arc::new(AtomicBool::new(false));
                let flag = stop.clone();
                *running = Some(stop);
                std::thread::spawn(move || {
                    // A previous share must finish restoring priority before a new one starts.
                    let _guard = APPLY.lock().unwrap();
                    while !flag.load(Ordering::SeqCst) {
                        for pid in tree() {
                            apply(pid, true);
                        }
                        for _ in 0..30 {
                            if flag.load(Ordering::SeqCst) {
                                break;
                            }
                            std::thread::sleep(Duration::from_millis(100));
                        }
                    }
                    for pid in tree() {
                        apply(pid, false);
                    }
                });
            }
            (false, Some(stop)) => {
                stop.store(true, Ordering::SeqCst);
                *running = None;
            }
        }
    }
}

#[cfg(all(target_os = "macos", lume_macos_audio))]
mod imp {
    unsafe extern "C" {
        fn lume_macos_priority(on: bool);
    }
    pub fn set(on: bool) {
        // SAFETY: the bridge serializes begin/end and retains the activity.
        unsafe { lume_macos_priority(on) };
    }
}

#[cfg(not(any(windows, all(target_os = "macos", lume_macos_audio))))]
mod imp {
    pub fn set(_: bool) {}
}

pub use imp::set;
