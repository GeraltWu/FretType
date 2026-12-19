use pitch_estimate::{PitchDetector, YinDetector};
pub struct Analyzer {
    detector: YinDetector<f32>,
    rate: u32,
}
#[derive(Debug)]
pub struct Note {
    pub midi: i32,
    pub hz: f32,
    pub cents: f32,
    pub quality: f32,
}
impl Analyzer {
    pub fn new(rate: u32, size: usize) -> Self {
        Self {
            // Leave room for a full low A1 lag even with a shorter frame.
            detector: YinDetector::new(
                size,
                (size / 2).min(size.saturating_sub(rate as usize / 51).max(1)),
            )
            .expect("valid analysis window"),
            rate,
        }
    }
    pub fn detect(&mut self, samples: &[f32]) -> Option<Note> {
        let p = self.detector.detect(samples, self.rate)?;
        if !(52.0..=1440.0).contains(&p.frequency) || p.clarity < 0.85 {
            return None;
        }
        let n = 69.0 + 12.0 * (p.frequency / 440.0).log2();
        Some(Note {
            midi: n.round() as i32,
            hz: p.frequency,
            cents: (n - n.round()) * 100.,
            quality: p.clarity,
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guitar() {
        for rate in [44100, 48000, 96000] {
            let size = if rate > 48000 { 4096 } else { 2048 };
            let mut a = Analyzer::new(rate, size);
            assert!(a.detect(&vec![0.; size]).is_none());
            for midi in [33, 35, 36, 38, 39, 40, 45, 50, 55, 59, 64, 88, 89] {
                for offset in [-25., 0., 25.] {
                    let hz = 440. * 2f32.powf((midi as f32 - 69. + offset / 100.) / 12.);
                    let data: Vec<_> = (0..size)
                        .map(|i| {
                            let t = i as f32 * std::f32::consts::TAU * hz / rate as f32;
                            0.4 * t.sin() + 0.15 * (2. * t).sin()
                        })
                        .collect();
                    let p = a.detect(&data).unwrap();
                    assert_eq!(p.midi, midi);
                    assert!((p.cents - offset).abs() < 4., "{rate} {p:?}");
                }
            }
        }
    }
}
pub mod mapping;
pub mod tracking;

pub mod power;
