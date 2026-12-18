#[path = "../src/audio/fx.rs"]
mod fx;
use std::{process::ExitCode, thread, time::Duration};
fn main() -> ExitCode {
    if plughost_helper::started_as_helper() {
        return plughost_helper::run();
    }
    match check() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("Nolly: {e:?} / {e}");
            ExitCode::FAILURE
        }
    }
}
fn check() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args().nth(1).ok_or("missing vst3")?;
    let (mut chain, mut fx) = fx::Fx::open(std::path::Path::new(&path), 48000, 96, None)?;
    let mut peak = 0f32;
    let mut diff = 0f32;
    for b in 0..400 {
        let block: [f32; 96] = std::array::from_fn(|i| {
            0.09 * ((b * 96 + i) as f32 * std::f32::consts::TAU * 110. / 48000.).sin()
        });
        if !fx.process(&block) {
            return Err("process failed".into());
        }
        if b > 100 {
            for (i, x) in fx.left.iter().enumerate() {
                peak = peak.max(x.abs());
                diff = diff.max((x - block[i]).abs());
            }
        }
        thread::sleep(Duration::from_millis(3));
    }
    let status = chain.realtime_status().unwrap();
    eprintln!(
        "peak={peak} delta={diff} processed={} missed={} latency={}",
        status.processed, status.missed, status.latency
    );
    if peak < 0.00001 || diff < 0.0001 || status.processed < 100 {
        return Err("no effect".into());
    }
    if std::env::args().any(|a| a == "--editor") {
        chain.open_editor(0)?;
        thread::sleep(Duration::from_secs(2));
        eprintln!(
            "editor={:?} size={:?}",
            chain.editor_open(0),
            chain.editor_size(0)
        );
        chain.close_editor(0)?;
    }

    let dir = tempfile::tempdir()?;
    let path = std::path::Path::new(&path);
    let state = dir.path().join("check.state");
    let params = chain.parameters(0)?;
    for (p, v) in params.iter().take(6) {
        eprintln!("{} {} {:?}", p.id, p.title, v);
    }
    let (param, initial) = params
        .iter()
        .find(|(p, v)| v.is_some() && p.step_count == 0)
        .ok_or("no parameter")?;
    let value = if initial.unwrap() < 0.5 { 0.71 } else { 0.29 };
    let id = param.id;
    chain.set_parameter(0, id, value)?;
    for _ in 0..40 {
        fx.process(&[0.; 96]);
        thread::sleep(Duration::from_millis(4));
    }
    let expected = chain.parameter_value(0, id)?.unwrap();
    eprintln!("changed {} {:?} -> {}", param.title, initial, expected);
    assert!((initial.unwrap() - expected).abs() > 0.05);
    fx::save_tone(&mut chain, &state)?;
    drop(fx);
    chain.stop_realtime()?;
    fx::save_tone(&mut chain, &state)?;
    drop(chain);
    let (mut chain, mut fx) = fx::Fx::open(path, 48000, 96, Some(&state))?;
    for _ in 0..40 {
        fx.process(&[0.; 96]);
        thread::sleep(Duration::from_millis(4));
    }
    let restored = chain.parameter_value(0, id)?.unwrap();
    eprintln!(
        "restored {} {} bytes={}",
        param.title,
        restored,
        state.metadata()?.len()
    );
    assert!((restored - expected).abs() < 0.001);
    drop(fx);
    chain.stop_realtime()?;
    Ok(())
}
