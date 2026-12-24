//! 匯入：把 Word、PowerPoint、PDF 解析成正文與投影片。正文的去留由用戶在對照畫面決定。原始檔案從不改動。
use crate::language::say;
use crate::blocks::{analyze, Block};
use crate::history::canonical_json;
use crate::noise::{self, Noise};
use crate::{assets, office, powerpoint, word, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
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
    pub path: PathBuf,
    /// Word 檔原封不動的內容，讀到的就是這一份；其他格式是空的
    pub original: Vec<u8>,
    pub md: String,
    pub slides: Vec<SlideDraft>,
    pub warnings: Vec<String>,
    pub error: Option<String>,
    pub noise: Noise,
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
        "md" | "markdown" | "txt" => Some("md"),
        _ => None,
    }
}

/// 專案根目錄裡可匯入的檔案，按檔名排序；略過 Office 的鎖定檔、隱藏檔與已經匯入過的原版
pub fn scan(root: &Path) -> Result<Vec<PathBuf>> {
    let dir = std::fs::read_dir(root).map_err(|e| say(format!("無法讀取資料夾：{e}"), format!("Can’t read the folder: {e}")))?;
    let mut out: Vec<PathBuf> = dir
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && kind_of(p).is_some_and(|k| k != "md") && !name_of(p).starts_with(['~', '.']) && !crate::versions::is_original(&name_of(p)))
        .collect();
    // 檔名不可信（可能是亂碼或隨手取的），最近改過的排最前面，成為正文
    out.sort();
    out.sort_by_key(|p| std::cmp::Reverse(p.metadata().and_then(|m| m.modified()).ok()));
    Ok(out)
}

impl Draft {
    pub fn new(root: &Path) -> Self {
        Draft { sources: vec![], media: Media::new(root) }
    }

    pub fn office(&mut self, path: &Path) {
        let mut s = Source { name: name_of(path), path: path.into(), ..Source::default() };
        let read = std::fs::read(path).map_err(|e| say(format!("無法讀取：{e}"), format!("Can’t read it: {e}")));
        let parsed = read.inspect(|bytes| s.noise = noise::read(bytes)).and_then(|bytes| match kind_of(path) {
            Some("docx") => {
                let done = word::read(&bytes, &mut self.media).map(|(md, w)| (md, vec![], w));
                s.original = bytes;
                done
            }
            Some("pptx") => powerpoint::read(&bytes, &mut self.media).map(|(slides, w)| (String::new(), slides, w)),
            Some("md") => String::from_utf8(bytes)
                .map(|t| (t.trim_start_matches('\u{feff}').replace("\r\n", "\n").trim().to_string(), vec![], vec![]))
                .map_err(|_| say("不是 UTF-8 編碼的文字檔", "Not a UTF-8 text file").into()),
            _ => Err(say("不支援的格式", "This format isn’t supported").into()),
        });
        match parsed {
            Ok((md, slides, warnings)) => (s.md, s.slides, s.warnings) = (md, slides, warnings),
            Err(e) => s.error = Some(e),
        }
        let text = s.text() + &s.slides.iter().map(|x| x.notes.as_str()).collect::<String>();
        let images = self.media.files.iter().filter(|(p, _)| text.contains(p.as_str()));
        s.noise.images = images.count();
        s.noise.kept = (text.len() as u64).min(s.noise.total);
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
        self.sources.push(Source { name: name_of(path), path: path.into(), md: md.join("\n\n"), warnings, error, ..Source::default() });
    }
}

impl Source {
    /// 併入正文時的 Markdown；投影片拍平成標題與段落
    pub fn text(&self) -> String {
        if self.slides.is_empty() { self.md.clone() } else { flatten(&self.slides) }
    }
}

/// 片段少於這個數量就不足以判斷投影片出自哪一段
const MIN_SHARED: usize = 12;
const LINKED: f64 = 0.6;

fn shingles(s: &str) -> HashSet<[char; 3]> {
    let letters: Vec<char> = s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect();
    letters.windows(3).map(|w| [w[0], w[1], w[2]]).collect()
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Plan {
    pub slides: usize,
    /// slides.json 裡已有相同的頁，略過
    pub same_slides: usize,
    /// 自動掛上正文來源的頁數
    pub linked: usize,
    pub images: usize,
}

pub struct Merged {
    pub plan: Plan,
    /// None 代表不需要改動
    pub slides: Option<String>,
    /// 實際用到的圖片
    pub images: Vec<String>,
}

/// main 是用戶確認過的完整正文
pub fn merge(draft: &Draft, main: &str, slides: Option<&str>, targets: &[Target]) -> Result<Merged> {
    let mut plan = Plan::default();
    let drafts: Vec<&SlideDraft> =
        draft.sources.iter().zip(targets).filter(|(_, t)| **t == Target::Slides).flat_map(|(s, _)| &s.slides).collect();
    let new_slides = if drafts.is_empty() { None } else { deck(slides, &drafts, &analyze(main).blocks, &mut plan)? };
    let used = |p: &String| main.contains(p.as_str()) || new_slides.as_ref().is_some_and(|t| t.contains(p.as_str()));
    let images: Vec<String> = draft.media.files.keys().filter(|p| used(p)).cloned().collect();
    plan.images = images.len();
    Ok(Merged { plan, slides: new_slides, images })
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
    if set.len() < MIN_SHARED {
        return None;
    }
    let score = |i: usize| {
        let both = set.intersection(&sets[i]).count() as f64;
        (both / set.len().min(sets[i].len()).max(1) as f64, both)
    };
    (0..blocks.len())
        .filter(|&i| blocks[i].heading.is_none() && sets[i].len() >= MIN_SHARED)
        .map(|i| (score(i), i))
        .filter(|((s, _), _)| *s >= LINKED)
        // 重合字數最多的才是真正的出處
        .max_by(|a, b| a.0 .1.total_cmp(&b.0 .1).then(b.1.cmp(&a.1)))
        .map(|(_, i)| &blocks[i])
}

fn deck(old: Option<&str>, drafts: &[&SlideDraft], blocks: &[Block], plan: &mut Plan) -> Result<Option<String>> {
    let mut deck: Value = match old {
        Some(t) => serde_json::from_str(t).map_err(|e| say(format!("slides.json 目前無法解析，未匯入：{e}"), format!("Nothing was imported because slides.json can’t be read: {e}")))?,
        None => json!({ "schema_version": 1, "title": drafts[0].title, "aspect": "16:9", "slides": [] }),
    };
    let slides = deck["slides"].as_array_mut().ok_or(say("slides.json 格式不符，未匯入", "Nothing was imported because slides.json isn’t in the expected format"))?;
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
