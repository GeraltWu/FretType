mod asio;
mod fx;
const FX_DIR: &str =
    r"G:/Guitar effects plugin/Neural DSP/Neural DSP/C/Program Files/Common Files/VST3/Neural DSP";
pub fn plugins() -> Vec<String> {
    let mut names = std::fs::read_dir(FX_DIR)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension()?.to_str()?.eq_ignore_ascii_case("vst3") && path.is_file() {
                Some(path.file_name()?.to_str()?.to_owned())
            } else {
                None
            }
        })
        .collect::<Vec<_>>();
    names.sort();
    names
}
#[derive(Default, Clone, Serialize)]
struct FxStats {
    tone: &'static str,
    processed: u64,
    missed: u64,
    latency: u32,
    editor: bool,
    editor_error: bool,
}

use crate::output::{Binding, Output, Status};
use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    Device, FromSample, Sample, SampleFormat, SizedSample, Stream, StreamConfig,
};
use frettype_core::tracking::{Event, Tracker};
use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering::Relaxed},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Serialize, Debug)]
pub struct Input {
    name: String,
    channels: u16,
    rate: u32,
}
#[derive(Default, Clone, Serialize)]
pub struct Entry {
    at: u64,
    kind: &'static str,
    midi: Option<i32>,
}
#[derive(Default, Clone, Serialize)]
pub struct Frame {
    out_peak: [f32; 2],
    wet_peak: [f32; 2],
    fx: Option<FxStats>,
    buffer: usize,
    output: Status,
    count: u64,
    active: Option<i32>,
    pending: bool,
    entries: Vec<Entry>,
    rate: u32,
    db: f32,
    peak: f32,
    wave: Vec<f32>,
    midi: Option<i32>,
    hz: f32,
    cents: f32,
    quality: f32,
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
pub fn focusrite() -> Option<Input> {
    maolan_asio::drivers()
        .ok()?
        .iter()
        .any(|d| d.name == asio::NAME)
        .then(|| Input {
            name: asio::NAME.into(),
            channels: 2,
            rate: 0,
        })
}
pub fn devices() -> Result<Vec<Input>, String> {
    let mut inputs: Vec<_> = focusrite().into_iter().collect();
    inputs.extend(
        cpal::default_host()
            .input_devices()
            .map_err(err)?
            .filter_map(|d| {
                let cfg = d.default_input_config().ok()?;
                Some(Input {
                    name: d.name().ok()?,
                    channels: cfg.channels(),
                    rate: cfg.sample_rate().0,
                })
            })
            .collect::<Vec<_>>(),
    );
    Ok(inputs)
}

#[derive(Default)]
struct Peaks([std::sync::atomic::AtomicU32; 2]);
impl Peaks {
    fn push(&self, values: [f32; 2]) {
        for (a, b) in self.0.iter().zip(values) {
            a.fetch_max(b.abs().to_bits(), Relaxed);
        }
    }
    fn take(&self) -> [f32; 2] {
        std::array::from_fn(|i| f32::from_bits(self.0[i].swap(0, Relaxed)))
    }
}
#[derive(Default)]
struct Shared {
    out_peak: Peaks,
    wet_peak: Peaks,
    save_error: Mutex<Option<String>>,
    fx: Mutex<Option<FxStats>>,
    bypass: AtomicBool,
    edit: AtomicBool,
    gain: std::sync::atomic::AtomicU32,
    output: Mutex<Output>,
    stop: AtomicBool,
    failed: AtomicBool,
    overflow: AtomicBool,
    frame: Mutex<Frame>,
}
pub struct Session {
    stream: Option<Stream>,
    owner: Option<thread::JoinHandle<()>>,
    buffer: usize,
    shared: Arc<Shared>,
    worker: Option<thread::JoinHandle<()>>,
}
impl Session {
    pub fn finish(self) -> Result<(), String> {
        let shared = self.shared.clone();
        drop(self);
        let failure = shared.save_error.lock().unwrap().take();
        failure.map_or(Ok(()), Err)
    }
    pub fn effect(&self, bypass: Option<bool>) -> Result<(), String> {
        if self.shared.fx.lock().unwrap().is_none() {
            return Err("未启动插件".into());
        }
        if let Some(value) = bypass {
            self.shared.bypass.store(value, Relaxed)
        } else {
            self.shared.output.lock().unwrap().pause();
            self.shared.edit.store(true, Relaxed)
        }
        Ok(())
    }
    pub fn monitor(&self, db: Option<i32>) -> Result<(), String> {
        if self.buffer == 0 {
            return Err("请使用 Focusrite USB ASIO".into());
        }
        let gain = match db {
            None => 0.,
            Some(n @ -60..=0) => 10_f32.powf(n as f32 / 20.),
            _ => return Err("音量超出范围".into()),
        };
        self.shared.gain.store(gain.to_bits(), Relaxed);
        Ok(())
    }

