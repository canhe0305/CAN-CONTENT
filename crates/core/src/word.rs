//! 讀 .docx：標題、清單、表格、註腳、圖片，變成 Markdown。
use crate::blocks::slugify;
use crate::fsio::sha256;
use crate::language::say;
use crate::merge::Media;
use crate::office::{Item, Look, Loss, Lossy, Out, Package, Piece, Rels, alt, attr, child, escape, find, guard, inline, is, main_part, on, picture, plain, rel_attr, table, typed_item, web};
use crate::Result;
use roxmltree::{Document, Node};
use std::collections::HashMap;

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
    pkg: Package<'m>,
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

pub fn read<'a>(bytes: &'a [u8], media: &'a mut Media) -> Result<(String, Vec<String>)> {
    let tag = sha256(bytes)[..4].to_string();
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
