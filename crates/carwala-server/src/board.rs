//! The order of a circuit race, worked out from what the clients report about
//! their own cars. The same rules as src/race/link/board.ts, plus the checks:
//! laps are counted here, from metres that must grow at a possible speed and
//! must have been driven by the car we were shown.

use crate::entry::{POINTS, TYRES};
use crate::wire::Report;
use serde::Serialize;
use std::collections::HashMap;

/// Metres between the times kept for the gaps; how far behind the line the grid may reach.
const STEP: f64 = 40.0;
const BEHIND: f64 = 300.0;
/// Seconds the others have after the winner, and the fine for a missed compulsory stop.
pub const FINISH_WAIT: f64 = 60.0;
pub const NO_STOP: f64 = 30.0;
/// No vehicle does more than this on the straight, nor averages more over a lap (m/s).
const TOP_SPEED: f64 = 118.0;
const TOP_AVERAGE: f64 = 92.0;
/// A report may be this old (s) without its sender's clock being corrected.
const MAX_DELAY: f64 = 0.5;
/// Most penalty seconds a client may report, in all and in one go.
const MAX_PENALTY: f64 = 240.0;
const MAX_PENALTY_STEP: f64 = 60.0;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Racing,
    Finished,
    Out,
}

/// One line of the standings, as the game's `Standing`.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Standing {
    pub id: u64,
    pub lap: u32,
    pub s: f64,
    pub gap: f64,
    pub last: f64,
    pub best: f64,
    pub tyre: &'static str,
    pub tyre_age: u32,
    pub stops: u8,
    pub in_pit: bool,
    pub penalty: f64,
    pub state: State,
    pub time: f64,
    #[serde(skip)]
    pub slot: u8,
}

struct Row {
    st: Standing,
    dist: f64,
    t: f64,
    crossed: f64,
    passed: Vec<f32>,
    used: u8,
    stop_lap: u32,
    was_in: bool,
    /// The least its reports have been behind of late (s), and when the last one came.
    late: f64,
    heard: f64,
}

pub struct Board {
    /// By slot (grid place).
    rows: Vec<Row>,
    length: f64,
    laps: u32,
    must_stop: bool,
    pub won: f64,
    /// Reports that were not believed, for the log and the tests.
    pub refused: u32,
}

#[derive(PartialEq, Debug)]
pub enum Over {
    No,
    Done,
    /// No person is still driving: bots are placed by their pace.
    Estimate,
    Late,
}

