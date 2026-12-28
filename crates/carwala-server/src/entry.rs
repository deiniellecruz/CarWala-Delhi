//! Circuit races: who may enter what, what the host may set, and who fills the
//! grid. The game keeps the same lists (src/race/link/entry.ts);
//! scripts/race-net-check.ts compares the two.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Class {
    F1,
    Car,
    Bike,
    Heavy,
}

/// Every vehicle: id, class and rough pace round a circuit (0..=10).
pub const ENTRY: [(&str, Class, i32); 22] = [
    ("chhotu", Class::Car, 2), ("tuktuk", Class::Bike, 0), ("bullet", Class::Bike, 1), ("dabba", Class::Car, 1), ("wagonr", Class::Car, 2),
    ("dzire", Class::Car, 3), ("bijli", Class::Car, 4), ("ertiga", Class::Car, 3), ("badshah", Class::Car, 4), ("nexon", Class::Car, 4),
    ("creta", Class::Car, 5), ("shera", Class::Car, 4), ("thar", Class::Car, 3), ("fortuner", Class::Car, 5), ("toofan", Class::Car, 7),
    ("kitsune", Class::Car, 7), ("aandhi", Class::Car, 8), ("raftaar", Class::Car, 9), ("armado", Class::Heavy, 3), ("beast", Class::Heavy, 4),
    ("f1", Class::F1, 10), ("arjun", Class::Heavy, 2),
];

pub const BOT_ID: u64 = 1_000_000;
/// Name, colour and number of the bots, the same for as long as the room lasts.
pub const BOTS: [(&str, u32, u8); 10] = [
    ("Bunty", 0xd62f2f, 7), ("Pinky", 0xe85fa0, 22), ("Chintu", 0x1f5fd0, 11), ("Sukhi", 0xf08a1c, 33), ("Lovely", 0x18a558, 44),
    ("Monty", 0x20232a, 13), ("Tinku", 0xf2c230, 5), ("Babli", 0x7a3fc4, 27), ("Jaggi", 0xe9ecef, 88), ("Rinku", 0x12a5b5, 63),
];

pub const TYRES: [&str; 5] = ["soft", "medium", "hard", "inter", "wet"];
pub const MAX_RACERS: usize = 10;
pub const POINTS: [u32; 10] = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

/// The catalogue's own copy of a vehicle id, if there is one.
pub fn car(id: &str) -> Option<(&'static str, Class, i32)> {
    ENTRY.iter().find(|e| e.0 == id).copied()
}

/// The heaviest a vehicle of this class gets, kg: bounds what a crash can do to it.
pub fn mass(id: &str) -> f32 {
    match car(id).map_or(Class::Car, |c| c.1) {
        Class::F1 => 1000.0,
        Class::Bike => 700.0,
        Class::Car => 2600.0,
        Class::Heavy => 58_000.0,
    }
}

#[derive(Clone, PartialEq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub track: &'static str,
    pub laps: u8,
    pub contact: &'static str,
    pub damage: &'static str,
    pub weather: &'static str,
    pub hour: f32,
    pub wear: &'static str,
    pub must_stop: bool,
    pub vehicles: &'static str,
    pub fill: u8,
    pub bot_skill: u8,
    pub slipstream: bool,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            track: "buddh", laps: 3, contact: "crash", damage: "full", weather: "dry", hour: 16.0, wear: "auto", must_stop: false,
            vehicles: "any", fill: 10, bot_skill: 1, slipstream: true,
        }
    }
}

/// Settings as a client sends them: whatever is missing or makes no sense stays as it was.
#[derive(Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Change {
    pub laps: Option<f64>,
    pub contact: Option<String>,
    pub damage: Option<String>,
    pub weather: Option<String>,
    pub hour: Option<f64>,
    pub wear: Option<String>,
    pub must_stop: Option<bool>,
    pub vehicles: Option<String>,
    pub fill: Option<f64>,
    pub bot_skill: Option<f64>,
    pub slipstream: Option<bool>,
}

fn one(v: &Option<String>, of: &[&'static str], old: &'static str) -> &'static str {
    v.as_deref().and_then(|v| of.iter().find(|o| **o == v)).copied().unwrap_or(old)
}
fn num(v: Option<f64>, of: &[f64], old: f64) -> f64 {
    v.filter(|v| of.contains(v)).unwrap_or(old)
}

