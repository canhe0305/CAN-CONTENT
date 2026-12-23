//! 視窗流進圓裡的曲線與時間（純計算）。單位是點，原點在左上角。
//!
//! 整個視窗切成許多細條。每一條的兩側落在同兩條 S 上：一條從視窗的上緣到圓，一條從下緣到圓。
//! q 是走了多少：0 是視窗原來的樣子，1 是全部進了圓。回來時同一條路倒著走。

use crate::place::Rect;

/// 進去與出來各多久（秒）
pub const IN: f64 = 0.42;
pub const OUT: f64 = 0.4;

pub type Point = (f64, f64);

/// 兩端的速度與彎曲都是零：接在直線上看不出接縫
fn ease(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}
fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

#[derive(Clone, Copy, Debug)]
pub struct Flow {
    /// 沿著流的方向：離圓最遠的邊、最近的邊、圓心
    far: f64,
    near: f64,
    end: f64,
    /// 橫切的方向：兩條邊，與圓心
    sides: (f64, f64),
    aim: f64,
    /// 進到圓裡時半邊有多寬；一定要比圓小，才藏得住
    tip: f64,
    /// 視窗又窄又在圓的正上方或正下方時，直著流才不會擰成一條線
    pub upright: bool,
}

impl Flow {
    pub fn new(win: Rect, spot: Point, r: f64) -> Self {
        let farther = |a: f64, b: f64, c: f64| if (a - c).abs() > (b - c).abs() { (a, b) } else { (b, a) };
        let (x, y) = ((win.x, win.x + win.w), (win.y, win.y + win.h));
        let (level, plumb) = (farther(x.0, x.1, spot.0), farther(y.0, y.1, spot.1));
        let (dx, dy) = ((level.0 - spot.0).abs().max(1.0), (plumb.0 - spot.1).abs().max(1.0));
        let upright = dx / dy < 0.6 * dy / dx;
        let ((far, near), end, sides, aim) = if upright { (plumb, spot.1, x, spot.0) } else { (level, spot.0, y, spot.1) };
        Flow { far, near, end, sides, aim, tip: r * 0.5, upright }
    }

    /// 內容的第 u 份（0 是離圓最遠的那一邊，1 是最近的）這時在哪裡：沿著流的位置，與兩側
    pub fn cut(&self, u: f64, q: f64) -> (f64, f64, f64) {
        if q <= 0.0 {
            return (mix(self.far, self.near, u), self.sides.0, self.sides.1);
        }
        // 靠近圓的那一端先伸過去，另一端慢一點才動，越走越快
        let head = mix(self.near, self.end, ease(q / 0.42));
        let t = ((q - 0.04) / 0.96).clamp(0.0, 1.0);
        let tail = mix(self.far, self.end, t * t * (0.25 + 0.75 * t));
        let at = mix(tail, head, u);
        let z = ((at - self.far) / (self.end - self.far)).clamp(0.0, 1.0);
        // 越近的越早收窄
        let bend = ease(q * 2.9 - 0.45 * (1.0 - z)) * ease(z);
        (at, mix(self.sides.0, self.aim - self.tip, bend), mix(self.sides.1, self.aim + self.tip, bend))
    }

    /// 內容上的一點（橫、直各 0 到 1）這時在螢幕的哪裡
    pub fn point(&self, u: f64, v: f64, q: f64) -> Point {
        let (at, a, b) = self.cut(u, q);
        let across = mix(a, b, v);
        if self.upright { (across, at) } else { (at, across) }
    }

    /// 離圓最遠的那一邊是不是左邊（直著流時是上面）
    pub fn forward(&self) -> bool {
        self.far < self.near
    }
}

