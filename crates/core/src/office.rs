//! 讀 Word 與 PowerPoint 共用的：解開套件、行內文字、列表與表格、失真的說明。
//! 只取語義結構，丟掉字體、字號與顏色。
use crate::language::say;
use crate::merge::Media;
use crate::Result;
use roxmltree::{Document, Node};
use std::collections::{BTreeMap, HashMap};
use std::io::{Cursor, Read};

/// 單一部件解壓上限，避免惡意壓縮檔耗盡記憶體
const PART_LIMIT: u64 = 256 << 20;

pub(crate) struct Package<'a>(zip::ZipArchive<Cursor<&'a [u8]>>);

impl<'a> Package<'a> {
    pub(crate) fn open(bytes: &'a [u8]) -> Result<Self> {
        if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
            return Err(say("檔案有密碼保護，或是舊版 Office 格式，請先另存為新格式", "This file is password-protected or in an old Office format. Save it in the current format first.").into());
        }
        zip::ZipArchive::new(Cursor::new(bytes)).map(Package).map_err(|_| say("檔案損壞，無法解開", "This file is damaged and can’t be opened").into())
    }

    pub(crate) fn bytes(&mut self, name: &str) -> Option<Vec<u8>> {
        let mut out = Vec::new();
        let n = self.0.by_name(name).ok()?.take(PART_LIMIT + 1).read_to_end(&mut out).ok()?;
        (n as u64 <= PART_LIMIT).then_some(out)
    }

    pub(crate) fn text(&mut self, name: &str) -> Option<String> {
        String::from_utf8(self.bytes(name)?).ok()
    }

    /// 部件的關係表：id → (類型, 目標)；內部目標已解析成套件內路徑
    pub(crate) fn rels(&mut self, part: &str) -> HashMap<String, (String, String)> {
        let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
        let Some(xml) = self.text(&format!("{dir}/_rels/{file}.rels").trim_start_matches('/').to_string()) else {
            return HashMap::new();
        };
        let Ok(doc) = Document::parse(&xml) else { return HashMap::new() };
        doc.descendants()
            .filter(|n| is(n, "Relationship"))
            .filter_map(|n| {
                let target = n.attribute("Target")?;
                let kind = n.attribute("Type")?.rsplit('/').next()?.to_string();
                let external = n.attribute("TargetMode") == Some("External");
                let target = if external { target.to_string() } else { resolve(dir, target) };
                Some((n.attribute("Id")?.to_string(), (kind, target)))
            })
            .collect()
    }
}

pub(crate) type Rels = HashMap<String, (String, String)>;

pub(crate) fn resolve(dir: &str, target: &str) -> String {
    let mut path: Vec<&str> = if target.starts_with('/') { vec![] } else { dir.split('/').collect() };
    for p in target.split('/') {
        match p {
            "" | "." => {}
            ".." => drop(path.pop()),
            p => path.push(p),
        }
    }
    path.retain(|p| !p.is_empty());
    path.join("/")
}

pub(crate) fn is(n: &Node, name: &str) -> bool {
    n.is_element() && n.tag_name().name() == name
}
pub(crate) fn child<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| is(c, name))
}
pub(crate) fn find<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.descendants().find(|c| is(c, name))
}
pub(crate) fn attr<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attributes().find(|a| a.name() == name).map(|a| a.value())
}
/// r:id、r:embed 之類的關係引用；與同名的一般屬性區分開
pub(crate) fn rel_attr<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attributes()
        .find(|a| a.name() == name && a.namespace().is_some_and(|s| s.ends_with("relationships")))
        .map(|a| a.value())
}
/// <w:b/> 為開，<w:b w:val="0"/> 為關
pub(crate) fn on(props: Option<Node>, name: &str) -> bool {
    props
        .and_then(|p| child(p, name))
        .is_some_and(|n| !matches!(attr(n, "val"), Some("0" | "false" | "off" | "none")))
}

// ── 行內文字 ─────────────────────────────────────────────

#[derive(Clone, Default, PartialEq)]
pub(crate) struct Look {
    pub(crate) bold: bool,
    pub(crate) italic: bool,
    pub(crate) strike: bool,
    pub(crate) href: Option<String>,
}

pub(crate) enum Piece {
    Text(String, Look),
    /// 已是 Markdown，不再轉義
    Raw(String),
    Break,
}

