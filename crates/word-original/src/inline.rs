//! 一段裡的字：從 Markdown 取出來、對到原檔、找出改了哪些，再決定新的字接在哪一小段後面。
use crate::sheet::{Edit, Spot};
use crate::why::Why;
use can_content_core::blocks::is_cjk;
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use similar::{Algorithm, DiffOp};
use std::collections::HashMap;
use std::ops::Range;

#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub(crate) struct Look {
    pub(crate) bold: bool,
    pub(crate) italic: bool,
    pub(crate) strike: bool,
    pub(crate) code: bool,
    pub(crate) href: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub(crate) enum What {
    Char(char),
    Break,
    Picture(String),
    Note(String),
    Html(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub(crate) struct Unit {
    pub(crate) what: What,
    pub(crate) look: Look,
}

impl Unit {
    fn letter(&self) -> bool {
        matches!(self.what, What::Char(c) if c.is_alphanumeric())
    }
    /// 空白，或會被折成空白的換行
    fn gap(&self) -> bool {
        matches!(self.what, What::Break) || matches!(self.what, What::Char(c) if c.is_whitespace())
    }
    /// 讀 Word 時，粗斜體會把首尾的標點留在標記外，所以標點本身的粗斜體不算數
    fn loose(mut self) -> Self {
        if !self.letter() {
            self.look = Look { href: self.look.href, ..Look::default() };
        }
        self
    }
}

/// 與 core 的 `blocks.rs` 相同
fn options() -> Options {
    Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_FOOTNOTES | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS
}

fn wide(c: char) -> bool {
    is_cjk(c) || matches!(c as u32, 0x3000..=0x303F | 0xFF00..=0xFFEF)
}

/// 每個標題與段落裡的字，以起始行號為鍵
pub(crate) fn read(md: &str) -> HashMap<usize, Vec<Unit>> {
    let lines: Vec<usize> = std::iter::once(0).chain(md.match_indices('\n').map(|(i, _)| i + 1)).collect();
    let mut out = HashMap::new();
    let (mut depth, mut heading, mut line) = (0, false, None);
    let mut units: Vec<Unit> = vec![];
    let mut looks = vec![Look::default()];
    let mut picture: Option<String> = None;
    let mut soft = false;
    for (event, range) in Parser::new_ext(md, options()).into_offset_iter() {
        let mut look = looks.last().unwrap().clone();
        let mut add = |what: What, look: Look| {
            // 中文之間的折行不是空格，其餘的折行是
            if std::mem::take(&mut soft) {
                let before = units.last().is_some_and(|u: &Unit| matches!(u.what, What::Char(c) if wide(c)));
                if !(before && matches!(what, What::Char(c) if wide(c))) {
                    units.push(Unit { what: What::Char(' '), look: look.clone() });
                }
            }
            units.push(Unit { what, look });
        };
        match event {
            Event::Start(tag) => {
                match tag {
                    Tag::Heading { .. } | Tag::Paragraph if depth == 0 => {
                        heading = matches!(tag, Tag::Heading { .. });
                        line = Some(lines.partition_point(|&s| s <= range.start));
                    }
                    Tag::Strong => look.bold = !heading,
                    Tag::Emphasis => look.italic = true,
                    Tag::Strikethrough => look.strike = true,
                    Tag::Link { dest_url, .. } => look.href = Some(dest_url.to_string()),
                    Tag::Image { dest_url, .. } => picture = Some(format!("{dest_url}\n")),
                    _ => {}
                }
                looks.push(look);
                depth += 1;
            }
            Event::End(tag) => {
                looks.pop();
                depth -= 1;
                if tag == TagEnd::Image {
                    if let Some(p) = picture.take() {
                        add(What::Picture(p), look);
                    }
                }
                if depth == 0 {
                    soft = false;
                    let done = std::mem::take(&mut units);
                    if let Some(line) = line.take() {
                        out.insert(line, done);
                    }
                }
            }
            Event::Text(t) => match &mut picture {
                Some(p) => p.push_str(&t),
                None => t.chars().for_each(|c| add(What::Char(c), look.clone())),
            },
            Event::Code(t) => {
                look.code = true;
                t.chars().for_each(|c| add(What::Char(c), look.clone()));
            }
            Event::SoftBreak => soft = true,
            Event::HardBreak => add(What::Break, Look::default()),
            Event::FootnoteReference(id) => add(What::Note(id.to_string()), Look::default()),
            Event::InlineHtml(t) => add(What::Html(t.to_string()), Look::default()),
            _ => {}
        }
    }
    out
}

/// 比對讀回來的結果用：連續空白算一個，站內連結只看是不是連結（改標題會連帶改網址）
pub(crate) fn fold(units: &[Unit]) -> Vec<Unit> {
    let mut out: Vec<Unit> = vec![];
    for u in units {
        let mut u = u.clone().loose();
        if u.look.href.as_deref().is_some_and(|h| h.starts_with('#')) {
            u.look.href = Some("#".into());
        }
        if u.what == What::Break {
            while out.last().is_some_and(|l| l.gap() && l.what != What::Break) {
                out.pop();
            }
        } else if u.gap() {
            if out.last().is_none_or(Unit::gap) {
                continue;
            }
            u.what = What::Char(' ');
            u.look = Look::default();
        }
        out.push(u);
    }
    while out.last().is_some_and(Unit::gap) {
        out.pop();
    }
    out
}

/// Markdown 的每個字對到原檔的哪幾個。有一個字對不上就整段放棄
fn locate(md: &[Unit], spots: &[Spot]) -> Option<Vec<Range<usize>>> {
    let atom = |s: &Spot| !matches!(s.unit.what, What::Char(_) | What::Break);
    let solid = |s: &Spot| !atom(s) && !s.unit.gap();
    let mut j = 0;
    let mut out = Vec::with_capacity(md.len());
    for (i, u) in md.iter().enumerate() {
        if u.gap() {
            while spots.get(j).is_some_and(atom) {
                j += 1;
            }
            let from = j;
            spots.get(j).filter(|s| s.unit.gap())?;
            j += 1;
            if !md.get(i + 1).is_some_and(Unit::gap) {
                while spots.get(j).is_some_and(|s| s.unit.gap()) {
                    j += 1;
                }
            }
            out.push(from..j);
            continue;
        }
        let same = |s: &Spot| match (&u.what, &s.unit.what) {
            (What::Char(a), What::Char(b)) => a == b,
            (What::Picture(_), What::Picture(_)) | (What::Note(_), What::Note(_)) => true,
            _ => false,
        };
        while !same(spots.get(j)?) {
            if solid(&spots[j]) {
                return None;
            }
            j += 1;
        }
        out.push(j..j + 1);
        j += 1;
    }
    (!spots[j..].iter().any(solid)).then_some(out)
}

/// 外文以詞為單位，中文逐字
fn tokens(units: &[Unit]) -> Vec<(Range<usize>, Vec<Unit>)> {
    let word = |u: &Unit| matches!(u.what, What::Char(c) if c.is_alphanumeric() && !is_cjk(c));
    let mut out: Vec<(Range<usize>, Vec<Unit>)> = vec![];
    for (i, u) in units.iter().enumerate() {
        match out.last_mut() {
            Some((r, t)) if word(u) && word(&units[i - 1]) && units[i - 1].look == u.look => {
                r.end = i + 1;
                t.push(u.clone());
            }
            _ => out.push((i..i + 1, vec![u.clone().loose()])),
        }
    }
    out
}

fn said(units: &[Unit]) -> String {
    units.iter().filter_map(|u| if let What::Char(c) = u.what { Some(c) } else { None }).collect()
}

/// 把一段改成新的樣子要動原檔的哪些字。空的代表字沒有變
pub(crate) fn edits(old: &[Unit], new: &[Unit], spots: &[Spot], heading: bool) -> Result<Vec<Edit>, Why> {
    let (a, b) = (tokens(old), tokens(new));
    let keys = |t: &[(Range<usize>, Vec<Unit>)]| t.iter().map(|t| t.1.clone()).collect::<Vec<_>>();
    // 相鄰的刪與加合成一處
    let mut hunks: Vec<(Range<usize>, Range<usize>)> = vec![];
    for op in similar::capture_diff_slices(Algorithm::Myers, &keys(&a), &keys(&b)) {
        if matches!(op, DiffOp::Equal { .. }) {
            continue;
        }
        let (o, n) = (op.old_range(), op.new_range());
        match hunks.last_mut() {
            Some(h) if h.0.end == o.start && h.1.end == n.start => (h.0.end, h.1.end) = (o.end, n.end),
            _ => hunks.push((o, n)),
        }
    }
    if hunks.is_empty() {
        return Ok(vec![]);
    }
    // 緊貼標點、標準 Markdown 認不出的粗體，畫面上仍是粗體，不能當成星號寫進去
    let count = |mark: &str| (said(old).matches(mark).count(), said(new).matches(mark).count());
    let (stars, waves) = (count("*"), count("~~"));
    if stars.1 > stars.0 + 1 || waves.1 > waves.0 {
        return Err(Why::Format);
    }
    let map = locate(old, spots).ok_or(Why::Unknown)?;
    let start = |t: &[(Range<usize>, Vec<Unit>)], i: usize, end: usize| t.get(i).map_or(end, |t| t.0.start);
    let mut out = vec![];
    for (o, n) in hunks {
        // 字一樣、樣子不一樣，就是改了格式
        let gone = &a[o.clone()];
        for t in b[n.clone()].iter().filter(|t| t.1[0].letter()) {
            let mut same = gone.iter().filter(|g| said(&g.1) == said(&t.1)).peekable();
            if same.peek().is_some() && same.all(|g| g.1 != t.1) {
                return Err(Why::Format);
            }
        }
        let mut cut = start(&a, o.start, old.len())..start(&a, o.end, old.len());
        let mut put = &new[start(&b, n.start, new.len())..start(&b, n.end, new.len())];
        // 一個詞可能分在兩小段裡，頭尾沒變的字留在原處
        let same = |x: &Unit, y: &Unit| x.clone().loose() == y.clone().loose();
        while !cut.is_empty() && put.first().is_some_and(|u| same(u, &old[cut.start])) {
            (cut.start, put) = (cut.start + 1, &put[1..]);
        }
        while !cut.is_empty() && put.last().is_some_and(|u| same(u, &old[cut.end - 1])) {
            (cut.end, put) = (cut.end - 1, &put[..put.len() - 1]);
        }
        for u in old[cut.clone()].iter().chain(put) {
            match u.what {
                What::Char(_) => {}
                What::Break => return Err(Why::Break),
                What::Picture(_) => return Err(Why::Picture),
                What::Note(_) => return Err(Why::Note),
                What::Html(_) => return Err(Why::Format),
            }
        }
        for u in cut.clone() {
            for s in &spots[map[u].clone()] {
                let (t, i) = s.at.filter(|_| s.why.is_none()).ok_or(s.why.unwrap_or(Why::Special))?;
                out.push(Edit::Drop(t, i));
            }
        }

        // 可以接的地方：被換掉的字、左邊的字、右邊的字
        let mut near: Vec<(&Spot, usize, &Unit)> = vec![];
        for u in cut.clone() {
            near.extend(spots[map[u].clone()].iter().map(|s| (s, 0, &old[u])));
        }
        if let Some(u) = cut.start.checked_sub(1).filter(|u| matches!(old[*u].what, What::Char(_))) {
            near.push((&spots[map[u].end - 1], 1, &old[u]));
        }
        if let Some(u) = old.get(cut.end).filter(|u| matches!(u.what, What::Char(_))) {
            near.push((&spots[map[cut.end].start], 0, u));
        }
        let shut = near.iter().find_map(|(s, ..)| s.why);
        near.retain(|(s, ..)| s.why.is_none() && s.at.is_some());
        let mut from = 0;
        while from < put.len() {
            let len = put[from..].iter().take_while(|u| u.look == put[from].look).count();
            let part = &put[from..from + len];
            let want = &part[0].look;
            let link = |u: &Unit| u.look.href == want.href;
            let exact = |s: &Spot| {
                let l = &s.unit.look;
                (heading || l.bold == want.bold) && l.italic == want.italic && l.strike == want.strike && !want.code
            };
            let spot = near.iter().find(|(s, _, u)| link(u) && exact(s));
            let spot = spot.or_else(|| near.iter().find(|(_, _, u)| link(u) && !want.code && !part.iter().any(Unit::letter)));
            let Some((s, after, _)) = spot else {
                return Err(if near.is_empty() { shut.unwrap_or(Why::Place) } else { Why::Format });
            };
            let (t, i) = s.at.unwrap();
            out.push(Edit::Put(t, i + after, said(part)));
            from += len;
        }
    }
    Ok(out)
}
