//! main.md 的記憶體塊索引：標準化哈希、統一 slug、字數統計。
use crate::fsio::sha256;
use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};
use serde::Serialize;
use std::collections::HashMap;
use std::ops::Range;
use unicode_normalization::UnicodeNormalization;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Block {
    pub heading_path: Vec<String>,
    pub block_type: &'static str,
    /// 同一 (heading_path, block_type) 內的序號
    pub ordinal: usize,
    pub hash: String,
    /// 原始 Markdown 片段
    pub source: String,
    /// 1 起算、含首尾
    pub start_line: usize,
    pub end_line: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<Heading>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Heading {
    pub level: u8,
    pub text: String,
    pub slug: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Stats {
    pub words: usize,
    pub minutes: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct Analysis {
    pub blocks: Vec<Block>,
    pub stats: Stats,
}

pub(crate) fn options() -> Options {
    Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_FOOTNOTES
        // 只為容忍外部工具加的 front matter：識別後略過，本軟體從不寫入。
        | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS
}

pub fn is_cjk(c: char) -> bool {
    matches!(c as u32,
        0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xAC00..=0xD7AF |
        0xF900..=0xFAFF | 0x20000..=0x323AF)
}

/// 中日韓文字與全形標點：這些字元之間的折行不構成語義變化。
fn is_wide(c: char) -> bool {
    is_cjk(c) || matches!(c as u32, 0x3000..=0x303F | 0xFF00..=0xFFEF)
}

/// 連續空白折成一個空格；兩側皆為全形字元時直接去除，讓中文重新折行不誤報。
fn collapse(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for word in s.split_whitespace() {
        if let (Some(a), Some(b)) = (out.chars().last(), word.chars().next()) {
            if !(is_wide(a) && is_wide(b)) {
                out.push(' ');
            }
        }
        out.push_str(word);
    }
    out
}

fn list_line(line: &str) -> String {
    let t = line.trim_start();
    if let Some(r) = t.strip_prefix(['-', '*', '+']) {
        if r.is_empty() || r.starts_with([' ', '\t']) {
            return format!("- {r}");
        }
    }
    let digits = t.bytes().take_while(u8::is_ascii_digit).count();
    if (1..=9).contains(&digits) {
        if let Some(r) = t[digits..].strip_prefix(['.', ')']) {
            if r.is_empty() || r.starts_with([' ', '\t']) {
                return format!("1. {r}");
            }
        }
    }
    t.to_string()
}

fn table_line(line: &str) -> String {
    let t = line.trim();
    let t = t.strip_prefix('|').unwrap_or(t);
    let t = if t.ends_with('|') && !t.ends_with("\\|") { &t[..t.len() - 1] } else { t };
    let mut cells = vec![String::new()];
    let mut escaped = false;
    for c in t.chars() {
        if c == '|' && !escaped {
            cells.push(String::new());
        } else {
            cells.last_mut().unwrap().push(c);
        }
        escaped = c == '\\' && !escaped;
    }
    cells.iter().map(|c| collapse(c)).collect::<Vec<_>>().join("|")
}

fn delimiter_line(line: &str) -> String {
    let cells = table_line(line);
    cells
        .split('|')
        .map(|c| match (c.starts_with(':'), c.ends_with(':')) {
            (true, true) => ":-:",
            (true, false) => ":-",
            (false, true) => "-:",
            _ => "-",
        })
        .collect::<Vec<_>>()
        .join("|")
}

fn normalize(kind: &str, source: &str) -> String {
    let s: String = source.replace("\r\n", "\n").nfc().collect();
    let s = s.replace("](./_assets/", "](_assets/");
    match kind {
        "list" => collapse(&s.lines().map(list_line).collect::<Vec<_>>().join("\n")),
        "quote" => {
            let inner: Vec<_> = s
                .lines()
                .map(|l| {
                    let t = l.trim_start();
                    t.strip_prefix('>').unwrap_or(t)
                })
                .collect();
            format!("> {}", collapse(&inner.join("\n")))
        }
        "table" => s
            .trim()
            .lines()
            .enumerate()
            .map(|(i, l)| if i == 1 { delimiter_line(l) } else { table_line(l) })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => collapse(&s),
    }
}

fn normalize_code(info: &str, body: &str) -> String {
    let body: String = body.replace("\r\n", "\n").nfc().collect();
    let lines: Vec<_> = body.trim_end().lines().map(str::trim_end).collect();
    format!("```{}\n{}", info.trim(), lines.join("\n"))
}

/// 全棧唯一的 slug 規則（與 GitHub 相近）。前端與匯出都使用索引裡的結果，不各自計算。
pub fn slugify(text: &str) -> String {
    text.nfc()
        .flat_map(char::to_lowercase)
        .filter_map(|c| match c {
            c if c.is_alphanumeric() || c == '-' || c == '_' => Some(c),
            c if c.is_whitespace() => Some('-'),
            _ => None,
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string()
}

fn unique_slug(text: &str, used: &mut HashMap<String, usize>) -> String {
    let base = match slugify(text) {
        s if s.is_empty() => "section".to_string(),
        s => s,
    };
    let mut slug = base.clone();
    while used.contains_key(&slug) {
        let n = used.get_mut(&base).unwrap();
        *n += 1;
        slug = format!("{base}-{n}");
    }
    used.insert(slug.clone(), 0);
    slug
}

#[derive(Default)]
struct Open {
    kind: &'static str,
    level: u8,
    text: String,
    info: String,
    inner: Option<Range<usize>>,
    images: usize,
    has_text: bool,
}

pub fn analyze(md: &str) -> Analysis {
    let line_starts: Vec<usize> =
        std::iter::once(0).chain(md.match_indices('\n').map(|(i, _)| i + 1)).collect();
    let line_of = |byte: usize| line_starts.partition_point(|&s| s <= byte);

    let mut blocks = Vec::new();
    let mut path: Vec<(u8, String)> = Vec::new();
    let mut ordinals: HashMap<(Vec<String>, &str), usize> = HashMap::new();
    let mut slugs = HashMap::new();
    let mut plain = String::new();
    let mut depth = 0usize;
    let (mut in_code, mut in_image) = (false, 0usize);
    let mut open = Open::default();

    for (event, range) in Parser::new_ext(md, options()).into_offset_iter() {
        match &event {
            Event::Start(tag) => {
                if depth == 0 {
                    open = Open::default();
                    open.kind = match tag {
                        Tag::Heading { level, .. } => {
                            open.level = *level as u8;
                            "heading"
                        }
                        Tag::Paragraph => "paragraph",
                        Tag::List(_) => "list",
                        Tag::CodeBlock(k) => {
                            if let CodeBlockKind::Fenced(i) = k {
                                open.info = i.to_string();
                            }
                            "code"
                        }
                        Tag::Table(_) => "table",
                        Tag::BlockQuote(_) => "quote",
                        Tag::HtmlBlock => "html",
                        Tag::FootnoteDefinition(_) => "footnote",
                        _ => "",
                    };
                } else {
                    extend(&mut open.inner, &range);
                }
                match tag {
                    Tag::CodeBlock(_) => in_code = true,
                    Tag::Image { .. } => {
                        in_image += 1;
                        open.images += 1;
                    }
                    _ => {}
                }
                depth += 1;
                continue;
            }
            Event::End(tag) => {
                depth -= 1;
                match tag {
                    TagEnd::CodeBlock => in_code = false,
                    TagEnd::Image => in_image -= 1,
                    _ => {}
                }
                if !matches!(
                    tag,
                    TagEnd::Emphasis | TagEnd::Strong | TagEnd::Strikethrough | TagEnd::Link
                ) {
                    plain.push('\n');
                }
                if depth > 0 {
                    continue;
                }
            }
            other => {
                if depth > 0 {
                    extend(&mut open.inner, &range);
                    match other {
                        Event::Text(t) | Event::Code(t) => {
                            open.text.push_str(t);
                            open.has_text |= in_image == 0 && !t.trim().is_empty();
                            if !in_code && open.kind != "" {
                                plain.push_str(t);
                            }
                        }
                        Event::SoftBreak | Event::HardBreak => {
                            open.text.push(' ');
                            plain.push('\n');
                        }
                        _ => {}
                    }
                    continue;
                }
                if !matches!(other, Event::Rule) {
                    continue;
                }
                open = Open { kind: "rule", ..Open::default() };
            }
        }

        // 走到這裡代表一個頂層塊剛結束
        if open.kind.is_empty() {
            continue;
        }
        let mut kind = open.kind;
        if kind == "paragraph" && open.images == 1 && !open.has_text {
            kind = "image";
        }
        let raw = &md[range.clone()];
        let source = raw.trim_end();
        let normalized = match kind {
            "code" => normalize_code(&open.info, &open.text),
            // 由層級與內文重建，# 標題與底線式標題互換不誤報
            "heading" => {
                let inner = open.inner.clone().map_or("", |r| &md[r]);
                format!("{} {}", "#".repeat(open.level as usize), normalize(kind, inner))
            }
            "rule" => "---".into(),
            _ => normalize(kind, source),
        };
        if kind == "heading" {
            path.retain(|(l, _)| *l < open.level);
        }
        let heading_path: Vec<String> = path.iter().map(|(_, t)| t.clone()).collect();
        let ordinal = ordinals.entry((heading_path.clone(), kind)).or_default();
        let heading = (kind == "heading").then(|| {
            let text = collapse(&open.text);
            path.push((open.level, text.clone()));
            Heading { level: open.level, slug: unique_slug(&text, &mut slugs), text }
        });
        blocks.push(Block {
            heading_path,
            block_type: kind,
            ordinal: *ordinal,
            hash: sha256(normalized.as_bytes())[..16].to_string(),
            source: source.to_string(),
            start_line: line_of(range.start),
            end_line: line_of(range.start + source.len().saturating_sub(1)),
            heading,
        });
        *ordinal += 1;
    }
    Analysis { blocks, stats: stats(&plain) }
}

fn extend(inner: &mut Option<Range<usize>>, r: &Range<usize>) {
    *inner = Some(match inner {
        Some(i) => i.start.min(r.start)..i.end.max(r.end),
        None => r.clone(),
    });
}

/// 中日韓逐字計、其他文字按詞計；程式碼塊不計入。
fn stats(plain: &str) -> Stats {
    let (mut cjk, mut words, mut in_word) = (0usize, 0usize, false);
    for c in plain.chars() {
        if is_cjk(c) {
            cjk += 1;
            in_word = false;
        } else if c.is_alphanumeric() {
            words += !in_word as usize;
            in_word = true;
        } else if !matches!(c, '\'' | '’' | '-' | '.') {
            in_word = false;
        }
    }
    Stats {
        words: cjk + words,
        minutes: (cjk as f64 / 400.0 + words as f64 / 230.0).ceil() as usize,
    }
}