/// 轉義會被誤認成 Markdown 的字元；底線夾在字母之間時本來就不構成強調
pub(crate) fn escape(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    for (i, &ch) in c.iter().enumerate() {
        let (prev, next) = (i.checked_sub(1).map(|j| c[j]), c.get(i + 1).copied());
        let word = |x: Option<char>| x.is_some_and(char::is_alphanumeric);
        let special = match ch {
            '\\' | '*' | '`' => true,
            '_' => !(word(prev) && word(next)),
            '~' => next == Some('~') || prev == Some('~'),
            '[' => next == Some('^'),
            ']' => matches!(next, Some('(' | '[' | ':')),
            '<' => next.is_some_and(|n| n.is_alphabetic() || matches!(n, '/' | '!' | '?')),
            '&' => next.is_some_and(|n| n.is_ascii_alphanumeric() || n == '#'),
            _ => false,
        };
        if special {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// 行首若會被解讀成標題、列表、引用或分隔線，補上反斜線
pub(crate) fn guard_line(line: &str) -> String {
    let t = line.trim_start();
    let blank_after = |n: usize| t[n..].chars().next().is_none_or(char::is_whitespace);
    let hashes = t.bytes().take_while(|b| *b == b'#').count();
    let digits = t.bytes().take_while(u8::is_ascii_digit).count();
    if (1..=6).contains(&hashes) && blank_after(hashes)
        || t.starts_with('>')
        || t.starts_with(['-', '+']) && (blank_after(1) || t.trim_end().chars().all(|c| c == '-'))
        || t.len() > 1 && t.trim_end().chars().all(|c| c == '=')
        || t.starts_with("~~~")
    {
        format!("\\{t}")
    } else if (1..=9).contains(&digits) && t[digits..].starts_with(['.', ')']) && blank_after(digits + 1) {
        format!("{}\\{}", &t[..digits], &t[digits..])
    } else {
        t.to_string()
    }
}

pub(crate) fn guard(md: &str) -> String {
    md.lines().map(guard_line).collect::<Vec<_>>().join("\n")
}

/// 強調標記緊貼標點時 CommonMark 不認（「**粗體。**後」），因此把首尾的空白與標點留在標記外
pub(crate) fn styled(text: &str, l: &Look, before: Option<char>, after: Option<char>) -> String {
    let mark = format!(
        "{}{}{}",
        if l.strike { "~~" } else { "" },
        if l.bold { "**" } else { "" },
        if l.italic { "*" } else { "" }
    );
    if mark.is_empty() {
        return escape(text);
    }
    let edge = |outer: Option<char>| {
        let open = outer.is_none_or(char::is_whitespace);
        move |c: char| c.is_whitespace() || !open && !c.is_alphanumeric()
    };
    let core = text.trim_start_matches(edge(before)).trim_end_matches(edge(after));
    if core.is_empty() {
        return escape(text);
    }
    let start = core.as_ptr() as usize - text.as_ptr() as usize;
    let close: String = mark.chars().rev().collect();
    format!("{}{mark}{}{close}{}", escape(&text[..start]), escape(core), escape(&text[start + core.len()..]))
}

pub(crate) fn link_target(url: &str) -> String {
    url.trim().replace(' ', "%20").replace('(', "%28").replace(')', "%29").replace('<', "%3C").replace('>', "%3E")
}

pub(crate) fn inline(pieces: Vec<Piece>, one_line: bool) -> String {
    // Word 會把同一段樣式切成許多小段，先接回去
    let mut merged: Vec<Piece> = Vec::new();
    for p in pieces {
        match (p, merged.last_mut()) {
            (Piece::Text(t, _), _) if t.is_empty() => {}
            (Piece::Text(t, l), Some(Piece::Text(old, same))) if *same == l => old.push_str(&t),
            (Piece::Break, _) if one_line => merged.push(Piece::Text(" ".into(), Look::default())),
            (p, _) => merged.push(p),
        }
    }
    let edge = |p: Option<&Piece>, first: bool| match p {
        Some(Piece::Text(t, _)) => if first { t.chars().next() } else { t.chars().last() },
        Some(Piece::Raw(_)) => Some('!'),
        _ => None,
    };
    let href = |p: Option<&Piece>| match p {
        Some(Piece::Text(_, l)) => l.href.clone(),
        _ => None,
    };
    let mut out = String::new();
    for i in 0..merged.len() {
        let (prev, next) = (i.checked_sub(1).map(|j| &merged[j]), merged.get(i + 1));
        match &merged[i] {
            Piece::Raw(s) => out.push_str(s),
            Piece::Break => out.push_str("\\\n"),
            Piece::Text(t, l) => {
                if l.href.is_some() && href(prev) != l.href {
                    out.push('[');
                }
                out.push_str(&styled(t, l, edge(prev, false), edge(next, true)));
                if let Some(h) = l.href.as_ref().filter(|_| href(next) != l.href) {
                    out.push_str(&format!("]({})", link_target(h)));
                }
            }
        }
    }
    let out = out.trim().trim_end_matches("\\\n").trim_start_matches("\\\n").trim();
    if one_line {
        out.split_whitespace().collect::<Vec<_>>().join(" ")
    } else {
        out.to_string()
    }
}

pub(crate) fn plain(pieces: &[Piece]) -> String {
    pieces
        .iter()
        .map(|p| match p {
            Piece::Text(t, _) => t.as_str(),
            Piece::Break => "\n",
            Piece::Raw(_) => "",
        })
        .collect()
}

pub(crate) fn web(url: &str) -> bool {
    let u = url.trim().to_ascii_lowercase();
    ["http://", "https://", "mailto:"].iter().any(|p| u.starts_with(p))
}

// ── 列表與表格 ───────────────────────────────────────────

pub(crate) struct Item {
    pub(crate) level: usize,
    pub(crate) ordered: bool,
    pub(crate) text: String,
}

pub(crate) fn list(items: &[Item]) -> String {
    // 每層的 (縮排寬度, 已用編號, 是否有序)
    let mut stack: Vec<(usize, usize, bool)> = Vec::new();
    let mut out = Vec::new();
    for i in items {
        let depth = i.level.min(stack.len());
        stack.truncate(depth + 1);
        if stack.get(depth).is_none_or(|s| s.2 != i.ordered) {
            stack.truncate(depth);
            stack.push((0, 0, i.ordered));
        }
        let top = stack.last_mut().unwrap();
        top.1 += 1;
        let marker = if i.ordered { format!("{}. ", top.1) } else { "- ".into() };
        top.0 = marker.len();
        let indent: usize = stack[..depth].iter().map(|s| s.0).sum();
        let hang = " ".repeat(indent + marker.len());
        let text = guard(&i.text).replace('\n', &format!("\n{hang}"));
        out.push(format!("{}{marker}{text}", " ".repeat(indent)));
    }
    out.join("\n")
}

pub(crate) fn table(mut rows: Vec<Vec<String>>) -> Option<String> {
    rows.retain(|r| r.iter().any(|c| !c.is_empty()));
    let cols = rows.iter().map(Vec::len).max()?;
    // 表頭本來就會以粗體呈現
    for c in &mut rows[0] {
        if let Some(t) = c.strip_prefix("**").and_then(|c| c.strip_suffix("**")).filter(|t| !t.contains("**")) {
            *c = t.to_string();
        }
    }
    let line = |r: &Vec<String>| {
        let cells = (0..cols).map(|i| r.get(i).map(|c| c.replace('|', "\\|")).unwrap_or_default());
        format!("| {} |", cells.collect::<Vec<_>>().join(" | "))
    };
    let mut out = vec![line(&rows[0]), format!("|{}", " --- |".repeat(cols))];
    out.extend(rows[1..].iter().map(line));
    Some(out.join("\n"))
}

/// 手打的項目符號：「• 甲」「☐ 乙」。回傳 (層級, 內文)
pub(crate) fn typed_item(text: &str) -> Option<(usize, String)> {
    let c = text.chars().next()?;
    let rest = &text[c.len_utf8()..];
    if !rest.starts_with(char::is_whitespace) || rest.contains('\n') {
        return None;
    }
    let rest = rest.trim();
    Some(match c {
        '•' | '●' | '■' | '◆' | '·' | '‣' | '➢' | '–' => (0, rest.into()),
        '◦' | '○' | '□' => (1, rest.into()),
        '▪' | '▫' => (2, rest.into()),
        '☐' => (0, format!("[ ] {rest}")),
        '☑' | '☒' => (0, format!("[x] {rest}")),
        _ => return None,
    })
    .filter(|i| !i.1.is_empty())
}

/// 逐塊累積的 Markdown；連續的列表項與程式碼行會合併成一塊
#[derive(Default)]
pub(crate) struct Out {
    pub(crate) blocks: Vec<String>,
    pub(crate) items: Vec<Item>,
    pub(crate) code: Vec<String>,
}

impl Out {
    pub(crate) fn flush(&mut self) {
        if !self.items.is_empty() {
            self.blocks.push(list(&std::mem::take(&mut self.items)));
        }
        if !self.code.is_empty() {
            let code = std::mem::take(&mut self.code).join("\n");
            let run = code.split(|c| c != '`').map(str::len).max().unwrap_or(0);
            let fence = "`".repeat(3.max(run + 1));
            self.blocks.push(format!("{fence}\n{}\n{fence}", code.trim_end()));
        }
    }
    pub(crate) fn block(&mut self, md: String) {
        self.flush();
        if !md.trim().is_empty() {
            self.blocks.push(md);
        }
    }
    pub(crate) fn item(&mut self, item: Item) {
        if self.items.is_empty() {
            self.flush();
        }
        if !item.text.is_empty() {
            self.items.push(item);
        }
    }
    pub(crate) fn finish(mut self) -> String {
        self.flush();
        self.blocks.join("\n\n")
    }
}

/// 解析時發現的失真，只顯示在介面，不寫進正文
#[derive(Default)]
pub(crate) struct Lossy(BTreeMap<Loss, usize>);

#[derive(PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Loss {
    Slide,
    Formula,
    Chart,
    Table,
    Image,
    Media,
    Embedded,
}

impl Loss {
    pub(crate) fn tell(&self, n: usize) -> String {
        let many = |one: &str, more: &str| if n == 1 { format!("1 {one}") } else { format!("{n} {more}") };
        match self {
            Loss::Slide => say(format!("{n} 頁投影片無法解析"), many("slide couldn’t be read", "slides couldn’t be read")),
            Loss::Formula => say(format!("{n} 個公式只保留了文字"), many("formula was kept as plain text", "formulas were kept as plain text")),
            Loss::Chart => say(format!("{n} 個圖表無法轉換，已略過"), many("chart couldn’t be converted and was skipped", "charts couldn’t be converted and were skipped")),
            Loss::Table => say(format!("{n} 個表格有合併儲存格，已攤平"), many("table had merged cells, now split up", "tables had merged cells, now split up")),
            Loss::Image => say(format!("{n} 張圖片的格式不支援，已略過"), many("image in an unsupported format was skipped", "images in unsupported formats were skipped")),
            Loss::Media => say(format!("{n} 段影音只保留了封面圖"), many("video or sound clip was kept as its cover image", "video or sound clips were kept as their cover images")),
            Loss::Embedded => say(format!("{n} 段嵌入的外部內容無法讀取"), many("embedded item couldn’t be read", "embedded items couldn’t be read")),
        }
    }
}

impl Lossy {
    pub(crate) fn add(&mut self, what: Loss) {
        *self.0.entry(what).or_default() += 1;
    }
    pub(crate) fn report(self) -> Vec<String> {
        self.0.into_iter().map(|(what, n)| what.tell(n)).collect()
    }
}

/// 圖片引用轉為 Markdown；支援內嵌 SVG 時優先用向量原圖
pub(crate) fn picture(n: Node, pkg: &mut Package, rels: &Rels, media: &mut Media, lossy: &mut Lossy) -> Option<String> {
    let svg = n.descendants().find(|d| is(d, "svgBlip"));
    let blip = n.descendants().find(|d| is(d, "blip") || is(d, "imagedata"));
    let candidates = [svg, blip];
    for b in candidates.into_iter().flatten() {
        let Some(id) = rel_attr(b, "embed").or_else(|| rel_attr(b, "id")) else { continue };
        let Some((_, target)) = rels.get(id) else { continue };
        if let Some(path) = pkg.bytes(target).and_then(|bytes| media.add(bytes)) {
            return Some(path);
        }
    }
    if blip.is_some() {
        lossy.add(Loss::Image);
    }
    None
}

pub(crate) fn alt(n: Node, name: &str) -> String {
    let d = find(n, name).and_then(|d| attr(d, "descr")).unwrap_or("");
    d.split_whitespace().collect::<Vec<_>>().join(" ").replace(['[', ']', '\\'], "")
}

/// 主部件的位置以套件根關係為準
pub(crate) fn main_part(pkg: &mut Package, fallback: &str) -> String {
    let rels = pkg.rels("");
    rels.into_values().find(|(k, _)| k == "officeDocument").map_or(fallback.into(), |(_, t)| t)
}