/// 進去：q 跟著時間走。中途才開始的從那裡接下去
pub fn sink(from: f64, t: f64) -> f64 {
    mix(from, 1.0, (t / sink_time(from)).clamp(0.0, 1.0))
}
/// 出來：最後慢慢停住
pub fn rise(from: f64, t: f64) -> f64 {
    let t = (t / rise_time(from)).clamp(0.0, 1.0);
    from * (1.0 - t) * (1.0 - 0.45 * t)
}
/// 只剩一半的路也不會只用一半的時間，中途折返才不會突然變快
pub fn sink_time(from: f64) -> f64 {
    IN * (1.0 - from).max(0.01).sqrt()
}
pub fn rise_time(from: f64) -> f64 {
    OUT * from.max(0.01).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    const WIN: Rect = Rect { x: 100.0, y: 60.0, w: 1200.0, h: 800.0 };
    const SPOTS: [Point; 4] = [(1440.0, 300.0), (30.0, 300.0), (1440.0, 80.0), (30.0, 900.0)];

    #[test]
    fn starts_as_the_window_and_ends_inside_the_circle() {
        for spot in SPOTS {
            let f = Flow::new(WIN, spot, 24.0);
            for i in 0..=20 {
                let u = f64::from(i) / 20.0;
                let (at, a, b) = f.cut(u, 0.0);
                assert!((100.0..=1300.0).contains(&at) && a == 60.0 && b == 860.0);
                let (at, a, b) = f.cut(u, 1.0);
                for y in [a, b] {
                    assert!((at - spot.0).hypot(y - spot.1) < 24.0, "{at} {y}");
                }
            }
        }
    }

    #[test]
    fn no_step_is_a_jump_and_nothing_turns_back() {
        for spot in SPOTS {
            let f = Flow::new(WIN, spot, 24.0);
            let steps = 240;
            for i in 0..=20 {
                let u = f64::from(i) / 20.0;
                let mut last = f.cut(u, 0.0);
                for k in 1..=steps {
                    let now = f.cut(u, f64::from(k) / f64::from(steps));
                    assert!((now.0 - last.0).abs() < 40.0 && (now.1 - last.1).abs() < 40.0 && (now.2 - last.2).abs() < 40.0);
                    assert!(now.2 - now.1 >= 23.9 && now.2 - now.1 <= last.2 - last.1 + 1e-6); // 只會越來越窄
                    last = now;
                }
            }
        }
    }

    /// 邊緣是一條曲線：斜率一點一點變，沒有折角
    #[test]
    fn the_edge_has_no_kinks() {
        let f = Flow::new(WIN, SPOTS[0], 24.0);
        for k in 1..=40 {
            let q = f64::from(k) / 40.0;
            let line: Vec<_> = (0..=400).map(|i| f.cut(f64::from(i) / 400.0, q)).collect();
            let turn: Vec<f64> = line.windows(2).filter(|w| w[1].0 - w[0].0 > 0.05).map(|w| ((w[1].1 - w[0].1) / (w[1].0 - w[0].0)).atan()).collect();
            assert!(turn.windows(2).all(|t| (t[1] - t[0]).abs() < 0.06), "{q}");
        }
    }

    #[test]
    fn a_small_window_above_or_below_the_circle_flows_upright() {
        assert!(!Flow::new(WIN, SPOTS[0], 24.0).upright);
        let f = Flow::new(Rect { x: 1100.0, y: 520.0, w: 320.0, h: 380.0 }, (1440.0, 200.0), 24.0);
        assert!(f.upright && !f.forward());
        assert_eq!(f.point(0.0, 0.0, 0.0), (1100.0, 900.0));
    }

    #[test]
    fn time_runs_both_ways_and_can_turn_midway() {
        assert_eq!((sink(0.0, 0.0), sink(0.0, IN)), (0.0, 1.0));
        assert_eq!((rise(1.0, 0.0), rise(1.0, OUT)), (1.0, 0.0));
        assert_eq!(rise(0.4, 0.0), 0.4);
        assert_eq!(sink(0.4, sink_time(0.4)), 1.0);
        assert_eq!(rise(0.4, rise_time(0.4)), 0.0);
        assert!((1..=100).all(|i| rise(1.0, OUT * f64::from(i) / 100.0) < rise(1.0, OUT * f64::from(i - 1) / 100.0)));
    }
}
