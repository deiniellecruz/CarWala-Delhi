//! Circuit racing on top of the vehicle: tyres that warm, wear and float on water, wings and
//! slipstream, fuel, damage, the pit limiter and crashes.
//!
//! All of it hangs off `Vehicle::race`, which is `None` in the city: there nothing here runs and the car
//! drives bit for bit as it does without this file. In a race the vehicle is driven with its own copy of the
//! parameters (`Race::params`: the garage's, plus the circuit's set-up), so nothing has to be put back after.
//!
//! The tyre model (`grip`, `tyre_step`...) is the same as `src/race/tyreModel.ts`, constant for constant;
//! `scripts/race-physics-check.ts` compares the two.

use crate::params::PARAMS;
use crate::ride::{self, Ride};
use crate::tire::{Surface, TireSpec, SURFACE_COUNT};
use crate::vehicle::{mass_properties, wheel_colliders, CarParams, DriverInput, Vehicle, FL, RL};
use rapier3d::prelude::*;

/// The numbers of a race the browser reads after every step. Must match `RACE` in src/sim/SimBridge.ts.
pub mod ridx {
    pub const LEN: usize = 64;
    /// Per wheel: wear, surface °C, core °C, (free), grip, sliding work.
    pub const STRIDE: usize = 6;
    pub const FUEL: usize = 24;
    pub const DRAG: usize = 25;
    pub const DOWNFORCE: usize = 26;
    pub const LIMITER: usize = 27;
    pub const SHAKE: usize = 28;
    pub const AQUA: usize = 29;
    pub const SCRAPE: usize = 30;
    pub const SCRAPE_AT: usize = 31;
    pub const HIT: usize = 34;
    pub const HIT_AT: usize = 35;
    pub const HIT_DIR: usize = 38;
    pub const HIT_BY: usize = 41;
    pub const DAZED: usize = 50;
    pub const HITS: usize = 51;
    pub const SPRAY: usize = 52;
    pub const WEIGHT: usize = 56;
    /// Cornering the tyres can hold right now, g, and the front tyres' best slip angle, rad.
    pub const HOLD: usize = 57;
    pub const PEAK: usize = 58;
}

/// Who may touch whom. City colliders are in every group.
const G_CAR: Group = Group::GROUP_2;
const G_GHOST: Group = Group::GROUP_3;
/// An open-wheeler's outline for walls only: other cars meet its tub, wings and wheels instead.
const G_SHELL: Group = Group::GROUP_4;
/// Whatever moves: an open-wheeler's tub, wings and wheels look for nothing else (four cylinders against every
/// triangle of a road cost more than all the rest of the physics).
const G_MOVES: Group = Group::GROUP_5;

/// Walls: a race car's wheels don't look for a road on them (the body meets them), which saves half the rays' work.
const G_ROAD: Group = Group::GROUP_6;

/// Groups of a static mesh: whether there is anything in it to drive on.
pub(crate) fn mesh_groups(v: &[Vector], idx: &[[u32; 3]]) -> InteractionGroups {
    let (mut flat, mut all) = (0.0, 0.0);
    for t in idx {
        let Some([a, b, c]) = (|| Some([*v.get(t[0] as usize)?, *v.get(t[1] as usize)?, *v.get(t[2] as usize)?]))() else { continue };
        let n = (b - a).cross(c - a);
        all += n.length();
        flat += n.y.abs();
    }
    let g = still();
    if flat > all * 0.25 { g } else { InteractionGroups::new(g.memberships & !G_ROAD, g.filter, InteractionTestMode::And) }
}

/// Groups of everything that stands still.
pub(crate) fn still() -> InteractionGroups {
    InteractionGroups::new(Group::ALL & !G_MOVES, Group::ALL, InteractionTestMode::And)
}

const G: f32 = 9.81;

// ---- Tyres in numbers (see src/race/tyreModel.ts for where they come from) ----

#[derive(Clone, Copy)]
pub struct RaceTyre {
    mu: f32,
    lo: f32,
    hi: f32,
    heat: f32,
    /// Laps to the cliff at the real rate.
    life: f32,
    start: f32,
    /// mm of water cleared at 300 km/h.
    clears: f32,
    wet: [f32; 9],
}

const WATER_AT: [f32; 9] = [0.0, 0.1, 0.2, 0.3, 0.6, 1.0, 1.5, 2.5, 4.0];
const SLICK: [f32; 9] = [1.0, 0.9, 0.79, 0.7, 0.58, 0.51, 0.46, 0.4, 0.35];
/// Soft, medium, hard, inter, wet.
pub const TYRES: [RaceTyre; 5] = [
    RaceTyre { mu: 1.035, lo: 82.0, hi: 112.0, heat: 1.12, life: 13.0, start: 75.0, clears: 0.1, wet: SLICK },
    RaceTyre { mu: 1.0, lo: 88.0, hi: 120.0, heat: 1.04, life: 20.4, start: 75.0, clears: 0.1, wet: SLICK },
    RaceTyre { mu: 0.955, lo: 90.0, hi: 130.0, heat: 0.98, life: 31.6, start: 75.0, clears: 0.1, wet: SLICK },
    RaceTyre { mu: 1.0, lo: 45.0, hi: 82.0, heat: 1.05, life: 24.0, start: 55.0, clears: 1.1, wet: [0.93, 0.87, 0.835, 0.81, 0.785, 0.765, 0.73, 0.63, 0.52] },
    RaceTyre { mu: 1.0, lo: 35.0, hi: 72.0, heat: 1.05, life: 30.0, start: 40.0, clears: 2.9, wet: [0.87, 0.82, 0.79, 0.775, 0.755, 0.745, 0.735, 0.71, 0.67] },
];
const CLIFF: f32 = 0.7;
const LAP: f32 = 5125.0;
/// Average sliding work per m/s of speed in a racing lap.
const WORK: f32 = 0.05;

fn clamp01(v: f32) -> f32 {
    v.clamp(0.0, 1.0)
}

fn tyre_temp(surface: f32, core: f32) -> f32 {
    0.4 * surface + 0.6 * core
}

fn temp_grip(t: &RaceTyre, temp: f32) -> f32 {
    if temp < t.lo {
        1.0 - 0.2 * ((t.lo - temp) / 60.0).min(1.25)
    } else if temp > t.hi {
        1.0 - 0.16 * ((temp - t.hi) / 50.0).min(1.5)
    } else {
        1.0
    }
}

fn wear_grip(wear: f32) -> f32 {
    if wear <= CLIFF {
        1.0 - 0.05 * wear / CLIFF
    } else {
        let x = ((wear - CLIFF) / (1.0 - CLIFF)).min(1.0);
        0.95 - 0.32 * x * x.sqrt()
    }
}

/// 0 on the road .. 1 riding on the water.
pub fn aquaplaning(kind: usize, wear: f32, water: f32, v: f32) -> f32 {
    if water <= 0.0 || v <= 8.0 {
        return 0.0;
    }
    let clears = TYRES[kind].clears * (1.0 - 0.7 * wear) * 83.3 / v;
    clamp01((water - clears) / 1.6) * clamp01((v - 8.0) / 30.0)
}

