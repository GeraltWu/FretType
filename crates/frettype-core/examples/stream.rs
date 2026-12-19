//! Stream mono 48 kHz little-endian f32 dry audio in hop-sized blocks.
//! Usage: cargo run --release -p frettype-core --example stream -- file.f32
use frettype_core::tracking::{
    technique::{Detector, Technique, DEAD, PALM},
    Event, Tracker,
};
use std::{env, fs, time::Instant};
fn main() {
    for file in env::args().skip(1) {
        let samples: Vec<_> = fs::read(&file)
            .unwrap()
            .chunks_exact(4)
            .map(|x| f32::from_le_bytes(x.try_into().unwrap()))
            .collect();
        {
            let size = 2048;
            if samples.len() < 512 {
                continue;
            }
            let mut tracker = Tracker::new(48000, size);
            tracker.set_fast(env::var_os("FRETTYPE_BASELINE").is_none());
            let mut detector = Detector::default();
            let mut window = vec![0.; size];
            let mut events = vec![];
            let mut times = vec![];
            for step in samples.chunks_exact(size / 4) {
                let t = Instant::now();
                window.copy_within(size / 4.., 0);
                window[size * 3 / 4..].copy_from_slice(step);
                let (note, event) = tracker.update(&window);
                let tag = detector.observe(&tracker, event, DEAD | PALM);
                times.push(t.elapsed().as_nanos() as u64);
                let at = tracker.millis();
                if let Some(p) = note {
                    events.push((at, "pitch", p.midi))
                }
                if let Some(Event::Attack(n) | Event::Change(n) | Event::Repeat(n)) = event {
                    events.push((at, "key", n));
                }
                if matches!(tag, Some(Technique::Dead { .. })) {
                    events.push((at, "dead", 0));
                }
                if tag == Some(Technique::Palm) {
                    events.push((at, "palm", 0))
                }
            }
            times.sort_unstable();
            eprintln!(
                "{file} {size}: {} ms p99={} us",
                times.iter().sum::<u64>() / 1000000,
                times[times.len() * 99 / 100] / 1000
            );
            for (at, k, n) in events {
                println!("{file} {size} {at} {k} {n}")
            }
        }
    }
}
