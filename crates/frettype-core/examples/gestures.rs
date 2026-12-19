//! Regression probe. Each record on stdin begins with a little-endian u32 block count,
//! followed by that many blocks of 512 mono f32 samples at 48 kHz, little-endian.
//! Output: record index, block index, motion flags, tracker event.
use frettype_core::tracking::{motion::Motion, Tracker};
use std::io::Read;
fn main() {
    let mut input = std::io::stdin().lock();
    let mut bytes = [0u8; 2048];
    let mut len = [0; 4];
    let mut i = 0;
    while input.read_exact(&mut len).is_ok() {
        let mut tr = Tracker::new(48000, 2048);
        let mut m = Motion::default();
        let mut w = [0f32; 2048];
        let mut prev = 0;
        for j in 0..u32::from_le_bytes(len) {
            input.read_exact(&mut bytes).unwrap();
            w.copy_within(512.., 0);
            for (s, b) in w[1536..].iter_mut().zip(bytes.chunks_exact(4)) {
                *s = f32::from_le_bytes(b.try_into().unwrap());
            }
            let (p, e) = tr.update(&w);
            let tags = m.observe(&tr, e, p.as_ref(), 63);
            if tags != prev || e.is_some() {
                println!("{i} {j} {} {e:?}", tags);
                prev = tags;
            }
        }
        i += 1;
    }
}
