//! Circuit race rooms: up to ten drivers, a lobby, a grid with bots, a race
//! and its results, again and again. Everything here is plain state and
//! arithmetic on a clock passed in (`now`, ms since the server started), so the
//! tests can run a race without a network.
//!
//! Who decides what: the server owns the settings, choices, grid, start time,
//! order, results and points. Each client simulates its own car and sends its
//! pose; one of them (the `pilot`, the host while that works) simulates the
//! bots too. Poses go out once per tick in one binary message per person, each
//! state once, and only as many as the connection has been taking.

use crate::board::{Board, Over, Standing, State, award};
use crate::entry::{self, BOT_ID, BOTS, Change, MAX_RACERS, Settings, TYRES};
use crate::wire::{self, CarState, POSE, Report, Up};
use axum::body::Bytes;
use axum::extract::ws::Message;
use rand::Rng;
use rand::seq::SliceRandom;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::{Notify, mpsc};

pub const TICK_HZ: f64 = 30.0;
/// A connection that hasn't answered a ping for this long is dead (ms).
const SILENT: f64 = 15_000.0;
/// ms: camera sweep before the first light, the longest wait for slow loaders, how long a lost driver's car is kept.
const SWEEP: f64 = 6000.0;
const LOAD_WAIT: f64 = 20_000.0;
const GRACE: f64 = 45_000.0;
/// A person's car that has said nothing for this long can't be touched (ms), until it drives again with this much room (m, and s to a crash).
const GHOST_AFTER: f64 = 5000.0;
const CLEAR: f32 = 12.0;
const CLEAR_TIME: f32 = 1.5;
/// A public lobby starts this long after the first driver is ready.
const AUTO_START: f64 = 45_000.0;
/// The bots' driver is replaced after this long without a word (a hidden tab draws no frames).
const PILOT_SILENT: f64 = 1500.0;
/// Metres within which a car is sent at the full rate, and ticks between its states beyond that.
const NEAR: f32 = 200.0;
const FAR_TICKS: u32 = 3;
/// Frames under way before we hold back: what a stuck connection would only deliver as old news.
const IN_FLIGHT: u16 = 24;
/// Messages a second one client may send, and how many at once after a stall.
const RATE: f64 = 100.0;
const BURST: f64 = 250.0;
/// How hard a hit may be: the change of speed it gives, m/s.
const MAX_HIT: f32 = 45.0;

/// Metres of the lap; the tests of the whole thing run on a shorter one (CARWALA_TRACK_LENGTH).
pub fn track_length() -> f64 {
    static LEN: std::sync::OnceLock<f64> = std::sync::OnceLock::new();
    *LEN.get_or_init(|| std::env::var("CARWALA_TRACK_LENGTH").ok().and_then(|v| v.parse().ok()).filter(|v| (200.0..20_000.0).contains(v)).unwrap_or(5127.0))
}

/// Holds the newest frame until the socket can take it: an unsent one is replaced, not queued.
#[derive(Default)]
pub struct Latest {
    slot: Mutex<Option<Bytes>>,
    pub wake: Notify,
    /// The room has given up on this connection.
    pub gone: Notify,
}

impl Latest {
    fn put(&self, b: Bytes) {
        *self.slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(b);
        self.wake.notify_one();
    }
    pub fn take(&self) -> Option<Bytes> {
        self.slot.lock().unwrap_or_else(|e| e.into_inner()).take()
    }
}

/// The way to one client: messages that must arrive, and the newest frame.
#[derive(Clone)]
pub struct Outbox {
    pub tx: mpsc::Sender<Message>,
    pub frame: Arc<Latest>,
}

impl Outbox {
    /// False when the client has stopped reading for so long that its queue is full.
    fn send(&self, m: Message) -> bool {
        self.tx.try_send(m).is_ok()
    }
}

#[derive(Clone, Serialize, Debug)]
pub struct Racer {
    pub id: u64,
    pub name: String,
    pub bot: bool,
    pub car: &'static str,
    pub paint: u32,
    pub number: u8,
    pub tyre: &'static str,
    pub ready: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Lobby,
    Grid,
    Race,
    Results,
}

/// What a car's choices may be changed to.
#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Edit {
    pub car: Option<String>,
    pub paint: Option<f64>,
    pub number: Option<f64>,
    pub tyre: Option<String>,
}

/// Messages as text: rare ones, that must arrive.
#[derive(Deserialize, Debug)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Say {
    Set { p: Change },
    Edit { p: Edit, id: Option<u64> },
    Ready { on: bool },
    Start,
    Loaded,
    Again { #[serde(default)] straight: bool },
    Kick { id: u64 },
    Chat { text: String },
    Bye,
}

pub struct Member {
    pub account: u64,
    pub racer: Racer,
    /// Proves that a new connection is the same page (a dropped socket may look alive here for a while).
    key: String,
    /// None while the connection is lost.
    out: Option<Outbox>,
    /// Counts connections, so that the end of an old one doesn't take the new one with it.
    pub conn: u32,
    gone_at: f64,
    heard: f64,
    /// Last pose message, even an empty one: the page is drawing frames.
    drew: f64,
    loaded: bool,
    /// Grid place in the race that is on.
    slot: Option<u8>,
    watch: Option<u8>,
    acked: u16,
    sent: u16,
    /// What it was last sent of each car.
    seen: [Seen; MAX_RACERS],
    strikes: u32,
    tokens: f64,
    filled: f64,
    refused: u32,
    pub lost: bool,
    /// Just back in the race: until then it is also told where its own cars were (a reloaded page has forgotten).
    back_until: f64,
}

/// The version and tick of a car's last state sent to someone, and of its last extras.
#[derive(Clone, Copy, Default)]
struct Seen {
    version: u32,
    tick: u32,
    extras: u32,
    extras_tick: u32,
}

#[derive(Clone, Copy)]
struct Car {
    pose: [u8; POSE],
    extras: [u8; 3],
    pos: [f32; 3],
    t: f64,
    /// Goes up with every state (0: nothing yet); the version that was a jump; and one that goes up with every change of the extras.
    version: u32,
    jump_version: u32,
    extras_version: u32,
    driven: f64,
    /// Along x and z, m/s.
    speed: [f32; 2],
    /// When its last state came (our clock), and since when they have come without a break.
    came: f64,
    since: f64,
    /// Its driver is gone, or not back in the race yet: nobody can touch it.
    ghost: bool,
}

const NO_CAR: Car = Car { pose: [0; POSE], extras: [0; 3], pos: [0.0; 3], t: f64::MIN, version: 0, jump_version: 0, extras_version: 1, driven: 0.0, speed: [0.0; 2], came: f64::MIN, since: 0.0, ghost: false };

pub struct Circuit {
    pub code: String,
    pub public: bool,
    pub settings: Settings,
    pub members: Vec<Member>,
    host: u64,
    pilot: u64,
    pub phase: Phase,
    round: u8,
    seed: u32,
    /// Who is in this race, pole first (a car's slot is its place here).
    grid: Vec<Racer>,
    cars: [Car; MAX_RACERS],
    board: Option<Board>,
    /// Lights out (ms); None while the countdown waits for the loading.
    start: Option<f64>,
    hold: f64,
    load_by: f64,
    auto_at: Option<f64>,
    points: HashMap<u64, u32>,
    results: Vec<Standing>,
    bot_edits: HashMap<u64, Edit>,
    /// What each car has given each other one lately (N s), and when that was counted.
    hits: HashMap<(u8, u8), (f64, f32)>,
    tick: u32,
    changed: bool,
    pub empty_since: Option<f64>,
}

fn wrap(ms: f64) -> u32 {
    ms.rem_euclid(4_294_967_296.0) as u32
}
/// The full time of a wrapped one, near `now`.
fn unwrap(t: u32, now: f64) -> f64 {
    now + f64::from(t.wrapping_sub(wrap(now)) as i32)
}

pub enum Joined {
    In { id: u64, conn: u32 },
    Full,
}

impl Circuit {
    pub fn new(code: String, public: bool, settings: Settings, now: f64) -> Circuit {
        Circuit {
            code, public, settings, members: vec![], host: 0, pilot: 0, phase: Phase::Lobby, round: 0, seed: 1, grid: vec![], cars: [NO_CAR; MAX_RACERS],
            board: None, start: None, hold: 1000.0, load_by: 0.0, auto_at: None, points: HashMap::new(), results: vec![], bot_edits: HashMap::new(),
            hits: HashMap::new(), tick: 0, changed: false, empty_since: Some(now),
        }
    }

