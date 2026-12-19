use super::{Event, Tracker};

pub const DEAD: u8 = 128;

#[derive(Default)]
struct Burst {
    peak: f32,

    spread: u8,
    started: u64,
}

impl Burst {
    fn push(&mut self, t: &Tracker) {
        let db = t.previous_db;
        self.peak = self.peak.max(db);

        if db < t.gate || db < self.peak - 22. {
            return;
        }

        // Reject narrowband attacks and very high frequency clicks.
        let mut total = 0.;
        let mut mid = 0.;
        let mut strongest = 0f32;
        let bin = t.rate as f32 / t.bins.len() as f32;
        for (i, &amp) in t.previous_bins.iter().enumerate() {
            let p = amp * amp;
            let hz = i as f32 * bin;
            total += p;
            strongest = strongest.max(p);
            if (350. ..=5500.).contains(&hz) {
                mid += p;
            }
        }
        if mid > 0.16 * total && strongest < 0.52 * total {
            self.spread += 1;
        }
    }
    fn matches(&self, t: &Tracker, pitched: bool) -> bool {
        self.spread >= 2
            && self.peak >= t.gate + 6.
            && self.peak - t.previous_db >= 10.
            && (!pitched
                || (t.millis() - self.started >= 53
                    && self.spread >= 3
                    && self.peak - t.previous_db >= 13.))
    }
}

pub const PALM: u8 = 2;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Technique {
    Dead { db: f32 },
    Palm,
}

#[derive(Default)]
pub struct Detector {
    mode: u8,
    burst: Option<Burst>,
    note: Option<Envelope>,
}
struct Envelope {
    confirmed: u64,
    peak: f32,
    last: f32,
    dark: u8,
    damped: u8,
    smooth: bool,
    palm: bool,
}

impl Detector {
    // Observe events after the keyboard path. A short noisy attack can leave a pitched tail.
    pub fn observe(&mut self, t: &Tracker, event: Option<Event>, mode: u8) -> Option<Technique> {
        let mode = mode & (DEAD | PALM);
        if self.mode != mode {
            self.note = None;
            self.mode = mode;
            self.burst = None;
        }
        if mode == 0 {
            return None;
        }
        let db = t.previous_db;
        let now = t.millis();
        if mode & DEAD != 0 {
            if t.pending() {
                if t.last_attack == Some(now) {
                    self.burst = Some(Burst {
                        peak: db,
                        started: now,
                        ..Default::default()
                    });
                }
                if let Some(b) = &mut self.burst {
                    b.push(t);
                }
            } else if let Some(b) = self.burst.take() {
                if let Some(e) = event {
                    if b.matches(t, !matches!(e, Event::Rejected | Event::End(_))) {
                        self.note = None;
                        return Some(Technique::Dead { db: b.peak });
                    }
                }
            }
        }
        if mode & PALM == 0 {
            return None;
        }
        if matches!(
            event,
            Some(Event::Attack(_) | Event::Change(_) | Event::Repeat(_))
        ) {
            self.note = Some(Envelope {
                confirmed: now,
                peak: t.attack_db(),
                last: db,

                dark: 0,
                damped: 0,
                smooth: true,
                palm: false,
            });
            return None;
        }
        if t.pending() || matches!(event, Some(Event::Rejected)) {
            self.note = None;
            return None;
        }
        let n = self.note.as_mut()?;
        if matches!(event, Some(Event::End(_))) {
            self.note = None;
            return None;
        }
        let age = now - n.confirmed;
        let quiet = db < t.gate - 6.;

        let mut found = None;
        if !n.palm && age <= 90 {
            n.smooth &= !quiet && n.last - db < 8. && db - n.last < 3.;
            if n.smooth && db >= t.gate && t.active().is_some_and(|m| m <= 55) {
                // Reuse the existing FFT magnitudes, measuring power above 1 kHz.
                let split = (1000 * t.bins.len() / t.rate as usize).max(1);
                let (low, high) = t.previous_bins.split_at(split);
                let power = |v: &[f32]| v.iter().map(|x| x * x).sum::<f32>();
                let (hi, lo) = (power(high), power(low));
                if hi < 0.035 * lo {
                    n.dark += 1
                }
                // Repeated spectral damping allows a gentler decay than a percussive mute.
                n.damped = if hi < 0.00045 * lo { n.damped + 1 } else { 0 };
                let percussive =
                    age >= 35 && n.dark >= 3 && n.peak - n.last >= 8. && n.peak - db >= 11.;
                let muted =
                    age >= 50 && n.damped >= 4 && n.peak - n.last >= 5.5 && n.peak - db >= 6.5;
                if percussive || muted {
                    n.palm = true;
                    found = Some(Technique::Palm);
                }
            }
        }

        n.last = db;
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(
        rate: u32,
        mode: u8,
        decay: f32,
        ms: usize,
        bright: bool,
    ) -> (Vec<Event>, Vec<Technique>) {
        let size = (rate as usize / 24).next_power_of_two();
        let mut t = Tracker::new(rate, size);
        let mut detector = Detector::default();
        let mut buf = vec![0.; size];
        let mut labels = vec![];
        let mut events = vec![];
        let mut data = vec![0.; 137];
        for i in 0..ms * rate as usize / 1000 {
            let time = i as f32 / rate as f32;
            let phase = time * 82.41 * std::f32::consts::TAU;
            let top = if bright {
                0.45 * (phase * 16.).sin()
            } else {
                0.
            };
            data.push(
                0.35 * (-decay * time).exp() * (phase.sin() + 0.23 * (phase * 2.).sin() + top),
            );
        }
        data.extend(vec![0.; size * 3]);
        for hop in data.chunks_exact(size / 4) {
            buf.copy_within(size / 4.., 0);
            buf[size * 3 / 4..].copy_from_slice(hop);
            let event = t.update(&buf).1;
            if let Some(e) = event {
                events.push(e)
            }
            if let Some(tag) = detector.observe(&t, event, mode) {
                labels.push(tag)
            }
        }
        (events, labels)
    }
    #[test]
    fn independent_switches_and_same_keys() {
        for rate in [44100, 48000, 96000] {
            for mode in [0, DEAD, PALM, DEAD | PALM] {
                let (events, cuts) = run(rate, mode, 1., 380, false);
                assert_eq!(events, [Event::Attack(40), Event::End(40)]);
                assert!(cuts.is_empty());
                let (events, palms) = run(rate, mode, 20., 500, false);
                assert_eq!(events, [Event::Attack(40), Event::End(40)]);
                assert_eq!(
                    palms,
                    if mode & PALM != 0 {
                        vec![Technique::Palm]
                    } else {
                        vec![]
                    },
                    "palm {rate}"
                );
            }
        }
    }
    #[test]
    fn sustain_natural_tail_and_bright_short_notes() {
        for (decay, ms, bright) in [(4., 2000, false), (20., 500, true), (0., 75, false)] {
            assert!(run(48000, DEAD | PALM, decay, ms, bright).1.is_empty());
        }
    }
}
