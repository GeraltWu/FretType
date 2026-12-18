use serde::Serialize;
use std::{collections::HashMap, mem::size_of, sync::Mutex, time::Instant};
use windows_sys::Win32::{
    Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE},
    System::{Diagnostics::ToolHelp::*, ProcessStatus::*, Threading::*},
};

#[derive(Default)]
pub struct Sampler {
    last: Option<Instant>,
    times: HashMap<(u32, u64), u64>,
}
#[derive(Serialize)]
pub struct Usage {
    cpu: Option<f64>,
    memory: u64,
    processes: usize,
}
fn ticks(t: FILETIME) -> u64 {
    ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64
}
fn descendants(root: u32, parents: &[(u32, u32)]) -> Vec<u32> {
    let mut queue = vec![root];
    let mut at = 0;
    while at < queue.len() {
        for &(child, parent) in parents {
            if parent == queue[at] && !queue.contains(&child) {
                queue.push(child)
            }
        }
        at += 1;
    }
    queue
}
fn tree() -> Result<Vec<u32>, String> {
    // ToolHelp supplies IDs only. Read counters only for this process and its children.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return Err("无法读取进程列表".into());
        }
        let mut entry = PROCESSENTRY32W::default();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut parents = Vec::new();
        let mut ok = Process32FirstW(snap, &mut entry);
        while ok != 0 {
            parents.push((entry.th32ProcessID, entry.th32ParentProcessID));
            ok = Process32NextW(snap, &mut entry);
        }
        CloseHandle(snap);
        Ok(descendants(std::process::id(), &parents))
    }
}
impl Sampler {
    fn sample(&mut self) -> Result<Usage, String> {
        let mut current = HashMap::new();
        let mut delta = 0u64;
        let mut memory = 0u64;
        let now = Instant::now();
        for id in tree()? {
            unsafe {
                let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, id);
                if h.is_null() {
                    continue;
                }
                let (mut created, mut exited, mut kernel, mut user) = (
                    FILETIME::default(),
                    FILETIME::default(),
                    FILETIME::default(),
                    FILETIME::default(),
                );
                let mut counters = PROCESS_MEMORY_COUNTERS::default();
                let ok = GetProcessTimes(h, &mut created, &mut exited, &mut kernel, &mut user) != 0;
                let mem = K32GetProcessMemoryInfo(
                    h,
                    &mut counters,
                    size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
                ) != 0;
                CloseHandle(h);
                if mem {
                    memory += counters.WorkingSetSize as u64
                }
                if ok {
                    let key = (id, ticks(created));
                    let time = ticks(kernel) + ticks(user);
                    if let Some(before) = self.times.get(&key) {
                        delta += time.saturating_sub(*before);
                    }
                    current.insert(key, time);
                }
            }
        }
        let cores = std::thread::available_parallelism().map_or(1, usize::from) as f64;
        let cpu = self.last.replace(now).map(|prior| {
            (delta as f64 / 100_000.0 / (now - prior).as_secs_f64().max(0.001) / cores).min(100.)
        });
        self.times = current;
        Ok(Usage {
            cpu,
            memory,
            processes: self.times.len(),
        })
    }
}
#[tauri::command]
pub async fn usage(app: tauri::AppHandle) -> Result<Usage, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Mutex<Sampler>>().lock().unwrap().sample()
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nested() {
        assert_eq!(
            descendants(10, &[(8, 13), (22, 9), (13, 10), (10, 2)]),
            [10, 13, 8]
        );
    }
    #[test]
    fn live() {
        let mut sampler = Sampler::default();
        let a = sampler.sample().unwrap();
        assert!(a.cpu.is_none() && a.memory > 0);
        assert!(sampler.sample().unwrap().cpu.is_some());
    }
}
