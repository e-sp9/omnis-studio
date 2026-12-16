use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Serialize)]
pub struct Reading {
    pub left: u16,
    pub right: u16,
    pub optical: u8,
    pub link: &'static str,
}
impl Reading {
    pub fn title(&self, kind: &str) -> String {
        let level = |mv, usb| {
            if self.link == "未接続" || (usb && mv < 300) {
                "—".to_owned()
            } else {
                format!("{}%", percent(mv, kind))
            }
        };
        format!(
            "L {}  R {}",
            level(self.left, self.link == "USB + BLE"),
            level(self.right, false)
        )
    }
}
pub trait Transport: Send + Sync {
    fn read(&self) -> Reading;
}
pub struct Mock(pub bool);
impl Transport for Mock {
    fn read(&self) -> Reading {
        Reading {
            left: 1290,
            right: if self.0 { 1130 } else { 1240 },
            optical: 1,
            link: "USB + BLE",
        }
    }
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Preferences {
    pub shortcut: String,
    #[serde(rename = "type")]
    pub chemistry: String,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            shortcut: "CommandOrControl+Shift+K".into(),
            chemistry: "NiMH".into(),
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
            ..Mock(false).read()
        };
        assert_eq!(reading.title("NiMH"), "L —  R 0%");
        reading.left = 300;
        assert_eq!(reading.title("NiMH"), "L 0%  R 0%");
        reading.left = 299;
        reading.link = "BLE";
        assert_eq!(reading.title("NiMH"), "L 0%  R 0%");
    }
    #[test]
    fn interpolation() {
        assert_eq!(percent(1100, "NiMH"), 0);
        assert_eq!(percent(1290, "NiMH"), 83);
        assert_eq!(percent(1550, "アルカリ"), 100);
        assert_eq!(percent(1300, "直線"), 50);
    }
    #[test]
    fn low_battery() {
        assert!(Mock(true).read().right < 1150);
        assert!(Mock(false).read().right >= 1150)
    }
}