    pub fn here(&self) -> usize {
        self.members.iter().filter(|m| m.out.is_some()).count()
    }

    pub fn room_left(&self) -> usize {
        MAX_RACERS - self.members.len().min(MAX_RACERS)
    }

    /// What people see before they join.
    pub fn info(&self) -> Value {
        json!({
            "code": self.code, "zone": self.settings.track, "mode": "circuit",
            "players": self.members.iter().map(|m| m.racer.name.as_str()).collect::<Vec<_>>(), "full": self.room_left() == 0,
            "racing": matches!(self.phase, Phase::Grid | Phase::Race), "phase": self.phase, "left": self.room_left(), "settings": self.settings,
        })
    }

    /// Lets someone in, or back in: within 45 s of losing the connection the car, place and points are still theirs.
    pub fn join(&mut self, account: u64, name: &str, key: Option<&str>, id: u64, out: Outbox, now: f64) -> Joined {
        self.empty_since = None;
        let same = |m: &Member| m.account == account && (m.out.is_none() || key == Some(m.key.as_str()) || now - m.heard > 4000.0);
        let i = match self.members.iter().position(same) {
            Some(i) => {
                let m = &mut self.members[i];
                m.conn += 1;
                m.racer.name = name.into();
                if let Some(old) = m.out.take() {
                    old.frame.gone.notify_one();
                }
                i
            }
            None => {
                if self.members.len() >= MAX_RACERS {
                    return Joined::Full;
                }
                let key: u64 = rand::thread_rng().r#gen();
                let paint = BOTS[(id % 10) as usize].1;
                let racer = Racer { id, name: name.into(), bot: false, car: self.settings.fallback(self.host_car()), paint, number: 1, tyre: self.settings.bot_tyre(0), ready: false };
                self.members.push(Member {
                    account, racer, key: format!("{key:016x}"), out: None, conn: 1, gone_at: now, heard: now, drew: now, loaded: false, slot: None, watch: None,
                    acked: 0, sent: 0, seen: [Seen::default(); MAX_RACERS], strikes: 0, tokens: BURST, filled: now, refused: 0, lost: false, back_until: 0.0,
                });
                let i = self.members.len() - 1;
                self.members[i].racer.number = self.free_number(1.0, id);
                i
            }
        };
        let tick = self.tick as u16;
        let m = &mut self.members[i];
        m.out = Some(out);
        (m.heard, m.drew, m.lost) = (now, now, false);
        m.back_until = if m.slot.is_some() { now + 1000.0 } else { 0.0 };
        (m.acked, m.sent) = (tick, tick);
        m.seen = [Seen::default(); MAX_RACERS];
        let (id, conn) = (m.racer.id, m.conn);
        if !self.members.iter().any(|m| m.racer.id == self.host) {
            self.host = id;
        }
        self.fix_pilot(now);
        self.tell_room();
        Joined::In { id, conn }
    }

    /// The connection ended. In a race the car waits for its driver; in the lobby the place is free at once.
    pub fn drop_conn(&mut self, id: u64, conn: u32, now: f64) {
        let Some(m) = self.members.iter_mut().find(|m| m.racer.id == id && m.conn == conn) else { return };
        if let Some(out) = m.out.take() {
            out.frame.gone.notify_one();
        }
        m.gone_at = now;
        m.racer.ready = false;
        if m.slot.is_none() || matches!(self.phase, Phase::Lobby) {
            self.remove(id, now);
        } else {
            self.fix_pilot(now);
            self.tell_room();
        }
    }

    fn remove(&mut self, id: u64, now: f64) {
        let Some(i) = self.members.iter().position(|m| m.racer.id == id) else { return };
        let m = self.members.remove(i);
        if let (Some(slot), Some(b)) = (m.slot, self.board.as_mut()) {
            b.retire(slot);
        }
        if self.members.is_empty() {
            self.host = 0;
            self.pilot = 0;
            self.to_lobby();
            self.points.clear();
            self.results.clear();
            self.empty_since = Some(now);
            return;
        }
        if self.host == id {
            // Whoever has been here longest and is connected.
            self.host = self.members.iter().find(|m| m.out.is_some()).unwrap_or(&self.members[0]).racer.id;
        }
        self.fix_pilot(now);
        self.tell_room();
        self.maybe_start(now);
    }

