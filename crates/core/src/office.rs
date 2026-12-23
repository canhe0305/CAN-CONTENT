//! .docx / .pptx 唯讀解析：只取語義結構，丟掉字體、字號與顏色。
use crate::language::say;
use crate::blocks::slugify;
use crate::fsio::sha256;
use crate::merge::{Media, SlideDraft};
use crate::Result;
use roxmltree::{Document, Node};
use std::collections::{BTreeMap, HashMap};
use std::io::{Cursor, Read};

/// 單一部件解壓上限，避免惡意壓縮檔耗盡記憶體
const PART_LIMIT: u64 = 256 << 20;

struct Package(zip::ZipArchive<Cursor<Vec<u8>>>);

impl Package {
    fn open(bytes: Vec<u8>) -> Result<Self> {
        if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
            return Err(say("檔案有密碼保護，或是舊版 Office 格式，請先另存為新格式", "This file is password-protected or in an old Office format. Save it in the current format first.").into());
        }
        zip::ZipArchive::new(Cursor::new(bytes)).map(Package).map_err(|_| say("檔案損壞，無法解開", "This file is damaged and can’t be opened").into())
    }

    fn bytes(&mut self, name: &str) -> Option<Vec<u8>> {
        let mut out = Vec::new();
        let n = self.0.by_name(name).ok()?.take(PART_LIMIT + 1).read_to_end(&mut out).ok()?;
        (n as u64 <= PART_LIMIT).then_some(out)
    }

    fn text(&mut self, name: &str) -> Option<String> {
        String::from_utf8(self.bytes(name)?).ok()
    }

    /// 部件的關係表：id → (類型, 目標)；內部目標已解析成套件內路徑
    fn rels(&mut self, part: &str) -> HashMap<String, (String, String)> {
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

type Rels = HashMap<String, (String, String)>;

fn resolve(dir: &str, target: &str) -> String {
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

fn is(n: &Node, name: &str) -> bool {
    n.is_element() && n.tag_name().name() == name
}
fn child<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| is(c, name))
}
fn find<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.descendants().find(|c| is(c, name))
}
fn attr<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attributes().find(|a| a.name() == name).map(|a| a.value())
}
/// r:id、r:embed 之類的關係引用；與同名的一般屬性區分開
fn rel_attr<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attributes()
        .find(|a| a.name() == name && a.namespace().is_some_and(|s| s.ends_with("relationships")))
        .map(|a| a.value())
}
/// <w:b/> 為開，<w:b w:val="0"/> 為關
fn on(props: Option<Node>, name: &str) -> bool {
    props
        .and_then(|p| child(p, name))
        .is_some_and(|n| !matches!(attr(n, "val"), Some("0" | "false" | "off" | "none")))
}

// ── 行內文字 ─────────────────────────────────────────────

#[derive(Clone, Default, PartialEq)]
struct Look {
    bold: bool,
    italic: bool,
    strike: bool,
    href: Option<String>,
}