/// Grip as a share of a new, warm medium's in the dry.
pub fn grip(kind: usize, wear: f32, temp: f32, water: f32, v: f32) -> f32 {
    let t = &TYRES[kind];
    let mut i = 1;
    while i < WATER_AT.len() - 1 && water > WATER_AT[i] {
        i += 1;
    }
    let k = clamp01((water - WATER_AT[i - 1]) / (WATER_AT[i] - WATER_AT[i - 1]));
    let wet = t.wet[i - 1] + (t.wet[i] - t.wet[i - 1]) * k;
    t.mu * wet * temp_grip(t, temp) * wear_grip(wear) * (1.0 - 0.8 * aquaplaning(kind, wear, water, v))
}

fn dry_wear(kind: usize, water: f32) -> f32 {
    match kind {
        3 => 1.0 + 5.0 * clamp01(1.0 - water / 0.17),
        4 => 1.0 + 6.0 * clamp01(1.0 - water / 0.4),
        _ => 1.0,
    }
}

pub fn wear_per_metre(kind: usize, scale: f32, water: f32, push: f32) -> f32 {
    scale * CLIFF * (0.35 + 0.65 * push) * dry_wear(kind, water) / (TYRES[kind].life * LAP)
}

/// What a tyre goes through in a step (see `TyreUse` in tyreModel.ts).
pub struct TyreUse {
    pub v: f32,
    pub pace: f32,
    pub work: f32,
    pub load: f32,
    pub water: f32,
    pub track: f32,
    pub air: f32,
    pub wear_scale: f32,
}

/// Warms, cools and wears a tyre: (wear, surface, core) after `dt`.
pub fn tyre_step(kind: usize, (wear, surface, core): (f32, f32, f32), u: &TyreUse, dt: f32) -> (f32, f32, f32) {
    let t = &TYRES[kind];
    let vr = (u.v / u.pace).min(3.0);
    let wet = clamp01(u.water / 0.6);
    // A big slide heats it less than in proportion: the sliding rubber leaves with its heat, and hot rubber sheds more of it.
    let q = u.work / u.pace;
    let slide = q / (1.0 + 1.2 * q);
    let shed_s = 1.0 + (surface - 95.0).max(0.0) / 60.0;
    let shed_c = 1.0 + (core - 95.0).max(0.0) / 60.0;
    let ds = slide * 90.0 * t.heat + (core - surface) * 0.16 - ((surface - u.track) * 0.035 * vr + (surface - u.air) * (0.012 + 0.045 * vr)) * shed_s
        - (surface - u.air) * 0.13 * wet * vr;
    let dc = (surface - core) * 0.05 + vr * u.load * 0.72 * t.heat - (core - u.air) * 0.006 * shed_c;
    let surface = (surface + ds * dt).min(260.0);
    let core = (core + dc * dt).min(200.0);
    let temp = tyre_temp(surface, core);
    let hot = if temp > t.hi {
        1.0 + ((temp - t.hi) / 22.0).min(2.0)
    } else if temp < t.lo - 15.0 {
        1.25
    } else {
        1.0
    };
    let p = if u.v > 1.0 { u.work / (u.v * WORK) } else { 0.0 };
    let push = 1.35 * p / (1.0 + 0.35 * p);
    let wear = (wear + wear_per_metre(kind, u.wear_scale, u.water, push) * hot * u.v * dt).min(1.0);
    (wear, surface, core)
}

// ---- One car's race ----

/// The circuit's set-up for a vehicle, on top of what the garage gave it (src/race/setup.ts).
#[derive(Clone, Debug)]
pub struct Tune {
    /// Average speed of a good lap, m/s: heat is worked out relative to it, so that a rickshaw's tyres
    /// warm on its laps as an F1 car's do on its own.
    pub pace: f32,
    /// (index into PARAMS, value), without the garage's limits.
    pub params: Vec<(usize, f32)>,
    pub gears: Vec<f32>,
    /// Share of the downforce on the front axle.
    pub aero_front: f32,
    pub open_wheels: bool,
    /// Most a bike leans, rad.
    pub lean_max: f32,
    /// Fuel at the start, kg, and how thirsty it is against a petrol engine of its power.
    pub fuel: f32,
    pub burn: f32,
    /// Per vehicle: how much its tyres heat and wear against the model (evens out how different cars use them).
    pub heat: f32,
    pub wear: f32,
    /// Slip at which grip peaks, against the race tyre's (above 1: softer, easier to catch).
    pub slip: f32,
    /// How much grip a tyre loses as the load on it doubles.
    pub load_sense: f32,
    /// Centre of mass, m ahead of the middle of the body (NaN: as in the city).
    pub com_z: f32,
}

impl Default for Tune {
    fn default() -> Self {
        Self {
            pace: 40.0,
            params: Vec::new(),
            gears: Vec::new(),
            aero_front: 0.46,
            open_wheels: false,
            lean_max: 0.9,
            fuel: 0.0,
            burn: 1.0,
            heat: 1.0,
            wear: 1.0,
            slip: 1.0,
            load_sense: 0.06,
            com_z: f32::NAN,
        }
    }
}

impl Tune {
    /// Order as in EXTRAS, src/sim/SimBridge.ts.
    pub fn set_extra(&mut self, i: u32, v: f32) {
        match i {
            0 => self.aero_front = v.clamp(0.1, 0.9),
            1 => self.open_wheels = v > 0.5,
            2 => self.lean_max = v.clamp(0.3, 1.05),
            3 => self.fuel = v.clamp(0.0, 200.0),
            4 => self.burn = v.clamp(0.0, 5.0),
            5 => self.heat = v.clamp(0.1, 10.0),
            6 => self.wear = v.clamp(0.05, 10.0),
            7 => self.slip = v.clamp(0.5, 2.0),
            8 => self.load_sense = v.clamp(0.0, 0.3),
            9 => self.com_z = v.clamp(-1.0, 1.0),
            _ => {}
        }
    }
}

#[derive(Clone, Copy, Default)]
pub struct RaceWheel {
    pub wear: f32,
    pub surface: f32,
    pub core: f32,
    /// Flat spot from locked brakes.
    pub spot: f32,
    pub grip: f32,
    /// Force over resting load × sliding speed, m/s.
    work: f32,
    slide: f32,
    spray: f32,
    aqua: f32,
}

/// The strongest blow of the last moment.
#[derive(Clone, Copy, Default)]
struct Blow {
    dv: f32,
    at: Vector,
    dir: Vector,
    by: f32,
    count: f32,
    since: f32,
    /// Seconds since it began.
    age: f32,
    /// What it did to the velocity so far, m/s, and its hardest step.
    push: Vector,
    best: f32,
}

pub struct Race {
    pub kind: usize,
    pub wear_scale: f32,
    pub tune: Tune,
    /// The garage's parameters with the set-up applied, and the ones the coming step is driven with.
    base: CarParams,
    pub(crate) params: CarParams,
    pub(crate) tire: TireSpec,
    pub wheels: [RaceWheel; 4],
    water: f32,
    track_temp: f32,
    air_temp: f32,
    air_drag: f32,
    air_down: f32,
    wind: Vector,
    hurt: [f32; 5],
    lost: u32,
    pub limiter: f32,
    pub fuel: f32,
    mass_set: f32,
    pub dazed: f32,
    blow: Blow,
    scrape: (f32, Vector),
    drag: f32,
    down: f32,
    weight: f32,
    /// Σ μ·Fz over the car's weight at the last step: what it can pull in g.
    pub(crate) hold: f32,
    /// How long a bike has been asking too much of its front / rear tyre, s.
    front_over: f32,
    rear_over: f32,
}