impl Board {
    /// `grid`: id and start tyre in grid order.
    pub fn new(grid: &[(u64, &'static str)], length: f64, laps: u32, must_stop: bool) -> Board {
        let rows = grid
            .iter()
            .enumerate()
            .map(|(i, (id, tyre))| Row {
                st: Standing {
                    id: *id, lap: 0, s: 0.0, gap: 0.0, last: 0.0, best: 0.0, tyre, tyre_age: 0, stops: 0, in_pit: false, penalty: 0.0,
                    state: State::Racing, time: 0.0, slot: i as u8,
                },
                dist: -8.0 * (i as f64 + 1.0), t: 0.0, crossed: 0.0, passed: Vec::new(), used: 1 << TYRES.iter().position(|t| t == tyre).unwrap_or(0),
                stop_lap: 0, was_in: false, late: f64::INFINITY, heard: 0.0,
            })
            .collect();
        Board { rows, length, laps, must_stop, won: f64::INFINITY, refused: 0 }
    }

    pub fn standing(&self, slot: u8) -> Option<&Standing> {
        self.rows.get(slot as usize).map(|r| &r.st)
    }

    /// `now`: race time here; `driven`: metres the car has covered in the states we were sent.
    pub fn report(&mut self, p: &Report, now: f64, driven: f64) -> bool {
        let (len, won) = (self.length, self.won);
        let Some(r) = self.rows.get_mut(p.slot as usize) else { return false };
        // When it says it happened, within what the network can explain, and never going back.
        // Someone whose every report is old has a slow clock (or wants one): only the network's share is forgiven.
        r.late = (now - p.t).min(r.late + 0.1 * (now - r.heard).max(0.0));
        r.heard = now;
        let t = (p.t + (r.late - MAX_DELAY).max(0.0)).clamp(now - 3.0, now + 0.05).max(r.t);
        if p.penalty > r.st.penalty {
            r.st.penalty = p.penalty.min(r.st.penalty + MAX_PENALTY_STEP).min(MAX_PENALTY);
        }
        if r.st.state != State::Racing {
            if r.st.state == State::Finished {
                r.st.time = r.crossed + fine(r, self.must_stop);
            }
            return true;
        }
        if p.out {
            r.st.state = State::Out;
            return true;
        }
        let dt = t - r.t;
        if p.s > len + 60.0 {
            self.refused += 1;
            return false;
        }
        // Which lap these metres belong to: the reading closest to where it should be by now.
        let guess = r.dist + (dt * 40.0).min(len * 0.35);
        let d = ((guess - p.s) / len).round() * len + p.s;
        if d - r.dist > TOP_SPEED * dt + 80.0 || d > driven * 1.35 + 350.0 {
            self.refused += 1;
            return false;
        }
        pass(r, d, t);
        r.dist = d;
        r.t = t;
        r.st.s = p.s;
        let tyre = TYRES[p.tyre as usize];
        if tyre != r.st.tyre {
            r.st.tyre = tyre;
            r.stop_lap = r.st.lap;
            r.used |= 1 << p.tyre;
        }
        r.st.in_pit = p.pit;
        let stops = p.stops.unwrap_or(r.st.stops.saturating_add(u8::from(r.was_in && !p.pit)));
        if stops > r.st.stops {
            r.st.stops = stops;
            r.stop_lap = r.st.lap;
        }
        r.was_in = p.pit;
        if d >= f64::from(r.st.lap + 1) * len {
            // The driver's own stopwatch is finer than the reports are frequent: believed when it fits.
            let took = t - r.crossed;
            let own = p.lap_time.filter(|l| (took - l).abs() < 0.35);
            if took < len / TOP_AVERAGE {
                // No vehicle laps this fast: the lap doesn't count.
                r.dist -= len;
                self.refused += 1;
                return false;
            }
            r.crossed = own.map_or(t, |l| r.crossed + l);
            r.st.last = own.unwrap_or(took);
            // No time with the lap: it was deleted (track limits).
            if p.lap_time.is_some() && (r.st.best == 0.0 || r.st.last < r.st.best) {
                r.st.best = r.st.last;
            }
            r.st.lap += 1;
            if r.st.lap >= self.laps && r.crossed < won {
                self.won = r.crossed;
            }
        }
        r.st.tyre_age = r.st.lap.saturating_sub(r.stop_lap);
        self.flag();
        true
    }

    /// The flag is out from the winner's crossing on: everyone's race ends the next time they cross the line (or just did).
    fn flag(&mut self) {
        if self.won.is_infinite() {
            return;
        }
        for r in &mut self.rows {
            if r.st.state == State::Racing && r.st.lap > 0 && r.crossed >= self.won {
                let at = r.crossed;
                finish(r, at, self.length, self.must_stop);
            }
        }
    }

    pub fn retire(&mut self, slot: u8) {
        if let Some(r) = self.rows.get_mut(slot as usize).filter(|r| r.st.state == State::Racing) {
            r.st.state = State::Out;
        }
    }

    /// Everyone in order, with the gaps.
    pub fn sorted(&self) -> Vec<Standing> {
        let mut v: Vec<&Row> = self.rows.iter().collect();
        v.sort_by(|a, b| {
            let rank = |r: &Row| r.st.state == State::Out;
            rank(a).cmp(&rank(b)).then_with(|| match (a.st.state, b.st.state) {
                (State::Finished, State::Finished) => b.st.lap.cmp(&a.st.lap).then(a.st.time.total_cmp(&b.st.time)),
                _ => b.dist.total_cmp(&a.dist),
            })
        });
        let Some(first) = v.first().copied() else { return vec![] };
        v.into_iter()
            .map(|r| {
                let behind = first.dist - r.dist;
                let gap = if r.st.id == first.st.id {
                    0.0
                } else if behind >= self.length {
                    -(behind / self.length).floor()
                } else if r.st.state == State::Finished && first.st.state == State::Finished {
                    (r.st.time - first.st.time).max(0.0)
                } else {
                    (r.t - time_at(first, r.dist)).max(0.0)
                };
                Standing { gap, ..r.st.clone() }
            })
            .collect()
    }

    /// Whether the race is over at `t`. `person`: whether a slot belongs to a person who is still here.
    pub fn over(&self, t: f64, person: impl Fn(u8) -> bool) -> Over {
        let (mut going, mut driving, mut home) = (false, false, false);
        for r in &self.rows {
            going |= r.st.state == State::Racing;
            if person(r.st.slot) {
                driving |= r.st.state == State::Racing;
                home |= r.st.state == State::Finished && t > r.crossed + 3.0;
            }
        }
        if !going {
            Over::Done
        } else if t > self.won + FINISH_WAIT {
            Over::Late
        } else if !driving && home {
            Over::Estimate
        } else {
            Over::No
        }
    }

    /// The final order: those still going are out, or (`estimate`) placed where their pace would have put them.
    pub fn close(&mut self, estimate: bool, t: f64) -> Vec<Standing> {
        let (len, laps) = (self.length, self.laps);
        let eta = |r: &Row, lap: u32| t + (f64::from(lap) * len - r.dist).max(0.0) / (r.dist / r.t.max(1.0)).max(5.0);
        let going = |r: &Row| r.st.state == State::Racing;
        let mut won = self.won;
        if won.is_infinite() {
            won = self.rows.iter().filter(|r| going(r)).map(|r| eta(r, laps)).fold(won, f64::min);
        }
        for r in self.rows.iter_mut().filter(|r| going(r)) {
            if !estimate {
                r.st.state = State::Out;
                continue;
            }
            let mut lap = r.st.lap + 1;
            while lap < laps && eta(r, lap) < won {
                lap += 1;
            }
            let at = eta(r, lap);
            r.st.lap = lap;
            finish(r, at, len, self.must_stop);
        }
        self.sorted()
    }
}

fn fine(r: &Row, must_stop: bool) -> f64 {
    let (dry, wet) = (r.used & 7, r.used & 24);
    let ok = !must_stop || (r.st.stops > 0 && (wet != 0 || dry.count_ones() > 1));
    r.st.penalty + if ok { 0.0 } else { NO_STOP }
}

fn finish(r: &mut Row, at: f64, length: f64, must_stop: bool) {
    r.crossed = at;
    r.st.state = State::Finished;
    r.st.time = at + fine(r, must_stop);
    r.dist = f64::from(r.st.lap) * length;
}

/// Notes when `r` went past each mark on its way to `d`.
fn pass(r: &mut Row, d: f64, t: f64) {
    let span = d - r.dist;
    while r.passed.len() as f64 <= (d + BEHIND) / STEP {
        let at = r.passed.len() as f64 * STEP - BEHIND;
        let f = if span > 0.0 { ((at - r.dist) / span).clamp(0.0, 1.0) } else { 1.0 };
        r.passed.push((r.t + (t - r.t) * f) as f32);
    }
}

fn time_at(r: &Row, d: f64) -> f64 {
    let k = (d + BEHIND) / STEP;
    if k < 0.0 {
        return 0.0;
    }
    let i = k as usize;
    if let (Some(a), Some(b)) = (r.passed.get(i), r.passed.get(i + 1)) {
        return f64::from(*a) + f64::from(b - a) * k.fract();
    }
    let Some(last) = r.passed.last().map(|v| f64::from(*v)) else { return r.t };
    let from = (r.passed.len() - 1) as f64 * STEP - BEHIND;
    if r.dist <= from { r.t } else { last + (r.t - last) * ((d - from) / (r.dist - from)).clamp(0.0, 1.0) }
}

/// Points for the final order: places, and one for the fastest lap of those who finished.
pub fn award(results: &[Standing], points: &mut HashMap<u64, u32>) {
    for (i, s) in results.iter().enumerate() {
        let p = if s.state == State::Finished { POINTS.get(i).copied().unwrap_or(0) } else { 0 };
        *points.entry(s.id).or_default() += p;
    }
    let fast = results.iter().filter(|s| s.state == State::Finished && s.best > 0.0).min_by(|a, b| a.best.total_cmp(&b.best));
    if let Some(s) = fast {
        *points.entry(s.id).or_default() += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LEN: f64 = 5127.0;

    fn rep(slot: u8, d: f64, t: f64) -> Report {
        let (lap, s) = if d < 0.0 { (0, d + LEN) } else { ((d / LEN) as u8, d % LEN) };
        Report { slot, lap, s, tyre: 0, pit: false, out: false, stops: None, penalty: 0.0, t, lap_time: None }
    }

    fn board(n: u64, laps: u32, must_stop: bool) -> Board {
        Board::new(&(1..=n).map(|i| (i, "soft")).collect::<Vec<_>>(), LEN, laps, must_stop)
    }

    /// Drives everyone at a steady speed until `t`, reporting ten times a second.
    fn drive(b: &mut Board, v: &[f64], from: f64, t: f64) {
        let mut k = (from * 10.0) as u32;
        while f64::from(k) / 10.0 <= t {
            let now = f64::from(k) / 10.0;
            for (i, v) in v.iter().enumerate() {
                let d = v * now - 8.0 * (i as f64 + 1.0);
                let mut r = rep(i as u8, d, now);
                // (The first lap starts at the grid, not at the line.)
                let run = if d < 1.5 * LEN { 8.0 * (i as f64 + 1.0) } else { 0.0 };
                r.lap_time = Some((LEN + run) / v).filter(|_| d % LEN < v * 0.11 && d > 0.0);
                b.report(&r, now, v * now);
            }
            k += 1;
        }
    }

    #[test]
    fn a_clock_that_is_always_slow_wins_nothing() {
        // The same drive by an honest car (60 ms late) and one that dates everything three seconds back.
        let time = |late: f64| {
            let mut b = board(1, 1, false);
            for k in 1..900 {
                let now = f64::from(k) / 10.0;
                b.report(&rep(0, 60.0 * (now - 0.06), now - late), now, 60.0 * now);
            }
            b.sorted()[0].time
        };
        assert!(time(0.06) > 80.0);
        assert!(time(0.06) - time(3.0) < MAX_DELAY + 0.1, "{} {}", time(0.06), time(3.0));
    }

    #[test]
    fn order_gaps_and_finish() {
        let mut b = board(3, 2, false);
        drive(&mut b, &[60.0, 62.0, 20.0], 0.0, 100.0);
        let s = b.sorted();
        assert_eq!(s.iter().map(|s| s.id).collect::<Vec<_>>(), [2, 1, 3]);
        // 6200 - 16 against 6000 - 8: 192 m at 62 m/s... the leader was there 3.1 s ago.
        assert!((s[1].gap - 192.0 / 62.0).abs() < 0.05, "{}", s[1].gap);
        assert!(s[2].gap > 0.0, "not lapped yet: seconds");
        drive(&mut b, &[60.0, 62.0, 20.0], 100.1, 175.0);
        assert_eq!(b.over(175.0, |_| true), Over::No);
        let s = b.sorted();
        assert_eq!((s[0].state, s[1].state, s[2].state), (State::Finished, State::Finished, State::Racing));
        assert!((s[0].time - (2.0 * LEN + 16.0) / 62.0).abs() < 0.2, "{}", s[0].time);
        assert_eq!(s[2].lap, 0);
        // The slow one only has to finish the lap it is on.
        assert_eq!(b.over(200.0, |_| true), Over::No);
        assert_eq!(b.over(227.0, |_| true), Over::Late);
        drive(&mut b, &[60.0, 62.0, 20.0], 175.1, 259.0);
        assert_eq!((b.over(259.0, |_| true), b.sorted()[2].lap), (Over::Done, 1));
    }

    #[test]
    fn laps_down_are_whole_numbers() {
        let mut b = board(2, 3, false);
        drive(&mut b, &[70.0, 20.0], 0.0, 110.0);
        assert_eq!(b.sorted()[1].gap, -1.0);
    }

    #[test]
    fn crossing_before_the_news_of_the_winner_still_ends_the_race() {
        let mut b = board(2, 1, false);
        for k in 0..870 {
            let t = f64::from(k) / 10.0;
            b.report(&rep(0, 60.0 * t - 8.0, t), t, 60.0 * t);
            // Car 2 is a lap longer in reports: always told first, crosses 0.05 s after car 1.
            b.report(&rep(1, 60.0 * t - 11.0, t), t, 60.0 * t);
        }
        let s = b.sorted();
        assert!(s.iter().all(|s| s.state == State::Finished && s.lap == 1));
        assert_eq!(s[0].id, 1);
        assert_eq!(b.over(100.0, |_| true), Over::Done);
    }

    #[test]
    fn impossible_metres_are_refused() {
        let mut b = board(1, 3, false);
        drive(&mut b, &[60.0], 0.0, 10.0);
        // A jump down the track, and a whole lap at once.
        assert!(!b.report(&rep(0, 2000.0, 10.1), 10.1, 700.0));
        assert!(!b.report(&rep(0, LEN + 1500.0, 10.2), 10.2, 700.0));
        // Metres the car we were shown never drove.
        for k in 0..600 {
            let t = 10.2 + f64::from(k) / 10.0;
            b.report(&rep(0, 60.0 * t, t), t, 610.0);
        }
        assert_eq!(b.standing(0).unwrap().lap, 0);
        assert!(b.sorted()[0].s < 1300.0);
        assert!(b.refused > 100);
    }

    #[test]
    fn a_lap_no_car_can_do_does_not_count() {
        let mut b = board(1, 3, false);
        drive(&mut b, &[110.0], 0.0, 50.0);
        assert_eq!(b.standing(0).unwrap().lap, 0);
    }

    #[test]
    fn backwards_over_the_line_and_again_is_one_lap() {
        let mut b = board(1, 5, false);
        drive(&mut b, &[60.0], 0.0, 86.0);
        assert_eq!(b.standing(0).unwrap().lap, 1);
        for (k, d) in [LEN + 5.0, LEN - 20.0, LEN - 60.0, LEN - 20.0, LEN + 30.0].into_iter().enumerate() {
            let t = 87.0 + k as f64;
            assert!(b.report(&rep(0, d, t), t, 6000.0));
        }
        assert_eq!(b.standing(0).unwrap().lap, 1);
    }

    #[test]
    fn twenty_seconds_without_reports_are_bridged() {
        let mut b = board(1, 3, false);
        drive(&mut b, &[70.0], 0.0, 65.0);
        // Back 20 s later on the next lap, 70 m/s all the way.
        let t = 85.0;
        assert!(b.report(&rep(0, 70.0 * t - 8.0, t), t, 70.0 * t));
        assert_eq!(b.standing(0).unwrap().lap, 1);
    }

    #[test]
    fn a_missed_stop_costs_thirty_seconds() {
        let mut b = board(2, 1, true);
        for k in 0..900 {
            let t = f64::from(k) / 10.0;
            let mut a = rep(0, 60.0 * t - 8.0, t);
            if t > 40.0 {
                a.stops = Some(1);
                a.tyre = 1;
            }
            b.report(&a, t, 60.0 * t);
            b.report(&rep(1, 62.0 * t - 16.0, t), t, 62.0 * t);
        }
        let s = b.sorted();
        assert_eq!(s[0].id, 1, "first over the line, but fined");
        assert_eq!((s[0].stops, s[0].tyre), (1, "medium"));
        assert!((s[1].time - ((LEN + 16.0) / 62.0 + 30.0)).abs() < 0.2);
    }

    #[test]
    fn penalties_only_grow_and_are_bounded() {
        let mut b = board(1, 1, false);
        let say = |b: &mut Board, p: f64| {
            let mut r = rep(0, 0.0, 1.0);
            r.penalty = p;
            b.report(&r, 1.0, 0.0);
            b.standing(0).unwrap().penalty
        };
        assert_eq!(say(&mut b, 5.0), 5.0);
        assert_eq!(say(&mut b, 0.0), 5.0);
        assert_eq!(say(&mut b, 5000.0), 65.0);
        for _ in 0..10 {
            say(&mut b, 5000.0);
        }
        assert_eq!(say(&mut b, 5000.0), MAX_PENALTY);
    }

    #[test]
    fn bots_are_placed_by_pace_when_the_people_are_home() {
        let mut b = board(3, 1, false);
        drive(&mut b, &[70.0, 60.0, 50.0], 0.0, 77.0);
        assert_eq!(b.over(77.0, |s| s == 0), Over::Estimate);
        let s = b.close(true, 77.0);
        assert_eq!(s.iter().map(|s| s.id).collect::<Vec<_>>(), [1, 2, 3]);
        assert!(s.iter().all(|s| s.state == State::Finished));
        assert!((s[1].time - LEN / 60.0).abs() < 1.0 && (s[2].time - LEN / 50.0).abs() < 2.0);
        let mut pts = HashMap::new();
        award(&s, &mut pts);
        assert_eq!((pts[&1], pts[&2], pts[&3]), (26, 18, 15));
    }

    #[test]
    fn the_rest_are_out_after_a_minute() {
        let mut b = board(2, 1, false);
        drive(&mut b, &[70.0, 20.0], 0.0, 140.0);
        assert_eq!(b.over(140.0, |_| true), Over::Late);
        let s = b.close(false, 140.0);
        assert_eq!((s[1].id, s[1].state), (2, State::Out));
        let mut pts = HashMap::new();
        award(&s, &mut pts);
        assert_eq!((pts[&1], pts[&2]), (26, 0));
    }
}
