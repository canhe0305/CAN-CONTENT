//! 投影片來源的漂移比對。先找相同哈希，再以全文相似度找最像的塊；
//! 位置只用來輔助判斷，因此刪掉一段不會讓下一段被誤認成「已更新」。
use crate::blocks::{is_cjk, slugify, Block};
use serde::{Deserialize, Serialize};
use similar::TextDiff;
use std::collections::HashSet;

#[derive(Debug, Clone, Deserialize)]
pub struct SourceRef {
    #[serde(default)]
    pub heading_path: Vec<String>,
    #[serde(default)]
    pub block_type: String,
    #[serde(default)]
    pub ordinal: usize,
    #[serde(default)]
    pub hash: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Card {
    pub id: String,
    #[serde(default)]
    pub title: String,
    pub source: Option<SourceRef>,
    #[serde(default)]
    pub snapshot: String,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Unbound,
    Matched,
    Modified,
    Split,
    Missing,
}

#[derive(Debug, Clone, Serialize)]
pub struct Link {
    pub id: String,
    pub status: Status,
    /// 對應塊的索引；Split 時為相鄰兩塊的第一塊
    pub block: Option<usize>,
    pub slug: String,
}

pub(crate) fn shingles(s: &str) -> HashSet<String> {
    let c: Vec<char> = s.chars().filter(|c| !c.is_whitespace()).flat_map(char::to_lowercase).collect();
    if c.len() < 3 {
        return HashSet::from([c.into_iter().collect()]);
    }
    c.windows(3).map(|w| w.iter().collect()).collect()
}

pub(crate) fn jaccard(a: &HashSet<String>, b: &HashSet<String>) -> f64 {
    let both = a.intersection(b).count();
    both as f64 / (a.len() + b.len() - both).max(1) as f64
}

/// 中日韓逐字、其他按詞
fn tokens(s: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut open = false;
    for c in s.chars() {
        if is_cjk(c) {
            out.push(c.into());
            open = false;
        } else if c.is_alphanumeric() {
            if !open {
                out.push(String::new());
            }
            out.last_mut().unwrap().extend(c.to_lowercase());
            open = true;
        } else {
            open = false;
        }
    }
    out
}

pub(crate) fn token_ratio(a: &str, b: &str) -> f64 {
    let (a, b) = (tokens(a), tokens(b));
    TextDiff::from_slices(
        &a.iter().map(String::as_str).collect::<Vec<_>>(),
        &b.iter().map(String::as_str).collect::<Vec<_>>(),
    )
    .ratio() as f64
}

const MODIFIED: f64 = 0.45;
const SPLIT: f64 = 0.65;
/// 兩塊合起來必須明顯比單塊更像，才算「一拆二」
const SPLIT_GAIN: f64 = 0.15;
/// 短句改動時 shingle 幾乎全變，原位置的塊改用逐詞比對補救
const IN_PLACE: f64 = 0.5;

pub fn resolve(blocks: &[Block], cards: &[Card]) -> Vec<Link> {
    let sets: Vec<_> = blocks.iter().map(|b| shingles(&b.source)).collect();
    cards
        .iter()
        .map(|card| {
            let (status, block) = match &card.source {
                None => (Status::Unbound, None),
                Some(s) => locate(blocks, &sets, s, &card.snapshot),
            };
            Link { id: card.id.clone(), status, block, slug: slugify(&card.title) }
        })
        .collect()
}

fn locate(
    blocks: &[Block],
    sets: &[HashSet<String>],
    src: &SourceRef,
    snapshot: &str,
) -> (Status, Option<usize>) {
    let nearness = |b: &Block| {
        let path = b.heading_path == src.heading_path;
        let place = path && b.block_type == src.block_type && b.ordinal == src.ordinal;
        (place, path)
    };
    let exact = (0..blocks.len())
        .filter(|&i| blocks[i].hash == src.hash)
        .max_by_key(|&i| (nearness(&blocks[i]), std::cmp::Reverse(i)));
    if let Some(i) = exact {
        return (Status::Matched, Some(i));
    }
    if snapshot.trim().is_empty() {
        return (Status::Missing, None);
    }

    let want = shingles(snapshot);
    let heading = src.block_type == "heading";
    let eligible = |i: usize| (blocks[i].block_type == "heading") == heading;
    let mut single: Option<(f64, usize)> = None;
    let mut in_place = None;
    for i in (0..blocks.len()).filter(|&i| eligible(i)) {
        let score = jaccard(&want, &sets[i]);
        let near = nearness(&blocks[i]);
        // 相似度相同時才讓位置決定
        let better = single.is_none_or(|(s, j)| (score, near) > (s, nearness(&blocks[j])));
        if better {
            single = Some((score, i));
        }
        if near.0 && token_ratio(snapshot, &blocks[i].source) >= IN_PLACE {
            in_place = Some(i);
        }
    }
    let best = single.map_or(0.0, |s| s.0);
    let pair = (1..blocks.len())
        .filter(|&i| !heading && eligible(i) && eligible(i - 1))
        .map(|i| (jaccard(&want, &sets[i - 1].union(&sets[i]).cloned().collect()), i - 1))
        .max_by(|a, b| a.0.total_cmp(&b.0));
    match (pair, single, in_place) {
        (Some((p, i)), _, _) if p >= SPLIT && p >= best + SPLIT_GAIN => (Status::Split, Some(i)),
        (_, Some((s, i)), _) if s >= MODIFIED => (Status::Modified, Some(i)),
        (_, _, Some(i)) => (Status::Modified, Some(i)),
        _ => (Status::Missing, None),
    }
}
