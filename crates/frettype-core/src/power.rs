//! Conservative root + perfect fifth detector, independent from key events.
use rustfft::{num_complex::Complex32, Fft, FftPlanner};
use std::sync::Arc;

pub const POWER: u8 = 64;
pub struct Power {
    rate: f32,
    window: Vec<f32>,
    taper: Vec<f32>,
    fft: Arc<dyn Fft<f32>>,
    work: Vec<Complex32>,
    scratch: Vec<Complex32>,
    peaks: Vec<(f32, f32)>,
    candidate: Option<i32>,
    streak: usize,
    filled: usize,
    label: Option<i32>,
    misses: usize,
}
impl Power {
    pub fn new(rate: u32, step: usize) -> Self {
        let n = step * 8;
        let fft = FftPlanner::new().plan_fft_forward(n * 2);
        Self {
            rate: rate as f32,
            window: vec![0.; n],
            taper: (0..n)
                .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / (n - 1) as f32).cos())
                .collect(),
            scratch: vec![Complex32::default(); fft.get_inplace_scratch_len()],
            fft,
            work: vec![Complex32::default(); n * 2],
            peaks: Vec::with_capacity(n),
            candidate: None,
            streak: 0,
            filled: 0,
            label: None,
            misses: 0,
        }
    }
    pub fn reset(&mut self) {
        self.candidate = None;
        self.streak = 0;
        self.filled = 0;
        self.label = None;
        self.misses = 0;
    }
    pub fn feed(&mut self, block: &[f32], gate: f32) -> Option<i32> {
        let n = self.window.len();
        let rms = block.iter().map(|s| s * s).sum::<f32>() / block.len() as f32;
        if rms < 10f32.powf(gate / 10.) {
            self.reset();
            return None;
        }
        self.window.copy_within(block.len().., 0);
        self.window[n - block.len()..].copy_from_slice(block);
        self.filled = (self.filled + block.len()).min(n);
        if self.filled < n {
            return None;
        }
        let result = self.analyze();
        if result != self.candidate {
            self.candidate = result;
            self.streak = 0;
        }
        self.streak += 1;
        if result.is_some() && self.streak >= 3 {
            self.label = result;
            self.misses = 0;
        } else if result != self.label {
            self.misses += 1;
            if self.misses >= 5 {
                self.label = None;
            }
        } else {
            self.misses = 0;
        }
        self.label
    }
    fn analyze(&mut self) -> Option<i32> {
        self.work.fill(Complex32::default());
        for ((z, x), w) in self.work.iter_mut().zip(&self.window).zip(&self.taper) {
            z.re = x * w;
        }
        self.fft
            .process_with_scratch(&mut self.work, &mut self.scratch);
        let bin = self.rate / self.work.len() as f32;
        let spectrum = &mut self.work[..(1758. / bin) as usize];
        let mut max = 0f32;
        for z in spectrum.iter_mut() {
            z.re = z.norm();
            max = max.max(z.re);
        }
        self.peaks.clear();
        for (i, s) in spectrum.windows(3).enumerate() {
            let (l, c, r) = (s[0].re, s[1].re, s[2].re);
            if c > max * 0.045 && c > l && c > r {
                let freq = (i as f32 + 1. + 0.5 * (l - r) / (l + r - 2. * c)) * bin;
                self.peaks.push((freq, c / max));
            }
        }
        let mut best = 0.;
        let mut note = None;
        for &(f, a) in &self.peaks {
            if !(69. ..=255.).contains(&f) || a < 0.13 {
                continue;
            }
            for &(g, b) in &self.peaks {
                if (g / f - 1.5).abs() > 0.053
                    || b < 0.13
                    || a.min(b) < 0.17 * a.max(b)
                    || a * b <= best
                {
                    continue;
                }
                // A lower fundamental or a major/minor third argues against a power chord.
                if self.peaks.iter().any(|&(h, c)| {
                    (h < f * 0.91 && c > 0.32 * a && c > 0.16)
                        || ((1.14..1.345).contains(&(h / f)) && c > 0.28 * a.min(b) && c > 0.105)
                        || ((2.28..2.68).contains(&(h / f)) && c > 0.4 * a.min(b) && c > 0.16)
                }) {
                    continue;
                }
                best = a * b;
                note = Some((69. + 12. * (f / 440.).log2()).round() as i32);
            }
        }
        note
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fifth_with_or_without_octave() {
        for rate in [44100u32, 48000, 96000] {
            let step = (rate as usize / 24).next_power_of_two() / 4;
            let mut d = Power::new(rate, step);
            for root in [40, 45, 50] {
                for intervals in [
                    vec![0],
                    vec![0, 12],
                    vec![0, 7],
                    vec![0, 7, 12],
                    vec![0, 4, 7],
                ] {
                    let mut found = None;
                    for j in 0..24 {
                        let x: Vec<f32> = (0..step)
                            .map(|i| {
                                let t = (i + j * step) as f32 / rate as f32;
                                intervals
                                    .iter()
                                    .map(|k| {
                                        let p = t
                                            * std::f32::consts::TAU
                                            * 440.
                                            * 2f32.powf((root + k - 69) as f32 / 12.);
                                        0.15 * (p.sin()
                                            + 0.34 * (2. * p).sin()
                                            + 0.23 * (3. * p).sin())
                                    })
                                    .sum()
                            })
                            .collect();
                        found = d.feed(&x, -48.).or(found);
                    }
                    assert_eq!(
                        found,
                        (intervals.get(1) == Some(&7)).then_some(root),
                        "{rate} {root} {intervals:?}"
                    );
                    assert_eq!(d.feed(&vec![0.; step], -48.), None);
                }
            }
        }
    }
}
