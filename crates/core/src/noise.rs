//! 一份 Office 檔案裡有多少不是內容的東西。只供匯入時呈現，全部取自檔案本身。
use serde::Serialize;
use std::collections::BTreeSet;
use std::io::{Cursor, Read};

/// 單一部件讀到這裡就夠統計了
const PART: u64 = 16 << 20;
const SAMPLE: usize = 9000;
/// 一段格式碼太長就截斷，否則紙上看不到字
const RUN: usize = 190;

#[derive(Debug, Clone, Default, Serialize)]
pub struct Noise {
    /// 圖片以外，解開後的總位元組
    pub total: u64,
    /// 留下來的文字
    pub kept: u64,
    /// 留下來的圖片張數
    pub images: usize,
    pub fonts: Vec<String>,
    pub sizes: usize,
    pub colors: Vec<String>,
    pub styles: usize,
    /// 開頭的原始碼；true 是文字，false 是格式
    pub sample: Vec<(String, bool)>,
}

fn value<'a>(tag: &'a str, key: &str) -> Option<&'a str> {
    let at = tag.find(&format!(" {key}=\""))? + key.len() + 3;
    tag[at..].split('"').next().filter(|v| !v.is_empty())
}

pub fn read(bytes: &[u8]) -> Noise {
    let mut out = Noise::default();
    let Ok(mut zip) = zip::ZipArchive::new(Cursor::new(bytes)) else { return out };
    let (mut fonts, mut sizes, mut colors) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
    let mut pages: Vec<(usize, String)> = vec![];
    for i in 0..zip.len() {
        let Ok(f) = zip.by_index(i) else { continue };
        let size = f.size();
        let name = f.name().map(|n| n.to_string()).unwrap_or_default();
        // 圖片另外算，否則會蓋過文字與格式的比例
        if name.contains("/media/") {
            continue;
        }
        out.total += size;
        // 佈景主題會列出幾十種從未用到的備用字型，不算
        if !name.ends_with(".xml") || !(name.starts_with("word/") || name.starts_with("ppt/")) || name.contains("theme") || name.contains("fontTable") {
            continue;
        }
        let mut raw = vec![];
        if f.take(PART).read_to_end(&mut raw).is_err() {
            continue;
        }
        let xml = String::from_utf8_lossy(&raw).into_owned();
        for tag in xml.split('<').skip(1) {
            let tag = tag.split('>').next().unwrap_or("");
            let full = tag.split([' ', '/']).next().unwrap_or("");
            match full.rsplit(':').next().unwrap_or("") {
                "rFonts" => fonts.extend(["w:ascii", "w:hAnsi", "w:eastAsia"].iter().filter_map(|k| value(tag, k)).map(String::from)),
                "latin" | "ea" => fonts.extend(value(tag, "typeface").filter(|v| !v.starts_with('+')).map(String::from)),
                "color" | "srgbClr" => colors.extend(
                    value(tag, "w:val").or(value(tag, "val")).filter(|v| v.len() == 6 && v.bytes().all(|b| b.is_ascii_hexdigit())).map(str::to_uppercase),
                ),
                "sz" => sizes.extend(value(tag, "w:val").map(String::from)),
                "rPr" | "defRPr" | "endParaRPr" => sizes.extend(value(tag, "sz").map(String::from)),
                "style" if full == "w:style" => out.styles += 1,
                _ => {}
            }
        }
        let page = name.strip_prefix("ppt/slides/slide").and_then(|n| n.strip_suffix(".xml")?.parse().ok());
        if let Some(n) = page.or((name == "word/document.xml").then_some(0)) {
            pages.push((n, xml));
        }
    }
    pages.sort_by_key(|p| p.0);
    for (_, xml) in &pages {
        sample(xml, &mut out.sample);
    }
    (out.fonts, out.sizes, out.colors) = (fonts.into_iter().collect(), sizes.len(), colors.into_iter().collect());
    out
}

fn push(out: &mut Vec<(String, bool)>, text: &str, keep: bool) {
    match out.last_mut() {
        Some(l) if l.1 == keep => l.0.push_str(text),
        _ => out.push((text.into(), keep)),
    }
}

fn sample(xml: &str, out: &mut Vec<(String, bool)>) {
    let size = |o: &Vec<(String, bool)>| o.iter().map(|s| s.0.chars().count().min(RUN)).sum::<usize>();
    let start = xml.find("<w:body").or(xml.find("<p:cSld")).unwrap_or(0);
    let mut used = size(out);
    for piece in xml[start..].split('<').skip(1) {
        if used > SAMPLE {
            break;
        }
        let Some((tag, text)) = piece.split_once('>') else { continue };
        let name = tag.split([' ', '/']).next().unwrap_or("");
        // 同一段格式超過長度後就不再累加
        if !out.last().is_some_and(|l| !l.1 && l.0.chars().count() >= RUN) {
            let room = RUN - out.last().filter(|l| !l.1).map_or(0, |l| l.0.chars().count());
            let code: String = format!("<{tag}>").chars().take(room).collect();
            push(out, &code, false);
            used += code.chars().count();
        }
        if matches!(name, "w:t" | "a:t") && !tag.ends_with('/') && !text.is_empty() {
            let text = text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&");
            used += text.chars().count();
            push(out, &text, true);
        } else if tag == "/w:p" || tag == "/a:p" {
            // 沒有字的段落不留空行
            if out.iter().rev().find(|s| s.1).is_some_and(|s| !s.0.ends_with('\n')) {
                push(out, "\n", true);
            }
        }
    }
}