impl Race {
    pub fn new(kind: usize, wear_scale: f32, tune: Tune, p: &CarParams) -> Self {
        let mut r = Self {
            kind,
            wear_scale,
            base: p.clone(),
            params: p.clone(),
            tire: TireSpec::for_compound(p.compound),
            wheels: [RaceWheel::default(); 4],
            water: 0.0,
            track_temp: 35.0,
            air_temp: 28.0,
            air_drag: 1.0,
            air_down: 1.0,
            wind: Vector::ZERO,
            hurt: [0.0; 5],
            lost: 0,
            limiter: 0.0,
            fuel: tune.fuel,
            mass_set: 0.0,
            dazed: 0.0,
            blow: Blow { by: -1.0, ..Default::default() },
            scrape: (0.0, Vector::ZERO),
            drag: 0.0,
            down: 0.0,
            weight: 1.0,
            hold: 1.2,
            front_over: 0.0,
            rear_over: 0.0,
            tune,
        };
        r.rebuild(p);
        r.fit(kind, wear_scale);
        r
    }

    /// Four fresh tyres, warm from their blankets.
    pub fn fit(&mut self, kind: usize, wear_scale: f32) {
        self.kind = kind.min(TYRES.len() - 1);
        self.wear_scale = wear_scale.clamp(0.0, 100.0);
        let t = TYRES[self.kind].start;
        self.wheels = [RaceWheel { surface: t, core: t, grip: 1.0, ..Default::default() }; 4];
        self.tire = self.spec();
    }

    fn spec(&self) -> TireSpec {
        let k = self.tune.slip;
        // Treads squirm: they peak later and let go more gently than slicks.
        let tread = if self.kind > 2 { 1.25 } else { 1.0 };
        TireSpec {
            mu: 1.15,
            peak_slip_ratio: 0.085 * k * tread,
            peak_slip_angle: 0.125 * k * tread,
            slide_grip: if self.kind > 2 { 0.84 } else { 0.78 },
            falloff: 1.5,
            // Only the race's own grip counts (`wheel_grip`).
            surface_grip: [1.0; SURFACE_COUNT],
        }
    }

    /// The garage changed something.
    pub fn rebuild(&mut self, p: &CarParams) {
        let mut b = p.clone();
        // The handbrake starts a drift that can be held, and caught again (see the guard in vehicle.rs).
        b.drift_assist = 1.0;
        for &(i, v) in &self.tune.params {
            if let Some(d) = PARAMS.get(i) {
                (d.set)(&mut b, v);
            }
        }
        if !self.tune.gears.is_empty() {
            b.gear_ratios = self.tune.gears.clone();
        }
        if !self.tune.com_z.is_nan() {
            b.com_offset.z = self.tune.com_z;
        }
        // Racers use all the revs there are.
        b.upshift_rpm = b.redline_rpm * 0.975;
        b.mass += self.fuel;
        self.mass_set = b.mass;
        self.base = b;
        self.params = self.base.clone();
        self.tire = self.spec();
    }

    pub fn set_track(&mut self, water: f32, track_temp: f32, air_temp: f32) {
        if water.is_finite() && track_temp.is_finite() && air_temp.is_finite() {
            self.water = water.clamp(0.0, 10.0);
            self.track_temp = track_temp;
            self.air_temp = air_temp;
        }
    }

    pub fn set_air(&mut self, drag: f32, down: f32, wind: Vector) {
        if drag.is_finite() && down.is_finite() && wind.is_finite() {
            self.air_drag = drag.clamp(0.0, 2.0);
            self.air_down = down.clamp(0.0, 1.5);
            self.wind = wind;
        }
    }

    pub fn set_damage(&mut self, hurt: [f32; 5], lost: u32) {
        self.hurt = hurt.map(|v| if v.is_finite() { clamp01(v) } else { 0.0 });
        self.lost = lost;
    }

    /// Before the step: the pedals (limiter), and the parameters it is driven with.
    fn before(&mut self, v: f32, input: &mut DriverInput, dt: f32) {
        if self.limiter > 0.0 {
            let over = v - self.limiter;
            input.throttle = input.throttle.min(clamp01(0.35 - over * 1.2));
            if over > 0.6 {
                input.brake = input.brake.max(clamp01(over * 0.09));
            }
        }
        self.dazed = (self.dazed - dt).max(0.0);
        // After a crash the driver is a passenger for a moment: no aids, the car spins and rolls as it will.
        let aids = 1.0 - clamp01(self.dazed / 0.6);
        let (b, p) = (&self.base, &mut self.params);
        p.yaw_assist = b.yaw_assist * aids;
        p.countersteer_assist = b.countersteer_assist * aids;
        p.air_stabilize = b.air_stabilize * 0.5 * aids;
        p.esc = b.esc && aids > 0.5;
        p.mass = b.mass;
        // A bent front end holds the road less well and steers less.
        p.max_steer = b.max_steer * (1.0 - 0.15 * self.hurt[0]);
        p.brake_torque = b.brake_torque;
    }

    /// Which way damage pulls the front wheels, rad. The faster, the less: about half a g to hold against at the
    /// worst, not more and more with speed.
    pub(crate) fn pull(&self, v: f32) -> f32 {
        // Bent on the left: it drags to the left.
        0.022 * (self.hurt[2] - self.hurt[3]) * (28.0 / v.max(28.0)).powi(2)
    }

    /// Load on the tyre with the shake of its flat spot.
    pub(crate) fn shaken(&self, i: usize, fz: f32, spin: f32, v: f32) -> f32 {
        let s = self.wheels[i].spot;
        if s < 0.02 || v < 3.0 {
            return fz;
        }
        fz * (1.0 + 0.35 * s * (v / 25.0).min(1.0) * spin.cos())
    }

    /// Friction of wheel `i` against `TireSpec::mu`, for this load, surface and speed.
    pub(crate) fn wheel_grip(&mut self, i: usize, surface: Surface, fz: f32, rest: f32, v: f32) -> f32 {
        let paved = matches!(surface, Surface::Asphalt | Surface::WetAsphalt | Surface::Kerb);
        let wet = clamp01(self.water / 0.8);
        let tread = self.kind > 2;
        let w = &mut self.wheels[i];
        let water = if surface == Surface::WetAsphalt { self.water.max(0.8) } else { self.water };
        let mut g = grip(self.kind, w.wear, tyre_temp(w.surface, w.core), if paved { water } else { 0.0 }, v);
        w.aqua = if paved { aquaplaning(self.kind, w.wear, water, v) } else { 0.0 };
        g *= match surface {
            Surface::Asphalt | Surface::WetAsphalt => 1.0,
            // Painted, and like ice in the rain.
            Surface::Kerb => 0.96 - 0.22 * wet,
            Surface::BrokenRoad => 0.82,
            // Off the road one is slow, never helpless: every car can steer and drive back on, in the rain too.
            Surface::Dirt => 0.62 - 0.08 * wet,
            Surface::Grass => (if tread { 0.62 } else { 0.55 }) - 0.08 * wet,
            Surface::Gravel => 0.64 - 0.04 * wet,
            Surface::Tyres => 0.8,
        };
        g *= 1.0 - 0.07 * w.spot;
        w.grip = g;
        g * (1.0 - self.tune.load_sense * (fz / rest.max(1.0) - 1.0)).clamp(0.65, 1.15) * (1.0 - 0.14 * self.hurt[2 + (i & 1)])
    }

