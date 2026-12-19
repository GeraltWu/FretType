use frettype_core::tracking::{Event, Tracker};
fn main() {
    let rate = 48000;
    let size = 2048;
    for (midi, ms, qty, decay) in [
        (40, 100, 40, 6.),
        (45, 80, 40, 6.),
        (64, 90, 40, 6.),
        (40, 65, 40, 9.),
        (40, 2000, 1, 0.),
        (33, 130, 30, 6.),
        (38, 100, 30, 6.),
    ] {
        let hz = 440. * 2f32.powf((midi as f32 - 69.) / 12.);
        let mut data = vec![0.; 137];
        for _ in 0..qty {
            for i in 0..ms * 48 {
                let t = i as f32 / 48000.;
                let a = t * hz * std::f32::consts::TAU;
                data.push(0.35 * (-decay * t).exp() * (a.sin() + 0.23 * (2. * a).sin()));
            }
        }
        data.extend(vec![0.; size * 2]);
        let mut tracker = Tracker::new(rate, size);
        let mut buf = vec![0.; size];
        let mut found = 0;
        let mut wrong = 0;
        for hop in data.chunks_exact(size / 4) {
            buf.copy_within(size / 4.., 0);
            buf[size * 3 / 4..].copy_from_slice(hop);
            if let Some(Event::Attack(n) | Event::Repeat(n) | Event::Change(n)) =
                tracker.update(&buf).1
            {
                if n == midi {
                    found += 1
                } else {
                    wrong += 1
                }
            }
        }
        println!("midi={midi} interval={ms}ms notes={found}/{qty} wrong={wrong}");
    }
}
