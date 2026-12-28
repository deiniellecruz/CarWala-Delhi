//! The binary messages of a circuit race, little endian. The game's half, with
//! the layout spelled out, is src/race/link/wire.ts. Reading never panics: a
//! message that is too short, too long or out of range is simply `None`.

/// Raised when the messages change; a page with another number is asked to reload.
pub const PROTOCOL: u32 = 2;
pub const DOWN_FRAME: u8 = 0x81;
pub const DOWN_STANDINGS: u8 = 0x82;
pub const DOWN_HIT: u8 = 0x83;
pub const DOWN_PONG: u8 = 0x84;

pub const POSE: usize = 24;
pub const EXTRAS: u8 = 16;
pub const JUMPED: u8 = 32;
/// Middle of the circuit's venue in the world.
const ORIGIN: [f32; 2] = [0.0, 11000.0];

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take<const N: usize>(&mut self) -> Option<[u8; N]> {
        let (a, rest) = self.0.split_first_chunk::<N>()?;
        self.0 = rest;
        Some(*a)
    }
    fn u8(&mut self) -> Option<u8> {
        self.take::<1>().map(|b| b[0])
    }
    fn u16(&mut self) -> Option<u16> {
        self.take().map(u16::from_le_bytes)
    }
    fn u32(&mut self) -> Option<u32> {
        self.take().map(u32::from_le_bytes)
    }
    fn f32(&mut self) -> Option<f32> {
        self.take().map(f32::from_le_bytes).filter(|v| v.is_finite())
    }
    fn vec3(&mut self) -> Option<[f32; 3]> {
        Some([self.f32()?, self.f32()?, self.f32()?])
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CarState {
    pub slot: u8,
    pub jumped: bool,
    /// Passed on as it is.
    pub pose: [u8; POSE],
    pub extras: Option<[u8; 3]>,
}

fn i24(b: &[u8]) -> i32 {
    i32::from_le_bytes([0, b[0], b[1], b[2]]) >> 8
}

impl CarState {
    /// World metres.
    pub fn pos(&self) -> [f32; 3] {
        let p = &self.pose;
        [i24(&p[0..3]) as f32 / 512.0 + ORIGIN[0], i16::from_le_bytes([p[3], p[4]]) as f32 / 256.0, i24(&p[5..8]) as f32 / 512.0 + ORIGIN[1]]
    }
    /// m/s along x and z.
    pub fn speed(&self) -> [f32; 2] {
        let v = |i: usize| f32::from(i16::from_le_bytes([self.pose[i], self.pose[i + 1]])) / 256.0;
        [v(13), v(17)]
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Report {
    pub slot: u8,
    pub lap: u8,
    pub s: f64,
    pub tyre: u8,
    pub pit: bool,
    pub out: bool,
    pub stops: Option<u8>,
    pub penalty: f64,
    /// Race time, s.
    pub t: f64,
    pub lap_time: Option<f64>,
}

#[derive(Debug, PartialEq)]
pub enum Up {
    /// `t`: the server's clock (ms, wrapping) as the sender knows it, when these poses were true.
    State { round: u8, ack: u16, t: u32, cars: Vec<CarState> },
    Progress { round: u8, reports: Vec<Report> },
    /// `when`: the time of the contact (server's clock, u32) and how long it went on (u16), passed on as they are.
    Hit { from: u8, to: u8, impulse: [f32; 3], point: [f32; 3], when: [u8; 6] },
    Ping([u8; 8]),
    Watch(u8),
}

const MAX: u8 = crate::entry::MAX_RACERS as u8;

pub fn read(b: &[u8]) -> Option<Up> {
    let mut r = Reader(b);
    let m = match r.u8()? {
        1 => {
            let (round, ack, t, n) = (r.u8()?, r.u16()?, r.u32()?, r.u8()?);
            if n > MAX {
                return None;
            }
            let mut cars = Vec::with_capacity(n.into());
            for _ in 0..n {
                let head = r.u8()?;
                let slot = head & 15;
                if slot >= MAX {
                    return None;
                }
                cars.push(CarState { slot, jumped: head & JUMPED != 0, pose: r.take()?, extras: if head & EXTRAS != 0 { Some(r.take()?) } else { None } });
            }
            Up::State { round, ack, t, cars }
        }
        2 => {
            let (round, n) = (r.u8()?, r.u8()?);
            if n > MAX {
                return None;
            }
            let mut reports = Vec::with_capacity(n.into());
            for _ in 0..n {
                let (slot, lap, s, bits, stops, penalty, t, took) = (r.u8()?, r.u8()?, r.u16()?, r.u8()?, r.u8()?, r.u16()?, r.u32()? as i32, r.u32()?);
                r.u8()?;
                if slot >= MAX || bits & 7 > 4 {
                    return None;
                }
                reports.push(Report {
                    slot, lap, s: f64::from(s) / 10.0, tyre: bits & 7, pit: bits & 8 != 0, out: bits & 16 != 0, stops: (bits & 32 != 0).then_some(stops),
                    penalty: f64::from(penalty) / 10.0, t: f64::from(t) / 1000.0, lap_time: (bits & 64 != 0).then_some(f64::from(took) / 1000.0),
                });
            }
            Up::Progress { round, reports }
        }
        3 => Up::Hit { from: r.u8().filter(|s| *s < MAX)?, to: r.u8().filter(|s| *s < MAX)?, impulse: r.vec3()?, point: r.vec3()?, when: r.take()? },
        4 => Up::Ping(r.take()?),
        5 => Up::Watch(r.u8()?),
        _ => return None,
    };
    r.0.is_empty().then_some(m)
}

/// A turn in 5 bytes: which part of the quaternion is the largest, and the other three in 12 bits each.
fn turn(q: [f32; 4]) -> [u8; 5] {
    let n = q.iter().map(|v| v * v).sum::<f32>().sqrt();
    let q = if n > 1e-6 && n.is_finite() { q.map(|v| v / n) } else { [0.0, 0.0, 0.0, 1.0] };
    let big = (1..4).fold(0, |b, i| if q[i].abs() > q[b].abs() { i } else { b });
    let sign = if q[big] < 0.0 { -1.0 } else { 1.0 };
    let (mut bits, mut at) = (big as u64, 2);
    for (_, v) in q.iter().enumerate().filter(|(i, _)| *i != big) {
        let v = (v * sign * std::f32::consts::SQRT_2 * 2047.0).round().clamp(-2047.0, 2047.0) as i64 + 2048;
        bits |= (v as u64) << at;
        at += 12;
    }
    let b = bits.to_le_bytes();
    [b[0], b[1], b[2], b[3], b[4]]
}

/// The city's free roam: id, place, turn, speed and the sender's clock of each car, 23 bytes instead of about 85
/// as text. src/net/pack.ts reads it.
pub fn city_states(cars: &[(u64, [f32; 3], [f32; 4], f32, f64)]) -> Vec<u8> {
    let mut b = Vec::with_capacity(2 + cars.len() * 23);
    b.extend([0x91, cars.len().min(255) as u8]);
    for (id, p, q, v, stamp) in cars.iter().take(255) {
        b.extend((*id as u32).to_le_bytes());
        b.extend(&((p[0] * 128.0).round().clamp(-8_388_607.0, 8_388_607.0) as i32).to_le_bytes()[..3]);
        b.extend(((p[1] * 64.0).round() as i16).to_le_bytes());
        b.extend(&((p[2] * 128.0).round().clamp(-8_388_607.0, 8_388_607.0) as i32).to_le_bytes()[..3]);
        b.extend(turn(*q));
        b.extend(((v * 100.0).round() as i16).to_le_bytes());
        b.extend((stamp.max(0.0).round() as u32).to_le_bytes());
    }
    b
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::{Rng, SeedableRng, rngs::StdRng};

    #[test]
    fn reads_what_the_game_writes() {
        // One car at (1.5, 2, 10998): x 768, y 512, z -1024 in the units of the wire.
        let mut b = vec![1, 7, 0x34, 0x12, 1, 0, 0, 0, 1, 3 | EXTRAS];
        b.extend([0x00, 0x03, 0x00, 0x00, 0x02, 0x00, 0xfc, 0xff]);
        b.extend([0; POSE - 8]);
        b.extend([9, 8, 7]);
        let Some(Up::State { round: 7, ack: 0x1234, t: 1, cars }) = read(&b) else { panic!() };
        assert_eq!((cars[0].slot, cars[0].pos(), cars[0].extras), (3, [1.5, 2.0, 10998.0], Some([9, 8, 7])));
        b.push(0);
        assert_eq!(read(&b), None, "nothing may be left over");
        b.truncate(b.len() - 2);
        assert_eq!(read(&b), None, "nothing may be missing");
    }

    #[test]
    fn city_cars_are_packed() {
        let b = city_states(&[(7, [1.0, -2.0, -300.0], [0.0, 0.6, 0.0, -0.8], 12.5, 99.6)]);
        assert_eq!(b.len(), 25);
        assert_eq!(b[..6], [0x91, 1, 7, 0, 0, 0]);
        assert_eq!((b[6..9].to_vec(), b[9..11].to_vec(), b[11..14].to_vec()), (vec![128, 0, 0], vec![0x80, 0xff], vec![0, 0x6a, 0xff]));
        // The largest is w (3); the others with its sign turned: 0, -0.6, 0.
        let bits = u64::from_le_bytes([b[14], b[15], b[16], b[17], b[18], 0, 0, 0]);
        assert_eq!((bits & 3, bits >> 2 & 4095, bits >> 14 & 4095, bits >> 26 & 4095), (3, 2048, 2048 - 1737, 2048));
        assert_eq!((b[19..21].to_vec(), b[21..25].to_vec()), (vec![0xe2, 4], vec![100, 0, 0, 0]));
        city_states(&[(u64::MAX, [f32::NAN; 3], [f32::NAN; 4], f32::INFINITY, f64::NAN)]);
    }

    #[test]
    fn rubbish_never_panics() {
        let mut rng = StdRng::seed_from_u64(1);
        let mut read_some = 0;
        for _ in 0..200_000 {
            let n = rng.gen_range(0..320);
            let mut b: Vec<u8> = (0..n).map(|_| rng.r#gen()).collect();
            if n > 0 && rng.gen_bool(0.9) {
                b[0] = rng.gen_range(0..7);
            }
            if n > 9 && rng.gen_bool(0.5) {
                b[8] = rng.gen_range(0..12);
            }
            if let Some(m) = read(&b) {
                read_some += 1;
                if let Up::Hit { impulse, point, .. } = m {
                    assert!(impulse.iter().chain(&point).all(|v| v.is_finite()));
                }
            }
        }
        assert!(read_some > 0);
    }
}