    /// Rolling drag of a wheel at `v` m/s as a multiple of a good tyre's on that ground.
    pub(crate) fn rolling(&self, surface: Surface, v: f32) -> f32 {
        // Gravel and grass take the speed off a car that flies into them, but let one that crawls out again.
        let v = v.abs();
        match surface {
            Surface::Gravel => return 0.24 + 0.04 * clamp01(self.water) + 1.1 * clamp01((v - 8.0) / 18.0),
            Surface::Grass => return 1.0 + 0.3 * clamp01(self.water) + 5.0 * clamp01((v - 16.0) / 24.0),
            _ => {}
        }
        // (A wet road costs a little too: the tread has to push the water away.)
        1.0 + 0.6 * clamp01(self.water)
    }

    /// Air: (drag force, downforce on the front axle, on the rear axle), N.
    pub(crate) fn air(&mut self, vel: Vector, fwd: Vector, left: Vector, up: Vector, launched: bool) -> (Vector, f32, f32) {
        // (`base`: while the car drives, `params` holds the garage's, swapped out.)
        let p = &self.base;
        let rel = vel - self.wind;
        let v = rel.length();
        let [front, rear, l, r, _] = self.hurt;
        let has = |bit: u32| self.lost & bit == 0;
        let ragged = 1.0 + 0.1 * front + 0.12 * rear + 0.06 * (l + r) + if has(4) { 0.0 } else { 0.08 } + if has(8) { 0.0 } else { 0.05 };
        let half = 0.5 * 1.2;
        let ahead = rel.dot(fwd);
        let side = rel.dot(left);
        let area = p.drag_cda * ragged * self.air_drag * ahead.abs() / v.max(1.0);
        // Air from the side pushes sideways: a crosswind on the straight, and a body in a slide is a barn door.
        let drag = -rel * (v * half * area) - left * (side * v * half * p.drag_cda * 1.9);
        // Nose up over a crest or another car's wheel, the floor turns into a sail.
        let nose = fwd.y / up.y.max(0.3);
        let floor = if launched { (1.0 - (nose - 0.09).max(0.0) * 9.0).max(-0.35) } else { 1.0 };
        let all = half * p.downforce_cla * ahead * ahead.max(0.0) * self.air_down * floor;
        let k = self.tune.aero_front;
        let f = all * k * (1.0 - 0.45 * front) * if has(1) { 1.0 } else { 0.35 };
        // In someone's wake the front wing suffers first.
        let f = f * (1.0 - 0.25 * (1.0 - self.air_down).max(0.0));
        let b = all * (1.0 - k) * (1.0 - 0.4 * rear) * if has(2) { 1.0 } else { 0.35 };
        self.drag = drag.length();
        self.down = f + b;
        (drag, f, b)
    }
}

/// `(v_long, v_lat)` over the road, and the force on it, for one wheel after a step.
pub(crate) struct WheelRun {
    pub v_long: f32,
    pub v_lat: f32,
}

impl Vehicle {
    /// Fits race tyres (0 soft .. 4 wet), or goes back to the city's.
    pub fn set_race(&mut self, world: &mut PhysicsWorld, kind: Option<usize>, wear_scale: f32, ghost: bool) {
        match kind {
            Some(k) => {
                match &mut self.race {
                    Some(r) => r.fit(k, wear_scale),
                    None => {
                        let r = Race::new(k, wear_scale, self.tune.clone().unwrap_or_default(), &self.params);
                        self.race = Some(Box::new(r));
                    }
                }
                self.race_body(world, ghost);
            }
            None => {
                self.tune = None;
                if self.race.take().is_none() {
                    return;
                }
                self.lean_max = ride::LEAN_MAX;
                self.params_changed(world);
                self.race_body(world, false);
            }
        }
    }

    /// Weight, bodywork and collision groups for the race (or for the city again).
    pub fn race_body(&mut self, world: &mut PhysicsWorld, ghost: bool) {
        let handles: Vec<_> = world.bodies.get(self.body).map(|b| b.colliders().to_vec()).unwrap_or_default();
        // The first one is always the plain chassis.
        for h in handles.iter().skip(1) {
            world.remove_collider(*h);
        }
        let Some(&shell) = handles.first() else { return };
        let Some(c) = world.colliders.get_mut(shell) else { return };
        let Some(race) = &self.race else {
            c.set_collision_groups(InteractionGroups::all());
            c.set_friction(0.25);
            return;
        };
        self.lean_max = race.tune.lean_max;
        let (me, meets) = if ghost { (G_GHOST, Group::ALL & !(G_CAR | G_GHOST | G_SHELL | G_MOVES | G_ROAD)) } else { (G_CAR | G_MOVES | G_ROAD, Group::ALL & !(G_GHOST | G_SHELL)) };
        // Crushed metal bites a little: a glancing blow turns the car round.
        c.set_friction(0.35);
        if race.tune.open_wheels && !ghost {
            c.set_collision_groups(InteractionGroups::new(G_SHELL, Group::ALL & !(G_CAR | G_GHOST | G_SHELL | G_MOVES | G_ROAD), InteractionTestMode::And));
            let groups = InteractionGroups::new(G_CAR | G_MOVES | G_ROAD, G_MOVES, InteractionTestMode::And);
            for part in wheel_colliders(&race.params) {
                world.insert_collider(part.density(0.0).collision_groups(groups).friction_combine_rule(CoefficientCombineRule::Max), Some(self.body));
            }
        } else {
            c.set_collision_groups(InteractionGroups::new(me, meets, InteractionTestMode::And));
        }
        if let Some(b) = world.bodies.get_mut(self.body) {
            b.set_additional_mass_properties(mass_properties(&race.params), true);
        }
    }

