use super::*;
use maolan_asio::{stream::event, Driver};
use std::sync::mpsc;
fn info(name: &str) -> Result<maolan_asio::DriverInfo, String> {
    maolan_asio::drivers()
        .map_err(err)?
        .into_iter()
        .find(|d| d.name == name)
        .ok_or_else(|| format!("未找到 ASIO 驱动 {name}，请刷新设备"))
}
pub(super) fn channels(name: &str) -> Result<u16, String> {
    let guard = maolan_asio::com::initialize().map_err(|e| format!("COM {e:?}"))?;
    let driver = Driver::open(&info(name)?, &guard).map_err(err)?;
    let (ins, outs) = driver.channels().map_err(err)?;
    if ins < 1 || outs < 2 {
        return Err("需要至少一路输入和两路输出".into());
    }
    Ok(ins.min(256) as u16)
}

fn render(input: &mut [f32], gain: &mut f32, target: f32, step: f32) {
    for x in input {
        *gain += (target - *gain).clamp(-step, step);
        *x = (*x * *gain).clamp(-1., 1.);
    }
}

pub(super) fn open(
    name: String,
    ch: usize,
    s: Arc<Shared>,
    plugin: Option<std::path::PathBuf>,
    tone_dir: std::path::PathBuf,
) -> Result<Session, String> {
    let (send, recv) = mpsc::sync_channel(1);
    let state = s.clone();
    let owner = thread::spawn(move || {
        let result = (|| -> Result<(), String> {
            let guard = maolan_asio::com::initialize().map_err(|e| format!("COM {e:?}"))?;
            let info = info(&name)?;
            let mut driver = Driver::open(&info, &guard).map_err(err)?;
            let rate = driver.sample_rate().map_err(err)? as u32;
            let frames = driver.buffer_sizes().map_err(err)?.preferred;
            let (ins, outs) = driver.channels().map_err(err)?;
            if !(16000..=192000).contains(&rate)
                || !(1..=32768).contains(&frames)
                || ch >= 256
                || ins <= ch as i32
                || outs < 2
            {
                return Err("请检查所选输入、立体声输出 1/2、采样率和缓冲区".into());
            }
            let config = maolan_asio::StreamConfig {
                sample_rate: rate as f64,
                buffer_size: frames as usize,
                num_inputs: ch + 1,
                num_outputs: 2,
            };
            let (mut tx, rx) = rtrb::RingBuffer::new(rate as usize / 2);
            let mut scratch = vec![0f32; frames as usize];

            let mut tone_file = plugin
                .as_ref()
                .map(|path| crate::catalog::tone_path(&tone_dir, path));
            let mut tone = "首次使用";
            let (mut chain, mut processor) = if let Some(path) = plugin {
                let existing = tone_file
                    .as_deref()
                    .filter(|f| !matches!(f.try_exists(), Ok(false)));
                let (chain, processor) = match fx::Fx::open(&path, rate, frames as usize, existing)
                {
                    Ok(pair) => {
                        if existing.is_some() {
                            tone = "已恢复音色";
                        }
                        pair
                    }
                    Err(_) if existing.is_some() => {
                        tone = "恢复失败 · 已保留旧音色";
                        tone_file = None;
                        fx::Fx::open(&path, rate, frames as usize, None)
                            .map_err(|e| format!("VST3 · {e}"))?
                    }
                    Err(e) => return Err(format!("VST3 · {e}")),
                };
                *state.fx.lock().unwrap() = Some(FxStats {
                    tone,
                    ..Default::default()
                });
                (Some(chain), Some(processor))
            } else {
                (None, None)
            };
            let mut mix = 1f32;
            let _exclude_editor = chain
                .as_ref()
                .map(|c| crate::output::PluginWindow::register(c.helper_monitor().process_id()));
            let mut gain = 0f32;
            let cb = state.clone();
            let step = 100.0 / rate as f32;
            let mut stream = driver
                .stream(&config, move |mut ctx| {
                    let n = ctx.frames();
                    if n > scratch.len()
                        || cb.stop.load(Relaxed)
                        || cb.failed.load(Relaxed)
                        || cb.overflow.load(Relaxed)
                    {
                        if n > scratch.len() {
                            cb.failed.store(true, Relaxed);
                        }
                        for i in 0..2 {
                            ctx.output(i).fill(0.);
                        }
                        return;
                    }
                    let block = &mut scratch[..n];
                    block.copy_from_slice(ctx.input(ch));
                    for &x in block.iter() {
                        if tx.push(x).is_err() {
                            cb.overflow.store(true, Relaxed);
                            break;
                        }
                    }

                    if let Some(fx) = processor.as_mut() {
                        if !fx.process(block) {
                            cb.failed.store(true, Relaxed);
                            for i in 0..2 {
                                ctx.output(i).fill(0.)
                            }
                            return;
                        }
                        let wet = if cb.bypass.load(Relaxed) { 0. } else { 1. };
                        let target = f32::from_bits(cb.gain.load(Relaxed));
                        let mut peak = [0f32; 2];
                        let mut wet_peak = [0f32; 2];
                        for (i, &dry) in block.iter().enumerate() {
                            mix += (wet - mix).clamp(-step, step);
                            gain += (target - gain).clamp(-step, step);
                            for (side, sample) in
                                [&mut fx.left[i], &mut fx.right[i]].into_iter().enumerate()
                            {
                                wet_peak[side] = wet_peak[side].max(sample.abs());
                                *sample =
                                    ((dry * (1. - mix) + *sample * mix) * gain).clamp(-1., 1.);
                                peak[side] = peak[side].max(sample.abs());
                            }
                        }
                        cb.out_peak.push(peak);
                        cb.wet_peak.push(wet_peak);
                        ctx.output(0).copy_from_slice(&fx.left);
                        ctx.output(1).copy_from_slice(&fx.right);
                        return;
                    }
                    render(
                        block,
                        &mut gain,
                        f32::from_bits(cb.gain.load(Relaxed)),
                        step,
                    );
                    let peak = block.iter().fold(0f32, |v, x| v.max(x.abs()));
                    cb.out_peak.push([peak, peak]);
                    for i in 0..2 {
                        ctx.output(i).copy_from_slice(block);
                    }
                })
                .map_err(err)?;
            let size = stream.buffer_size;
            stream.start().map_err(err)?;
            send.send(Ok((rate, size, rx))).map_err(|_| "启动取消")?;

            let mut last = Instant::now();
            let mut editor = false;
            let mut editor_error = false;
            while !state.stop.load(Relaxed)
                && !state.failed.load(Relaxed)
                && !state.overflow.load(Relaxed)
            {
                let flags = stream.take_events();
                if flags
                    & (event::RESET_REQUESTED
                        | event::BUFFER_SIZE_CHANGED
                        | event::SAMPLE_RATE_CHANGED)
                    != 0
                {
                    state.failed.store(true, Relaxed);
                    break;
                }

                if let Some(chain) = chain.as_mut() {
                    if state.edit.swap(false, Relaxed) {
                        editor_error = chain.open_editor(0).is_err();
                        editor = !editor_error;
                    }
                    if last.elapsed() >= Duration::from_millis(250) {
                        last = Instant::now();
                        if chain.helper_monitor().exit_status().is_some() {
                            state.failed.store(true, Relaxed);
                            break;
                        }
                        if editor {
                            if let Ok(false) = chain.editor_open(0) {
                                editor = false;
                                if let Some(file) = tone_file.as_ref() {
                                    tone = if fx::save_tone(chain, file).is_ok() {
                                        "音色已保存"
                                    } else {
                                        "音色保存失败"
                                    };
                                }
                            }
                        }
                        if let Some(s) = chain.realtime_status() {
                            if s.stalled > Duration::from_secs(2)
                                || (s.resync && chain.resync_realtime().is_err())
                            {
                                state.failed.store(true, Relaxed);
                                break;
                            }
                            *state.fx.lock().unwrap() = Some(FxStats {
                                tone,
                                processed: s.processed,
                                missed: s.missed,
                                latency: s.latency,
                                editor,
                                editor_error,
                            });
                        }
                    }
                }
                thread::sleep(Duration::from_millis(10));
            }
            stream.stop().map_err(err)?;
            drop(stream);
            if let Some(chain) = chain.as_mut() {
                let _ = chain.stop_realtime();
                if state.stop.load(Relaxed) {
                    if let Some(file) = tone_file.as_ref() {
                        if let Err(e) = fx::save_tone(chain, file) {
                            *state.save_error.lock().unwrap() = Some(format!("音色未保存 · {e}"));
                        }
                    }
                }
            }
            Ok(())
        })();
        if let Err(e) = result {
            state.failed.store(true, Relaxed);
            let _ = send.try_send(Err(format!(
                "ASIO 启动失败，请检查声卡连接和驱动占用 · {e}"
            )));
        }
    });
    match recv
        .recv()
        .unwrap_or_else(|_| Err("ASIO 驱动线程退出".into()))
    {
        Ok((rate, size, rx)) => Ok(analyze(s, rx, rate, None, Some(owner), size)),
        Err(e) => {
            let _ = owner.join();
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gain_ramp() {
        let mut a = [1.; 5];
        let mut g = 0.;
        render(&mut a, &mut g, 0.5, 0.25);
        assert_eq!(a, [0.25, 0.5, 0.5, 0.5, 0.5]);
        a.fill(1.);
        render(&mut a, &mut g, 0., 0.25);
        assert_eq!(a, [0.25, 0., 0., 0., 0.]);
    }
    #[test]
    #[ignore]
    fn focusrite_duplex() {
        for ch in 0..2 {
            let session = start("ASIO · Focusrite USB ASIO", ch, None, Default::default()).unwrap();
            thread::sleep(Duration::from_millis(1400));
            let f = session.snapshot().unwrap();
            println!(
                "IN {} rate {} buffer {} peak {} gain {}",
                ch + 1,
                f.rate,
                f.buffer,
                f.peak,
                session.shared.gain.load(Relaxed)
            );
            assert!(f.rate > 0 && f.buffer > 0 && f.wave.len() == 256);
            assert_eq!(session.shared.gain.load(Relaxed), 0);
        }
    }
}
