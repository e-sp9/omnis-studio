use crate::store::Chemistry;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Serialize, Debug, PartialEq, Eq)]
pub struct Reading {
    pub left: u16,
    pub right: u16,
    pub optical: u8,
    pub link: &'static str,
}
impl Reading {
    pub fn title(&self, kind: Chemistry) -> String {
        let level = |mv, usb| {
            if self.link == "未接続" || (usb && mv < 300) {
                "—".to_owned()
            } else {
                format!("{}%", percent(mv, kind.as_str()))
            }
        };
        format!(
            "L {}  R {}",
            level(self.left, self.link == "USB + BLE"),
            level(self.right, false)
        )
    }
    // Below 1150 mV on either side; an absent left battery (USB power) is not low
    pub fn low(&self) -> bool {
        self.right < 1150 || (300..1150).contains(&self.left)
    }
}
pub trait Transport: Send + Sync {
    fn read(&self) -> Reading;
}

// What the virtual keyboard shows, switched from the tray to try the
// low-battery warning and an absent left battery before real hardware
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Demo {
    #[default]
    Normal,
    Low,
    Absent,
}
pub struct Mock(pub Demo);
impl Transport for Mock {
    fn read(&self) -> Reading {
        let (left, right) = match self.0 {
            Demo::Normal => (1290, 1240),
            Demo::Low => (1140, 1130),
            Demo::Absent => (0, 1240),
        };
        Reading {
            left,
            right,
            optical: 1,
            link: "USB + BLE",
        }
    }
}
pub fn percent(mv: u16, kind: &str) -> u16 {
    let curves: HashMap<String, Vec<[u16; 2]>> =
        serde_json::from_str(include_str!("../../../../packages/core/src/curves.json")).unwrap();
    for pair in curves.get(kind).unwrap_or(&curves["直線"]).windows(2) {
        let [a, x] = pair[0];
        let [b, y] = pair[1];
        if mv <= b {
            return x
                + (f64::from(mv.saturating_sub(a)) * f64::from(y - x) / f64::from(b - a)).round()
                    as u16;
        }
    }
    100
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn usb_absence_is_distinct_from_an_empty_battery() {
        let mut reading = Reading {
            left: 299,
            right: 1100,
            ..Mock(Demo::Normal).read()
        };
        assert_eq!(reading.title(Chemistry::NiMH), "L —  R 0%");
        reading.left = 300;
        assert_eq!(reading.title(Chemistry::NiMH), "L 0%  R 0%");
        reading.left = 299;
        reading.link = "BLE";
        assert_eq!(reading.title(Chemistry::NiMH), "L 0%  R 0%");
    }
    #[test]
    fn interpolation() {
        assert_eq!(percent(1100, "NiMH"), 0);
        assert_eq!(percent(1290, "NiMH"), 83);
        assert_eq!(percent(1550, "アルカリ"), 100);
        assert_eq!(percent(1300, "直線"), 50);
        // The same file and the same names as @omnis/core
        for c in [Chemistry::NiMH, Chemistry::Alkaline, Chemistry::Linear] {
            assert!(percent(1250, c.as_str()) > 0);
        }
        assert_eq!(percent(1290, Chemistry::Alkaline.as_str()), 43);
    }
    #[test]
    fn demo_states() {
        let normal = Mock(Demo::Normal).read();
        assert!(!normal.low());
        assert_eq!(normal.title(Chemistry::NiMH), "L 83%  R 58%");
        let low = Mock(Demo::Low).read();
        assert!(low.low() && low.left < 1150 && low.right < 1150);
        assert_eq!(low.title(Chemistry::NiMH), "L 6%  R 5%");
        let absent = Mock(Demo::Absent).read();
        assert!(!absent.low());
        assert_eq!(absent.title(Chemistry::NiMH), "L —  R 58%");
        // The tray sends these names
        assert_eq!(serde_json::to_string(&Demo::Absent).unwrap(), "\"absent\"");
    }
}