    /// What this car's wheels may stand on.
    pub(crate) fn ground_filter(&self) -> QueryFilter<'static> {
        let f = QueryFilter::default().exclude_rigid_body(self.body).exclude_sensors();
        // Through ghosts, and an open-wheeler's outline (its wheels are what there is to climb on).
        if self.race.is_some() || self.racing { f.groups(InteractionGroups::new(Group::ALL, G_ROAD, InteractionTestMode::And)) } else { f }
    }

    /// One step of a race car: `drive` with the race's parameters in place of the garage's.
    pub(crate) fn race_step(&mut self, world: &mut PhysicsWorld, mut race: Box<Race>, mut input: DriverInput, dt: f32) -> Box<Race> {
        let power = self.power_scale;
        race.before(self.forward_speed, &mut input, dt);
        self.power_scale *= 1.0 - 0.55 * race.hurt[4];
        if self.params.ride == Ride::Bike {
            self.electronics(&race, world, &mut input);
        }
        std::mem::swap(&mut self.params, &mut race.params);
        std::mem::swap(&mut self.tire, &mut race.tire);
        self.racing = true;
        self.drive(world, input, dt, Some(&mut race));
        self.racing = false;
        std::mem::swap(&mut self.params, &mut race.params);
        std::mem::swap(&mut self.tire, &mut race.tire);
        self.power_scale = power;
        race
    }

    /// A racing bike's computer: eases the throttle when the front comes up and the brake when the tail does,
    /// and lets the brakes have only what the lean leaves them. What is left to get wrong: the rear brake, grass,
    /// water, cold or worn tyres.
    fn electronics(&mut self, race: &Race, world: &PhysicsWorld, input: &mut DriverInput) {
        let Some(b) = world.bodies.get(self.body) else { return };
        let left = *b.rotation() * Vector::X;
        let pitch = (*b.rotation() * Vector::Z).y;
        // Where the pitch will be in a tenth of a second.
        let soon = pitch - b.angvel().dot(left) * 0.12;
        if !self.wheels[FL].contact {
            input.throttle *= clamp01(1.0 - (soon - 0.05) / 0.12);
        }
        if !self.wheels[RL].contact {
            input.brake *= clamp01(1.0 + (soon + 0.04) / 0.1);
        }
        let over = self.ride.lean.abs() / race.tune.lean_max.max(0.3);
        let (front, rear) = (self.wheels[FL].slip_norm, self.wheels[RL].slip_norm);
        // The rider feels the tyres let go and stands it up a little.
        // And trusts a softer tyre with more lean than a harder one.
        let trust = TYRES[race.kind].mu.sqrt();
        self.lean_max = race.tune.lean_max * trust * (1.0 - 0.45 * clamp01((front.max(rear) - 0.95) / 0.9));
        // Leaning, a wheel near its limit gets no more; upright it may lock or spin a little.
        let room = |slip: f32| clamp01(1.0 - (slip - 1.3 + 0.55 * over) * 1.6).max(0.05);
        input.brake *= (1.0 - 0.75 * over * over) * room(front.max(rear));
        input.throttle *= (1.0 - 0.35 * over * over) * room(rear);
    }

    /// After the tyres' forces are known: heat, wear, flat spots, fuel.
    pub(crate) fn race_tyres(&mut self, race: &mut Race, runs: &[WheelRun; 4], rest: &[f32; 4], dt: f32) {
        let speed = self.forward_speed.abs();
        let mut load = 0.0;
        let mut budget = 0.0;
        // Half of what a tyre goes through is its own, half the whole car's: one hard-driven axle must not be finished
        // when the other is new (drivers move the brake balance and nurse it; keyboards can't).
        let pooled = race.wheels.iter().map(|w| w.work).sum::<f32>() * 0.125;
        for i in 0..4 {
            let (w, run) = (&self.wheels[i], &runs[i]);
            load += w.load;
            let r = self.params.wheel_radius;
            let slide = ((w.omega * r - run.v_long).powi(2) + run.v_lat * run.v_lat).sqrt();
            let v = run.v_long.abs();
            let push = (w.fx * w.fx + w.fy * w.fy).sqrt() / rest[i].max(1.0);
            let (tune_heat, tune_wear) = (race.tune.heat, race.tune.wear);
            let (kind, water, pace) = (race.kind, race.water, race.tune.pace);
            let paved = !matches!(w.surface, Surface::Dirt | Surface::Grass | Surface::Gravel);
            let (track, air) = (race.track_temp, race.air_temp);
            let scale = race.wear_scale * tune_wear;
            let rw = &mut race.wheels[i];
            budget += rw.grip * w.load;
            rw.slide = slide;
            rw.spray = 0.0;
            let work = if w.contact { push * slide * if paved { 1.0 } else { 0.35 } } else { 0.0 };
            rw.work += (work - rw.work) * (dt * 20.0).min(1.0);
            let u = TyreUse {
                v,
                pace,
                work: (work * 0.5 + pooled) * tune_heat,
                load: if w.contact { w.load / rest[i].max(1.0) * tune_heat } else { 0.0 },
                water: if w.contact && paved { water } else { 0.0 },
                track,
                air,
                wear_scale: scale,
            };
            (rw.wear, rw.surface, rw.core) = tyre_step(kind, (rw.wear, rw.surface, rw.core), &u, dt);
            if w.contact && paved {
                rw.spray = water * 0.3 * v;
            }
            // A locked wheel grinds a flat into the tread.
            if w.contact && speed > 6.0 && (w.omega * r).abs() < 0.15 * v && v > 5.0 {
                rw.spot = (rw.spot + dt * v / 110.0 * (w.load / rest[i].max(1.0)).min(2.0)).min(1.0);
            }
        }
        race.weight = load / (race.base.mass * G);
        let mu = self.tire.mu * self.params.grip_scale;
        race.hold = (budget * mu / (race.base.mass * G)).max(0.3);

        // Fuel: what the engine puts out, at a third efficiency.
        if race.fuel > 0.0 && race.tune.burn > 0.0 {
            let watts = (self.engine_load.max(0.0) * self.params.peak_torque) * self.rpm * (std::f32::consts::TAU / 60.0);
            let used = (watts * race.tune.burn / (0.33 * 44.0e6) * dt).min(race.fuel - 0.2).max(0.0);
            race.fuel -= used;
            race.base.mass -= used;
        }
    }

    /// After the world has moved: what it hit, what it scrapes along, whether the rider stays on.
    /// `who(body)`: index of the race car a body belongs to. Blows go into `hits` as (by, impulse, point).
    pub fn race_after_step(&mut self, world: &mut PhysicsWorld, dt: f32, who: impl Fn(RigidBodyHandle) -> Option<u32>, mut hits: impl FnMut(f32, Vector, Vector)) {
        let Some(mut race) = self.race.take() else { return };
        // Lighter by the fuel it burned.
        if (race.mass_set - race.base.mass).abs() > 1.0 {
            race.mass_set = race.base.mass;
            race.params.mass = race.base.mass;
            if let Some(b) = world.bodies.get_mut(self.body) {
                b.set_additional_mass_properties(mass_properties(&race.params), true);
            }
        }
        race.blow.since += dt;
        race.blow.age += dt;
        race.scrape.0 = 0.0;
        let Some(body) = world.bodies.get(self.body) else {
            self.race = Some(race);
            return;
        };
        let mass = race.base.mass;
        // (impulse, Σ point·share, share, who)
        let mut met: [(Vector, Vector, f32, f32); 6] = [(Vector::ZERO, Vector::ZERO, 0.0, f32::NAN); 6];
        for &ch in body.colliders() {
            for pair in world.contact_pairs_with(ch) {
                if !pair.has_any_active_contact() {
                    continue;
                }
                let first = pair.collider1 == ch;
                let other = if first { pair.collider2 } else { pair.collider1 };
                let Some(co) = world.colliders.get(other) else { continue };
                // (A wall of tyres is −2: it takes the worst out of it.)
                let by = match co.parent().and_then(&who) {
                    Some(i) => i as f32,
                    None if co.user_data & 0xff == Surface::Tyres as u128 => -2.0,
                    None => -1.0,
                };
                let Some(c1) = world.colliders.get(pair.collider1) else { continue };
                for m in pair.solver_manifolds() {
                    let n = if first { -m.data.normal } else { m.data.normal };
                    for pt in &m.points {
                        let j = pt.data.impulse;
                        if j <= 0.0 {
                            continue;
                        }
                        let at = c1.position().transform_point(pt.local_p1);
                        let v = body.velocity_at_point(at);
                        let slide = (v - n * v.dot(n)).length();
                        if slide > race.scrape.0 {
                            race.scrape = (slide, at);
                        }
                        // One entry for the world, one for each car.
                        if let Some(e) = met.iter_mut().find(|e| e.3 == by || e.3.is_nan()) {
                            e.0 += n * j;
                            e.1 += at * j;
                            e.2 += j;
                            e.3 = by;
                        }
                    }
                }
            }
        }
        let mut worst = 0.0f32;
        for (impulse, at, share, by) in met.into_iter().filter(|e| e.2 > 0.0) {
            let dv = impulse.length() / mass;
            if dv < 0.25 {
                continue;
            }
            let at = at / share;
            hits(by, impulse, at);
            worst = worst.max(dv);
            let b = &mut race.blow;
            // A new one after a gap, or a hard knock in the middle of a long scrape.
            let new = b.since > 0.12 || (b.age > 0.3 && dv > 1.5);
            if new {
                b.count += 1.0;
                b.push = Vector::ZERO;
                b.best = 0.0;
                b.age = 0.0;
            }
            if dv > b.best {
                b.best = dv;
                b.at = at;
                b.dir = impulse.normalize_or_zero();
                b.by = by;
            }
            // A crash is spread over a few steps.
            if b.age < 0.15 {
                b.push += impulse / mass;
                b.dv = b.push.length();
            }
            b.since = 0.0;
        }
        if worst > 0.9 && self.params.ride == Ride::Car {
            race.dazed = race.dazed.max((race.blow.dv * 0.16).min(2.2));
        }
        if self.params.ride == Ride::Bike && !self.ride.is_down() {
            self.rider(world, &mut race, dt);
        }
        if self.ride.is_down() {
            race.front_over = 0.0;
            race.rear_over = 0.0;
        }
        self.race = Some(race);
    }

    /// A bike asked for more than its tyres have goes down: the front tucks (lowside), or the rear lets go and
    /// bites again (highside).
    fn rider(&mut self, world: &mut PhysicsWorld, race: &mut Race, dt: f32) {
        let lean = self.ride.lean;
        let v = self.forward_speed;
        let (f, r) = (&self.wheels[FL], &self.wheels[RL]);
        let over = |s: f32, at: f32| (s - at).clamp(0.0, 2.0);
        let deep = clamp01((lean.abs() - 0.42) / 0.3);
        let front = if f.contact && v > 9.0 { over(f.slip_norm, 1.7) * deep } else { 0.0 };
        let rear = if r.contact && v > 9.0 { over(r.slip_norm, 2.4) * deep } else { 0.0 };
        race.front_over = if front > 0.0 { race.front_over + front * dt } else { (race.front_over - dt * 2.0).max(0.0) };
        let slid = race.rear_over;
        race.rear_over = if rear > 0.0 { race.rear_over + rear * dt } else { (race.rear_over - dt * 1.5).max(0.0) };
        let left = world.bodies.get(self.body).map(|b| *b.rotation() * Vector::X).unwrap_or(Vector::X);
        // (+ lean = leaning right, down on the right side.)
        let down = if lean > 0.0 { -left } else { left };
        if race.front_over > 0.22 {
            // Slides away on its side, the way it was leaning.
            self.throw(world, down * 2.5);
        } else if slid > 0.3 && r.slip_norm < 1.0 && self.body_slip.abs() > 0.12 {
            // Thrown over the high side.
            self.throw(world, -down * 9.0 + Vector::Y * 2.2);
        }
    }

    fn throw(&mut self, world: &mut PhysicsWorld, push: Vector) {
        if let Some(b) = world.bodies.get_mut(self.body) {
            let v = b.linvel();
            b.set_linvel(v + Vector::Y * push.y, true);
        }
        self.ride.knock = Vector::new(push.x, 0.0, push.z);
        let k = push.length();
        self.fall(world, k);
    }

    pub fn write_race(&self, s: &mut [f32; ridx::LEN]) {
        use ridx::*;
        let Some(r) = &self.race else {
            if s[0..24].iter().any(|v| *v != 0.0) {
                *s = [0.0; LEN];
            }
            return;
        };
        for (i, w) in r.wheels.iter().enumerate() {
            let b = i * STRIDE;
            s[b] = w.wear;
            s[b + 1] = w.surface;
            s[b + 2] = w.core;
            s[b + 4] = w.grip;
            s[b + 5] = if self.wheels[i].contact { w.work / 14.0 } else { 0.0 };
            s[SPRAY + i] = w.spray;
        }
        s[FUEL] = r.fuel;
        s[DRAG] = r.drag;
        s[DOWNFORCE] = r.down;
        s[LIMITER] = if r.limiter > 0.0 { 1.0 } else { 0.0 };
        s[SHAKE] = r.wheels.iter().map(|w| w.spot).fold(0.0, f32::max) * clamp01(self.forward_speed / 25.0);
        s[AQUA] = r.wheels.iter().map(|w| w.aqua).fold(0.0, f32::max);
        s[SCRAPE] = r.scrape.0;
        s[SCRAPE_AT..SCRAPE_AT + 3].copy_from_slice(&r.scrape.1.to_array());
        s[HIT] = r.blow.dv;
        s[HIT_AT..HIT_AT + 3].copy_from_slice(&r.blow.at.to_array());
        s[HIT_DIR..HIT_DIR + 3].copy_from_slice(&r.blow.dir.to_array());
        s[HIT_BY] = r.blow.by;
        s[DAZED] = r.dazed;
        s[HITS] = r.blow.count;
        s[WEIGHT] = r.weight;
        s[HOLD] = r.hold;
        s[PEAK] = self.tire.peak_slip_angle;
    }
}

