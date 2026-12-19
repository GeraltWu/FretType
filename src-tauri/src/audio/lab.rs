use super::*;
use std::sync::mpsc;
use tauri::Manager;

pub(super) struct Capture {
    data: Vec<f32>,
    length: usize,
    done: mpsc::Sender<Vec<f32>>,
}
impl Capture {
    pub(super) fn feed(&mut self, samples: &[f32]) -> bool {
        let n = samples.len().min(self.length - self.data.len());
        self.data.extend_from_slice(&samples[..n]);
        if self.data.len() != self.length {
            return false;
        }
        let _ = self.done.send(std::mem::take(&mut self.data));
        true
    }
}

#[tauri::command]
pub fn threshold(
    state: tauri::State<crate::State>,
    gate: i32,
    techniques: u8,
) -> Result<(), String> {
    if !(-70..=-20).contains(&gate) {
        return Err("识别门限越界".into());
    }
    let guard = state.lock().unwrap();
    let s = guard.as_ref().ok_or("请先启动音频")?;
    s.shared.techniques.store(techniques & 254, Relaxed);
    s.shared.gate.store(gate, Relaxed);
    Ok(())
}

#[tauri::command]
pub async fn sample_input(app: tauri::AppHandle, record: bool) -> Result<Option<f32>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (tx, rx) = mpsc::channel();
        let seconds = if record { 8 } else { 2 };
        let rate = {
            let state = app.state::<crate::State>();
            let guard = state.lock().unwrap();
            let s = guard.as_ref().ok_or("请先启动音频")?;
            let rate = s.shared.frame.lock().unwrap().rate;
            if rate == 0 {
                return Err("等待音频就绪".into());
            }
            let mut slot = s.shared.capture.lock().unwrap();
            if slot.is_some() {
                return Err("采集中".into());
            }
            let length = rate as usize * seconds;
            *slot = Some(Capture {
                data: Vec::with_capacity(length),
                length,
                done: tx,
            });
            rate
        };
        let samples = rx
            .recv_timeout(Duration::from_secs(seconds as u64 + 3))
            .map_err(|_| "采集未完成，请检查声卡")?;
        if record {
            let Some(path) = rfd::FileDialog::new()
                .add_filter("WAV", &["wav"])
                .set_file_name("FretType-dry.wav")
                .save_file()
            else {
                return Ok(None);
            };
            if !path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("wav"))
            {
                return Err("请选择 .wav 文件".into());
            }
            write_wav(&path, rate, &samples)?;
        }
        let hop = window_size(rate) / 4;
        let db = samples
            .chunks_exact(hop)
            .map(|w| {
                10. * (w.iter().map(|x| x * x).sum::<f32>() / hop as f32)
                    .max(1e-10)
                    .log10()
            })
            .fold(-100f32, f32::max);
        Ok(Some(db))
    })
    .await
    .map_err(err)?
}

#[derive(Serialize)]
pub struct Hit {
    motion: u8,
    palm: bool,

    at: u64,
    midi: i32,
    db: f32,
}
#[derive(Serialize)]
pub struct Analysis {
    dead: Vec<(u64, f32)>,
    hits: Vec<Hit>,
    chords: Vec<(u64, i32)>,
}
fn replay(
    samples: impl Iterator<Item = Result<f32, String>>,
    rate: u32,
    gate: i32,
    techniques: u8,
) -> Result<Analysis, String> {
    let size = window_size(rate);
    let step = size / 4;
    let mut tracker = Tracker::new(rate, size);
    tracker.set_gate(gate as f32);
    tracker.set_fast(techniques & 4 != 0);
    let mut window = vec![0.; size];
    let mut hits = vec![];
    let mut dead = vec![];
    let mut power = (techniques & POWER != 0).then(|| Power::new(rate, step));
    let mut chords = vec![];
    let mut previous = None;
    let mut detector = Detector::default();
    let mut motion = Motion::default();
    let mut offset = 0;
    let mut padded = false;
    for sample in samples.map(Some).chain(std::iter::repeat_n(None, size)) {
        padded |= sample.is_none();
        let x = sample.unwrap_or(Ok(0.));
        let x = x?;
        if !x.is_finite() {
            return Err("无效 WAV 样本".into());
        }
        window[size - step + offset] = x;
        offset += 1;
        if offset < step {
            continue;
        }
        offset = 0;
        let (pitch, event) = tracker.update(&window);
        if let Some(Event::Attack(midi) | Event::Change(midi) | Event::Repeat(midi)) = event {
            hits.push(Hit {
                motion: 0,
                palm: false,

                at: tracker.millis(),
                midi,
                db: tracker.attack_db(),
            });
        }
        // Ignore artificial EOF silence for technique detection.
        if !padded {
            if let Some(d) = power.as_mut() {
                let current = d.feed(&window[size - step..], gate as f32);
                if current != previous {
                    if let Some(m) = current {
                        chords.push((tracker.millis(), m));
                    }
                    previous = current;
                }
            }
            let flags = motion.observe(&tracker, event, pitch.as_ref(), techniques);
            if flags != 0 {
                if let Some(last) = hits.last_mut() {
                    last.motion = flags;
                }
            }
            match detector.observe(&tracker, event, techniques) {
                Some(Technique::Dead { db }) => dead.push((tracker.millis(), db)),
                Some(Technique::Palm) => {
                    if let Some(hit) = hits.last_mut() {
                        hit.palm = true;
                    }
                }
                None => {}
            }
        }
        window.copy_within(step.., 0);
    }
    Ok(Analysis { hits, chords, dead })
}

