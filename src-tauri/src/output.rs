use frettype_core::{
    mapping::{Action, Mapper},
    tracking::Event,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc::{sync_channel, SyncSender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*};

#[derive(Deserialize)]
pub struct Binding {
    midi: i32,
    key: u16,
    hold: bool,
}
#[derive(Default, Clone, Serialize)]
pub struct Status {
    enabled: bool,
    message: String,
    sent: u64,
    held: Option<u16>,
}
#[derive(Default)]
pub struct Output {
    worker: Option<Worker>,
    status: Arc<Mutex<Status>>,
}
struct Worker {
    tx: SyncSender<(Instant, Event)>,
    cancel: Arc<AtomicBool>,
    join: thread::JoinHandle<()>,
}
struct Keys {
    down: Option<(u16, Instant)>,
}
fn input(code: u16, up: bool) -> INPUT {
    let vk = code & 255;
    let flags = if up { KEYEVENTF_KEYUP } else { 0 }
        | if matches!(code, 33..=40 | 45 | 46 | 111 | 144 | 163 | 165 | 525) {
            KEYEVENTF_EXTENDEDKEY
        } else {
            0
        };
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) as u16 },
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}
fn inject(events: &[INPUT]) -> usize {
    unsafe {
        SendInput(
            events.len() as u32,
            events.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        ) as usize
    }
}
fn send(key: u16, up: bool) -> bool {
    if key & 256 == 0 {
        return inject(&[input(key, up)]) == 1;
    }
    let shift = input(VK_LSHIFT, up);
    let base = input(key & 255, up);
    let events = if up { [base, shift] } else { [shift, base] };
    match inject(&events) {
        2 => true,
        1 if up => inject(&[shift]) == 1,
        1 => {
            inject(&[input(VK_LSHIFT, true)]);
            false
        }
        _ => false,
    }
}
impl Keys {
    fn release(&mut self) -> bool {
        if let Some((key, _)) = self.down {
            if !send(key, true) {
                return false;
            }
            self.down = None;
        }
        true
    }
}
impl Drop for Keys {
    fn drop(&mut self) {
        self.release();
    }
}
fn foreground() -> usize {
    unsafe { GetForegroundWindow() as usize }
}
#[cfg(test)]
static TEST_WINDOW: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
static EDITOR_PID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
pub struct PluginWindow;
impl PluginWindow {
    pub fn register(pid: u32) -> Self {
        EDITOR_PID.store(pid, SeqCst);
        Self
    }
}
impl Drop for PluginWindow {
    fn drop(&mut self) {
        EDITOR_PID.store(0, SeqCst);
    }
}
fn external(hwnd: usize) -> bool {
    #[cfg(test)]
    {
        return hwnd != 0 && hwnd == TEST_WINDOW.load(SeqCst);
    }
    #[cfg(not(test))]
    {
        let mut pid = 0;
        unsafe {
            GetWindowThreadProcessId(hwnd as _, &mut pid);
        }
        pid != 0 && pid != std::process::id() && pid != EDITOR_PID.load(SeqCst)
    }
}
fn pressed(k: u16) -> bool {
    unsafe { GetAsyncKeyState(k as i32) < 0 }
}
impl Output {
    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }
    pub fn pause(&mut self) {
        if let Some(w) = self.worker.take() {
            w.cancel.store(true, SeqCst);
            let _ = w.join.join();
        }
    }
    pub fn event(&self, e: Event) {
        if let Some(w) = &self.worker {
            if w.tx.try_send((Instant::now(), e)).is_err() {
                w.cancel.store(true, SeqCst)
            }
        }
    }
    pub fn arm(&mut self, bindings: Vec<Binding>, hotkey: u16) -> Result<(), String> {
        self.pause();
        let mut map = Mapper::default();
        if bindings.is_empty()
            || !(VK_F9..=VK_F11).contains(&hotkey)
            || !bindings.iter().all(|b| map.bind(b.midi, b.key, b.hold))
        {
            return Err("请检查重复音高、键位或暂停键".into());
        }
        let mut modifiers = vec![0];
        for b in &bindings {
            let m = match b.key {
                160 | 161 => MOD_SHIFT,
                162 | 163 => MOD_CONTROL,
                164 | 165 => MOD_ALT,
                k if k & 256 != 0 => MOD_SHIFT,
                _ => continue,
            };
            if !modifiers.contains(&m) {
                modifiers.push(m)
            }
        }
        let (tx, rx) = sync_channel::<(Instant, Event)>(8);
        let (ready, wait) = sync_channel(1);
        let cancel = Arc::new(AtomicBool::new(false));
        let stop = cancel.clone();
        let status = self.status.clone();
        let join = thread::spawn(move || {
            let null = std::ptr::null_mut();
            for (i, m) in modifiers.iter().enumerate() {
                if unsafe { RegisterHotKey(null, i as i32 + 1, MOD_NOREPEAT | *m, hotkey as u32) }
                    == 0
                {
                    for id in 1..=i as i32 {
                        unsafe {
                            UnregisterHotKey(null, id);
                        }
                    }
                    let prefix = match *m {
                        MOD_ALT => "Alt+",
                        MOD_SHIFT => "Shift+",
                        MOD_CONTROL => "Ctrl+",
                        _ => "",
                    };
                    let available = [VK_F11, VK_F10, VK_F9].into_iter().find(|&vk| {
                        vk != hotkey
                            && modifiers.iter().all(|mask| unsafe {
                                if RegisterHotKey(null, 10, MOD_NOREPEAT | *mask, vk as u32) == 0 {
                                    return false;
                                }
                                UnregisterHotKey(null, 10);
                                true
                            })
                    });
                    let mut message = format!("{}F{} 已被占用", prefix, hotkey - 111);
                    if let Some(v) = available {
                        message.push_str(&format!("|{}", v))
                    } else {
                        message.push_str("，请先解除热键冲突")
                    }
                    let _ = ready.send(Err(message));
                    return;
                }
            }
            *status.lock().unwrap() = Status {
                enabled: true,
                message: "请在 15 秒内切换到目标窗口".into(),
                ..Default::default()
            };
            let _ = ready.send(Ok(()));
            let mut keys = Keys { down: None };
            let mut target = 0;
            let mut candidate = 0;
            let started = Instant::now();
            let mut since = started;
            let reason = 'listen: loop {
                if stop.load(SeqCst) {
                    break "输出已关闭";
                }
                let mut msg = MSG::default();
                if unsafe { PeekMessageW(&mut msg, null, WM_HOTKEY, WM_HOTKEY, PM_REMOVE) } != 0 {
                    break "已通过热键暂停";
                }
                let window = foreground();
                if target == 0 {
                    if started.elapsed() > Duration::from_secs(15) {
                        break "等待目标窗口超时";
                    }
                    if window != candidate {
                        candidate = window;
                        since = Instant::now();
                    }
                    if external(window)
                        && since.elapsed() >= Duration::from_millis(180)
                        && !pressed(VK_MENU)
                    {
                        target = window;
                        since = Instant::now();
                        status.lock().unwrap().message = "已锁定目标窗口".into();
                    }
                } else if window != target {
                    break "已切换窗口，输出已暂停";
                }
                if keys
                    .down
                    .is_some_and(|(_, start)| start.elapsed() >= Duration::from_secs(10))
                {
                    break "按住达到 10 秒，已暂停";
                }
                let Ok((at, event)) = rx.recv_timeout(Duration::from_millis(4)) else {
                    continue;
                };
                if target == 0 || at.duration_since(since) < Duration::from_millis(120) {
                    continue;
                }
                if at.elapsed() > Duration::from_millis(100) {
                    break "事件积压，已暂停";
                }
                for action in map.event(event) {
                    match action {
                        Action::Up(_) => {
                            if !keys.release() {
                                break 'listen "松键失败，请检查目标权限";
                            }
                        }
                        Action::Down(key) => {
                            if stop.load(SeqCst) || foreground() != target {
                                break 'listen "输出已暂停";
                            }
                            if [VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, key & 255]
                                .into_iter()
                                .any(pressed)
                            {
                                break 'listen "检测到按键冲突，已暂停";
                            }
                            if !send(key, false) {
                                break 'listen "发送失败，请使用普通权限的目标窗口";
                            }
                            keys.down = Some((key, Instant::now()));
                            status.lock().unwrap().sent += 1;
                        }
                    }
                }
                status.lock().unwrap().held = keys.down.map(|x| x.0);
            };
            unsafe {
                for id in 1..=modifiers.len() as i32 {
                    UnregisterHotKey(null, id);
                }
            }
            let mut state = status.lock().unwrap();
            state.enabled = false;
            state.message = if keys.release() {
                reason
            } else {
                "无法释放按键，请手动按下并松开该键"
            }
            .into();
            state.held = keys.down.map(|x| x.0);
        });
        self.worker = Some(Worker { tx, cancel, join });
        if let Err(reason) = wait.recv().unwrap_or_else(|_| Err("暂停键注册失败".into())) {
            self.pause();
            return Err(reason);
        }
        Ok(())
    }
}
impl Drop for Output {
    fn drop(&mut self) {
        self.pause()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires an interactive Windows desktop and creates a temporary edit control"]
    fn edit_control() {
        unsafe {
            let null = std::ptr::null_mut();
            let edit = CreateWindowExW(
                0,
                windows_sys::w!("EDIT"),
                std::ptr::null(),
                WS_OVERLAPPEDWINDOW | WS_VISIBLE,
                200,
                200,
                440,
                110,
                null,
                null,
                null,
                std::ptr::null(),
            );
            assert!(!edit.is_null());
            ShowWindow(edit, SW_SHOW);
            ShowWindow(edit, SW_RESTORE);
            SetWindowPos(edit, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
            thread::sleep(Duration::from_millis(250));
            SetForegroundWindow(edit);
            // The desktop can deny foreground activation. Only click if the
            // test control itself is visible at the chosen client coordinate.
            if foreground() != edit as usize {
                let mut old = windows_sys::Win32::Foundation::POINT::default();
                let mut rect = windows_sys::Win32::Foundation::RECT::default();
                assert_ne!(GetWindowRect(edit, &mut rect), 0);
                let pt = windows_sys::Win32::Foundation::POINT {
                    x: (rect.left + rect.right) / 2,
                    y: (rect.top + rect.bottom) / 2,
                };
                if WindowFromPoint(pt) == edit
                    && GetCursorPos(&mut old) != 0
                    && SetCursorPos(pt.x, pt.y) != 0
                {
                    if WindowFromPoint(pt) == edit {
                        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
                        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                    }
                    thread::sleep(Duration::from_millis(80));
                    SetCursorPos(old.x, old.y);
                }
            }
            SetFocus(edit);
            #[link(name = "imm32")]
            extern "system" {
                fn ImmAssociateContext(
                    hwnd: *mut std::ffi::c_void,
                    context: *mut std::ffi::c_void,
                ) -> *mut std::ffi::c_void;
            }
            ImmAssociateContext(edit, null);
            TEST_WINDOW.store(edit as usize, SeqCst);
            let pump = |ms: u64| {
                let start = Instant::now();
                while start.elapsed() < Duration::from_millis(ms) {
                    let mut msg = MSG::default();
                    while PeekMessageW(&mut msg, null, 0, 0, PM_REMOVE) != 0 {
                        // Avoid entering the modal system menu on Alt release in this test window.
                        if msg.hwnd == edit && matches!(msg.message, WM_SYSKEYUP | WM_SYSCOMMAND) {
                            continue;
                        }
                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                    thread::sleep(Duration::from_millis(2));
                }
            };
            let mut o = Output::default();
            let notes = [40, 45, 50, 55, 59, 64];
            let mut rows = notes
                .into_iter()
                .zip(*b"ASDJKL")
                .map(|(m, k)| Binding {
                    midi: m,
                    key: k as u16,
                    hold: false,
                })
                .collect::<Vec<_>>();
            rows.push(Binding {
                midi: 60,
                key: VK_W,
                hold: true,
            });
            rows.push(Binding {
                midi: 61,
                key: VK_LCONTROL,
                hold: true,
            });
            rows.push(Binding {
                midi: 62,
                key: VK_LMENU,
                hold: true,
            });
            rows.push(Binding {
                midi: 63,
                key: 256 + 49,
                hold: false,
            });
            o.arm(rows, VK_F11).unwrap();
            for _ in 0..80 {
                if foreground() == edit as usize {
                    break;
                }
                pump(100);
            }
            pump(450);
            for n in notes {
                assert_eq!(foreground(), edit as usize);
                o.event(Event::Attack(n));
                pump(65);
            }
            println!("sent {} {}", o.status().sent, o.status().message);
            let mut text = [0u16; 32];
            let len = GetWindowTextW(edit, text.as_mut_ptr(), 32);
            assert_eq!(
                String::from_utf16_lossy(&text[..len as usize]).to_lowercase(),
                "asdjkl"
            );
            assert_eq!(foreground(), edit as usize);
            o.event(Event::Attack(60));
            pump(80);
            assert!(pressed(VK_W));
            assert_eq!(foreground(), edit as usize);
            o.event(Event::End(60));
            pump(75);
            assert!(!pressed(VK_W));
            o.event(Event::Attack(63));
            pump(80);
            assert!(!pressed(VK_SHIFT) && !pressed(49));
            o.event(Event::Attack(62));
            pump(80);
            assert!(pressed(VK_MENU));
            o.event(Event::End(62));
            pump(80);
            assert!(!pressed(VK_MENU));
            assert_eq!(foreground(), edit as usize);
            o.event(Event::Attack(61));
            pump(80);
            assert!(pressed(VK_CONTROL));
            assert_eq!(foreground(), edit as usize);
            assert!(send(VK_F11, false));
            assert!(send(VK_F11, true));
            pump(100);
            assert!(!pressed(VK_W));
            assert!(!o.status().enabled);
            assert!(!pressed(VK_CONTROL));
            assert_eq!(o.status().sent, 10);
            assert!(o.status().message.contains("热键"));
            DestroyWindow(edit);
        }
    }
}
