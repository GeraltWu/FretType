use crate::{Analyzer, Note};
use rustfft::{num_complex::Complex32, Fft, FftPlanner};
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Event {
    Attack(i32),
    Repeat(i32),
    Change(i32),
    End(i32),
    Rejected,
}

struct Candidate {
    at: u64,
    previous: Option<i32>,
}

pub struct Tracker {
    rate: u32,
    position: u64,
    quiet: u64,
    active: Option<i32>,
    pending: Option<Candidate>,
    last_attack: Option<u64>,
    previous_db: f32,
    previous_bins: Vec<f32>,
    fft: Arc<dyn Fft<f32>>,
    bins: Vec<Complex32>,
    scratch: Vec<Complex32>,
    taper: Vec<f32>,
    analyzer: Analyzer,
}
impl Tracker {
    pub fn new(rate: u32, size: usize) -> Self {
        let n = size / 2;
        let fft = FftPlanner::new().plan_fft_forward(n);
        Self {
            rate,
            position: 0,
            quiet: 0,
            active: None,
            pending: None,
            last_attack: None,
            previous_db: -100.,
            previous_bins: vec![0.; n / 2],
            scratch: vec![Complex32::default(); fft.get_inplace_scratch_len()],
            fft,
            bins: vec![Complex32::default(); n],
            taper: (0..n)
                .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / n as f32).cos())
                .collect(),
            analyzer: Analyzer::new(rate, size),
        }
    }
    pub fn millis(&self) -> u64 {
        self.position * 1000 / self.rate as u64
    }
    pub fn active(&self) -> Option<i32> {
        self.active
    }
    pub fn pending(&self) -> bool {
        self.pending.is_some()
    }

    // Positive spectral change relative to the previous short frame.
    fn flux(&mut self, samples: &[f32]) -> f32 {
        for ((z, x), w) in self.bins.iter_mut().zip(samples).zip(&self.taper) {
            *z = Complex32::new(x * w, 0.);
        }
        self.fft
            .process_with_scratch(&mut self.bins, &mut self.scratch);
        let (mut rise, mut total) = (0., 0.);
        for (last, z) in self.previous_bins.iter_mut().zip(&self.bins) {
            let now = z.norm();
            rise += (now - *last).max(0.);
            total += now.max(*last);
            *last = now;
        }
        rise / total.max(1e-6)
    }
    /// Pass overlapping frames in order, advancing one quarter window per call.
    pub fn update(&mut self, window: &[f32]) -> (Option<Note>, Option<Event>) {
        let step = window.len() / 4;
        self.position += step as u64;
        let now = self.millis();
        let tail = &window[window.len() - step..];
        let db = 10.
            * (tail.iter().map(|x| x * x).sum::<f32>() / step as f32)
                .max(1e-10)
                .log10();
        let rise = db - self.previous_db;
        self.previous_db = db;
        let flux = self.flux(&window[window.len() / 2..]);
        let idle = self.active.is_none() && self.pending.is_none();
        let candidate = db >= -48.
            && ((idle && (rise > 2. || flux > 0.22)) || rise > 5. || (flux > 0.38 && rise > 0.5));
        if candidate && self.pending.is_none() && self.last_attack.is_none_or(|t| now - t >= 60) {
            self.pending = Some(Candidate {
                at: self.position - step as u64,
                previous: None,
            });
            self.last_attack = Some(now);
        }
        self.quiet = if db < -54. {
            self.quiet + step as u64
        } else {
            0
        };
        if self.quiet * 1000 >= 30 * self.rate as u64 {
            let pending = self.pending.take();
            self.last_attack = None;
            return (
                None,
                self.active
                    .take()
                    .map(Event::End)
                    .or(pending.map(|_| Event::Rejected)),
            );
        }
        let pitch = if db >= -55. {
            self.analyzer.detect(window)
        } else {
            None
        };
        if let Some(p) = &mut self.pending {
            let age = self.position - p.at;
            if age * 1000 > 110 * self.rate as u64 {
                self.pending = None;
                return (pitch, Some(Event::Rejected));
            }
            // Exclude old sustain from the pitch decision after a fresh attack.
            if age >= window.len() as u64 {
                let midi = pitch
                    .as_ref()
                    .filter(|n| n.cents.abs() <= 40.)
                    .map(|n| n.midi);
                if let Some(m) = midi.filter(|_| midi == p.previous) {
                    self.pending = None;
                    let event = match self.active.replace(m) {
                        None => Event::Attack(m),
                        Some(old) if old == m => Event::Repeat(m),
                        Some(_) => Event::Change(m),
                    };
                    return (pitch, Some(event));
                }
                p.previous = midi;
            }
        }
        (pitch, None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn replay(rate: u32, notes: &[(f32, usize, f32)]) -> Vec<Event> {
        let size = (rate as usize / 24).next_power_of_two();
        let mut tracker = Tracker::new(rate, size);
        let mut events = Vec::new();
        let mut buf = vec![0.; size];
        let mut stream = vec![0.; 137];
        for &(hz, ms, decay) in notes {
            for i in 0..ms * rate as usize / 1000 {
                let t = i as f32 / rate as f32;
                let p = t * std::f32::consts::TAU * hz;
                stream.push(0.35 * (-decay * t).exp() * (p.sin() + 0.23 * (2. * p).sin()));
            }
        }
        stream.extend(vec![0.; size * 2]);
        for hop in stream.chunks_exact(size / 4) {
            buf.copy_within(size / 4.., 0);
            buf[size * 3 / 4..].copy_from_slice(hop);
            if let Some(e) = tracker.update(&buf).1 {
                events.push(e);
            }
        }
        events
    }
    #[test]
    fn repeated_without_silence() {
        for rate in [44100, 48000, 96000] {
            for (hz, n) in [(82.41, 40), (329.63, 64)] {
                let mut expected = vec![Event::Attack(n)];
                expected.extend(vec![Event::Repeat(n); 49]);
                expected.push(Event::End(n));
                assert_eq!(replay(rate, &[(hz, 200, 6.); 50]), expected, "{rate} {hz}");
            }
        }
    }
    #[test]
    fn sustain_and_stop() {
        for hz in [82.41, 329.63] {
            let n = if hz < 100. { 40 } else { 64 };
            assert_eq!(
                replay(48000, &[(hz, 2000, 0.)]),
                [Event::Attack(n), Event::End(n)]
            );
        }
    }
    #[test]
    fn change_and_noise() {
        assert_eq!(
            replay(48000, &[(82.41, 300, 6.), (110., 500, 3.)]),
            [Event::Attack(40), Event::Change(45), Event::End(45)]
        );
        assert_eq!(replay(48000, &[(82.41, 5, 0.)]), [Event::Rejected]);
        assert!(replay(48000, &[(0., 1000, 0.)]).is_empty());
    }
}