impl Settings {
    pub fn with(&self, c: &Change) -> Settings {
        let mut s = Settings {
            track: "buddh",
            laps: num(c.laps, &[1.0, 3.0, 5.0, 10.0, 20.0], self.laps.into()) as u8,
            contact: one(&c.contact, &["crash", "ghost"], self.contact),
            damage: one(&c.damage, &["full", "light", "off"], self.damage),
            weather: one(&c.weather, &["dry", "changeable", "rain", "storm"], self.weather),
            hour: num(c.hour, &[10.0, 16.0, 18.5, 21.0], self.hour.into()) as f32,
            wear: one(&c.wear, &["off", "real", "auto"], self.wear),
            must_stop: c.must_stop.unwrap_or(self.must_stop),
            vehicles: one(&c.vehicles, &["any", "cars", "f1", "bikes", "same"], self.vehicles),
            fill: c.fill.filter(|f| f.is_finite() && f.fract() == 0.0).map_or(self.fill, |f| f.clamp(0.0, MAX_RACERS as f64) as u8),
            bot_skill: num(c.bot_skill, &[0.0, 1.0, 2.0], self.bot_skill.into()) as u8,
            slipstream: c.slipstream.unwrap_or(self.slipstream),
        };
        if s.laps < 5 {
            s.must_stop = false;
        }
        s
    }

    pub fn allows(&self, id: &str, host_car: &str) -> bool {
        let Some((_, class, _)) = car(id) else { return false };
        match self.vehicles {
            "cars" => matches!(class, Class::Car | Class::Heavy),
            "f1" => class == Class::F1,
            "bikes" => class == Class::Bike,
            "same" => id == host_car,
            _ => true,
        }
    }

    pub fn fallback(&self, host_car: &str) -> &'static str {
        match self.vehicles {
            "f1" => "f1",
            "bikes" => "bullet",
            "same" => car(host_car).map_or("raftaar", |c| c.0),
            _ => "raftaar",
        }
    }

    /// The tyre bot `i` starts on.
    pub fn bot_tyre(&self, i: usize) -> &'static str {
        match self.weather {
            "storm" => "wet",
            "rain" => "inter",
            _ if self.laps <= 3 => "soft",
            _ => TYRES[[0, 1, 1, 2][i % 4]],
        }
    }

    /// Vehicles for the bots: the host's class, near its pace.
    pub fn bot_cars(&self, host_car: &str) -> Vec<&'static str> {
        let (_, class, pace) = car(host_car).unwrap_or(("raftaar", Class::Car, 9));
        let v: Vec<_> = ENTRY
            .iter()
            .filter(|e| self.allows(e.0, host_car) && (self.vehicles == "same" || (e.1 == class && (e.2 - pace).abs() <= 1)))
            .map(|e| e.0)
            .collect();
        if v.is_empty() { vec![self.fallback(host_car)] } else { v }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_only_take_what_makes_sense() {
        let c: Change = serde_json::from_str(r#"{"laps":7,"contact":"boom","weather":"storm","fill":99,"hour":18.5,"mustStop":true,"botSkill":2.5,"track":"monza"}"#).unwrap();
        let s = Settings::default().with(&c);
        assert_eq!((s.laps, s.contact, s.weather, s.fill, s.hour, s.bot_skill), (3, "crash", "storm", 10, 18.5, 1));
        assert!(!s.must_stop, "no compulsory stop below 5 laps");
        let s = s.with(&serde_json::from_str(r#"{"laps":10,"mustStop":true}"#).unwrap());
        assert!(s.must_stop && s.laps == 10 && s.weather == "storm");
    }

    #[test]
    fn vehicles_follow_the_class() {
        let with = |v: &str| Settings::default().with(&Change { vehicles: Some(v.into()), ..Default::default() });
        assert!(with("any").allows("arjun", "f1") && !with("any").allows("ferrari", "f1"));
        assert!(with("cars").allows("chhotu", "f1") && !with("cars").allows("f1", "f1"));
        assert!(with("bikes").allows("bullet", "f1") && !with("bikes").allows("chhotu", "f1"));
        assert!(with("same").allows("thar", "thar") && !with("same").allows("f1", "thar"));
        assert_eq!(with("any").bot_cars("f1"), vec!["f1"]);
        for v in ["any", "cars", "f1", "bikes", "same"] {
            for h in ENTRY {
                let s = with(v);
                assert!(s.bot_cars(h.0).iter().all(|c| s.allows(c, h.0)), "{v} {}", h.0);
            }
        }
    }
}