enum Piece {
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
fn styled(text: &str, l: &Look, before: Option<char>, after: Option<char>) -> String {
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

fn link_target(url: &str) -> String {
    url.trim().replace(' ', "%20").replace('(', "%28").replace(')', "%29").replace('<', "%3C").replace('>', "%3E")
}

fn inline(pieces: Vec<Piece>, one_line: bool) -> String {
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

fn plain(pieces: &[Piece]) -> String {
    pieces
        .iter()
        .map(|p| match p {
            Piece::Text(t, _) => t.as_str(),
            Piece::Break => "\n",
            Piece::Raw(_) => "",
        })
        .collect()
}

fn web(url: &str) -> bool {
    let u = url.trim().to_ascii_lowercase();
    ["http://", "https://", "mailto:"].iter().any(|p| u.starts_with(p))
}

// ── 列表與表格 ───────────────────────────────────────────

struct Item {
    level: usize,
    ordered: bool,
    text: String,
}

fn list(items: &[Item]) -> String {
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

fn table(mut rows: Vec<Vec<String>>) -> Option<String> {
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
struct Out {
    blocks: Vec<String>,
    items: Vec<Item>,
    code: Vec<String>,
}

impl Out {
    fn flush(&mut self) {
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
    fn block(&mut self, md: String) {
        self.flush();
        if !md.trim().is_empty() {
            self.blocks.push(md);
        }
    }
    fn item(&mut self, item: Item) {
        if self.items.is_empty() {
            self.flush();
        }
        if !item.text.is_empty() {
            self.items.push(item);
        }
    }
    fn finish(mut self) -> String {
        self.flush();
        self.blocks.join("\n\n")
    }
}

/// 解析時發現的失真，只顯示在介面，不寫進正文
#[derive(Default)]
struct Lossy(BTreeMap<Loss, usize>);

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Loss {
    Slide,
    Formula,
    Chart,
    Table,
    Image,
    Media,
    Embedded,
}

impl Loss {
    fn tell(&self, n: usize) -> String {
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
    fn add(&mut self, what: Loss) {
        *self.0.entry(what).or_default() += 1;
    }
    fn report(self) -> Vec<String> {
        self.0.into_iter().map(|(what, n)| what.tell(n)).collect()
    }
}

/// 圖片引用轉為 Markdown；支援內嵌 SVG 時優先用向量原圖
fn picture(n: Node, pkg: &mut Package, rels: &Rels, media: &mut Media, lossy: &mut Lossy) -> Option<String> {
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

fn alt(n: Node, name: &str) -> String {
    let d = find(n, name).and_then(|d| attr(d, "descr")).unwrap_or("");
    d.split_whitespace().collect::<Vec<_>>().join(" ").replace(['[', ']', '\\'], "")
}

// ── DOCX ─────────────────────────────────────────────────

#[derive(Clone, Default)]
struct Style {
    heading: Option<usize>,
    /// (編號 id, 層級)
    num: Option<(String, usize)>,
    code: bool,
    quote: bool,
    toc: bool,
}

struct Docx<'m> {
    pkg: Package,
    rels: Rels,
    media: &'m mut Media,
    lossy: Lossy,
    styles: HashMap<String, Style>,
    /// (編號 id, 層級) → 是否有序；None 代表沒有可見編號
    numbers: HashMap<(String, usize), Option<bool>>,
    /// 進行中的功能變數：(指令, 是否已進入結果)
    fields: Vec<(String, bool)>,
    /// 書籤 → 所在標題的 slug
    anchors: HashMap<String, String>,
    tag: String,
    notes: Vec<(&'static str, String)>,
    /// 整份文件都沒用標題樣式時，把獨立成行的粗體短句當標題；內容是目前各層標題的字號
    bold_outline: Option<Vec<u32>>,
}

fn styles(xml: Option<String>) -> HashMap<String, Style> {
    let Some(xml) = xml else { return HashMap::new() };
    let Ok(doc) = Document::parse(&xml) else { return HashMap::new() };
    let nodes: HashMap<&str, Node> =
        doc.descendants().filter(|n| is(n, "style")).filter_map(|n| Some((attr(n, "styleId")?, n))).collect();
    let mut out = HashMap::new();
    for (&id, &node) in &nodes {
        let mut s = Style::default();
        let mut at = Some(node);
        for _ in 0..16 {
            let Some(n) = at else { break };
            let name = child(n, "name").and_then(|x| attr(x, "val")).unwrap_or("").to_lowercase();
            let ppr = child(n, "pPr");
            let outline = ppr.and_then(|p| child(p, "outlineLvl")).and_then(|x| attr(x, "val")?.parse::<usize>().ok());
            let named = name.strip_prefix("heading ").and_then(|l| l.parse::<usize>().ok());
            s.heading = s.heading.or(named).or(outline.filter(|l| *l < 9).map(|l| l + 1));
            if name == "title" {
                s.heading = s.heading.or(Some(1));
            }
            s.num = s.num.or_else(|| ppr.and_then(num_pr));
            s.code |= name.contains("code") || name.contains("preformatted");
            s.quote |= name.contains("quote");
            s.toc |= name.starts_with("toc ") || name == "table of figures";
            at = child(n, "basedOn").and_then(|b| nodes.get(attr(b, "val")?).copied());
        }
        out.insert(id.to_string(), s);
    }
    out
}

fn num_pr(ppr: Node) -> Option<(String, usize)> {
    let n = child(ppr, "numPr")?;
    let id = child(n, "numId").and_then(|x| attr(x, "val"))?;
    let level = child(n, "ilvl").and_then(|x| attr(x, "val")?.parse().ok()).unwrap_or(0);
    Some((id.to_string(), level))
}

fn numbers(xml: Option<String>) -> HashMap<(String, usize), Option<bool>> {
    let mut out = HashMap::new();
    let Some(xml) = xml else { return out };
    let Ok(doc) = Document::parse(&xml) else { return out };
    let mut formats: HashMap<(&str, usize), Option<bool>> = HashMap::new();
    for a in doc.descendants().filter(|n| is(n, "abstractNum")) {
        for l in a.children().filter(|n| is(n, "lvl")) {
            let (Some(id), Some(level)) = (attr(a, "abstractNumId"), attr(l, "ilvl").and_then(|v| v.parse().ok()))
            else { continue };
            let fmt = child(l, "numFmt").and_then(|f| attr(f, "val")).unwrap_or("decimal");
            formats.insert((id, level), match fmt { "none" => None, "bullet" => Some(false), _ => Some(true) });
        }
    }
    for n in doc.descendants().filter(|n| is(n, "num")) {
        let (Some(id), Some(abs)) = (attr(n, "numId"), child(n, "abstractNumId").and_then(|a| attr(a, "val")))
        else { continue };
        for level in 0..9 {
            if let Some(f) = formats.get(&(abs, level)) {
                out.insert((id.to_string(), level), *f);
            }
        }
    }
    out
}

pub fn docx(bytes: Vec<u8>, media: &mut Media) -> Result<(String, Vec<String>)> {
    let tag = sha256(&bytes)[..4].to_string();
    let mut pkg = Package::open(bytes)?;
    let part = main_part(&mut pkg, "word/document.xml");
    let xml = pkg.text(&part).ok_or(say("找不到 Word 正文", "This Word file has no text"))?;
    let doc = Document::parse(&xml).map_err(|e| say(format!("Word 正文無法解析：{e}"), format!("Can’t read the text of this Word file: {e}")))?;
    let body = find(doc.root(), "body").ok_or(say("Word 正文是空的", "This Word file is empty"))?;
    let mut d = Docx {
        rels: pkg.rels(&part),
        styles: styles(pkg.text("word/styles.xml")),
        numbers: numbers(pkg.text("word/numbering.xml")),
        pkg,
        media,
        lossy: Lossy::default(),
        fields: vec![],
        anchors: HashMap::new(),
        tag,
        notes: vec![],
        bold_outline: None,
    };
    let styled = body.descendants().any(|n| is(&n, "p") && d.style(n).0.heading.is_some());
    d.bold_outline = (!styled).then(Vec::new);
    for p in body.descendants().filter(|n| is(n, "p")) {
        if d.style(p).0.heading.is_some() {
            let text: String = p.descendants().filter(|n| is(n, "t")).filter_map(|n| n.text()).collect();
            for b in p.descendants().filter(|n| is(n, "bookmarkStart")) {
                d.anchors.insert(attr(b, "name").unwrap_or("").into(), slugify(&text));
            }
        }
    }
    let mut out = Out::default();
    d.body(body, &mut out);
    d.footnotes(&mut out);
    let md = out.finish();
    Ok((md, d.lossy.report()))
}

/// 主部件的位置以套件根關係為準
fn main_part(pkg: &mut Package, fallback: &str) -> String {
    let rels = pkg.rels("");
    rels.into_values().find(|(k, _)| k == "officeDocument").map_or(fallback.into(), |(_, t)| t)
}

impl Docx<'_> {
    fn style(&self, p: Node) -> (Style, Option<(String, usize)>) {
        let ppr = child(p, "pPr");
        let id = ppr.and_then(|x| child(x, "pStyle")).and_then(|x| attr(x, "val"));
        let mut s = id.and_then(|id| self.styles.get(id)).cloned().unwrap_or_default();
        let outline = ppr.and_then(|x| child(x, "outlineLvl")).and_then(|x| attr(x, "val")?.parse::<usize>().ok());
        s.heading = outline.map_or(s.heading, |l| (l < 9).then_some(l + 1));
        let num = ppr.and_then(num_pr).or_else(|| s.num.clone()).filter(|n| n.0 != "0");
        (s, num)
    }

    fn body(&mut self, node: Node, out: &mut Out) {
        for n in node.children().filter(Node::is_element) {
            match n.tag_name().name() {
                "p" => self.paragraph(n, out),
                "tbl" => self.table(n, out),
                "sdt" | "sdtContent" | "ins" | "moveTo" | "customXml" => self.body(n, out),
                "altChunk" => self.lossy.add(Loss::Embedded),
                _ => {}
            }
        }
    }

    fn paragraph(&mut self, p: Node, out: &mut Out) {
        let (style, num) = self.style(p);
        let in_toc = |d: &Self| d.fields.iter().any(|f| f.0.trim_start().starts_with("TOC"));
        let toc = style.toc || in_toc(self);
        let mut pieces = vec![];
        let mut boxes = vec![];
        self.runs(p, None, &mut pieces, &mut boxes);
        // 目錄由標題自動產生，不屬於正文
        if toc || in_toc(self) {
            return;
        }
        if style.code && style.heading.is_none() {
            if out.code.is_empty() {
                out.flush();
            }
            out.code.push(plain(&pieces));
        } else if let Some(level) = style.heading {
            // 標題整段加粗只是外觀
            let bare = pieces.into_iter().map(|p| match p {
                Piece::Text(t, l) => Piece::Text(t, Look { bold: false, ..l }),
                p => p,
            });
            let text = inline(bare.collect(), true);
            if !text.is_empty() {
                out.block(format!("{} {text}", "#".repeat(level.min(6))));
            }
        } else {
            if num.is_none() && boxes.is_empty() {
                if let Some(level) = self.bold_heading(p, &pieces) {
                    return out.block(format!("{} {}", "#".repeat(level), escape(&plain(&pieces).trim())));
                }
            }
            let text = inline(pieces, false);
            if let Some((level, text)) = typed_item(&text).filter(|_| num.is_none()) {
                return out.item(Item { level, ordered: false, text });
            }
            let ordered = num.and_then(|(id, level)| {
                let ordered = self.numbers.get(&(id, level)).copied().unwrap_or(Some(false))?;
                Some((level, ordered))
            });
            match ordered {
                Some((level, ordered)) => out.item(Item { level, ordered, text }),
                None if style.quote && !text.is_empty() => out.block(format!("> {}", guard(&text).replace('\n', "\n> "))),
                None => {
                    // 空段落只是間距，不打斷列表
                    if !text.is_empty() {
                        out.block(guard(&text));
                    }
                }
            }
        }
        for b in boxes {
            self.body(b, out);
        }
    }

    fn bold_heading(&mut self, p: Node, pieces: &[Piece]) -> Option<usize> {
        let outline = self.bold_outline.as_mut()?;
        let bold = pieces.iter().all(|x| matches!(x, Piece::Text(t, l) if l.bold && l.href.is_none() || t.trim().is_empty()));
        let text = plain(pieces);
        let text = text.trim();
        let sentence = text.ends_with(['。', '.', '！', '!', '？', '?', '：', ':', '；', ';', '，', ',']);
        if !bold || text.is_empty() || text.chars().count() > 40 || sentence || p.ancestors().any(|a| is(&a, "tbl")) {
            return None;
        }
        let size = find(p, "sz").and_then(|s| attr(s, "val")?.parse().ok()).unwrap_or(0);
        // 字號變小往下一層，變大退回上層
        while outline.last().is_some_and(|s| *s <= size) {
            outline.pop();
        }
        outline.push(size);
        Some(outline.len().min(6))
    }

    fn runs<'a, 'i>(&mut self, node: Node<'a, 'i>, href: Option<&str>, out: &mut Vec<Piece>, boxes: &mut Vec<Node<'a, 'i>>) {
        for n in node.children().filter(Node::is_element) {
            match n.tag_name().name() {
                "r" => self.run(n, href, out, boxes),
                "hyperlink" => {
                    let url = rel_attr(n, "id").and_then(|id| self.rels.get(id)).map(|r| r.1.clone()).filter(|u| web(u));
                    let anchor = attr(n, "anchor").and_then(|a| self.anchors.get(a)).map(|s| format!("#{s}"));
                    self.runs(n, url.or(anchor).as_deref().or(href), out, boxes);
                }
                "del" | "moveFrom" | "pPr" => {}
                "oMath" | "oMathPara" => {
                    self.lossy.add(Loss::Formula);
                    let t: String = n.descendants().filter(|x| is(x, "t")).filter_map(|x| x.text()).collect();
                    out.push(Piece::Text(t, Look::default()));
                }
                _ => self.runs(n, href, out, boxes),
            }
        }
    }

    fn run<'a, 'i>(&mut self, r: Node<'a, 'i>, href: Option<&str>, out: &mut Vec<Piece>, boxes: &mut Vec<Node<'a, 'i>>) {
        let props = child(r, "rPr");
        if on(props, "vanish") {
            return;
        }
        for n in r.children().filter(Node::is_element) {
            let name = n.tag_name().name();
            match name {
                "fldChar" => match attr(n, "fldCharType") {
                    Some("begin") => self.fields.push((String::new(), false)),
                    Some("separate") => {
                        if let Some(f) = self.fields.last_mut() {
                            f.1 = true;
                        }
                    }
                    _ => drop(self.fields.pop()),
                },
                "instrText" => {
                    if let Some(f) = self.fields.last_mut() {
                        f.0.push_str(n.text().unwrap_or(""));
                    }
                }
                "drawing" | "pict" | "object" | "AlternateContent" => {
                    // 新舊兩份等價內容只取新的
                    let n = child(n, "Choice").unwrap_or(n);
                    if let Some(path) = picture(n, &mut self.pkg, &self.rels, self.media, &mut self.lossy) {
                        out.push(Piece::Raw(format!("![{}]({path})", alt(n, "docPr"))));
                    } else if n.descendants().any(|d| is(&d, "chart") || is(&d, "relIds")) {
                        self.lossy.add(Loss::Chart);
                    }
                    let texts = n.descendants().filter(|d| is(d, "txbxContent"));
                    boxes.extend(texts.filter(|t| !t.ancestors().skip(1).take_while(|a| *a != n).any(|a| is(&a, "txbxContent") || is(&a, "Fallback"))));
                }
                _ if self.fields.last().is_some_and(|f| !f.1) => {} // 功能變數的指令部分
                "footnoteReference" | "endnoteReference" => {
                    let kind = if name.starts_with('f') { "footnote" } else { "endnote" };
                    if let Some(id) = attr(n, "id") {
                        out.push(Piece::Raw(format!("[^{}]", self.label(kind, id))));
                        self.notes.push((kind, id.to_string()));
                    }
                }
                "br" | "cr" if !matches!(attr(n, "type"), Some("page" | "column")) => out.push(Piece::Break),
                "t" | "tab" | "noBreakHyphen" => {
                    let text = match name {
                        "t" => n.text().unwrap_or(""),
                        "tab" => " ",
                        _ => "-",
                    };
                    let field = self.fields.iter().rev().find_map(|f| {
                        let url = f.0.trim_start().strip_prefix("HYPERLINK")?.split('"').nth(1)?;
                        web(url).then(|| url.to_string())
                    });
                    let look = Look {
                        bold: on(props, "b"),
                        italic: on(props, "i"),
                        strike: on(props, "strike") || on(props, "dstrike"),
                        href: href.map(str::to_string).or(field),
                    };
                    out.push(Piece::Text(text.to_string(), look));
                }
                _ => {}
            }
        }
    }

    fn cell(&mut self, tc: Node) -> String {
        let mut parts = vec![];
        for p in tc.descendants().filter(|n| is(n, "p")) {
            let mut pieces = vec![];
            self.runs(p, None, &mut pieces, &mut vec![]);
            parts.push(inline(pieces, true));
        }
        parts.retain(|p| !p.is_empty());
        parts.join(" ")
    }

    fn table(&mut self, t: Node, out: &mut Out) {
        let rows: Vec<Vec<Node>> = t
            .children()
            .filter(|n| is(n, "tr"))
            .map(|r| r.descendants().filter(|n| is(n, "tc") && n.ancestors().find(|a| is(a, "tr")) == Some(r)).collect())
            .collect();
        // 只有一格的表格是拿來當方框用的
        if let [row] = rows.as_slice() {
            if let [only] = row.as_slice() {
                return self.body(*only, out);
            }
        }
        let mut merged = false;
        let grid = rows
            .into_iter()
            .map(|row| {
                let mut cells = vec![];
                for tc in row {
                    let pr = child(tc, "tcPr");
                    let span = pr.and_then(|p| child(p, "gridSpan")).and_then(|g| attr(g, "val")?.parse().ok()).unwrap_or(1usize);
                    let below = pr.and_then(|p| child(p, "vMerge")).is_some_and(|v| attr(v, "val") != Some("restart"));
                    merged |= span > 1 || below;
                    cells.push(if below { String::new() } else { self.cell(tc) });
                    cells.extend((1..span.min(64)).map(|_| String::new()));
                }
                cells
            })
            .collect();
        if merged {
            self.lossy.add(Loss::Table);
        }
        if let Some(md) = table(grid) {
            out.block(md);
        }
    }

    fn label(&self, kind: &str, id: &str) -> String {
        format!("{}-{}{id}", self.tag, if kind == "endnote" { "e" } else { "" })
    }

    fn footnotes(&mut self, out: &mut Out) {
        let notes = std::mem::take(&mut self.notes);
        for kind in ["footnote", "endnote"] {
            let part = format!("word/{kind}s.xml");
            let Some(xml) = self.pkg.text(&part) else { continue };
            let Ok(doc) = Document::parse(&xml) else { continue };
            self.rels = self.pkg.rels(&part);
            for (_, id) in notes.iter().filter(|n| n.0 == kind) {
                let Some(n) = doc.descendants().find(|n| is(n, kind) && attr(*n, "id") == Some(id)) else { continue };
                let text = self.cell(n);
                out.block(format!("[^{}]: {text}", self.label(kind, id)));
            }
        }
    }
}

// ── PPTX ─────────────────────────────────────────────────

struct Shape {
    /// (上, 左)，單位 EMU；繼承自版式時沒有
    at: Option<(i64, i64)>,
    kind: ShapeKind,
}
enum ShapeKind {
    Title(String),
    Text { md: String, lines: usize },
    Image(String),
}

pub fn pptx(bytes: Vec<u8>, media: &mut Media) -> Result<(Vec<SlideDraft>, Vec<String>)> {
    let mut pkg = Package::open(bytes)?;
    let part = main_part(&mut pkg, "ppt/presentation.xml");
    let xml = pkg.text(&part).ok_or(say("找不到簡報內容", "This presentation has no content"))?;
    let doc = Document::parse(&xml).map_err(|e| say(format!("簡報無法解析：{e}"), format!("Can’t read this presentation: {e}")))?;
    let rels = pkg.rels(&part);
    let order: Vec<String> = doc
        .descendants()
        .filter(|n| is(n, "sldId"))
        .filter_map(|n| Some(rels.get(rel_attr(n, "id")?)?.1.clone()))
        .collect();
    let mut lossy = Lossy::default();
    let mut out = vec![];
    for part in order {
        match pkg.text(&part) {
            Some(xml) => match Document::parse(&xml) {
                Ok(doc) => out.push(slide(&doc, &part, &mut pkg, media, &mut lossy)),
                Err(_) => lossy.add(Loss::Slide),
            },
            None => lossy.add(Loss::Slide),
        }
    }
    Ok((out, lossy.report()))
}

fn slide(doc: &Document, part: &str, pkg: &mut Package, media: &mut Media, lossy: &mut Lossy) -> SlideDraft {
    let rels = pkg.rels(part);
    let mut shapes = vec![];
    let mut cover = false;
    if let Some(tree) = find(doc.root(), "spTree") {
        walk(tree, pkg, &rels, media, lossy, &mut shapes, &mut cover);
    }
    // 位置齊全才依版面由上到下、由左到右排；否則保留檔案順序
    if shapes.iter().all(|s| s.at.is_some() || matches!(s.kind, ShapeKind::Title(_))) {
        shapes.sort_by_key(|s| s.at.map(|(y, x)| (y / 457_200, x)));
    }
    let mut draft = SlideDraft { cover, ..SlideDraft::default() };
    if let Some(i) = shapes.iter().position(|s| matches!(s.kind, ShapeKind::Title(_))) {
        if let ShapeKind::Title(t) = shapes.remove(i).kind {
            draft.title = t;
        }
    } else if let Some(Shape { kind: ShapeKind::Text { md, lines: 1 }, .. }) = shapes.first() {
        // 沒用標題版位的簡報：最上方的單行短文字就是標題
        if md.chars().count() <= 60 && !md.contains("](") && !md.starts_with("- ") {
            draft.title = md.replace("**", "").replace('\\', "");
            shapes.remove(0);
        }
    }
    let mut body = vec![];
    for s in shapes {
        match s.kind {
            ShapeKind::Title(t) => body.push(guard(&escape(&t))),
            ShapeKind::Text { md, .. } => body.push(md),
            ShapeKind::Image(p) => draft.images.push(p),
        }
    }
    draft.body = body.join("\n\n");
    if let Some((_, target)) = rels.values().find(|(k, _)| k == "notesSlide") {
        if let Some(xml) = pkg.text(target) {
            if let Ok(doc) = Document::parse(&xml) {
                let notes = doc.descendants().filter(|n| is(n, "sp") && ph(*n) == Some("body"));
                let text = notes.filter_map(|n| find(n, "txBody")).flat_map(|t| {
                    let ps: Vec<_> = t.children().filter(|p| is(p, "p")).collect();
                    ps.into_iter().map(|p| plain(&a_runs(p, &HashMap::new())))
                });
                draft.notes = text.collect::<Vec<_>>().join("\n").trim().to_string();
            }
        }
    }
    draft
}

/// 版位類型；有版位但未註明類型時視為 obj
fn ph<'a>(sp: Node<'a, '_>) -> Option<&'a str> {
    let nv = sp.children().find(|c| is(c, "nvSpPr") || is(c, "nvPicPr") || is(c, "nvGraphicFramePr"))?;
    find(nv, "ph").map(|p| attr(p, "type").unwrap_or("obj"))
}

fn position(n: Node) -> Option<(i64, i64)> {
    let off = n
        .children()
        .filter(|c| ["spPr", "xfrm", "grpSpPr"].iter().any(|k| is(c, k)))
        .find_map(|c| find(c, "off"))?;
    Some((attr(off, "y")?.parse().ok()?, attr(off, "x")?.parse().ok()?))
}

fn walk(tree: Node, pkg: &mut Package, rels: &Rels, media: &mut Media, lossy: &mut Lossy, out: &mut Vec<Shape>, cover: &mut bool) {
    for n in tree.children().filter(Node::is_element) {
        let at = position(n);
        match n.tag_name().name() {
            "sp" => {
                let kind = ph(n);
                if matches!(kind, Some("dt" | "ftr" | "sldNum" | "hdr")) {
                    continue;
                }
                let Some(body) = child(n, "txBody") else { continue };
                if matches!(kind, Some("title" | "ctrTitle")) {
                    *cover |= kind == Some("ctrTitle");
                    let lines = body.children().filter(|p| is(p, "p")).map(|p| plain(&a_runs(p, rels)));
                    let text = lines.collect::<Vec<_>>().join(" ").split_whitespace().collect::<Vec<_>>().join(" ");
                    if !text.is_empty() {
                        out.push(Shape { at, kind: ShapeKind::Title(text) });
                    }
                } else {
                    let (md, lines) = text_body(body, matches!(kind, Some("body" | "obj")), rels);
                    if !md.is_empty() {
                        out.push(Shape { at, kind: ShapeKind::Text { md, lines } });
                    }
                }
            }
            "pic" => {
                if n.descendants().any(|d| is(&d, "videoFile") || is(&d, "audioFile")) {
                    lossy.add(Loss::Media);
                }
                if let Some(p) = picture(n, pkg, rels, media, lossy) {
                    out.push(Shape { at, kind: ShapeKind::Image(p) });
                }
            }
            "graphicFrame" => {
                if let Some(t) = find(n, "tbl") {
                    let rows = t.children().filter(|r| is(r, "tr")).map(|r| {
                        r.children()
                            .filter(|c| is(c, "tc"))
                            .map(|c| {
                                let ps = c.descendants().filter(|p| is(p, "p")).map(|p| inline(a_runs(p, rels), true));
                                ps.filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ")
                            })
                            .collect()
                    });
                    if let Some(md) = table(rows.collect()) {
                        out.push(Shape { at, kind: ShapeKind::Text { md, lines: 2 } });
                    }
                } else {
                    lossy.add(Loss::Chart);
                }
            }
            "grpSp" => {
                // 群組內座標自成一套，整組沿用群組的位置
                let from = out.len();
                walk(n, pkg, rels, media, lossy, out, cover);
                out[from..].iter_mut().for_each(|s| s.at = at);
            }
            "AlternateContent" => {
                if let Some(c) = child(n, "Choice").or_else(|| child(n, "Fallback")) {
                    walk(c, pkg, rels, media, lossy, out, cover);
                }
            }
            _ => {}
        }
    }
}

fn a_runs(p: Node, rels: &Rels) -> Vec<Piece> {
    let mut out = vec![];
    for n in p.children().filter(Node::is_element) {
        match n.tag_name().name() {
            "br" => out.push(Piece::Break),
            "r" | "fld" => {
                if attr(n, "type") == Some("slidenum") {
                    continue;
                }
                let pr = child(n, "rPr");
                let flag = |k: &str| pr.and_then(|p| attr(p, k)).is_some_and(|v| v == "1" || v == "true");
                let look = Look {
                    bold: flag("b"),
                    italic: flag("i"),
                    strike: pr.and_then(|p| attr(p, "strike")).is_some_and(|v| v != "noStrike"),
                    href: pr
                        .and_then(|p| child(p, "hlinkClick"))
                        .and_then(|h| rels.get(rel_attr(h, "id")?))
                        .map(|r| r.1.clone())
                        .filter(|u| web(u)),
                };
                let text = child(n, "t").and_then(|t| t.text()).unwrap_or("");
                out.push(Piece::Text(text.replace(['\t', '\u{b}'], " "), look));
            }
            _ => {}
        }
    }
    out
}

/// 回傳 (Markdown, 段落數)
fn text_body(body: Node, bulleted: bool, rels: &Rels) -> (String, usize) {
    let mut out = Out::default();
    let ps: Vec<_> = body.children().filter(|p| is(p, "p")).collect();
    let texts: Vec<_> = ps.iter().map(|p| inline(a_runs(*p, rels), false)).collect();
    let count = texts.iter().filter(|t| !t.is_empty()).count();
    for (p, text) in ps.iter().zip(texts).filter(|(_, t)| !t.is_empty()) {
        let pr = child(*p, "pPr");
        let has = |k: &str| pr.is_some_and(|p| child(p, k).is_some());
        let level = pr.and_then(|p| attr(p, "lvl")?.parse().ok()).unwrap_or(0);
        let explicit = has("buChar") || has("buAutoNum") || has("buBlip");
        // 內容版位預設帶項目符號；只有一段時通常是說明文字
        if let Some((level, text)) = typed_item(&text).filter(|_| !explicit) {
            out.item(Item { level, ordered: false, text });
        } else if explicit || bulleted && !has("buNone") && count > 1 {
            out.item(Item { level, ordered: has("buAutoNum"), text });
        } else {
            out.block(guard(&text));
        }
    }
    (out.finish(), count)
}