/// Compares and checks: the model's numbers for the browser side (`what`: 0 grip, 1 wear per metre, 2..4 a tyre step).
pub fn model(what: u32, kind: usize, a: f32, b: f32, c: f32, d: f32) -> f32 {
    let kind = kind.min(TYRES.len() - 1);
    match what {
        0 => grip(kind, a, b, c, d),
        1 => wear_per_metre(kind, a, b, c),
        _ => {
            let u = TyreUse { v: d, pace: 50.0, work: c, load: 1.2, water: 0.2, track: 40.0, air: 30.0, wear_scale: 1.0 };
            let (w, s, k) = tyre_step(kind, (0.1, a, b), &u, 0.5);
            [w, s, k][(what as usize - 2).min(2)]
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sim::{idx, Sim};

    const DT: f32 = 1.0 / 120.0;

    fn car(sim: &mut Sim, kind: usize) {
        for (k, v) in [("mass", 1200.0), ("grip", 1.3), ("brake", 8000.0), ("torque", 600.0)] {
            sim.set_param_by_key(k, v);
        }
        sim.set_race(Some(kind), 1.0);
    }

    fn racer(kind: usize) -> Sim {
        let mut sim = Sim::new(DT);
        car(&mut sim, kind);
        run(&mut sim, 1.0);
        sim
    }

    fn run(sim: &mut Sim, secs: f32) {
        for _ in 0..(secs / DT).round() as usize {
            sim.step();
        }
    }

    #[test]
    fn wind_pushes_and_damage_pulls_no_more_than_a_driver_can_hold() {
        // How far left and how fast after 3 s at 70 m/s, hands off.
        let go = |prep: &dyn Fn(&mut Race)| {
            let mut sim = racer(1);
            sim.set_param_by_key("drag", 0.7);
            prep(sim.car.race.as_mut().unwrap());
            sim.place(Vector::new(0.0, 0.75, 0.0), 0.0, 70.0);
            run(&mut sim, 3.0);
            (sim.state[0], sim.state[idx::SPEED])
        };
        let still = go(&|_| {});
        let wind = go(&|r| r.set_air(1.0, 1.0, Vector::new(12.0, 0.0, 0.0)));
        let bent = go(&|r| r.hurt[2] = 0.8);
        println!("3 s at 70 m/s: still {still:.2?}, wind from the right {wind:.2?}, left side bent {bent:.2?}");
        assert!(still.0.abs() < 0.2);
        assert!(wind.0 > 0.2 && wind.0 < 8.0 && (wind.1 - still.1).abs() < 1.0, "sideways, not a brake");
        assert!(bent.0 > 3.0 && bent.0 < 25.0);
    }

    fn upright(sim: &Sim) -> f32 {
        (Rotation::from_array([sim.state[3], sim.state[4], sim.state[5], sim.state[6]]) * Vector::Y).y
    }

    #[test]
    fn the_city_drives_the_same_after_a_race() {
        let drive = |sim: &mut Sim| {
            sim.reset_car();
            for t in 0..1500 {
                sim.input.throttle = if t % 500 < 350 { 1.0 } else { 0.0 };
                sim.input.brake = if t % 500 > 420 { 1.0 } else { 0.0 };
                sim.input.steer = (t as f32 * 0.013).sin();
                sim.input.handbrake = (700..740).contains(&t);
                sim.step();
            }
            sim.state
        };
        let mut plain = Sim::new(DT);
        let mut raced = Sim::new(DT);
        for (k, v) in [("mass", 1200.0), ("grip", 1.3), ("brake", 8000.0), ("torque", 600.0)] {
            plain.set_param_by_key(k, v);
        }
        car(&mut raced, 0);
        raced.set_race(None, 1.0);
        assert!(raced.race_state.iter().all(|v| *v == 0.0));
        assert_eq!(drive(&mut plain), drive(&mut raced));
    }

    #[test]
    fn the_set_up_goes_past_the_garage_limits() {
        let mut sim = Sim::new(DT);
        car(&mut sim, 1);
        let at = |k| crate::params::index_of(k).unwrap();
        sim.set_tune(Tune { params: vec![(at("downforce"), 8.0), (at("drag"), 1.5), (at("brake"), 30_000.0), (at("grip"), 1.5)], ..Default::default() });
        sim.place(Vector::new(0.0, 0.75, 0.0), 0.0, 70.0);
        run(&mut sim, 0.3);
        let v = sim.state[idx::SPEED];
        let (cl, cd) = (sim.race_state[ridx::DOWNFORCE] / (0.6 * v * v), sim.race_state[ridx::DRAG] / (0.6 * v * v));
        assert!((cl - 8.0).abs() < 0.2 && (cd - 1.5).abs() < 0.1, "ClA {cl}, CdA {cd}");
        sim.input.brake = 1.0;
        run(&mut sim, 0.5);
        let g = (v - sim.state[idx::SPEED]) / 0.5 / 9.81;
        println!("braking from {:.0} km/h: {g:.2} g", v * 3.6);
        assert!(g > 2.5, "{g}");
    }

    #[test]
    fn tyres_grip_by_compound_wear_heat_and_water() {
        let g = |k, wear, temp, water| grip(k, wear, temp, water, 0.0);
        let (s, m, h) = (g(0, 0.0, 100.0, 0.0), g(1, 0.0, 105.0, 0.0), g(2, 0.0, 110.0, 0.0));
        assert!(s > m && m > h, "{s} {m} {h}");
        assert!(g(1, 0.0, 30.0, 0.0) < 0.85, "cold tyres slide");
        assert!(g(1, 0.6, 105.0, 0.0) > 0.94 && g(1, 0.95, 105.0, 0.0) < 0.75, "a cliff");
        // Slicks, then inters, then wets as the water rises.
        let best = |water: f32| (0..5).max_by(|a, b| g(*a, 0.0, [100.0, 105.0, 110.0, 60.0, 50.0][*a], water).total_cmp(&g(*b, 0.0, [100.0, 105.0, 110.0, 60.0, 50.0][*b], water))).unwrap();
        assert_eq!((best(0.0), best(0.6), best(2.5)), (0, 3, 4));
        assert!(aquaplaning(0, 0.0, 2.0, 50.0) > 0.7 && aquaplaning(4, 0.0, 2.0, 50.0) < 0.05);
    }

    #[test]
    fn a_ruined_car_still_drives() {
        // As bad as it gets: every side bent, the engine sick, wings and panels gone, the tyres through to the canvas.
        let ruin = |sim: &mut Sim| {
            let r = sim.car.race.as_mut().unwrap();
            r.set_damage([1.0; 5], 0x1ff);
            for w in &mut r.wheels {
                w.wear = 1.0;
            }
        };
        let mut sim = racer(1);
        ruin(&mut sim);
        sim.input.throttle = 1.0;
        run(&mut sim, 20.0);
        let v = sim.state[idx::SPEED] * 3.6;
        assert!(v > 100.0 && sim.state[0].abs() < 3.0, "{v:.0} km/h after 20 s, {:.1} m aside", sim.state[0]);
        // It turns, stays on its wheels, and stops.
        sim.input.throttle = 0.3;
        sim.input.steer = 0.4;
        run(&mut sim, 2.0);
        let turn = sim.state[idx::YAW_RATE].abs();
        assert!(turn > 0.08 && upright(&sim) > 0.95, "turns at {turn:.2} rad/s");
        sim.input.steer = 0.0;
        sim.input.throttle = 0.0;
        sim.input.brake = 1.0;
        let mut t = 0.0;
        while sim.state[idx::SPEED] > 1.0 && t < 12.0 {
            run(&mut sim, 0.1);
            t += 0.1;
        }
        println!("ruined: {v:.0} km/h after 20 s, turns at {turn:.2} rad/s, stops in {t:.1} s");
        assert!(t < 12.0);
    }

    #[test]
    fn a_car_burns_fuel_and_gets_lighter() {
        let mut sim = racer(1);
        sim.set_fuel(20.0);
        sim.input.throttle = 1.0;
        run(&mut sim, 20.0);
        let left = sim.race_state[ridx::FUEL];
        assert!(left < 19.7 && left > 15.0, "{left} kg left");
    }

    #[test]
    fn the_pit_limiter_holds_80() {
        let mut sim = racer(1);
        sim.input.throttle = 1.0;
        run(&mut sim, 6.0);
        sim.car.race.as_mut().unwrap().limiter = 80.0 / 3.6;
        run(&mut sim, 5.0);
        let v = sim.state[idx::SPEED] * 3.6;
        assert!((v - 80.0).abs() < 2.0, "{v}");
    }

    /// Straight or glancing into a wall at `kmh`, `deg` off head-on. Returns the sim 3 s later.
    fn wall(kmh: f32, deg: f32, secs: f32) -> Sim {
        let mut sim = racer(1);
        let wall = |x: f32, z: f32| Vector::new(x, 0.0, z);
        // A thin wall across z = 0, as a mesh with no inside (built as the circuit's barriers are), to see whether anything goes through.
        let v = vec![wall(-200.0, 0.0), wall(200.0, 0.0), wall(200.0, 3.0), wall(-200.0, 3.0)].into_iter().enumerate().map(|(i, p)| Vector::new(p.x, if i > 1 { 3.0 } else { 0.0 }, 0.0)).collect();
        assert!(sim.add_static_trimesh_ex(v, vec![[0, 1, 2], [0, 2, 3], [0, 2, 1], [0, 3, 2]], Surface::Asphalt, true) > 0);
        let a = deg.to_radians();
        sim.place(Vector::new(-a.sin() * 40.0, 0.75, -a.cos() * 40.0), a, kmh / 3.6);
        run(&mut sim, secs);
        sim
    }

    #[test]
    fn nothing_goes_through_a_wall_at_350() {
        for (kmh, deg) in [(120.0, 0.0), (350.0, 0.0), (350.0, 30.0), (350.0, 60.0), (350.0, 75.0), (250.0, 80.0)] {
            let sim = wall(kmh, deg, 3.0);
            let v = sim.car_velocity().length() * 3.6;
            println!("{kmh} km/h at {deg}°: {v:.0} km/h after, blow {:.0} m/s, z {:.2}, y {:.2}", sim.race_state[ridx::HIT], sim.state[2], sim.state[1]);
            assert!(sim.state[2] < -0.3, "through the wall: z {}", sim.state[2]);
            assert!(sim.state[1] < 4.0 && sim.race_state[ridx::HITS] >= 1.0);
            if deg >= 75.0 {
                // (It gets there after 40 m; later it slides to a stop across the road.)
                let sim = wall(kmh, deg, 40.0 / (kmh / 3.6) + 0.25);
                let v = sim.car_velocity().length() * 3.6;
                println!("  just after: {v:.0} km/h, blow {:.0} m/s", sim.race_state[ridx::HIT]);
                assert!(sim.race_state[ridx::HITS] >= 1.0 && v > kmh * 0.7, "a glancing blow slides on, {v} left of {kmh}");
            }
        }
    }

    #[test]
    fn cars_trade_momentum_by_weight() {
        let mut sim = racer(1);
        let other = sim.add_car() as usize;
        sim.on_car(other, |s| {
            car(s, 1);
            s.set_param_by_key("mass", 2400.0);
            s.place(Vector::new(0.0, 0.75, 20.0), 0.0, 0.0);
        });
        run(&mut sim, 0.5);
        sim.place(Vector::new(0.0, 0.75, 0.0), 0.0, 25.0);
        let mut hits = Vec::new();
        for _ in 0..240 {
            sim.step();
            hits.append(&mut sim.hits);
            if hits.len() >= 16 {
                break;
            }
        }
        sim.step();
        let v = sim.car_velocity().z;
        let w = sim.on_car(other, |s| s.car_velocity().z);
        println!("1.2 t at 25 m/s into 2.4 t standing: {v:.1} and {w:.1} m/s after");
        assert!((v - w).abs() < 3.0 && w > 5.0 && w < 11.0, "they move on together");
        // Each side hears of it, equal and opposite.
        assert_eq!((hits[0], hits[1], hits[8], hits[9]), (0.0, 1.0, 1.0, 0.0));
        assert!((hits[4] + hits[12]).abs() < 1.0 && hits[4] < -1000.0, "{hits:?}");
        // Ghosts pass through.
        sim.set_ghost(true);
        sim.place(Vector::new(0.0, 0.75, sim.state[2] - 30.0), 0.0, 40.0);
        sim.hits.clear();
        run(&mut sim, 2.0);
        assert!(sim.hits.is_empty() && sim.race_state[ridx::DAZED] < 1.0);
    }

    #[test]
    fn ten_cars_in_a_heap_come_to_rest() {
        let mut sim = racer(1);
        for i in 1..10 {
            let c = sim.add_car() as usize;
            assert_eq!(c, i);
            sim.on_car(c, |s| {
                car(s, 1);
                s.place(Vector::new((i % 3) as f32 * 1.6 - 1.6, 0.75, 14.0 + (i / 3) as f32 * 5.0), i as f32 * 0.7, 0.0);
            });
        }
        assert_eq!(sim.add_car(), 0, "no more than ten");
        sim.place(Vector::new(0.3, 0.75, -20.0), 0.0, 60.0);
        run(&mut sim, 5.0);
        // (Nobody at the pedals: some would roll on for a while.)
        for i in 0..10 {
            sim.on_car(i, |s| s.input.handbrake = true);
        }
        run(&mut sim, 7.0);
        for i in 0..10 {
            let (y, v) = sim.on_car(i, |s| (s.state[1], s.car_velocity().length()));
            println!("car {i}: y {y:.2}, {v:.2} m/s");
            assert!(y.is_finite() && y > -0.2 && y < 3.5 && v < 1.5, "car {i} at {y}, {v} m/s");
        }
        sim.remove_car(3);
        run(&mut sim, 0.1);
        assert_eq!(sim.add_car(), 3);
    }

    #[test]
    fn a_led_car_keeps_to_its_path_and_gives_way_when_hit() {
        let mut sim = racer(1);
        let c = sim.add_car() as usize;
        sim.on_car(c, |s| car(s, 1));
        sim.place(Vector::new(0.0, 0.75, -200.0), 0.0, 0.0);
        let path = |t: f32| (Pose::from_parts(Vector::new(0.0, 0.62, t * 20.0), Rotation::IDENTITY), Vector::new(0.0, 0.0, 20.0));
        for k in 0..240 {
            sim.follow(c, Some(path(k as f32 * DT)));
            sim.step();
        }
        let z = sim.on_car(c, |s| s.state[2]);
        assert!((z - 40.0).abs() < 0.4, "led to {z}");
        sim.place(Vector::new(0.0, 0.75, 32.0), 0.0, 50.0);
        let mut pushed = 0.0f32;
        for k in 240..360 {
            sim.follow(c, Some(path(k as f32 * DT)));
            sim.step();
            pushed = pushed.max(sim.on_car(c, |s| s.car_velocity().z));
        }
        assert!(pushed > 28.0 && sim.car_velocity().z < 45.0, "pushed to {pushed}, {} left", sim.car_velocity().z);
    }
}