    pub fn configure(&self, bindings: Vec<Binding>, hotkey: u16) -> Result<(), String> {
        let mut output = self.shared.output.lock().unwrap();
        if bindings.is_empty() {
            output.pause();
            return Ok(());
        }
        if self.shared.failed.load(Relaxed)
            || self.shared.overflow.load(Relaxed)
            || self.worker.as_ref().is_none_or(|w| w.is_finished())
        {
            return Err("音频流未就绪".into());
        }
        output.arm(bindings, hotkey)
    }
    pub fn snapshot(&self) -> Result<Frame, String> {
        if self.shared.failed.load(Relaxed) {
            return Err("音频流中断，请检查设备连接后重新启动".into());
        }
        if self.shared.overflow.load(Relaxed) {
            return Err("音频缓冲溢出，请关闭高负载程序并重新监听".into());
        }
        let mut f = self.shared.frame.lock().unwrap().clone();
        f.buffer = self.buffer;
        f.out_peak = self.shared.out_peak.take();
        f.wet_peak = self.shared.wet_peak.take();
        f.fx = self.shared.fx.lock().unwrap().clone();
        f.output = self.shared.output.lock().unwrap().status();
        Ok(f)
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        self.shared.stop.store(true, Relaxed);
        self.shared.output.lock().unwrap().pause();
        if let Some(stream) = &self.stream {
            let _ = stream.pause();
        }
        if let Some(owner) = self.owner.take() {
            let _ = owner.join();
        }
        if let Some(w) = self.worker.take() {
            let _ = w.join();
        }
    }
}
fn capture<T: SizedSample>(
    dev: &Device,
    cfg: &StreamConfig,
    ch: usize,
    mut tx: rtrb::Producer<f32>,
    s: Arc<Shared>,
) -> Result<Stream, String>
where
    f32: FromSample<T>,
{
    let n = cfg.channels as usize;
    let failure = s.clone();
    dev.build_input_stream(
        cfg,
        move |buf: &[T], _| {
            for frame in buf.chunks_exact(n) {
                if tx.push(f32::from_sample(frame[ch])).is_err() {
                    s.overflow.store(true, Relaxed);
                    break;
                }
            }
        },
        move |_| failure.failed.store(true, Relaxed),
        None,
    )
    .map_err(err)
}
pub fn start(
    name: &str,
    ch: usize,
    plugin: Option<String>,
    tone_dir: std::path::PathBuf,
) -> Result<Session, String> {
    if name == asio::NAME {
        let path = match plugin {
            None => None,
            Some(file) if plugins().contains(&file) => {
                Some(std::path::Path::new(FX_DIR).join(file))
            }
            _ => return Err("VST3 文件已移动或不可用".into()),
        };
        return asio::open(ch, Arc::new(Shared::default()), path, tone_dir);
    }
    let mut matches = cpal::default_host()
        .input_devices()
        .map_err(err)?
        .filter(|d| d.name().ok().as_deref() == Some(name));
    let dev = matches.next().ok_or("找不到录音设备，请刷新列表")?;
    if matches.next().is_some() {
        return Err("存在同名设备，请先在 Windows 中重命名".into());
    }
    let input = dev.default_input_config().map_err(err)?;
    let cfg = input.config();
    let rate = cfg.sample_rate.0;
    if ch >= cfg.channels as usize || !(16000..=192000).contains(&rate) {
        return Err("请检查输入通道或采样率".into());
    }
    let s = Arc::new(Shared::default());
    let (tx, rx) = rtrb::RingBuffer::new(rate as usize / 2);
    let stream = match input.sample_format() {
        SampleFormat::F32 => capture::<f32>(&dev, &cfg, ch, tx, s.clone()),
        SampleFormat::I16 => capture::<i16>(&dev, &cfg, ch, tx, s.clone()),
        SampleFormat::I32 => capture::<i32>(&dev, &cfg, ch, tx, s.clone()),
        f => Err(format!("暂不支持 {f} 输入格式")),
    }?;
    stream.play().map_err(err)?;
    Ok(analyze(s, rx, rate, Some(stream), None, 0))
}
fn analyze(
    s: Arc<Shared>,
    mut rx: rtrb::Consumer<f32>,
    rate: u32,
    stream: Option<Stream>,
    owner: Option<thread::JoinHandle<()>>,
    buffer: usize,
) -> Session {
    let shared = s.clone();
    let worker = thread::spawn(move || {
        struct Shutdown(Arc<Shared>);
        impl Drop for Shutdown {
            fn drop(&mut self) {
                self.0.failed.store(true, Relaxed);
                self.0.output.lock().unwrap().pause();
            }
        }
        let _shutdown = Shutdown(s.clone());
        let size = (rate as usize / 24).next_power_of_two();
        let mut tracker = Tracker::new(rate, size);
        let mut count = 0;
        let mut entries = Vec::with_capacity(12);
        let mut window = vec![0.; size];
        let step = size / 4;
        let mut last = Instant::now();
        while !s.stop.load(Relaxed) && !s.failed.load(Relaxed) && !s.overflow.load(Relaxed) {
            if rx.slots() < step {
                if last.elapsed() > Duration::from_secs(3) {
                    s.failed.store(true, Relaxed);
                    break;
                }
                thread::sleep(Duration::from_millis(2));
                continue;
            }
            last = Instant::now();
            window.copy_within(step.., 0);
            for x in &mut window[size - step..] {
                *x = rx.pop().unwrap();
            }
            let rms = (window.iter().map(|x| x * x).sum::<f32>() / size as f32).sqrt();
            let db = 20. * rms.max(1e-5).log10();
            let peak = window.iter().fold(0f32, |a, x| a.max(x.abs()));
            let (pitch, event) = tracker.update(&window);
            if let Some(e) = event {
                s.output.lock().unwrap().event(e);
                let (kind, midi) = match e {
                    Event::Attack(n) => ("拨弦", Some(n)),
                    Event::Repeat(n) => ("连拨", Some(n)),
                    Event::Change(n) => ("换音", Some(n)),
                    Event::End(n) => ("结束", Some(n)),
                    Event::Rejected => ("未确认", None),
                };
                if matches!(e, Event::Attack(_) | Event::Repeat(_) | Event::Change(_)) {
                    count += 1;
                }
                if entries.len() == 12 {
                    entries.remove(0);
                }
                entries.push(Entry {
                    at: tracker.millis(),
                    kind,
                    midi,
                });
            }
            let mut frame = Frame {
                count,
                entries: entries.clone(),
                active: tracker.active(),
                pending: tracker.pending(),
                rate,
                db,
                peak,
                wave: window
                    .chunks_exact(size / 256)
                    .map(|w| w.iter().sum::<f32>() / w.len() as f32)
                    .collect(),
                ..Default::default()
            };
            if db >= -55. {
                if let Some(p) = pitch {
                    frame.midi = Some(p.midi);
                    frame.hz = p.hz;
                    frame.quality = p.quality;
                    frame.cents = p.cents;
                }
            }
            *s.frame.lock().unwrap() = frame;
        }
    });
    Session {
        stream,
        owner,
        buffer,
        shared,
        worker: Some(worker),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn peak_hold() {
        let p = Peaks::default();
        p.push([0.8, -0.1]);
        p.push([0.2, 1.5]);
        assert_eq!(p.take(), [0.8, 1.5]);
        assert_eq!(p.take(), [0., 0.]);
    }
    #[test]
    fn list_inputs() {
        println!("{:?}", devices().unwrap())
    }
    #[test]
    #[ignore]
    fn focusrite_stream() {
        let d = devices()
            .unwrap()
            .into_iter()
            .find(|d| d.name.to_lowercase().contains("focusrite"))
            .unwrap();
        for ch in 0..d.channels as usize {
            let session = start(&d.name, ch, None, Default::default()).unwrap();
            thread::sleep(Duration::from_millis(700));
            let f = session.snapshot().unwrap();
            assert_eq!(f.rate, d.rate);
            assert_eq!(f.wave.len(), 256);
            println!("CH {} OK @ {} Hz", ch + 1, f.rate);
        }
    }
}
