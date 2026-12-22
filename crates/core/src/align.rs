//! 逐段對齊兩份正文：哪一段對應哪一段，不受增刪與搬動影響。
use crate::blocks::{analyze, Block};
use crate::drift::{jaccard, shingles, token_ratio};
use serde::Serialize;
use similar::{Algorithm, DiffOp};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Passage {
    pub text: String,
    pub kind: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Row {
    pub left: Option<Passage>,
    pub right: Option<Passage>,
    pub same: bool,
    /// 內容對得上，但在兩邊的位置不同
    pub moved: bool,
}

/// 低於這個相似度就視為兩段不同的內容
const RELATED: f64 = 0.35;

pub fn align(left: &str, right: &str) -> Vec<Row> {
    let (a, b) = (analyze(left).blocks, analyze(right).blocks);
    let hashes = |v: &[Block]| v.iter().map(|b| b.hash.clone()).collect::<Vec<_>>();
    let mut pair: Vec<Option<usize>> = vec![None; a.len()];
    let mut taken = vec![false; b.len()];
    let link = |i: usize, j: usize, pair: &mut Vec<Option<usize>>, taken: &mut Vec<bool>| {
        if pair[i].is_none() && !taken[j] {
            pair[i] = Some(j);
            taken[j] = true;
        }
    };

    // 1. 順序一致的相同段落
    for op in similar::capture_diff_slices(Algorithm::Myers, &hashes(&a), &hashes(&b)) {
        if let DiffOp::Equal { old_index, new_index, len } = op {
            (0..len).for_each(|k| link(old_index + k, new_index + k, &mut pair, &mut taken));
        }
    }
    // 2. 被搬到別處的相同段落
    let mut rest: HashMap<&str, Vec<usize>> = HashMap::new();
    for j in (0..b.len()).rev().filter(|&j| !taken[j]) {
        rest.entry(&b[j].hash).or_default().push(j);
    }
    for i in 0..a.len() {
        if pair[i].is_none() {
            if let Some(j) = rest.get_mut(a[i].hash.as_str()).and_then(Vec::pop) {
                link(i, j, &mut pair, &mut taken);
            }
        }
    }
    // 3. 改寫過的段落：由最像的開始配對，分數相同時取位置最近的
    let left_over: Vec<_> = (0..a.len()).filter(|&i| pair[i].is_none()).map(|i| (i, shingles(&a[i].source))).collect();
    let right_over: Vec<_> = (0..b.len()).filter(|&j| !taken[j]).map(|j| (j, shingles(&b[j].source))).collect();
    let mut scored = vec![];
    for (i, x) in &left_over {
        for (j, y) in &right_over {
            if (a[*i].block_type == "heading") != (b[*j].block_type == "heading") {
                continue;
            }
            let mut score = jaccard(x, y);
            // 短句改幾個字，片段就幾乎全變，改用逐詞比對
            if score < RELATED && x.len().min(y.len()) < 40 && x.len().max(y.len()) < 80 {
                score = token_ratio(&a[*i].source, &b[*j].source) * 0.7;
            }
            if score >= RELATED {
                scored.push((score, i.abs_diff(*j), *i, *j));
            }
        }
    }
    scored.sort_by(|x, y| y.0.total_cmp(&x.0).then(x.1.cmp(&y.1)));
    for (_, _, i, j) in scored {
        link(i, j, &mut pair, &mut taken);
    }

    // 交叉的配對裡，不在最長遞增序列上的就是被搬動的
    let matched: Vec<(usize, usize)> = pair.iter().enumerate().filter_map(|(i, j)| Some((i, (*j)?))).collect();
    let steady = increasing(&matched.iter().map(|m| m.1).collect::<Vec<_>>());
    let moved: Vec<usize> = matched.iter().zip(steady).filter(|(_, s)| !s).map(|(m, _)| m.0).collect();

    let passage = |b: &Block| Some(Passage { text: b.source.clone(), kind: b.block_type });
    // 左欄決定順序；只有右欄才有的段落，接在它右欄的前一段後面
    let mut after: HashMap<Option<usize>, Vec<usize>> = HashMap::new();
    let mut anchor = None;
    for j in 0..b.len() {
        if taken[j] {
            anchor = Some(j);
        } else {
            after.entry(anchor).or_default().push(j);
        }
    }
    let extra = |anchor: Option<usize>, out: &mut Vec<Row>| {
        for &j in after.get(&anchor).into_iter().flatten() {
            out.push(Row { left: None, right: passage(&b[j]), same: false, moved: false });
        }
    };
    let mut out = vec![];
    extra(None, &mut out);
    for i in 0..a.len() {
        out.push(Row {
            left: passage(&a[i]),
            right: pair[i].and_then(|j| passage(&b[j])),
            same: pair[i].is_some_and(|j| a[i].hash == b[j].hash),
            moved: moved.contains(&i),
        });
        if pair[i].is_some() {
            extra(pair[i], &mut out);
        }
    }
    out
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
