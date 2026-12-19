//! Per-attack pitch gestures. Only reads the existing YIN output.
use super::{Event, Note, Tracker};
use std::collections::VecDeque;

pub const BEND: u8 = 8;
pub const VIBRATO: u8 = 16;
pub const SLIDE: u8 = 32;
pub const MOTION: u8 = BEND | VIBRATO | SLIDE;

#[derive(Clone, Copy)]
struct Point {
    at: u64,
    pitch: f32,
}

pub struct Motion {
    mode: u8,
    armed: bool,
    tags: u8,
    trace: VecDeque<Point>,
}
impl Default for Motion {
    fn default() -> Self {
        Self {
            mode: 0,
            armed: false,
            tags: 0,
            trace: VecDeque::with_capacity(128),
        }
    }
}
impl Motion {
    /// Returns accumulated motion flags for the current note; zero between notes.
    pub fn observe(
        &mut self,
        t: &Tracker,
        event: Option<Event>,
        pitch: Option<&Note>,
        mode: u8,
    ) -> u8 {
        let mode = mode & MOTION;
        if mode != self.mode || t.pending() || event.is_some() {
            self.trace.clear();
            self.tags = 0;
            self.mode = mode;
            self.armed = mode != 0
                && matches!(
                    event,
                    Some(Event::Attack(_) | Event::Change(_) | Event::Repeat(_))
                );
        }
        if !self.armed {
            return 0;
        }
        let now = t.millis();
        let Some(n) = pitch.filter(|p| p.quality >= 0.90 && t.previous_db >= t.gate + 2.) else {
            return self.tags & mode;
        };
        let p = Point {
            at: now,
            pitch: n.midi as f32 + n.cents / 100.,
        };
        if self
            .trace
            .back()
            .is_some_and(|last| now - last.at > 32 || (p.pitch - last.pitch).abs() > 1.25)
        {
            self.trace.clear();
        }
        while self.trace.front().is_some_and(|first| now - first.at > 900)
            || self.trace.len() >= 128
        {
            self.trace.pop_front();
        }
        self.trace.push_back(p);
        if mode & VIBRATO != 0 && self.tags & VIBRATO == 0 && self.vibrato() {
            self.tags |= VIBRATO;
        }
        if mode & (SLIDE | BEND) != 0 && self.tags & MOTION == 0 {
            // Retain the classification even if hidden. A sliding window can later see only the last two frets of a longer slide.
            self.tags |= self.travel(p);
        }
        self.tags & mode
    }
    // A settled destination plus several intermediate estimates distinguishes
    // continuous travel from a pitch jump blurred by the analysis window.
    fn travel(&self, end: Point) -> u8 {
        let Some(start) = self.trace.front() else {
            return 0;
        };
        let delta = end.pitch - start.pitch;
        let span = delta.abs();
        if span < 0.85 || end.at - start.at < 85 {
            return 0;
        }
        let mut peak = 0f32;
        let mut intermediate = 0;
        let mut departed = start.at;
        let mut landed = start.at;
        for p in &self.trace {
            let x = (p.pitch - start.pitch) * delta.signum();
            if peak - x > 0.24 || x > span + 0.18 {
                return 0;
            }
            peak = peak.max(x);
            if x < 0.16 {
                departed = p.at;
            }
            if x < span - 0.16 {
                landed = p.at;
            }
            if x > 0.16 * span && x < 0.84 * span {
                intermediate += 1;
            }
        }
        let duration = landed.saturating_sub(departed);
        if end.at - landed < 36 || intermediate < 4 {
            return 0;
        }
        if span >= 2.65 && duration >= 42 && duration <= 300 {
            SLIDE
        } else if delta > 0. && span < 2.65 && duration >= 60 && duration <= 580 {
            BEND
        } else {
            0
        }
    }
    // Require alternating extrema with plausible half-periods and depth.
    fn vibrato(&self) -> bool {
        let Some(&first) = self.trace.front() else {
            return false;
        };
        if self.trace.back().unwrap().at - first.at < 300 {
            return false;
        }
        let mut peak = first;
        let mut direction = 0.;
        let mut turns = 0;
        let mut last = first;
        let mut prev_period = 0;
        for &p in &self.trace {
            let d = p.pitch - peak.pitch;
            if direction == 0. {
                if d.abs() >= 0.055 {
                    direction = d.signum();
                    peak = p;
                }
            } else if d * direction > 0. {
                peak = p;
            } else if d.abs() >= 0.055 {
                let period = peak.at - last.at;
                let depth = (peak.pitch - last.pitch).abs();
                if (36..=230).contains(&period)
                    && (0.075..=1.55).contains(&depth)
                    && (turns == 0 || period.max(prev_period) <= period.min(prev_period) * 2 + 22)
                {
                    turns += 1;
                    if turns >= 4 {
                        return true;
                    }
                } else {
                    turns = 0;
                }
                prev_period = period;
                last = peak;
                peak = p;
                direction = -direction;
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(rate: u32, mode: u8, shift: impl Fn(f32) -> f32) -> (Vec<Event>, u8) {
        let size = (rate as usize / 24).next_power_of_two();
        let mut tracker = Tracker::new(rate, size);
        let mut motion = Motion::default();
        let mut buf = vec![0.; size];
        let mut phase = 0f64;
        let mut flags = 0;
        let mut events = Vec::new();
        let step = size / 4;
        for hop in 0..(rate as usize * 14 / 10 / step) {
            buf.copy_within(step.., 0);
            for (j, x) in buf[size - step..].iter_mut().enumerate() {
                let t = (hop * step + j) as f32 / rate as f32;
                phase += std::f64::consts::TAU
                    * 220.
                    * 2f64.powf(shift((t - 0.35).max(0.)) as f64 / 12.)
                    / rate as f64;
                *x = 0.25 * (phase.sin() + 0.2 * (2. * phase).sin()) as f32;
            }
            let (pitch, event) = tracker.update(&buf);
            if let Some(e) = event {
                events.push(e);
            }
            flags |= motion.observe(&tracker, event, pitch.as_ref(), mode);
        }
        (events, flags)
    }
    #[test]
    fn gestures_are_optional_and_do_not_change_events() {
        for rate in [44100, 48000, 96000] {
            for flag in [BEND, SLIDE, VIBRATO] {
                let shift = |t: f32| match flag {
                    BEND => 2. * (t / 0.25).min(1.),
                    SLIDE => 5. * (t / 0.15).min(1.),
                    _ => 0.32 * (t * std::f32::consts::TAU * 5.).sin(),
                };
                let (events, tags) = run(rate, MOTION, shift);
                assert_eq!(tags, flag, "{rate} {flag}");
                assert_eq!(run(rate, 0, shift), (events.clone(), 0));
                assert_eq!(run(rate, MOTION ^ flag, shift), (events, 0));
            }
        }
    }
    #[test]
    fn stable_notes_and_instant_jumps_are_not_slides() {
        for delta in [-7., -3., 0., 3., 5., 7.] {
            assert_eq!(run(48000, MOTION, |t| if t > 0. { delta } else { 0. }).1, 0);
        }
        assert_eq!(run(48000, MOTION, |t| -5. * (t / 0.15).min(1.)).1, SLIDE);
    }
}
