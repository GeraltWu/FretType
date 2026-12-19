pub mod motion;
pub mod technique;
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
    peak_db: f32,
    at: u64,
    previous: Option<i32>,
}

pub struct Tracker {
    gate: f32,
    attack_db: f32,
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
    early: Analyzer,
    fast: bool,
}
impl Tracker {
    pub fn new(rate: u32, size: usize) -> Self {
        let n = size / 2;
        let fft = FftPlanner::new().plan_fft_forward(n);
        Self {
            gate: -48.,
            attack_db: -100.,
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
            fast: true,
            early: Analyzer::new(rate, size * 3 / 4),
        }
    }
    pub fn set_fast(&mut self, enabled: bool) {
        self.fast = enabled;
    }
    pub fn set_gate(&mut self, db: f32) {
        self.gate = db.clamp(-70., -20.)
    }
    pub fn attack_db(&self) -> f32 {
        self.attack_db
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
        let candidate = db >= self.gate
            && ((idle && (rise > 2. || flux > 0.22))
                || rise > 4.5
                || (flux > 0.26 && rise > 0.8)
                || (flux > 0.45 && rise > -1.0));
        if candidate && self.pending.is_none() && self.last_attack.is_none_or(|t| now - t >= 48) {
            self.pending = Some(Candidate {
                at: self.position - step as u64,
                previous: None,
                peak_db: db,
            });
            self.last_attack = Some(now);
        }
        self.quiet = if db < self.gate - 6. {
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
        let pitch = if db >= self.gate - 7. {
            self.analyzer.detect(window)
        } else {
            None
        };
        if let Some(p) = &mut self.pending {
            p.peak_db = p.peak_db.max(db);
            let age = self.position - p.at;
            if age * 1000 > 110 * self.rate as u64 {
                self.pending = None;
                return (pitch, Some(Event::Rejected));
            }
            // Use two estimates, either consecutive hops or agreement across window lengths.
            if age >= window.len() as u64 - step as u64 {
                let midi = pitch
                    .as_ref()
                    .filter(|n| n.cents.abs() <= 40.)
                    .map(|n| n.midi);
                // A second estimate on post-attack samples can confirm a clean note one hop earlier.
                let early = self.fast
                    && age <= 5 * step as u64
                    && midi != p.previous
                    && pitch.as_ref().is_some_and(|n| {
                        n.cents.abs() <= 36.
                            && n.quality >= 0.90
                            && self.early.detect(&window[step..]).is_some_and(|s| {
                                s.midi == n.midi
                                    && s.quality >= 0.91
                                    && (s.cents - n.cents).abs() < 14.
                            })
                    });
                if let Some(m) = midi.filter(|_| early || midi == p.previous) {
                    self.attack_db = p.peak_db;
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
    fn rapid_low_strings() {
        for (hz, midi, ms, decay, min) in [
            (82.41, 40, 100, 6., 38),
            (82.41, 40, 65, 9., 35),
            (73.416, 38, 100, 6., 38),
            (55., 33, 130, 6., 38),
        ] {
            let events = replay(48000, &[(hz, ms, decay); 40]);
            let mut notes = 0;
            for event in events {
                if let Event::Attack(n) | Event::Repeat(n) | Event::Change(n) = event {
                    assert_eq!(n, midi);
                    notes += 1
                }
            }
            assert!((min..=40).contains(&notes), "{hz} {ms} {notes}");
        }
        for rate in [44100, 48000, 96000] {
            for (hz, n) in [(55., 33), (61.735, 35), (73.416, 38)] {
                assert_eq!(
                    replay(rate, &[(hz, 2000, 0.)]),
                    [Event::Attack(n), Event::End(n)]
                );
            }
        }
    }
    #[test]
    fn fast_confirmation_saves_one_hop_on_a_clean_note() {
        let confirm = |fast| {
            let mut tracker = Tracker::new(48000, 2048);
            tracker.set_fast(fast);
            let mut buf = [0.; 2048];
            for i in 0..12 {
                buf.copy_within(512.., 0);
                for (j, x) in buf[1536..].iter_mut().enumerate() {
                    *x =
                        0.35 * (std::f32::consts::TAU * 220. * (i * 512 + j) as f32 / 48000.).sin();
                }
                if let Some(e) = tracker.update(&buf).1 {
                    assert_eq!(e, Event::Attack(57));
                    return i;
                }
            }
            panic!("missing attack");
        };
        assert_eq!(confirm(true) + 1, confirm(false));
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
