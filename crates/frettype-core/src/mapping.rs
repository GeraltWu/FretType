use crate::tracking::Event;

// Values <=255 are Windows VKs. Bit 8 marks shifted US punctuation;
// bit 9 distinguishes the extended numeric keypad Enter.
pub fn valid_key(key: u16) -> bool {
    match key {
        8
        | 9
        | 13
        | 20
        | 27
        | 32..=40
        | 45..=46
        | 48..=57
        | 65..=90
        | 96..=107
        | 109..=119
        | 144
        | 160..=165
        | 186..=192
        | 219..=222
        | 525 => true,
        256..=511 => matches!(key-256,48..=57|186..=192|219..=222),
        _ => false,
    }
}
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Action {
    Down(u16),
    Up(u16),
}

#[derive(Default)]
pub struct Mapper {
    bindings: std::collections::BTreeMap<i32, (u16, bool)>,
    held: Option<u16>,
}
impl Mapper {
    pub fn bind(&mut self, midi: i32, key: u16, hold: bool) -> bool {
        if !(39..=89).contains(&midi) || !valid_key(key) || self.bindings.contains_key(&midi) {
            return false;
        }
        self.bindings.insert(midi, (key, hold));
        true
    }
    pub fn release(&mut self) -> Option<Action> {
        self.held.take().map(Action::Up)
    }
    pub fn event(&mut self, event: Event) -> Vec<Action> {
        let mut actions: Vec<_> = self.release().into_iter().collect();
        if let Event::Attack(n) | Event::Repeat(n) | Event::Change(n) = event {
            if let Some(&(key, hold)) = self.bindings.get(&n) {
                actions.push(Action::Down(key));
                if hold {
                    self.held = Some(key)
                } else {
                    actions.push(Action::Up(key))
                }
            }
        }
        actions
    }
}
#[cfg(test)]
mod tests {
    use super::{Action::*, Event, Event::*, Mapper};
    #[test]
    fn tap_hold_repeat_change() {
        let mut m = Mapper::default();
        assert!(m.bind(40, 65, false));
        assert!(m.bind(45, 83, true));
        assert!(!m.bind(45, 65, false));
        assert!(!m.bind(50, 121, false));
        assert_eq!(m.event(Attack(40)), [Down(65), Up(65)]);
        assert_eq!(m.event(Change(45)), [Down(83)]);
        assert_eq!(m.event(Repeat(45)), [Up(83), Down(83)]);
        assert_eq!(m.event(Change(51)), [Up(83)]);
        assert!(m.event(End(51)).is_empty());
    }
    #[test]
    fn extended() {
        for k in [
            8,
            9,
            13,
            33,
            46,
            97,
            111,
            119,
            160,
            161,
            162,
            163,
            164,
            165,
            188,
            222,
            525,
            256 + 49,
            256 + 219,
        ] {
            let mut m = Mapper::default();
            assert!(m.bind(40, k, true) && m.bind(45, k, true));
            assert_eq!(m.event(Attack(40)), [Down(k)]);
            assert_eq!(m.event(Change(45)), [Up(k), Down(k)]);
            assert_eq!(m.release(), Some(Up(k)));
        }
        for k in [0, 91, 92, 120, 121, 122, 123, 256 + 65, 256 + 162, 65535] {
            assert!(!super::valid_key(k))
        }
    }
    #[test]
    fn releases() {
        for e in [Event::Rejected, Event::End(40)] {
            let mut m = Mapper::default();
            m.bind(40, 65, true);
            m.event(Event::Attack(40));
            assert_eq!(m.event(e), [Up(65)]);
            assert_eq!(m.release(), None);
            m.event(Event::Attack(40));
            assert_eq!(m.release(), Some(Up(65)));
        }
    }
}
