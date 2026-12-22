//! 逐段對齊兩份正文：右邊的每一段對應左邊哪一段，不受增刪與搬動影響。
use crate::blocks::{analyze, Block};
use crate::drift::{shingles, token_ratio};
use serde::Serialize;
use similar::{Algorithm, DiffOp};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Passage {
    pub text: String,
    /// 1 起算、含首尾
    pub start: usize,
    pub end: usize,
    /// 標題層級；不是標題則為 None
    pub level: Option<u8>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Counterpart {
    #[serde(flatten)]
    pub passage: Passage,
    /// 左邊對應段落的序號
    pub link: Option<usize>,
    pub same: bool,
    /// 對得上，但在兩邊的先後位置不同
    pub moved: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Comparison {
    pub left: Vec<Passage>,
    pub right: Vec<Counterpart>,
    /// 是同一份內容的不同版本，而不是碰巧有幾段相同的兩份文件
    pub related: bool,
}

/// 低於這個相似度就視為兩段不同的內容
const RELATED: f64 = 0.35;
/// 太短的段落（「小結」「如下：」）與標題重複出現很正常，要前後文也對得上才算同一處
const SHORT: usize = 12;
const VERSION: f64 = 0.3;

fn is_heading(b: &Block) -> bool {
    b.heading.is_some()
}

pub fn align(left: &str, right: &str) -> Comparison {
    let (a, b) = (analyze(left).blocks, analyze(right).blocks);
    let hashes = |v: &[Block]| v.iter().map(|b| b.hash.clone()).collect::<Vec<_>>();
    // to[右] = 左
    let mut to: Vec<Option<usize>> = vec![None; b.len()];
    let mut taken = vec![false; a.len()];

    // 1. 順序一致的相同段落
    for op in similar::capture_diff_slices(Algorithm::Myers, &hashes(&a), &hashes(&b)) {
        if let DiffOp::Equal { old_index, new_index, len } = op {
            for k in 0..len {
                to[new_index + k] = Some(old_index + k);
                taken[old_index + k] = true;
            }
        }
    }
    // 2. 被搬到別處的相同段落
    let mut rest: HashMap<&str, Vec<usize>> = HashMap::new();
    for i in (0..a.len()).rev().filter(|&i| !taken[i]) {
        rest.entry(&a[i].hash).or_default().push(i);
    }
    for j in 0..b.len() {
        if to[j].is_none() {
            if let Some(i) = rest.get_mut(b[j].hash.as_str()).and_then(Vec::pop) {
                to[j] = Some(i);
                taken[i] = true;
            }
        }
    }
    // 3. 改寫過的段落。倒排索引讓每段只和真的共享片段的對象比，數千段也不會變成兩兩相乘
    let open = |b: &Block| b.block_type != "image";
    let sets: HashMap<usize, _> =
        (0..a.len()).filter(|&i| !taken[i] && open(&a[i])).map(|i| (i, shingles(&a[i].source))).collect();
    let mut postings: HashMap<&str, Vec<usize>> = HashMap::new();
    for (i, set) in &sets {
        for s in set {
            postings.entry(s).or_default().push(*i);
        }
    }
    let mut scored = vec![];
    for j in (0..b.len()).filter(|&j| to[j].is_none() && open(&b[j])) {
        let set = shingles(&b[j].source);
        let mut hits: HashMap<usize, usize> = HashMap::new();
        for i in set.iter().filter_map(|s| postings.get(s.as_str())).flatten() {
            *hits.entry(*i).or_default() += 1;
        }
        for (i, both) in hits {
            let n = sets[&i].len();
            if is_heading(&a[i]) != is_heading(&b[j]) {
                continue;
            }
            let mut score = both as f64 / (n + set.len() - both).max(1) as f64;
            // 短句改幾個字，片段就幾乎全變，改用逐詞比對
            if score < RELATED && n.min(set.len()) < 40 && n.max(set.len()) < 80 {
                score = token_ratio(&a[i].source, &b[j].source) * 0.7;
            }
            if score >= RELATED {
                scored.push((score, i, j));
            }
        }
    }
    // 由最像的開始配對，分數相同時取位置最近的
    scored.sort_by(|x, y| y.0.total_cmp(&x.0).then(x.1.abs_diff(x.2).cmp(&y.1.abs_diff(y.2))).then((x.1, x.2).cmp(&(y.1, y.2))));
    for (_, i, j) in scored {
        if to[j].is_none() && !taken[i] {
            to[j] = Some(i);
            taken[i] = true;
        }
    }

    // 4. 短段落與標題：鄰居沒有一起對上，就只是碰巧相同
    let letters = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).count();
    let short = |b: &Block| is_heading(b) || letters(&b.source) < SHORT;
    let neighbours = |i: usize, j: usize| {
        (i > 0 && j > 0 && to[j - 1] == Some(i - 1)) || (j + 1 < b.len() && to[j + 1] == Some(i + 1))
    };
    let mut link: Vec<Option<usize>> =
        (0..b.len()).map(|j| to[j].filter(|&i| !short(&b[j]) || neighbours(i, j))).collect();

    // 交叉的配對裡，不在最長遞增序列上的就是被搬動的
    let matched: Vec<(usize, usize)> = link.iter().enumerate().filter_map(|(j, i)| Some((j, (*i)?))).collect();
    let steady = increasing(&matched.iter().map(|m| m.1).collect::<Vec<_>>());
    let mut moved = vec![false; b.len()];
    for (m, steady) in matched.iter().zip(steady) {
        moved[m.0] = !steady;
    }
    // 5. 左邊只有一份、右邊重複出現的長段落，也算左邊已經有了
    let first: HashMap<&str, usize> = a.iter().enumerate().rev().map(|(i, b)| (b.hash.as_str(), i)).collect();
    for j in 0..b.len() {
        if link[j].is_none() && !short(&b[j]) {
            link[j] = first.get(b[j].hash.as_str()).copied();
            moved[j] = link[j].is_some();
        }
    }

    let content = (0..b.len()).filter(|&j| !is_heading(&b[j]));
    let (all, known) = content.fold((0, 0), |(n, k), j| (n + 1, k + link[j].is_some() as usize));
    let passage = |b: &Block| Passage {
        text: b.source.clone(),
        start: b.start_line,
        end: b.end_line,
        level: b.heading.as_ref().map(|h| h.level),
    };
    Comparison {
        related: all > 0 && known as f64 / all as f64 >= VERSION,
        left: a.iter().map(passage).collect(),
        right: (0..b.len())
            .map(|j| Counterpart {
                passage: passage(&b[j]),
                link: link[j],
                same: link[j].is_some_and(|i| a[i].hash == b[j].hash),
                moved: moved[j],
            })
            .collect(),
    }
}

/// 標出最長遞增子序列的成員
fn increasing(v: &[usize]) -> Vec<bool> {
    let mut tails: Vec<usize> = vec![];
    let mut prev = vec![None; v.len()];
    for i in 0..v.len() {
        let at = tails.partition_point(|&t| v[t] < v[i]);
        prev[i] = at.checked_sub(1).map(|k| tails[k]);
        if at == tails.len() { tails.push(i) } else { tails[at] = i }
    }
    let mut keep = vec![false; v.len()];
    let mut at = tails.last().copied();
    while let Some(i) = at {
        keep[i] = true;
        at = prev[i];
    }
    keep
}