#[tauri::command]
pub async fn replay_wav(gate: i32, techniques: u8) -> Result<Option<Analysis>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = rfd::FileDialog::new()
            .add_filter("干声 WAV", &["wav"])
            .pick_file()
        else {
            return Ok(None);
        };
        read_wav(&path, gate, techniques).map(Some)
    })
    .await
    .map_err(err)?
}

fn write_wav(path: &std::path::Path, rate: u32, samples: &[f32]) -> Result<(), String> {
    let mut writer = hound::WavWriter::create(
        path,
        hound::WavSpec {
            channels: 1,
            sample_rate: rate,
            bits_per_sample: 32,
            sample_format: hound::SampleFormat::Float,
        },
    )
    .map_err(err)?;
    for x in samples {
        writer.write_sample(*x).map_err(err)?
    }
    writer.finalize().map_err(err)?;
    Ok(())
}
fn read_wav(path: &std::path::Path, gate: i32, techniques: u8) -> Result<Analysis, String> {
    let mut reader = hound::WavReader::open(path).map_err(err)?;
    let spec = reader.spec();
    let rate = spec.sample_rate;
    if !(16000..=192000).contains(&rate)
        || !(1..=2).contains(&spec.channels)
        || reader.duration() > rate * 60
    {
        return Err("请选择 60 秒以内、16–192 kHz 的单声道或双声道 WAV".into());
    }
    let step = spec.channels as usize;
    let hits = match spec.sample_format {
        hound::SampleFormat::Float => replay(
            reader
                .samples::<f32>()
                .step_by(step)
                .map(|x| x.map_err(err)),
            rate,
            gate,
            techniques,
        )?,
        hound::SampleFormat::Int => {
            let scale = 2f32.powi(spec.bits_per_sample as i32 - 1);
            replay(
                reader
                    .samples::<i32>()
                    .step_by(step)
                    .map(|x| x.map(|v| v as f32 / scale).map_err(err)),
                rate,
                gate,
                techniques,
            )?
        }
    };
    Ok(hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wav_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("dry.wav");
        let samples: Vec<f32> = (0..48000)
            .map(|i| {
                let t = (i % 4800) as f32 / 48000.;
                0.33 * (std::f32::consts::TAU * 73.416 * t).sin() * (-6. * t).exp()
            })
            .collect();
        write_wav(&file, 48000, &samples).unwrap();
        let hits = read_wav(&file, -48, 3).unwrap().hits;
        let expected = replay(samples.iter().copied().map(Ok), 48000, -48, 3)
            .unwrap()
            .hits;
        assert!(hits.len() >= 9 && hits.len() <= 10, "{}", hits.len());
        assert_eq!(hits.len(), expected.len());
        for (a, b) in hits.iter().zip(expected) {
            assert_eq!(a.midi, 38);
            assert_eq!(a.at, b.at);
        }
        let pcm = tmp.path().join("stereo.wav");
        let mut w = hound::WavWriter::create(
            &pcm,
            hound::WavSpec {
                channels: 2,
                sample_rate: 48000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for x in samples {
            w.write_sample((x * 32767.) as i16).unwrap();
            w.write_sample(0i16).unwrap();
        }
        w.finalize().unwrap();
        assert_eq!(hits.len(), read_wav(&pcm, -48, 3).unwrap().hits.len());
    }
    #[test]
    fn dead_notes_are_independent_of_pitched_events() {
        use frettype_core::tracking::technique::{DEAD, PALM};
        for rate in [44100u32, 48000, 96000] {
            let mut seed = 42u32;
            let mut prev = 0.;
            let mut data = vec![];
            for _ in 0..3 {
                for i in 0..rate / 5 {
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    let t = i as f32 / rate as f32;
                    let alpha = 1. - (-13000. / rate as f32).exp();
                    prev += alpha * ((seed as i32 as f32 / 2147483648.) - prev);
                    data.push(0.6 * prev * (-46. * t).exp());
                }
            }
            let analyze = |mode| replay(data.iter().copied().map(Ok), rate, -48, mode).unwrap();
            let on = analyze(DEAD | PALM | 4);
            assert_eq!(on.dead.len(), 3, "{rate}");
            assert!(on.hits.is_empty());
            assert!(analyze(PALM | 4).dead.is_empty());
            assert!(analyze(1).dead.is_empty());
            assert_eq!(analyze(DEAD).dead.len(), 3);
            let sustained = (0..rate).map(|i| {
                Ok(if i < rate / 2 {
                    0.25 * (std::f32::consts::TAU * 110. * i as f32 / rate as f32).sin()
                } else {
                    0.
                })
            });
            let cut = replay(sustained, rate, -48, DEAD).unwrap();
            assert!(cut.dead.is_empty());
            assert_eq!(cut.hits.len(), 1);
        }
    }
    #[test]
    fn capture_and_replay() {
        let (done, rx) = mpsc::channel();
        let mut c = Capture {
            done,
            length: 48000,
            data: vec![],
        };
        let data: Vec<f32> = (0..48000)
            .map(|i| 0.05 * (std::f32::consts::TAU * 55. * i as f32 / 48000.).sin())
            .collect();
        assert!(!c.feed(&data[..200]));
        assert!(c.feed(&data[200..]));
        let captured = rx.recv().unwrap();
        assert_eq!(captured, data);
        let hits = replay(captured.into_iter().map(Ok), 48000, -48, 3)
            .unwrap()
            .hits;
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].midi, 33);
        assert!(!hits[0].palm);
        assert!(hits[0].at < 65 && hits[0].db > -32.);
        assert!(replay(data.into_iter().map(Ok), 48000, -20, 3)
            .unwrap()
            .hits
            .is_empty());
    }
}
