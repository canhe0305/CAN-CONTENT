//! 原檔讀出來的每一塊，對到現在正文的哪一塊。只認先後次序不變的；重複的段落靠位置分辨。
use can_content_core::blocks::Block;
use similar::{Algorithm, DiffOp};
use std::collections::HashMap;

/// 超過這麼多對就只比前後錯開不遠的（整份尋找取代的長文），再多就放棄
const PAIRS: usize = 1 << 20;
const DRIFT: isize = 64;

/// 相鄰兩字為一片，排好序
pub(crate) fn grams(s: &str) -> Vec<u64> {
    let mut last = 0u64;
    let mut out: Vec<u64> = s
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| (std::mem::replace(&mut last, c as u64) << 32) | c as u64)
        .collect();
    out.sort_unstable();
    out
}

pub(crate) fn alike(a: &[u64], b: &[u64]) -> f32 {
    let (mut i, mut j, mut both) = (0, 0, 0);
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            _ => (i, j, both) = (i + 1, j + 1, both + 1),
        }
    }
    2.0 * both as f32 / (a.len() + b.len()).max(1) as f32
}

pub(crate) fn kind(b: &Block) -> (&'static str, u8) {
    (b.block_type, b.heading.as_ref().map_or(0, |h| h.level))
}

/// (原檔, 正文)；只有一邊的就是刪掉或新加的
pub(crate) type Pair = (Option<usize>, Option<usize>);

pub(crate) fn pair(a: &[Block], b: &[Block]) -> Vec<Pair> {
    // 頭尾相同的先對掉，中間再以兩邊都只出現一次的段落分段
    let head = a.iter().zip(b).take_while(|(x, y)| x.hash == y.hash).count();
    let tail = a[head..].iter().rev().zip(b[head..].iter().rev()).take_while(|(x, y)| x.hash == y.hash).count();
    let (ae, be) = (a.len() - tail, b.len() - tail);
    let mut count: HashMap<&str, (usize, usize)> = HashMap::new();
    a[head..ae].iter().for_each(|x| count.entry(&x.hash).or_default().0 += 1);
    b[head..be].iter().for_each(|x| count.entry(&x.hash).or_default().1 += 1);
    let single = |v: &[Block], end: usize| (head..end).filter(|&i| count[v[i].hash.as_str()] == (1, 1)).collect::<Vec<_>>();
    let (ua, ub) = (single(a, ae), single(b, be));
    let hashes = |v: &[Block], u: &[usize]| u.iter().map(|&i| v[i].hash.clone()).collect::<Vec<_>>();
    let mut fixed = vec![];
    for op in similar::capture_diff_slices(Algorithm::Myers, &hashes(a, &ua), &hashes(b, &ub)) {
        if let DiffOp::Equal { old_index, new_index, len } = op {
            fixed.extend((0..len).map(|k| (ua[old_index + k], ub[new_index + k])));
        }
    }
    fixed.push((ae, be));
    let mut out: Vec<Pair> = (0..head).map(|i| (Some(i), Some(i))).collect();
    let (mut i, mut j) = (head, head);
    for (x, y) in fixed {
        between(a, b, i..x, j..y, &mut out);
        if x < ae {
            out.push((Some(x), Some(y)));
        }
        (i, j) = (x + 1, y + 1);
    }
    out.extend((0..tail).map(|k| (Some(ae + k), Some(be + k))));
    out
}

/// 代價最小的對法：改寫比一刪一加便宜，越像越便宜
fn between(a: &[Block], b: &[Block], x: std::ops::Range<usize>, y: std::ops::Range<usize>, out: &mut Vec<Pair>) {
    let (n, m) = (x.len(), y.len());
    // 只算對角線附近這一帶：j - i 在 lo..=hi 之間
    let slant = m as isize - n as isize;
    let (lo, hi) = if n * m <= PAIRS { (-(n as isize), m as isize) } else { (slant.min(0) - DRIFT, slant.max(0) + DRIFT) };
    let w = (hi - lo + 1) as usize;
    if n * m == 0 || (n + 1) * w > PAIRS * 8 {
        out.extend(x.map(|i| (Some(i), None)));
        out.extend(y.map(|j| (None, Some(j))));
        return;
    }
    let ga: Vec<_> = x.clone().map(|i| grams(&a[i].source)).collect();
    let gb: Vec<_> = y.clone().map(|j| grams(&b[j].source)).collect();
    let swap = |i: usize, j: usize| {
        let (p, q) = (&a[x.start + i], &b[y.start + j]);
        let like = alike(&ga[i], &gb[j]);
        match kind(p) == kind(q) {
            _ if p.hash == q.hash => 0.0,
            true => 2.0 - 2.0 * like,
            false if like > 0.5 => 2.1 - 2.0 * like,
            false => 9.0,
        }
    };
    let at = |i: usize, j: usize| {
        let k = j as isize - i as isize;
        (lo..=hi).contains(&k).then(|| i * w + (k - lo) as usize)
    };
    // 由後往前算，走的時候就是順的
    let mut cost = vec![f32::MAX; (n + 1) * w];
    let mut step = vec![0u8; (n + 1) * w];
    for i in (0..=n).rev() {
        let (from, to) = ((i as isize + lo).max(0) as usize, (i as isize + hi).min(m as isize));
        for j in (from..(to + 1).max(0) as usize).rev() {
            let Some(here) = at(i, j) else { continue };
            if i == n && j == m {
                cost[here] = 0.0;
                continue;
            }
            let after = |i: usize, j: usize| if i > n || j > m { f32::MAX } else { at(i, j).map_or(f32::MAX, |k| cost[k]) };
            let mut best = (f32::MAX, 0);
            if i < n && j < m {
                best = (after(i + 1, j + 1) + swap(i, j), 0);
            }
            for (next, way) in [(after(i + 1, j) + 1.0, 1), (after(i, j + 1) + 1.0, 2)] {
                if next < best.0 {
                    best = (next, way);
                }
            }
            (cost[here], step[here]) = best;
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < n || j < m {
        let (left, right) = (Some(x.start + i), Some(y.start + j));
        match step[at(i, j).unwrap()] {
            0 => {
                out.push((left, right));
                (i, j) = (i + 1, j + 1);
            }
            1 => {
                out.push((left, None));
                i += 1;
            }
            _ => {
                out.push((None, right));
                j += 1;
            }
        }
    }
}