    fn host_car(&self) -> &'static str {
        self.members.iter().find(|m| m.racer.id == self.host).map_or("raftaar", |m| m.racer.car)
    }

    fn free_number(&self, want: f64, id: u64) -> u8 {
        let mut n = if want.is_finite() { want.round().clamp(1.0, 99.0) as u8 } else { 1 };
        while self.members.iter().any(|m| m.racer.id != id && m.racer.number == n) {
            n = n % 99 + 1;
        }
        n
    }

    /// Everyone here and the bots that fill the grid.
    fn line_up(&mut self) -> Vec<Racer> {
        let host_car = self.host_car();
        for m in &mut self.members {
            if !self.settings.allows(m.racer.car, host_car) {
                m.racer.car = self.settings.fallback(host_car);
            }
        }
        // (The host's own car may just have changed.)
        let host_car = self.host_car();
        let mut all: Vec<Racer> = self.members.iter().map(|m| m.racer.clone()).collect();
        let cars = self.settings.bot_cars(host_car);
        for (i, (name, paint, number)) in BOTS.iter().enumerate().take((self.settings.fill as usize).saturating_sub(self.members.len())) {
            let id = BOT_ID + i as u64;
            let mut r = Racer { id, name: (*name).into(), bot: true, car: cars[i % cars.len()], paint: *paint, number: *number, tyre: self.settings.bot_tyre(i), ready: true };
            if let Some(e) = self.bot_edits.get(&id) {
                apply(&mut r, e, |c| self.settings.allows(c, host_car));
            }
            while all.iter().any(|o| o.number == r.number) {
                r.number = r.number % 99 + 1;
            }
            all.push(r);
        }
        all
    }

    fn tell_room(&mut self) {
        self.changed = true;
    }

    /// The whole room as text, to everyone: it is small and changes rarely, and nobody can end up with half of it.
    fn send_room(&mut self, now: f64) {
        self.changed = false;
        let racers = if self.phase == Phase::Lobby { self.line_up() } else { self.grid.clone() };
        let ghosts: Vec<u64> = self.grid.iter().zip(&self.cars).filter(|(_, c)| c.ghost).map(|(r, _)| r.id).collect();
        let here: Vec<Value> = self.members.iter().map(|m| json!([m.racer.id, m.racer.name])).collect();
        let mut v = json!({
            "t": "room", "code": self.code, "public": self.public, "host": self.host, "pilot": self.pilot, "settings": self.settings, "phase": self.phase,
            "round": self.round, "seed": self.seed, "racers": racers, "grid": self.grid.iter().map(|r| r.id).collect::<Vec<_>>(), "start": self.start,
            "hold": self.hold / 1000.0, "auto": self.auto_at, "points": self.points.iter().collect::<Vec<_>>(), "ghosts": ghosts, "here": here,
            "results": if self.phase == Phase::Results { json!(self.results) } else { json!([]) }, "length": track_length(), "now": now,
        });
        for m in &mut self.members {
            let Some(out) = &m.out else { continue };
            v["you"] = json!(m.racer.id);
            v["key"] = json!(m.key);
            v["mine"] = json!(m.racer);
            if !out.send(Message::Text(v.to_string().into())) {
                m.lost = true;
            }
        }
    }

    fn send_text(&mut self, v: &Value) {
        let text = v.to_string();
        for m in &mut self.members {
            if m.out.as_ref().is_some_and(|o| !o.send(Message::Text(text.clone().into()))) {
                m.lost = true;
            }
        }
    }

    /// Takes one message off the sender's allowance. `Err`: far over it, hang up.
    pub fn allow(&mut self, id: u64, bytes: usize, now: f64) -> Result<bool, ()> {
        let Some(m) = self.members.iter_mut().find(|m| m.racer.id == id) else { return Err(()) };
        if m.lost {
            return Err(());
        }
        m.tokens = (m.tokens + (now - m.filled) * RATE / 1000.0).min(BURST);
        (m.filled, m.heard) = (now, now);
        let cost = 1.0 + (bytes / 512) as f64;
        if m.tokens < cost {
            m.refused += 1;
            return if m.refused > 2000 { Err(()) } else { Ok(false) };
        }
        m.tokens -= cost;
        Ok(true)
    }

    /// Its answer to a ping of ours came.
    pub fn alive(&mut self, id: u64, now: f64) {
        if let Some(m) = self.members.iter_mut().find(|m| m.racer.id == id) {
            m.heard = now;
        }
    }

    /// A text message. False: the sender has left.
    pub fn say(&mut self, id: u64, m: Say, now: f64) -> bool {
        let is_host = id == self.host;
        match m {
            Say::Set { p } if is_host && self.phase == Phase::Lobby => {
                self.settings = self.settings.with(&p);
                self.tell_room();
            }
            Say::Edit { p, id: Some(bot) } if bot != id => {
                if is_host && (BOT_ID..BOT_ID + BOTS.len() as u64).contains(&bot) {
                    let e = self.bot_edits.entry(bot).or_default();
                    *e = Edit { car: p.car.filter(|c| entry::car(c).is_some()).or(e.car.take()), paint: p.paint.or(e.paint), number: p.number.or(e.number), tyre: p.tyre.filter(|t| t.len() < 8).or(e.tyre.take()) };
                    self.tell_room();
                }
            }
            Say::Edit { p, .. } => {
                let number = p.number.map(|n| self.free_number(n, id));
                let (settings, host_car) = (self.settings.clone(), self.host_car());
                if let Some(m) = self.members.iter_mut().find(|m| m.racer.id == id) {
                    // With one vehicle for all, the host's choice is the vehicle.
                    apply(&mut m.racer, &Edit { number: None, ..p }, |c| settings.allows(c, if is_host { c } else { host_car }));
                    m.racer.number = number.unwrap_or(m.racer.number);
                }
                self.tell_room();
            }
            Say::Ready { on } => {
                if let Some(m) = self.members.iter_mut().find(|m| m.racer.id == id) {
                    m.racer.ready = on;
                }
                if self.public && self.phase == Phase::Lobby {
                    let any = self.members.iter().any(|m| m.racer.ready);
                    self.auto_at = if any { Some(self.auto_at.unwrap_or(now + AUTO_START)) } else { None };
                }
                self.tell_room();
                self.maybe_start(now);
            }
            Say::Start if is_host => self.start(now),
            Say::Loaded => {
                if let Some(m) = self.members.iter_mut().find(|m| m.racer.id == id) {
                    m.loaded = true;
                }
                self.maybe_count_down(now);
            }
            Say::Again { straight } if is_host => self.again(straight, now),
            Say::Kick { id: who } if is_host && who != id => {
                if let Some(out) = self.members.iter().find(|m| m.racer.id == who).and_then(|m| m.out.clone()) {
                    out.send(Message::Text(json!({ "t": "closed", "msg": "The host removed you from the room." }).to_string().into()));
                    out.frame.gone.notify_one();
                }
                self.remove(who, now);
            }
            Say::Chat { text } => {
                let text: String = text.chars().filter(|c| !c.is_control()).take(140).collect();
                if let Some(m) = self.members.iter().find(|m| m.racer.id == id).filter(|_| !text.trim().is_empty()) {
                    let v = json!({ "t": "chat", "from": m.racer.name, "text": text });
                    self.send_text(&v);
                }
            }
            Say::Bye => {
                self.remove(id, now);
                return false;
            }
            _ => {}
        }
        true
    }

    fn maybe_start(&mut self, now: f64) {
        let mut here = self.members.iter().filter(|m| m.out.is_some()).peekable();
        if self.phase == Phase::Lobby && here.peek().is_some() && here.all(|m| m.racer.ready) {
            self.start(now);
        }
    }

    fn start(&mut self, now: f64) {
        if self.phase != Phase::Lobby || self.here() == 0 {
            return;
        }
        let mut rng = rand::thread_rng();
        let mut grid = self.line_up();
        // First race: by lot. After that the last race's order turned round, newcomers at the back.
        grid.shuffle(&mut rng);
        if !self.results.is_empty() {
            grid.sort_by_key(|r| self.results.iter().rev().position(|s| s.id == r.id).unwrap_or(99));
        }
        self.seed = rng.gen_range(1..0x7fff_ffff);
        self.hold = f64::from(rng.gen_range(200..=3000));
        self.round = self.round.wrapping_add(1);
        self.board = Some(Board::new(&grid.iter().map(|r| (r.id, r.tyre)).collect::<Vec<_>>(), track_length(), self.settings.laps.into(), self.settings.must_stop));
        for m in &mut self.members {
            m.slot = grid.iter().position(|r| r.id == m.racer.id).map(|i| i as u8);
            m.watch = None;
            m.loaded = false;
            m.strikes = 0;
            m.seen = [Seen::default(); MAX_RACERS];
        }
        self.grid = grid;
        self.cars = [NO_CAR; MAX_RACERS];
        self.hits.clear();
        self.start = None;
        self.load_by = now + LOAD_WAIT;
        self.auto_at = None;
        self.phase = Phase::Grid;
        self.pilot = 0;
        self.fix_pilot(now);
        self.tell_room();
    }

    /// The countdown runs once everyone who is here has loaded, or the wait is over.
    fn maybe_count_down(&mut self, now: f64) {
        if self.phase != Phase::Grid || self.start.is_some() {
            return;
        }
        if now >= self.load_by || self.members.iter().all(|m| m.loaded || m.out.is_none() || m.slot.is_none()) {
            self.start = Some(now + SWEEP + 5000.0 + self.hold);
            self.tell_room();
        }
    }

    fn driving(&self, m: &Member) -> bool {
        m.slot.and_then(|s| self.board.as_ref()?.standing(s)).is_some_and(|s| s.state == State::Racing)
    }

    fn again(&mut self, straight: bool, now: f64) {
        if self.phase == Phase::Race && !self.members.iter().any(|m| self.driving(m)) {
            self.finish(true, now);
        }
        if self.phase != Phase::Results {
            return;
        }
        self.to_lobby();
        if straight {
            self.start(now);
        }
        self.tell_room();
    }

    fn to_lobby(&mut self) {
        self.phase = Phase::Lobby;
        self.board = None;
        self.start = None;
        self.auto_at = None;
        self.grid.clear();
        for m in &mut self.members {
            m.racer.ready = false;
            m.slot = None;
        }
    }

    fn finish(&mut self, estimate: bool, now: f64) {
        let Some(b) = self.board.as_mut() else { return };
        self.results = b.close(estimate, (now - self.start.unwrap_or(now)) / 1000.0);
        award(&self.results, &mut self.points);
        self.phase = Phase::Results;
        self.tell_room();
    }

    /// Someone must drive the bots: the host if its page is drawing, else whoever has been here longest and does.
    fn fix_pilot(&mut self, now: f64) {
        // While the grid loads every page may stand still for seconds: then anyone connected will do, the host first.
        let waiting = self.phase != Phase::Race;
        let fit = |m: &Member| m.out.is_some() && (waiting || now - m.drew < PILOT_SILENT);
        if self.members.iter().any(|m| m.racer.id == self.pilot && fit(m)) {
            return;
        }
        let host = self.host;
        let next = self.members.iter().find(|m| m.racer.id == host && fit(m)).or_else(|| self.members.iter().find(|m| fit(m))).or_else(|| {
            // Nobody draws: keep the one we have if it is still here.
            self.members.iter().find(|m| m.racer.id == self.pilot && m.out.is_some()).or_else(|| self.members.iter().find(|m| m.out.is_some()))
        });
        let next = next.map_or(0, |m| m.racer.id);
        if next != self.pilot {
            self.pilot = next;
            self.tell_room();
        }
    }

    /// Whether `id` simulates the car in `slot`.
    fn drives(&self, id: u64, slot: u8) -> bool {
        self.grid.get(slot as usize).is_some_and(|r| r.id == id || (r.bot && id == self.pilot))
    }

    /// A binary message.
    pub fn data(&mut self, id: u64, m: Up, now: f64) {
        match m {
            Up::State { round, ack, t, cars } => {
                let Some(m) = self.members.iter_mut().find(|m| m.racer.id == id) else { return };
                m.drew = now;
                // An acknowledgement of something never sent would open the tap for good.
                if m.sent.wrapping_sub(ack) < 0x8000 {
                    m.acked = ack;
                }
                if round != self.round || self.phase == Phase::Lobby {
                    return;
                }
                let t = unwrap(t, now).clamp(now - 5000.0, now + 60.0);
                for c in cars {
                    if self.drives(id, c.slot) {
                        self.state(id, &c, t, now);
                    }
                }
            }
            Up::Progress { round, reports } => {
                if round != self.round || self.phase != Phase::Race {
                    return;
                }
                let race = (now - self.start.unwrap_or(now)) / 1000.0;
                for r in &reports {
                    if self.drives(id, r.slot) {
                        let was = self.board.as_ref().and_then(|b| b.standing(r.slot)).map(|s| (s.lap, s.state));
                        self.progress(r, race);
                        // News of a finish or a retirement shouldn't wait for the next round of standings.
                        if self.board.as_ref().and_then(|b| b.standing(r.slot)).map(|s| (s.lap, s.state)) != was {
                            self.send_standings();
                        }
                    }
                }
            }
            Up::Hit { from, to, impulse, point, when } => self.hit(id, from, to, impulse, point, when, now),
            Up::Ping(c) => {
                let mut b = Vec::with_capacity(17);
                b.push(wire::DOWN_PONG);
                b.extend(c);
                b.extend(now.to_le_bytes());
                if let Some(out) = self.members.iter().find(|m| m.racer.id == id).and_then(|m| m.out.as_ref()) {
                    out.send(Message::Binary(b.into()));
                }
            }
            Up::Watch(slot) => {
                if let Some(m) = self.members.iter_mut().find(|m| m.racer.id == id) {
                    m.watch = Some(slot).filter(|s| (*s as usize) < MAX_RACERS);
                }
            }
        }
    }

    fn progress(&mut self, r: &Report, race: f64) {
        let driven = self.cars[r.slot as usize].driven;
        if let Some(b) = self.board.as_mut() {
            b.report(r, race, driven);
        }
    }

    fn state(&mut self, id: u64, c: &CarState, t: f64, now: f64) {
        let car = &mut self.cars[c.slot as usize];
        if t <= car.t {
            return;
        }
        let pos = c.pos();
        let mut jumped = c.jumped;
        if car.version > 0 {
            let d = ((pos[0] - car.pos[0]).powi(2) + (pos[2] - car.pos[2]).powi(2)).sqrt();
            if crate::validate::check_move(car.pos, pos, ((t - car.t) / 1000.0) as f32) {
                car.driven += f64::from(d);
            } else {
                // Put back on the track: fine now and then, but not as a way to travel. Metres jumped are not metres driven.
                jumped = true;
                if let Some(m) = self.members.iter_mut().find(|m| m.racer.id == id) {
                    m.strikes += 1;
                    m.lost |= m.strikes > 200;
                }
            }
        }
        if now - car.came > 1000.0 {
            car.since = now;
        }
        car.came = now;
        car.speed = c.speed();
        car.pose = c.pose;
        car.pos = pos;
        car.t = t;
        car.version += 1;
        if jumped {
            car.jump_version = car.version;
        }
        if let Some(e) = c.extras.filter(|e| *e != car.extras) {
            car.extras = e;
            car.extras_version += 1;
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn hit(&mut self, id: u64, from: u8, to: u8, impulse: [f32; 3], point: [f32; 3], when: [u8; 6], now: f64) {
        if self.phase != Phase::Race || self.settings.contact != "crash" || from == to || !self.drives(id, from) || self.drives(id, to) {
            return;
        }
        let (Some(target), a, b) = (self.grid.get(to as usize), &self.cars[from as usize], &self.cars[to as usize]) else { return };
        if a.version == 0 || b.version == 0 || a.ghost || b.ghost {
            return;
        }
        let dist = |p: [f32; 3], q: [f32; 3]| p.iter().zip(&q).map(|(a, b)| (a - b).powi(2)).sum::<f32>().sqrt();
        // They must be side by side: within what 90 m/s make of the time since we last heard of each (a page may stall in a crash).
        let slack = |c: &Car| 90.0 * ((now - c.t) / 1000.0).clamp(0.0, 0.5) as f32;
        if dist(a.pos, b.pos) > 30.0 + slack(a).max(slack(b)) || dist(point, b.pos) > 30.0 + slack(b) {
            return;
        }
        // And the push one that a car can give. Contacts of one crash may arrive in any number, close together: none of them may be
        // lost, or the two sides would feel different crashes. The game keeps well below these limits by itself (link/clash.ts);
        // one that is a little over is cut short, and only nonsense is refused.
        let (force, most) = (dist(impulse, [0.0; 3]), entry::mass(target.car) * MAX_HIT);
        let (at, load) = self.hits.get(&(from, to)).copied().unwrap_or((now, 0.0));
        let load = (load - most * ((now - at) / 1000.0) as f32).max(0.0);
        let pass = force.min(most).min(most * 1.5 - load);
        if !(1.0..=most * 2.0).contains(&force) || pass < 1.0 {
            return;
        }
        self.hits.insert((from, to), (now, load + pass));
        let impulse = impulse.map(|v| v * (pass / force));
        let owner = if target.bot { self.pilot } else { target.id };
        let mut m = Vec::with_capacity(33);
        m.extend([wire::DOWN_HIT, from, to]);
        for v in impulse.iter().chain(&point) {
            m.extend(v.to_le_bytes());
        }
        m.extend(when);
        if let Some(out) = self.members.iter().find(|m| m.racer.id == owner).and_then(|m| m.out.as_ref()) {
            out.send(Message::Binary(m.into()));
        }
    }

    /// Cars without a driver stand on the track for up to 45 s: from the fifth second on nobody can hit them. They are solid
    /// again once their driver has been back for a second, is driving, and has nobody near or about to be.
    fn haunt(&mut self, now: f64) {
        let mut changed = false;
        for i in 0..self.grid.len() {
            let c = self.cars[i];
            let ghost = if !c.ghost {
                now - c.came > GHOST_AFTER
            } else {
                let here = now - c.came < 500.0 && now - c.since > 1000.0 && c.speed[0].hypot(c.speed[1]) > 3.0;
                !here || self.cars[..self.grid.len()].iter().enumerate().any(|(k, o)| {
                    if k == i || o.ghost || o.version == 0 {
                        return false;
                    }
                    let (dx, dz) = (o.pos[0] - c.pos[0], o.pos[2] - c.pos[2]);
                    let far = dx.hypot(dz).max(0.01);
                    let closing = -((o.speed[0] - c.speed[0]) * dx + (o.speed[1] - c.speed[1]) * dz) / far;
                    far < CLEAR + closing.max(0.0) * CLEAR_TIME
                })
            };
            changed |= ghost != c.ghost;
            self.cars[i].ghost = ghost;
        }
        if changed {
            self.tell_room();
        }
    }

    /// Thirty times a second. False: the room can go.
    pub fn step(&mut self, now: f64, empty_ttl: f64) -> bool {
        self.tick = self.tick.wrapping_add(1);
        let dead: Vec<(u64, u32)> = self.members.iter().filter(|m| m.out.is_some() && (m.lost || now - m.heard > SILENT)).map(|m| (m.racer.id, m.conn)).collect();
        for (id, conn) in dead {
            self.drop_conn(id, conn, now);
        }
        let expired: Vec<u64> = self.members.iter().filter(|m| m.out.is_none() && now - m.gone_at > GRACE).map(|m| m.racer.id).collect();
        for id in expired {
            self.remove(id, now);
        }
        if self.members.is_empty() {
            return !self.public && self.empty_since.is_none_or(|t| now - t < empty_ttl);
        }
        match self.phase {
            Phase::Lobby => {
                if self.auto_at.is_some_and(|t| now >= t) {
                    self.start(now);
                }
            }
            Phase::Grid => {
                self.maybe_count_down(now);
                if self.start.is_some_and(|t| now >= t) {
                    self.phase = Phase::Race;
                    self.tell_room();
                }
            }
            Phase::Race => {
                self.fix_pilot(now);
                self.haunt(now);
                let race = (now - self.start.unwrap_or(now)) / 1000.0;
                let laps = f64::from(self.settings.laps);
                if let Some(b) = &self.board {
                    let person = |s: u8| self.members.iter().any(|m| m.slot == Some(s));
                    match b.over(race, person) {
                        Over::No if race < laps * (track_length() / 12.0) + 300.0 => {}
                        Over::Estimate => self.finish(true, now),
                        _ => self.finish(false, now),
                    }
                }
                if self.tick % 8 == 0 {
                    self.send_standings();
                }
            }
            Phase::Results => {}
        }
        if self.phase != Phase::Lobby {
            self.send_frames(now);
        }
        if self.changed {
            self.send_room(now);
        }
        true
    }

    /// Everybody's order and gaps, 25 bytes each.
    fn send_standings(&mut self) {
        let Some(b) = &self.board else { return };
        let list = b.sorted();
        let mut m = Vec::with_capacity(2 + list.len() * 25);
        m.extend([wire::DOWN_STANDINGS, list.len() as u8]);
        let ms = |v: f64| (v * 1000.0).round().clamp(0.0, 4.0e9) as u32;
        for s in &list {
            m.extend([s.slot, s.lap.min(255) as u8]);
            m.extend(((s.s * 10.0).clamp(0.0, 65535.0) as u16).to_le_bytes());
            m.extend((if s.gap < 0.0 { s.gap as i32 } else { (s.gap * 1000.0).min(2.0e9) as i32 }).to_le_bytes());
            m.extend(ms(s.last).to_le_bytes());
            m.extend(ms(s.best).to_le_bytes());
            let tyre = TYRES.iter().position(|t| *t == s.tyre).unwrap_or(0) as u8;
            m.push(tyre | u8::from(s.in_pit) << 3 | (s.state as u8) << 4);
            m.extend([s.tyre_age.min(255) as u8, s.stops]);
            m.extend(((s.penalty * 10.0).clamp(0.0, 65535.0) as u16).to_le_bytes());
            m.extend(ms(s.time).to_le_bytes());
        }
        let m = Bytes::from(m);
        for p in &self.members {
            if let Some(out) = &p.out {
                out.send(Message::Binary(m.clone()));
            }
        }
    }

    /// One message a person: the cars others simulate that have a new state since the last one.
    fn send_frames(&mut self, now: f64) {
        let tick = self.tick;
        for i in 0..self.members.len() {
            let m = &self.members[i];
            let Some(out) = m.out.clone() else { continue };
            // Behind: it gets the newest when it has caught up, not everything in between.
            if m.sent.wrapping_sub(m.acked) > IN_FLIGHT {
                continue;
            }
            let (id, mut seen, back) = (m.racer.id, m.seen, now < m.back_until);
            let eye = m.watch.or(m.slot).map(|s| &self.cars[s as usize]).filter(|c| c.version > 0).map(|c| c.pos);
            let mut b = Vec::with_capacity(8 + self.grid.len() * 29);
            b.push(wire::DOWN_FRAME);
            b.extend((tick as u16).to_le_bytes());
            b.extend(wrap(now).to_le_bytes());
            b.push(0);
            for (slot, seen) in seen.iter_mut().enumerate().take(self.grid.len()) {
                let car = &self.cars[slot];
                if car.version == seen.version || (!back && self.drives(id, slot as u8)) {
                    continue;
                }
                let near = eye.is_none_or(|e| (e[0] - car.pos[0]).hypot(e[2] - car.pos[2]) < NEAR);
                let jumped = car.jump_version > seen.version;
                if !near && !jumped && tick.wrapping_sub(seen.tick) < FAR_TICKS {
                    continue;
                }
                // Damage and tyres when they change, and once a second in case a frame was skipped.
                let full = seen.extras != car.extras_version || tick.wrapping_sub(seen.extras_tick) >= 30;
                b.push(slot as u8 | if full { wire::EXTRAS } else { 0 } | if jumped { wire::JUMPED } else { 0 });
                b.push(((now - car.t) / 2.0).round().clamp(0.0, 255.0) as u8);
                b.extend(car.pose);
                (seen.version, seen.tick) = (car.version, tick);
                if full {
                    b.extend(car.extras);
                    (seen.extras, seen.extras_tick) = (car.extras_version, tick);
                }
                b[7] += 1;
            }
            if b[7] > 0 {
                let m = &mut self.members[i];
                m.seen = seen;
                m.sent = tick as u16;
                out.frame.put(b.into());
            }
        }
    }
}

fn apply(r: &mut Racer, e: &Edit, allowed: impl Fn(&'static str) -> bool) {
    if let Some((c, _, _)) = e.car.as_deref().and_then(entry::car).filter(|c| allowed(c.0)) {
        r.car = c;
    }
    if let Some(p) = e.paint.filter(|p| (0.0..=16_777_215.0).contains(p)) {
        r.paint = p as u32;
    }
    if let Some(n) = e.number.filter(|n| n.is_finite()) {
        r.number = n.round().clamp(1.0, 99.0) as u8;
    }
    if let Some(t) = e.tyre.as_deref().and_then(|t| TYRES.iter().find(|x| **x == t)) {
        r.tyre = t;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::SeedableRng;

    struct Client {
        id: u64,
        conn: u32,
        rx: mpsc::Receiver<Message>,
        frame: Arc<Latest>,
    }

    impl Client {
        /// The newest `room` message, if one came.
        fn room(&mut self) -> Option<Value> {
            let mut last = None;
            while let Ok(m) = self.rx.try_recv() {
                if let Message::Text(t) = m {
                    let v: Value = serde_json::from_str(&t).unwrap();
                    if v["t"] == "room" {
                        last = Some(v);
                    }
                }
            }
            last
        }
        fn hits(&mut self) -> usize {
            let mut n = 0;
            while let Ok(m) = self.rx.try_recv() {
                n += usize::from(matches!(m, Message::Binary(b) if b[0] == wire::DOWN_HIT));
            }
            n
        }
    }

    fn join_as(c: &mut Circuit, account: u64, key: Option<&str>, id: u64, now: f64) -> Option<Client> {
        let (tx, rx) = mpsc::channel(256);
        let frame = Arc::new(Latest::default());
        match c.join(account, &format!("D{account}"), key, id, Outbox { tx, frame: frame.clone() }, now) {
            Joined::In { id, conn } => Some(Client { id, conn, rx, frame }),
            Joined::Full => None,
        }
    }

    fn room(n: u64, settings: &str) -> (Circuit, Vec<Client>) {
        let s = Settings::default().with(&serde_json::from_str(settings).unwrap());
        let mut c = Circuit::new("K7MPQ".into(), false, s, 0.0);
        let v = (1..=n).map(|i| join_as(&mut c, i, None, i, 0.0).unwrap()).collect();
        (c, v)
    }

    /// Ticks until `to`, with everyone alive and drawing.
    fn run(c: &mut Circuit, from: f64, to: f64) {
        let mut t = from;
        while t < to {
            t += 33.3;
            for m in &mut c.members {
                if m.out.is_some() {
                    (m.heard, m.drew) = (t, t);
                }
            }
            c.step(t, 1e9);
        }
    }

    fn pose(slot: u8, x: f32, z: f32) -> CarState {
        let mut pose = [0; POSE];
        pose[0..3].copy_from_slice(&((x * 512.0) as i32).to_le_bytes()[0..3]);
        pose[5..8].copy_from_slice(&((z * 512.0) as i32).to_le_bytes()[0..3]);
        CarState { slot, jumped: false, pose, extras: None }
    }

    fn state(c: &mut Circuit, id: u64, cars: Vec<CarState>, now: f64) {
        let (round, ack) = (c.round, c.members.iter().find(|m| m.racer.id == id).unwrap().sent);
        c.data(id, Up::State { round, ack, t: wrap(now), cars }, now);
    }

    fn racing(n: u64, settings: &str) -> (Circuit, Vec<Client>, f64) {
        let (mut c, v) = room(n, settings);
        for i in 1..=n {
            c.say(i, Say::Ready { on: true }, 10.0);
        }
        for i in 1..=n {
            c.say(i, Say::Loaded, 20.0);
        }
        let t = c.start.unwrap();
        run(&mut c, t - 100.0, t + 50.0);
        assert_eq!(c.phase, Phase::Race);
        (c, v, t)
    }

    fn slot(c: &Circuit, id: u64) -> u8 {
        c.grid.iter().position(|r| r.id == id).unwrap() as u8
    }

    #[test]
    fn a_lobby_fills_with_bots_and_starts_when_all_are_ready() {
        let (mut c, mut v) = room(3, r#"{"fill":10}"#);
        c.step(30.0, 1e9);
        let r = v[1].room().unwrap();
        assert_eq!(r["racers"].as_array().unwrap().len(), 10);
        assert_eq!((r["host"].as_u64(), r["you"].as_u64()), (Some(1), Some(2)));
        let mut numbers: Vec<_> = r["racers"].as_array().unwrap().iter().map(|r| r["number"].as_u64().unwrap()).collect();
        numbers.sort();
        numbers.dedup();
        assert_eq!(numbers.len(), 10, "numbers are unique");
        c.say(1, Say::Ready { on: true }, 40.0);
        c.say(2, Say::Ready { on: true }, 40.0);
        assert_eq!(c.phase, Phase::Lobby);
        c.say(3, Say::Ready { on: true }, 40.0);
        assert_eq!((c.phase, c.grid.len()), (Phase::Grid, 10));
        // The countdown waits for the slowest...
        c.say(1, Say::Loaded, 50.0);
        c.say(2, Say::Loaded, 50.0);
        run(&mut c, 50.0, 15_000.0);
        assert!(c.start.is_none());
        // ...but not for ever.
        run(&mut c, 15_000.0, 20_100.0);
        let lead = c.start.unwrap() - 20_040.0;
        assert!((11_100.0..14_100.0).contains(&lead), "{lead}");
    }

    #[test]
    fn only_the_host_sets_starts_and_kicks() {
        let (mut c, _v) = room(2, "{}");
        let laps = |n: f64| Say::Set { p: Change { laps: Some(n), ..Default::default() } };
        c.say(2, laps(10.0), 1.0);
        assert_eq!(c.settings.laps, 3);
        c.say(1, laps(10.0), 1.0);
        assert_eq!(c.settings.laps, 10);
        c.say(2, Say::Start, 1.0);
        c.say(2, Say::Kick { id: 1 }, 1.0);
        assert_eq!((c.phase, c.members.len()), (Phase::Lobby, 2));
        c.say(1, Say::Kick { id: 2 }, 1.0);
        assert_eq!(c.members.len(), 1);
        assert!(c.allow(2, 10, 2.0).is_err(), "a kicked client is hung up on");
        c.say(1, Say::Start, 1.0);
        assert_eq!(c.phase, Phase::Grid);
    }

    #[test]
    fn choices_are_checked() {
        let (mut c, _v) = room(2, "{}");
        let edit = |car: &str, number: f64, paint: f64, tyre: &str| Say::Edit { p: Edit { car: Some(car.into()), number: Some(number), paint: Some(paint), tyre: Some(tyre.into()) }, id: None };
        c.say(1, edit("f1", 7.0, 255.0, "hard"), 1.0);
        c.say(2, edit("rocket", 7.0, -5.0, "bubblegum"), 1.0);
        let (a, b) = (&c.members[0].racer, &c.members[1].racer);
        assert_eq!((a.car, a.number, a.paint, a.tyre), ("f1", 7, 255, "hard"));
        assert_eq!((b.car, b.number, b.tyre), ("raftaar", 8, "soft"), "the next free number, and nothing made up");
        // One vehicle for all: the host's.
        c.say(1, Say::Set { p: Change { vehicles: Some("same".into()), ..Default::default() } }, 1.0);
        assert!(c.line_up().iter().all(|r| r.car == "f1"));
        c.say(2, edit("thar", 9.0, 0.0, "soft"), 1.0);
        c.say(1, edit("bullet", 7.0, 0.0, "soft"), 1.0);
        assert!(c.line_up().iter().all(|r| r.car == "bullet"));
        // The host dresses the bots.
        c.say(2, Say::Edit { p: Edit { tyre: Some("wet".into()), ..Default::default() }, id: Some(BOT_ID) }, 1.0);
        c.say(1, Say::Edit { p: Edit { tyre: Some("inter".into()), ..Default::default() }, id: Some(BOT_ID + 1) }, 1.0);
        let l = c.line_up();
        assert_eq!((l[2].tyre, l[3].tyre), ("soft", "inter"));
    }

    #[test]
    fn eleven_do_not_fit_and_late_ones_watch() {
        let (mut c, _v) = room(9, r#"{"fill":0}"#);
        c.say(1, Say::Start, 1.0);
        let mut late = join_as(&mut c, 10, None, 10, 2.0).unwrap();
        assert!(join_as(&mut c, 11, None, 11, 2.0).is_none());
        c.step(10.0, 1e9);
        let r = late.room().unwrap();
        assert_eq!(r["grid"].as_array().unwrap().len(), 9);
        assert!(c.members[9].slot.is_none());
        assert_eq!(c.info()["left"], 0);
    }

    #[test]
    fn frames_carry_each_state_once_and_never_your_own() {
        let (mut c, v, t) = racing(3, r#"{"fill":0}"#);
        let mut now = t + 100.0;
        for i in 1..=3 {
            let s = slot(&c, i);
            state(&mut c, i, vec![pose(s, i as f32 * 3.0, 0.0)], now);
        }
        c.step(now + 5.0, 1e9);
        let f = v[0].frame.take().unwrap();
        assert_eq!((f[0], f[7]), (wire::DOWN_FRAME, 2));
        assert_eq!(f.len(), 8 + 2 * (2 + POSE + 3));
        c.step(now + 38.0, 1e9);
        assert!(v[0].frame.take().is_none(), "nothing new, nothing sent");
        // Someone else's car can't be moved, nor one's own from a race that is over.
        let other = slot(&c, 2);
        state(&mut c, 1, vec![pose(other, 500.0, 0.0)], now + 50.0);
        c.data(1, Up::State { round: c.round.wrapping_sub(1), ack: 0, t: wrap(now + 50.0), cars: vec![pose(slot(&c, 1), 1.0, 0.0)] }, now + 50.0);
        c.step(now + 70.0, 1e9);
        assert!(v[2].frame.take().is_some_and(|f| f[7] == 2) && v[2].frame.take().is_none());
        // Far away: every third tick.
        let s = slot(&c, 2);
        let mut got = 0;
        now += 100.0;
        for k in 0..30 {
            now += 33.0;
            state(&mut c, 2, vec![pose(s, 5.0 + k as f32, 900.0)], now);
            for id in [1, 3] {
                state(&mut c, id, vec![], now);
            }
            c.step(now, 1e9);
            got += usize::from(v[0].frame.take().is_some());
        }
        assert!((10..=12).contains(&got), "{got}");
    }

    #[test]
    fn a_stuck_connection_gets_no_backlog() {
        let (mut c, v, t) = racing(2, r#"{"fill":0}"#);
        let s = slot(&c, 2);
        let mut got = 0;
        for k in 0..200 {
            let now = t + 100.0 + f64::from(k) * 33.0;
            state(&mut c, 2, vec![pose(s, k as f32, 0.0)], now);
            c.members[0].heard = now;
            c.step(now, 1e9);
            got += usize::from(v[0].frame.take().is_some());
        }
        assert!(got <= IN_FLIGHT as usize + 2, "{got}");
        // It speaks again: the newest state comes.
        let now = t + 7000.0;
        state(&mut c, 1, vec![], now);
        state(&mut c, 2, vec![pose(s, 200.0, 0.0)], now);
        c.step(now, 1e9);
        assert!(v[0].frame.take().is_some());
    }

    #[test]
    fn the_bots_change_hands_and_then_the_room() {
        let (mut c, mut v, t) = racing(3, r#"{"fill":5}"#);
        assert_eq!((c.host, c.pilot), (1, 1));
        let bot = c.grid.iter().position(|r| r.bot).unwrap() as u8;
        state(&mut c, 1, vec![pose(bot, 10.0, 10.0)], t + 100.0);
        let was = c.cars[bot as usize].version;
        // The host hides the tab: still the host, but another page drives the bots.
        for k in 0..60 {
            let now = t + 100.0 + f64::from(k) * 33.0;
            for m in &mut c.members {
                m.heard = now;
                if m.racer.id != 1 {
                    m.drew = now;
                }
            }
            c.step(now, 1e9);
        }
        assert_eq!((c.host, c.pilot), (1, 2));
        state(&mut c, 1, vec![pose(bot, 11.0, 10.0)], t + 2100.0);
        assert_eq!(c.cars[bot as usize].version, was, "the old driver has no say any more");
        state(&mut c, 2, vec![pose(bot, 11.0, 10.0)], t + 2110.0);
        assert_eq!(c.cars[bot as usize].version, was + 1);
        // Then it leaves.
        c.say(1, Say::Bye, t + 2200.0);
        assert_eq!((c.host, c.pilot), (2, 2));
        c.step(t + 2210.0, 1e9);
        let r = v[2].room().unwrap();
        assert_eq!((r["host"].as_u64(), r["racers"].as_array().unwrap().len()), (Some(2), 5));
        assert_eq!(c.board.as_ref().unwrap().standing(slot(&c, 1)).unwrap().state, State::Out);
    }

    #[test]
    fn the_host_drives_the_bots_even_if_others_have_only_just_come() {
        let (mut c, _v) = room(1, r#"{"fill":5}"#);
        run(&mut c, 0.0, 5000.0);
        c.members[0].drew = 0.0;
        let _late = join_as(&mut c, 2, None, 2, 5000.0).unwrap();
        c.say(1, Say::Start, 5100.0);
        assert_eq!((c.phase, c.host, c.pilot), (Phase::Grid, 1, 1));
    }

    #[test]
    fn three_quarters_of_a_minute_to_come_back() {
        let (mut c, v, t) = racing(2, r#"{"fill":0}"#);
        let s = slot(&c, 2);
        state(&mut c, 2, vec![pose(s, 40.0, 0.0)], t + 900.0);
        c.drop_conn(2, v[1].conn, t + 1000.0);
        assert_eq!((c.members.len(), c.here()), (2, 1));
        run(&mut c, t + 1000.0, t + 40_000.0);
        // Another account doesn't get the car, the same one does.
        let other = join_as(&mut c, 7, None, 7, t + 40_000.0).unwrap();
        assert_eq!(other.id, 7);
        let back = join_as(&mut c, 2, None, 8, t + 40_000.0).unwrap();
        assert_eq!((back.id, c.members[1].slot), (2, Some(s)));
        // And is told where it stood, once.
        c.step(t + 40_010.0, 1e9);
        assert!(back.frame.take().is_some_and(|f| f[7] == 1 && f[8] & 15 == s));
        c.step(t + 40_043.0, 1e9);
        assert!(back.frame.take().is_none());
        // The end of the old connection arrives late and changes nothing.
        c.drop_conn(2, v[1].conn, t + 40_100.0);
        assert_eq!(c.here(), 3);
        // The same page over a socket the server still believes in: only with its key.
        let key = c.members[1].key.clone();
        assert_ne!(join_as(&mut c, 2, Some("nope"), 9, t + 40_050.0).unwrap().id, 2);
        assert_eq!(join_as(&mut c, 2, Some(&key), 10, t + 40_060.0).unwrap().id, 2);
        // Gone for good.
        let conn = c.members[1].conn;
        c.drop_conn(2, conn, t + 41_000.0);
        run(&mut c, t + 41_000.0, t + 86_100.0);
        assert!(c.members.iter().all(|m| m.racer.id != 2));
        assert_eq!(c.board.as_ref().unwrap().standing(s).unwrap().state, State::Out);
    }

    #[test]
    fn a_car_without_a_driver_is_a_ghost_until_he_drives_again() {
        let moving = |slot: u8, x: f32, z: f32, v: f32| {
            let mut p = pose(slot, x, z);
            p.pose[17..19].copy_from_slice(&((v * 256.0) as i16).to_le_bytes());
            p
        };
        let (mut c, mut v, t) = racing(3, r#"{"fill":0}"#);
        let (a, b, late) = (slot(&c, 1), slot(&c, 2), slot(&c, 3));
        assert!(c.cars[..3].iter().all(|c| c.ghost), "nobody has loaded yet");
        // Two drive off side by side, the third page is still loading.
        let mut now = t + 100.0;
        let mut go = |c: &mut Circuit, ms: f64, two: Option<(f32, f32)>| {
            let end = now + ms;
            while now < end {
                now += 33.0;
                for m in &mut c.members {
                    (m.heard, m.drew) = (now, now);
                }
                let z = ((now - t) * 0.04) as f32;
                state(c, 1, vec![moving(a, 0.0, z, 40.0)], now);
                if let Some((ahead, v)) = two {
                    state(c, 2, vec![moving(b, 3.0, z + ahead, v)], now);
                }
                c.step(now, 1e9);
            }
            (c.cars[a as usize].ghost, c.cars[b as usize].ghost)
        };
        assert_eq!(go(&mut c, 900.0, Some((40.0, 40.0))), (true, true), "not at once");
        assert_eq!(go(&mut c, 400.0, Some((40.0, 40.0))), (false, false));
        assert_eq!(go(&mut c, 1000.0, Some((0.0, 40.0))), (false, false), "racing side by side changes nothing");
        // One loses the connection.
        let conn = v[1].conn;
        c.drop_conn(2, conn, t);
        assert_eq!(go(&mut c, 4800.0, None), (false, false));
        assert_eq!(go(&mut c, 400.0, None), (false, true));
        let r = v[0].room().unwrap();
        assert_eq!(r["ghosts"], json!([c.grid[b.min(late) as usize].id, c.grid[b.max(late) as usize].id]));
        v[1] = join_as(&mut c, 2, None, 9, t).unwrap();
        assert_eq!(go(&mut c, 3000.0, Some((60.0, 0.0))), (false, true), "back, but standing");
        assert_eq!(go(&mut c, 3000.0, Some((5.0, 40.0))), (false, true), "driving, but another car is beside it");
        assert_eq!(go(&mut c, 3000.0, Some((30.0, 20.0))), (false, true), "far enough, but the other one comes up fast");
        assert_eq!(go(&mut c, 100.0, Some((30.0, 38.0))), (false, false));
        assert!(c.cars[late as usize].ghost);
    }

    #[test]
    fn hits_are_passed_on_all_of_them_within_reason() {
        let (mut c, mut v, t) = racing(2, r#"{"fill":0}"#);
        let (a, b) = (slot(&c, 1), slot(&c, 2));
        let now = t + 100.0;
        state(&mut c, 1, vec![pose(a, 0.0, 0.0)], now);
        state(&mut c, 2, vec![pose(b, 3.0, 0.0)], now);
        (c.cars[0].ghost, c.cars[1].ghost) = (false, false);
        let at = [1.5, 0.0, 11000.0];
        let hit = |j: f32, from: u8, to: u8, point: [f32; 3]| Up::Hit { from, to, impulse: [j, 0.0, 0.0], point, when: [1, 2, 3, 4, 5, 6] };
        v[1].hits();
        c.data(1, hit(9000.0, a, b, at), now);
        c.data(1, hit(2000.0, a, b, at), now + 10.0);
        c.data(1, hit(1000.0, a, b, at), now + 10.0);
        let mut got = vec![];
        while let Ok(m) = v[1].rx.try_recv() {
            if let Message::Binary(m) = m && m[0] == wire::DOWN_HIT {
                got.push((f32::from_le_bytes(m[3..7].try_into().unwrap()), m[27..].to_vec()));
            }
        }
        let when = vec![1, 2, 3, 4, 5, 6];
        assert_eq!(got, [(9000.0, when.clone()), (2000.0, when.clone()), (1000.0, when)], "every contact of a crash, however close together");
        // All of them together no more than a car can give in a second.
        for k in 0..100 {
            c.data(1, hit(9000.0, a, b, at), now + 20.0 + f64::from(k));
        }
        let most = entry::mass(c.grid[b as usize].car) * MAX_HIT;
        let mut sum = 12_000.0;
        while let Ok(m) = v[1].rx.try_recv() {
            if let Message::Binary(m) = m && m[0] == wire::DOWN_HIT {
                sum += f32::from_le_bytes(m[3..7].try_into().unwrap());
            }
        }
        assert!((most * 1.5..most * 1.65).contains(&sum), "{sum} of {most}");
        let now = now + 3000.0;
        state(&mut c, 1, vec![pose(a, 0.0, 0.0)], now);
        state(&mut c, 2, vec![pose(b, 3.0, 0.0)], now);
        c.data(1, hit(9.0e6, a, b, at), now + 200.0);
        c.data(1, hit(9000.0, a, b, [900.0, 0.0, 11000.0]), now + 300.0);
        c.data(1, hit(9000.0, b, a, at), now + 400.0);
        assert_eq!(v[1].hits() + v[0].hits(), 0, "too hard, too far away, someone else's car");
        // Far apart by now.
        for k in 1..40 {
            state(&mut c, 2, vec![pose(b, 3.0 + 2.0 * k as f32, 0.0)], now + 400.0 + 33.0 * f64::from(k));
        }
        c.data(1, hit(9000.0, a, b, at), now + 2000.0);
        assert_eq!(v[1].hits(), 0);
        // A little too hard is cut to the limit, not dropped; far too hard is nonsense.
        let far = now + 6000.0;
        state(&mut c, 1, vec![pose(a, 0.0, 0.0)], far);
        state(&mut c, 2, vec![pose(b, 3.0, 0.0)], far);
        c.data(1, hit(-most * 2.1, a, b, at), far);
        assert_eq!(v[1].hits(), 0);
        c.data(1, hit(-most * 1.9, a, b, at), far);
        let Ok(Message::Binary(m)) = v[1].rx.try_recv() else { panic!() };
        assert!((f32::from_le_bytes(m[3..7].try_into().unwrap()) / -most - 1.0).abs() < 1e-4);
        // Nobody is at the wheel of it.
        state(&mut c, 1, vec![pose(a, 0.0, 0.0)], now + 8000.0);
        state(&mut c, 2, vec![pose(b, 3.0, 0.0)], now + 8000.0);
        c.cars[b as usize].ghost = true;
        c.data(1, hit(9000.0, a, b, at), now + 8010.0);
        assert_eq!(v[1].hits(), 0, "an empty car can't be hit");
        c.cars[b as usize].ghost = false;
        c.data(1, hit(9000.0, a, b, at), now + 8020.0);
        assert_eq!(v[1].hits(), 1);
        c.settings.contact = "ghost";
        state(&mut c, 2, vec![pose(b, 3.0, 0.0)], now + 9000.0);
        c.data(1, hit(9000.0, a, b, at), now + 9100.0);
        assert_eq!(v[1].hits(), 0, "ghosts don't touch");
    }

    #[test]
    fn a_race_from_lights_to_points_and_again() {
        let (mut c, _v, t) = racing(2, r#"{"fill":3,"laps":1}"#);
        let n = c.grid.len();
        let mut now = t;
        while c.phase == Phase::Race && now < t + 200_000.0 {
            now += 100.0;
            let race = (now - t) / 1000.0;
            for s in 0..n as u8 {
                let id = c.grid[s as usize].id;
                let who = if id >= BOT_ID { c.pilot } else { id };
                let d = (70.0 - f64::from(s)) * race - 8.0 * f64::from(s + 1);
                state(&mut c, who, vec![pose(s, (d * 0.2) as f32 % 4000.0, (d * 0.98) as f32 % 4000.0)], now);
                let len = track_length();
                let (lap, m) = if d < 0.0 { (0, d + len) } else { ((d / len) as u8, d % len) };
                let r = Report { slot: s, lap, s: m, tyre: 0, pit: false, out: false, stops: None, penalty: 0.0, t: race, lap_time: Some(race).filter(|_| lap > 0) };
                let round = c.round;
                c.data(who, Up::Progress { round, reports: vec![r] }, now);
            }
            for m in &mut c.members {
                m.heard = now;
            }
            c.step(now, 1e9);
        }
        assert_eq!(c.phase, Phase::Results);
        assert_eq!(c.results.iter().map(|s| s.slot).collect::<Vec<_>>(), [0, 1, 2]);
        assert!(c.results.iter().all(|s| s.state == State::Finished));
        let winner = c.results[0].id;
        assert_eq!(c.points[&winner], 26);
        // Again: the winner starts last.
        c.say(2, Say::Again { straight: true }, now);
        assert_eq!(c.phase, Phase::Results, "not the host");
        c.say(1, Say::Again { straight: true }, now);
        assert_eq!((c.phase, c.grid.last().unwrap().id), (Phase::Grid, winner));
    }

    #[test]
    fn talking_too_much() {
        let (mut c, _v) = room(1, "{}");
        let taken = (0..1000).filter(|_| c.allow(1, 20, 0.0) == Ok(true)).count();
        assert_eq!(taken, BURST as usize);
        assert_eq!(c.allow(1, 20, 1000.0), Ok(true), "a second later it goes on");
        assert!((0..5000).any(|_| c.allow(1, 20, 1000.0).is_err()));
    }

    #[test]
    fn a_dead_connection_is_noticed() {
        let (mut c, _v) = room(2, "{}");
        c.members[0].heard = 20_000.0;
        c.step(20_000.0, 1e9);
        assert_eq!(c.members.len(), 1);
    }

    #[test]
    fn a_public_lobby_starts_by_itself() {
        let (mut c, _v) = room(3, "{}");
        c.public = true;
        c.say(2, Say::Ready { on: true }, 0.0);
        run(&mut c, 0.0, 44_000.0);
        assert_eq!(c.phase, Phase::Lobby);
        run(&mut c, 44_000.0, 45_100.0);
        assert_eq!(c.phase, Phase::Grid);
    }

    #[test]
    fn empty_rooms_wait_only_when_private() {
        let (mut c, _v) = room(1, "{}");
        c.say(1, Say::Bye, 10.0);
        assert!(c.step(20.0, 1000.0));
        assert!(!c.step(1100.0, 1000.0));
        c.public = true;
        assert!(!c.step(21.0, 1000.0));
    }

    #[test]
    fn any_message_at_any_time_is_survived() {
        let mut rng = rand::rngs::StdRng::seed_from_u64(3);
        let (mut c, mut v) = room(4, r#"{"laps":1}"#);
        let mut now = 0.0;
        let says = [
            r#"{"t":"ready","on":true}"#, r#"{"t":"start"}"#, r#"{"t":"loaded"}"#, r#"{"t":"again"}"#, r#"{"t":"again","straight":true}"#, r#"{"t":"kick","id":3}"#,
            r#"{"t":"edit","p":{"number":1e99,"paint":-1,"car":"💥"}}"#, r#"{"t":"edit","p":{"number":50},"id":1000003}"#, r#"{"t":"set","p":{"laps":1e300,"fill":-3}}"#,
            r#"{"t":"set","p":{"fill":4,"vehicles":"bikes"}}"#, r#"{"t":"chat","text":"\u0000\u202e"}"#, r#"{"t":"bye"}"#,
        ];
        for k in 0..60_000u64 {
            now += rng.gen_range(0.0..60.0);
            let id = c.members.get(rng.gen_range(0..MAX_RACERS)).map_or(99, |m| m.racer.id);
            if rng.gen_bool(0.02) {
                c.say(id, serde_json::from_str(says[rng.gen_range(0..says.len())]).unwrap(), now);
            } else {
                let mut b: Vec<u8> = (0..rng.gen_range(1..80)).map(|_| rng.r#gen()).collect();
                b[0] = rng.gen_range(1..6);
                if b[0] == 1 && b.len() > 34 {
                    b.truncate(34);
                    (b[1], b[8], b[9]) = (c.round, 1, rng.gen_range(0..10));
                } else if b[0] == 2 && b.len() > 20 {
                    b.truncate(20);
                    (b[1], b[2], b[3], b[7]) = (c.round, 1, rng.gen_range(0..10), b[7] & 0xfc);
                }
                if let Some(m) = wire::read(&b) {
                    c.data(id, m, now);
                }
            }
            c.step(now, 1000.0);
            if rng.gen_bool(0.01) {
                if let Some(n) = join_as(&mut c, rng.gen_range(1..=6), None, 10 + k, now) {
                    v.push(n);
                }
            }
            for x in &mut v {
                x.room();
                x.frame.take();
            }
            assert!(c.members.len() <= MAX_RACERS && c.grid.len() <= MAX_RACERS);
        }
        assert!(c.round > 0);
    }
}
