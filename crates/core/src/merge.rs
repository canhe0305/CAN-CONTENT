//! 匯入合併：把解析結果去重後接到 main.md 與 slides.json。原始檔案從不改動。
use crate::blocks::{analyze, Block};
use crate::drift::token_ratio;
use crate::history::canonical_json;
use crate::{assets, office, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

/// 解析時收集到的圖片。先算好 _assets 裡的檔名，確認匯入後才真正寫入。
pub struct Media {
    root: PathBuf,
    pub files: BTreeMap<String, Vec<u8>>,
}

impl Media {
    pub fn new(root: &Path) -> Self {
        Media { root: root.into(), files: BTreeMap::new() }
    }
    /// 不支援的格式回傳 None
    pub fn add(&mut self, bytes: Vec<u8>) -> Option<String> {
        let path = assets::name_for(&self.root, &bytes).ok()?;
        self.files.insert(path.clone(), bytes);
        Some(path)
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct SlideDraft {
    pub cover: bool,
    pub title: String,
    pub body: String,
    pub images: Vec<String>,
    pub notes: String,
}

/// 介面用 PDF.js 取出的結構；文字未轉義
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PdfItem {
    Heading { level: usize, text: String },
    Paragraph { text: String },
    Item { text: String },
    Image { bytes: Vec<u8> },
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Target {
    Main,
    Slides,
    Skip,
}

#[derive(Default)]
pub struct Source {
    pub name: String,
    pub md: String,
    pub slides: Vec<SlideDraft>,
    pub warnings: Vec<String>,
    pub error: Option<String>,
}

pub struct Draft {
    pub sources: Vec<Source>,
    pub media: Media,
}

fn name_of(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into()
}
pub fn kind_of(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "docx" => Some("docx"),
        "pptx" => Some("pptx"),
        "pdf" => Some("pdf"),
        _ => None,
    }
}

/// 專案根目錄裡可匯入的檔案，按檔名排序；略過 Office 的鎖定檔與隱藏檔
pub fn scan(root: &Path) -> Result<Vec<PathBuf>> {
    let dir = std::fs::read_dir(root).map_err(|e| format!("無法讀取資料夾：{e}"))?;
    let mut out: Vec<PathBuf> = dir
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && kind_of(p).is_some() && !name_of(p).starts_with(['~', '.']))
        .collect();
    out.sort();
    Ok(out)
}

impl Draft {
    pub fn new(root: &Path) -> Self {
        Draft { sources: vec![], media: Media::new(root) }
    }

    pub fn office(&mut self, path: &Path) {
        let mut s = Source { name: name_of(path), ..Source::default() };
        let read = std::fs::read(path).map_err(|e| format!("無法讀取：{e}"));
        let parsed = read.and_then(|bytes| match kind_of(path) {
            Some("docx") => office::docx(bytes, &mut self.media).map(|(md, w)| (md, vec![], w)),
            Some("pptx") => office::pptx(bytes, &mut self.media).map(|(slides, w)| (String::new(), slides, w)),
            _ => Err("不支援的格式".into()),
        });
        match parsed {
            Ok((md, slides, warnings)) => (s.md, s.slides, s.warnings) = (md, slides, warnings),
            Err(e) => s.error = Some(e),
        }
        self.sources.push(s);
    }

    pub fn pdf(&mut self, path: &Path, items: Vec<PdfItem>, warnings: Vec<String>, error: Option<String>) {
        let mut md: Vec<String> = vec![];
        let mut in_list = false;
        for i in items {
            let was = std::mem::replace(&mut in_list, matches!(i, PdfItem::Item { .. }));
            let block = match i {
                PdfItem::Heading { level, text } => {
                    format!("{} {}", "#".repeat(level.clamp(1, 6)), office::escape(text.trim()))
                }
                PdfItem::Paragraph { text } => office::guard(&office::escape(text.trim())),
                PdfItem::Item { text } => format!("- {}", office::guard(&office::escape(text.trim()))),
                PdfItem::Image { bytes } => self.media.add(bytes).map(|p| format!("![]({p})")).unwrap_or_default(),
            };
            match md.last_mut() {
                Some(list) if was && in_list => list.push_str(&format!("\n{block}")),
                _ if block.trim().is_empty() => {}
                _ => md.push(block),
            }
        }
        self.sources.push(Source { name: name_of(path), md: md.join("\n\n"), warnings, error, slides: vec![] });
    }
}

// ── 去重 ─────────────────────────────────────────────────

/// 太短的段落（「小結」「如下：」）重複出現很正常，要連前後文都相同才算重複
const MIN_EXACT: usize = 12;
const MIN_SIMILAR: usize = 20;
const SIMILAR: f64 = 0.6;
const LINKED: f64 = 0.6;

fn letters(s: &str) -> Vec<char> {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn shingles(s: &str) -> HashSet<[char; 3]> {
    letters(s).windows(3).map(|w| [w[0], w[1], w[2]]).collect()
}

#[derive(Debug, Clone, Serialize)]
pub struct Piece {
    pub file: String,
    pub text: String,
    /// (來源序號, 塊序號)；None 代表已在 main.md
    pub id: Option<(usize, usize)>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Pair {
    pub old: Piece,
    pub new: Piece,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Plan {
    /// 將接到 main.md 的塊數
    pub added: usize,
    /// 與別的檔案完全相同而略過的段落
    pub duplicates: Vec<Pair>,
    /// 高度相似，由用戶決定去留；預設都留
    pub similar: Vec<Pair>,
    pub slides: usize,
    /// slides.json 裡已有相同的頁，略過
    pub same_slides: usize,
    /// 自動掛上正文來源的頁數
    pub linked: usize,
    pub images: usize,
}

pub struct Merged {
    pub plan: Plan,
    /// None 代表不需要改動該檔案
    pub main: Option<String>,
    pub slides: Option<String>,
    /// 實際用到的圖片
    pub images: Vec<String>,
}

struct Entry {
    owner: usize,
    /// 前後內容塊的哈希；短段落靠它們判斷是不是同一處
    around: [Option<String>; 2],
    piece: Piece,
    size: usize,
}

/// 倒排索引：只和真的共享片段的塊比對，數千段也不會變成兩兩相乘
#[derive(Default)]
struct Index {
    entries: Vec<Entry>,
    postings: HashMap<[char; 3], Vec<usize>>,
    exact: HashMap<String, Vec<usize>>,
}

impl Index {
    fn add(&mut self, block: &Block, entry: Entry, set: &HashSet<[char; 3]>) {
        let i = self.entries.len();
        for s in set {
            self.postings.entry(*s).or_default().push(i);
        }
        self.exact.entry(block.hash.clone()).or_default().push(i);
        self.entries.push(entry);
    }

    fn same(&self, owner: usize, block: &Block, size: usize, around: &[Option<String>; 2]) -> Option<&Piece> {
        self.exact.get(&block.hash).into_iter().flatten().map(|i| &self.entries[*i]).find(|e| {
            let context = || e.around.iter().zip(around).any(|(a, b)| a.is_some() && a == b);
            e.owner != owner && (size >= MIN_EXACT || context())
        }).map(|e| &e.piece)
    }

    fn similar(&self, owner: usize, source: &str, set: &HashSet<[char; 3]>) -> Option<&Piece> {
        let mut hits: HashMap<usize, usize> = HashMap::new();
        for i in set.iter().filter_map(|s| self.postings.get(s)).flatten() {
            *hits.entry(*i).or_default() += 1;
        }
        let score = |i: usize, n: usize| n as f64 / (self.entries[i].size + set.len() - n).max(1) as f64;
        hits.into_iter()
            .filter(|(i, _)| self.entries[*i].owner != owner)
            .map(|(i, n)| (score(i, n), i))
            .filter(|(s, _)| *s >= SIMILAR)
            .max_by(|a, b| a.0.total_cmp(&b.0).then(b.1.cmp(&a.1)))
            .map(|(_, i)| &self.entries[i].piece)
            .filter(|p| token_ratio(&p.text, source) >= SIMILAR)
    }
}

fn around(blocks: &[Block], i: usize) -> [Option<String>; 2] {
    let content = |b: &&Block| b.block_type != "heading";
    [blocks[..i].iter().rev().find(content), blocks[i + 1..].iter().find(content)].map(|b| b.map(|b| b.hash.clone()))
}

/// 同一份檔案內部的重複屬於作者原意，只在不同檔案之間去重。
pub fn merge(draft: &Draft, main: Option<&str>, slides: Option<&str>, targets: &[Target], dropped: &[(usize, usize)]) -> Result<Merged> {
    const EXISTING: usize = usize::MAX;
    let target = |i: usize| targets.get(i).copied().unwrap_or(Target::Skip);
    let mut plan = Plan::default();
    let mut index = Index::default();
    let existing = analyze(main.unwrap_or("")).blocks;
    for (i, b) in existing.iter().enumerate().filter(|(_, b)| b.block_type != "heading") {
        let set = shingles(&b.source);
        let piece = Piece { file: "main.md".into(), text: b.source.clone(), id: None };
        index.add(b, Entry { owner: EXISTING, around: around(&existing, i), piece, size: set.len() }, &set);
    }

    let mut added: Vec<String> = vec![];
    for (si, s) in draft.sources.iter().enumerate().filter(|(i, _)| target(*i) == Target::Main) {
        let flat;
        let md = if s.slides.is_empty() {
            &s.md
        } else {
            flat = flatten(&s.slides);
            &flat
        };
        let blocks = analyze(md).blocks;
        let mut keep = vec![true; blocks.len()];
        for (bi, b) in blocks.iter().enumerate().filter(|(_, b)| b.block_type != "heading") {
            let size = letters(&b.source).len();
            let piece = Piece { file: s.name.clone(), text: b.source.clone(), id: Some((si, bi)) };
            let around = around(&blocks, bi);
            if let Some(old) = index.same(si, b, size, &around) {
                keep[bi] = false;
                plan.duplicates.push(Pair { old: old.clone(), new: piece });
                continue;
            }
            let set = shingles(&b.source);
            if size >= MIN_SIMILAR && b.block_type != "image" {
                if let Some(old) = index.similar(si, &b.source, &set) {
                    plan.similar.push(Pair { old: old.clone(), new: piece.clone() });
                }
            }
            keep[bi] = !dropped.contains(&(si, bi));
            index.add(b, Entry { owner: si, around, piece, size: set.len() }, &set);
        }
        // 整節內容都因重複而略過時，標題也不留空殼
        for i in 0..blocks.len() {
            let Some(h) = &blocks[i].heading else { continue };
            let end = (i + 1..blocks.len())
                .find(|&j| blocks[j].heading.as_ref().is_some_and(|x| x.level <= h.level))
                .unwrap_or(blocks.len());
            let mut content = (i + 1..end).filter(|&j| blocks[j].heading.is_none()).peekable();
            keep[i] = content.peek().is_none() || content.any(|j| keep[j]);
        }
        added.extend(blocks.into_iter().zip(keep).filter(|(_, k)| *k).map(|(b, _)| b.source));
    }

    plan.added = added.len();
    let new_main = (!added.is_empty()).then(|| {
        let old = main.unwrap_or("").trim_end();
        let crlf = old.contains("\r\n");
        let text = format!("{old}{}{}\n", if old.is_empty() { "" } else { "\n\n" }, added.join("\n\n"));
        if crlf { text.replace("\r\n", "\n").replace('\n', "\r\n") } else { text }
    });

    let drafts: Vec<&SlideDraft> = draft
        .sources
        .iter()
        .enumerate()
        .filter(|(i, _)| target(*i) == Target::Slides)
        .flat_map(|(_, s)| &s.slides)
        .collect();
    let new_slides = if drafts.is_empty() {
        None
    } else {
        let blocks = analyze(new_main.as_deref().or(main).unwrap_or("")).blocks;
        deck(slides, &drafts, &blocks, &mut plan)?
    };

    let images: Vec<String> = draft
        .media
        .files
        .keys()
        .filter(|p| [&new_main, &new_slides].iter().any(|t| t.as_ref().is_some_and(|t| t.contains(p.as_str()))))
        .cloned()
        .collect();
    plan.images = images.len();
    Ok(Merged { plan, main: new_main, slides: new_slides, images })
}

fn flatten(slides: &[SlideDraft]) -> String {
    let mut out = vec![];
    for s in slides {
        if !s.title.is_empty() {
            out.push(format!("{} {}", if s.cover { "#" } else { "##" }, office::escape(&s.title)));
        }
        out.push(s.body.clone());
        out.extend(s.images.iter().map(|p| format!("![]({p})")));
    }
    out.retain(|b| !b.trim().is_empty());
    out.join("\n\n")
}

/// 與投影片內容重合的正文塊。投影片通常是正文的縮寫，因此看「較短的一方有多少被包含」。
fn counterpart<'a>(s: &SlideDraft, blocks: &'a [Block], sets: &[HashSet<[char; 3]>]) -> Option<&'a Block> {
    let set = shingles(&s.body);
    if set.len() < MIN_EXACT {
        return None;
    }
    let score = |i: usize| {
        let both = set.intersection(&sets[i]).count() as f64;
        (both / set.len().min(sets[i].len()).max(1) as f64, both)
    };
    (0..blocks.len())
        .filter(|&i| blocks[i].heading.is_none() && sets[i].len() >= MIN_EXACT)
        .map(|i| (score(i), i))
        .filter(|((s, _), _)| *s >= LINKED)
        // 重合字數最多的才是真正的出處
        .max_by(|a, b| a.0 .1.total_cmp(&b.0 .1).then(b.1.cmp(&a.1)))
        .map(|(_, i)| &blocks[i])
}

fn deck(old: Option<&str>, drafts: &[&SlideDraft], blocks: &[Block], plan: &mut Plan) -> Result<Option<String>> {
    let mut deck: Value = match old {
        Some(t) => serde_json::from_str(t).map_err(|e| format!("slides.json 目前無法解析，未匯入：{e}"))?,
        None => json!({ "schema_version": 1, "title": drafts[0].title, "aspect": "16:9", "slides": [] }),
    };
    let slides = deck["slides"].as_array_mut().ok_or("slides.json 格式不符，未匯入")?;
    let number = |v: &Value| v["id"].as_str().and_then(|s| s.strip_prefix("s-")?.parse::<usize>().ok());
    let mut next = slides.iter().filter_map(number).max().unwrap_or(0);
    let sets: Vec<_> = blocks.iter().map(|b| shingles(&b.source)).collect();
    let text = |v: &Value, k: &str| v[k].as_str().unwrap_or("").to_string();
    let had: HashSet<_> = slides.iter().map(|s| (text(s, "title"), text(s, "body"), s["media"].to_string())).collect();
    for d in drafts {
        let inline = |images: &[String]| images.iter().map(|p| format!("![]({p})")).collect::<Vec<_>>();
        let mut body = vec![d.body.clone()];
        let (layout, media) = match (d.body.is_empty(), d.images.len()) {
            _ if d.cover => {
                body.extend(inline(&d.images));
                ("cover", vec![])
            }
            (_, 0) => ("text", vec![]),
            (false, _) => {
                body.extend(inline(&d.images[1..]));
                ("split", vec![d.images[0].clone()])
            }
            (true, 2..=4) => ("grid", d.images.clone()),
            (true, _) => {
                body = inline(&d.images);
                ("text", vec![])
            }
        };
        body.retain(|b| !b.is_empty());
        let mut s = json!({
            "layout": layout,
            "align": "left",
            "valign": if d.cover { "middle" } else { "top" },
            "density": "auto",
            "mode": "standalone",
            "origin": "imported_pptx",
            "title": d.title,
            "body": body.join("\n\n"),
            "snapshot": "",
            "notes": d.notes,
        });
        match media.as_slice() {
            [] => {}
            [one] => s["media"] = json!(one),
            many => s["media"] = json!(many),
        }
        if had.contains(&(text(&s, "title"), text(&s, "body"), s["media"].to_string())) {
            plan.same_slides += 1;
            continue;
        }
        next += 1;
        plan.slides += 1;
        s["id"] = json!(format!("s-{next:03}"));
        if let Some(b) = counterpart(d, blocks, &sets) {
            plan.linked += 1;
            s["mode"] = json!("distill");
            s["snapshot"] = json!(b.source);
            s["source"] = json!({
                "heading_path": b.heading_path,
                "block_type": b.block_type,
                "ordinal": b.ordinal,
                "hash": b.hash,
            });
        }
        slides.push(s);
    }
    Ok((plan.slides > 0).then(|| canonical_json(&deck)))
}
