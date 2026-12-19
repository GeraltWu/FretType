//! Read length-prefixed, 512-sample 48 kHz f32 LE blocks (see gestures example).
use frettype_core::power::Power;
use std::io::Read;
fn main() {
    let mut input = std::io::stdin().lock();
    let mut n = [0; 4];
    let mut b = [0; 2048];
    let mut x = [0.; 512];
    let mut detector = Power::new(48000, 512);
    while input.read_exact(&mut n).is_ok() {
        detector.reset();
        let mut first = None;
        for j in 0..u32::from_le_bytes(n) {
            input.read_exact(&mut b).unwrap();
            for (v, s) in x.iter_mut().zip(b.chunks_exact(4)) {
                *v = f32::from_le_bytes(s.try_into().unwrap());
            }
            if let Some(root) = detector.feed(&x, -48.) {
                first.get_or_insert((root, (j + 1) * 512 / 48));
            }
        }
        let (root, ms) = first.unwrap_or((0, 0));
        println!("{root} {ms}");
    }
}
