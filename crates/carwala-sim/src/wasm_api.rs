//! Raw C-ABI exports for the browser. Everything is numbers in and pointers
//! to fixed buffers out, so the client needs no generated JS glue and nothing
//! is allocated per frame.

use crate::params::PARAMS;
use crate::race::{self, ridx, Tune};
use crate::sim::{Sim, CAR_INFO_LEN, STATE_LEN};
use crate::tire::Surface;
use rapier3d::prelude::{Pose, Rotation, Vector};
use std::cell::RefCell;

std::thread_local! {
    static SIM: RefCell<Option<Box<Sim>>> = const { RefCell::new(None) };
}

fn with<R>(f: impl FnOnce(&mut Sim) -> R) -> R {
    SIM.with(|s| f(s.borrow_mut().as_mut().expect("sim_init not called")))
}

/// For calls about one car: the one picked with `sim_select` (0, the player's, unless a race has more).
fn car<R>(f: impl FnOnce(&mut Sim) -> R) -> R {
    with(|s| match s.selected() {
        0 => f(s),
        i => s.on_car(i, f),
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_init(dt: f32) {
    SIM.with(|s| *s.borrow_mut() = Some(Box::new(Sim::new(dt))));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_state_len() -> u32 {
    STATE_LEN as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_car_info_len() -> u32 {
    CAR_INFO_LEN as u32
}

/// Stable for the life of the sim (the Sim is boxed and never moved).
#[unsafe(no_mangle)]
pub extern "C" fn sim_state_ptr() -> *const f32 {
    with(|s| s.car_buffers(s.selected()).0)
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_car_info_ptr() -> *const f32 {
    with(|s| s.car_buffers(s.selected()).1)
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn sim_add_box(
    hx: f32, hy: f32, hz: f32, x: f32, y: f32, z: f32, qx: f32, qy: f32, qz: f32, qw: f32, surface: u32,
) -> u32 {
    with(|s| {
        s.add_static_box(
            Vector::new(hx, hy, hz),
            Vector::new(x, y, z),
            Rotation::from_xyzw(qx, qy, qz, qw),
            Surface::from_u128(surface as u128),
        )
    })
}

/// Shifts the world's origin by (dx, dy, dz): the car keeps its motion (see `Sim::shift_origin`).
#[unsafe(no_mangle)]
pub extern "C" fn sim_shift_origin(dx: f32, dy: f32, dz: f32) {
    with(|s| s.shift_origin(Vector::new(dx, dy, dz)));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_spawn(x: f32, y: f32, z: f32, yaw: f32) {
    car(|s| s.set_spawn(Vector::new(x, y, z), yaw));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_reset_car() {
    car(|s| s.reset_car());
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_input(throttle: f32, brake: f32, steer: f32, handbrake: u32) {
    car(|s| {
        s.input.throttle = throttle;
        s.input.brake = brake;
        s.input.steer = steer;
        s.input.handbrake = handbrake != 0;
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_step() {
    with(|s| s.step());
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_params_json_ptr() -> *const u8 {
    with(|s| s.params_json.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_params_json_len() -> u32 {
    with(|s| s.params_json.len() as u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_param_count() -> u32 {
    PARAMS.len() as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_param_get(i: u32) -> f32 {
    car(|s| s.param(i as usize))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_param_set(i: u32, v: f32) {
    car(|s| s.set_param(i as usize, v));
}

/// 0 Arcade, 1 Simulation, 2 Drift.
#[unsafe(no_mangle)]
pub extern "C" fn sim_apply_preset(id: u32) {
    car(|s| s.apply_preset(id));
}

std::thread_local! {
    /// Shared upload buffer for bulk data (mesh colliders), in 32-bit words so
    /// JS can view it as Float32Array / Uint32Array. JS asks for a size, writes
    /// into the returned pointer, then calls the consuming function.
    static SCRATCH: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
}

/// Returns a 4-byte aligned pointer to at least `bytes` of scratch memory.
/// May grow WASM memory, so JS must rebuild its views after calling this.
#[unsafe(no_mangle)]
pub extern "C" fn sim_scratch(bytes: u32) -> *mut u32 {
    SCRATCH.with(|s| {
        let mut s = s.borrow_mut();
        let words = (bytes as usize).div_ceil(4);
        if s.len() < words {
            s.resize(words, 0);
        }
        s.as_mut_ptr()
    })
}

/// Adds a static triangle mesh read from scratch: `n_verts` × xyz f32, then
/// `n_tris` × 3 u32 indices. Returns an id for `sim_remove_static` (0 = rejected).
/// `surface`: the low byte is the `Surface`; bit 8 (0x100) marks a smooth prop (see
/// `Sim::add_static_trimesh_ex`).
#[unsafe(no_mangle)]
pub extern "C" fn sim_add_trimesh(n_verts: u32, n_tris: u32, surface: u32) -> u32 {
    let (vertices, indices) = SCRATCH.with(|s| {
        let s = s.borrow();
        let floats = n_verts as usize * 3;
        if s.len() < floats + n_tris as usize * 3 {
            return (Vec::new(), Vec::new());
        }
        let f = |i: usize| f32::from_bits(s[i]);
        let vertices = (0..n_verts as usize).map(|v| Vector::new(f(v * 3), f(v * 3 + 1), f(v * 3 + 2))).collect();
        let indices = (0..n_tris as usize)
            .map(|t| [s[floats + t * 3], s[floats + t * 3 + 1], s[floats + t * 3 + 2]])
            .filter(|t| t.iter().all(|&i| i < n_verts))
            .collect();
        (vertices, indices)
    });
    with(|s| s.add_static_trimesh_ex(vertices, indices, Surface::from_u128((surface & 0xff) as u128), surface & 0x100 != 0))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_remove_static(id: u32) -> u32 {
    with(|s| s.remove_static(id) as u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_ground_surface(surface: u32) {
    with(|s| s.set_ground_surface(Surface::from_u128(surface as u128)));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_add_npc(hx: f32, hy: f32, hz: f32) -> u32 {
    with(|s| s.add_npc(Vector::new(hx, hy, hz)))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_remove_npc(id: u32) -> u32 {
    with(|s| s.remove_npc(id) as u32)
}

/// Poses for `n` NPCs from the scratch buffer: [id, x, y, z, yaw] as f32 each.
#[unsafe(no_mangle)]
pub extern "C" fn sim_set_npc_poses(n: u32) {
    let data: Vec<f32> = SCRATCH.with(|b| b.borrow().iter().take(n as usize * 5).map(|w| f32::from_bits(*w)).collect());
    with(|s| {
        for c in data.chunks_exact(5) {
            s.set_npc_pose(c[0] as u32, Vector::new(c[1], c[2], c[3]), c[4]);
        }
    })
}

/// One component (0 x, 1 y, 2 z) of the car's velocity.
#[unsafe(no_mangle)]
pub extern "C" fn sim_car_velocity(axis: u32) -> f32 {
    car(|s| {
        let v = s.car_velocity();
        [v.x, v.y, v.z][axis.min(2) as usize]
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_apply_car_impulse(ix: f32, iy: f32, iz: f32, px: f32, py: f32, pz: f32) {
    car(|s| s.apply_car_impulse(Vector::new(ix, iy, iz), Vector::new(px, py, pz)))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_conditions(power_scale: f32, wetness: f32) {
    car(|s| s.set_conditions(power_scale, wetness))
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_set_car_dims(hx: f32, hy: f32, hz: f32, wb_front: f32, wb_rear: f32, track: f32, mount_y: f32, wheel_radius: f32) {
    car(|s| s.set_car_dims(Vector::new(hx, hy, hz), wb_front, wb_rear, track, mount_y, wheel_radius))
}

/// Distance along a ray (unit `d`) to the first static, ground or NPC it hits within `max` m,
/// ignoring the player's car; −1 if nothing. The hit's normal is then in `sim_ray_normal`.
#[unsafe(no_mangle)]
pub extern "C" fn sim_raycast(ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32, max: f32) -> f32 {
    with(|s| match s.raycast(Vector::new(ox, oy, oz), Vector::new(dx, dy, dz), max) {
        Some((t, n)) => {
            RAY_NORMAL.with(|r| *r.borrow_mut() = [n.x, n.y, n.z]);
            t
        }
        None => -1.0,
    })
}

std::thread_local! {
    static RAY_NORMAL: RefCell<[f32; 3]> = const { RefCell::new([0.0, 1.0, 0.0]) };
}

/// One component (0 x, 1 y, 2 z) of the last `sim_raycast` hit's surface normal.
#[unsafe(no_mangle)]
pub extern "C" fn sim_ray_normal(axis: u32) -> f32 {
    RAY_NORMAL.with(|r| r.borrow()[axis.min(2) as usize])
}

// ---- Circuit racing (src/race.rs). Calls about a car mean the selected one. ----

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_len() -> u32 {
    ridx::LEN as u32
}

/// Stable for as long as the car exists.
#[unsafe(no_mangle)]
pub extern "C" fn sim_race_ptr() -> *const f32 {
    with(|s| s.car_buffers(s.selected()).2)
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_select(i: u32) {
    with(|s| s.select(i as usize));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_add_car() -> u32 {
    with(|s| s.add_car())
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_remove_car(i: u32) {
    with(|s| s.remove_car(i as usize));
}

/// Leads the selected car along a path driven elsewhere (`on` 0: lets go of it).
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn sim_car_follow(on: u32, x: f32, y: f32, z: f32, qx: f32, qy: f32, qz: f32, qw: f32, vx: f32, vy: f32, vz: f32) {
    with(|s| {
        let to = (on != 0).then(|| (Pose::from_parts(Vector::new(x, y, z), Rotation::from_xyzw(qx, qy, qz, qw).normalize()), Vector::new(vx, vy, vz)));
        s.follow(s.selected(), to)
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_car_ghost(on: u32) {
    car(|s| s.set_ghost(on != 0));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_place_car(x: f32, y: f32, z: f32, yaw: f32, speed: f32) {
    car(|s| s.place(Vector::new(x, y, z), yaw, speed));
}

/// Blows since the last call: how many, and then `sim_hits_ptr` has 8 numbers for each (see `Sim::hits`).
#[unsafe(no_mangle)]
pub extern "C" fn sim_hits_take() -> u32 {
    with(|s| {
        TAKEN.with(|t| {
            let mut t = t.borrow_mut();
            t.clear();
            t.append(&mut s.hits);
            (t.len() / 8) as u32
        })
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_hits_ptr() -> *const f32 {
    TAKEN.with(|t| t.borrow().as_ptr())
}

std::thread_local! {
    static TUNE: RefCell<Tune> = RefCell::new(Tune::default());
    static TAKEN: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
}

/// The circuit's set-up for the selected car, piece by piece, then `sim_race_tune_end`.
#[unsafe(no_mangle)]
pub extern "C" fn sim_race_tune_begin(pace: f32, gears: u32) {
    TUNE.with(|t| *t.borrow_mut() = Tune { pace: pace.clamp(3.0, 120.0), gears: vec![1.0; gears.min(10) as usize], ..Default::default() });
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_tune_param(i: u32, v: f32) {
    TUNE.with(|t| t.borrow_mut().params.push((i as usize, v)));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_tune_extra(i: u32, v: f32) {
    TUNE.with(|t| t.borrow_mut().set_extra(i, v));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_tune_gear(i: u32, ratio: f32) {
    TUNE.with(|t| {
        if let Some(g) = t.borrow_mut().gears.get_mut(i as usize) {
            *g = ratio;
        }
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_tune_end() {
    let tune = TUNE.with(|t| t.borrow().clone());
    car(|s| s.set_tune(tune));
}

/// `kind` 0 soft .. 4 wet, −1 back to the city.
#[unsafe(no_mangle)]
pub extern "C" fn sim_race_tyres(kind: i32, wear_scale: f32) {
    car(|s| s.set_race(usize::try_from(kind).ok(), wear_scale));
}

/// Runs `f` on the selected car's race, if it is in one.
fn racing(f: impl FnOnce(&mut race::Race)) {
    car(|s| {
        if let Some(r) = &mut s.car.race {
            f(r);
        }
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_track(water: f32, track_temp: f32, air_temp: f32) {
    racing(|r| r.set_track(water, track_temp, air_temp));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_air(drag: f32, down: f32, wx: f32, wz: f32) {
    racing(|r| r.set_air(drag, down, Vector::new(wx, 0.0, wz)));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_damage(front: f32, rear: f32, left: f32, right: f32, engine: f32, lost: u32) {
    racing(|r| r.set_damage([front, rear, left, right, engine], lost));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_limiter(speed: f32) {
    racing(|r| r.limiter = speed.max(0.0));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_fuel(kg: f32) {
    car(|s| s.set_fuel(kg));
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_wear(i: u32, wear: f32, surface: f32, core: f32) {
    racing(|r| {
        if let Some(w) = r.wheels.get_mut(i as usize) {
            (w.wear, w.surface, w.core) = (wear.clamp(0.0, 1.0), surface, core);
        }
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_race_model(what: u32, kind: u32, a: f32, b: f32, c: f32, d: f32) -> f32 {
    race::model(what, kind as usize, a, b, c, d)
}
