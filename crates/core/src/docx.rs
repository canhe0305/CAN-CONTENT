//! main.md → 語義乾淨的 Word 文件：標題樣式、清單編號、表格、連結與圖片。
//! 直接輸出最小的 OOXML，元素順序嚴格遵守規範。
use crate::language::say;
use crate::blocks::{analyze, options};
use crate::Result;
use pulldown_cmark::{Alignment, Event, Parser, Tag};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::Write as _;
use zip::write::SimpleFileOptions;

/// 前端已轉好的 PNG 與顯示尺寸（CSS 像素）
pub struct Image {
    pub png: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// 前端算好的樣子。inks 依序對應文字裡的記號，見 src/ink.ts
#[derive(Default, serde::Deserialize)]
pub struct Looks {
    pub kinds: HashMap<String, Ink>,
    pub inks: Vec<Ink>,
}

#[derive(Clone, Default, serde::Deserialize)]
pub struct Ink {
    color: Option<String>,
    size: Option<f64>,
}

impl Ink {
    /// 色碼會直接寫進 XML，只收合法的
    fn color(&self) -> Option<&str> {
        let c = self.color.as_deref()?.strip_prefix('#')?;
        (c.len() == 6 && c.bytes().all(|b| b.is_ascii_hexdigit())).then_some(c)
    }
    /// 單位是半點
    fn half_points(&self) -> Option<u32> {
        self.size.filter(|s| (6.0..=96.0).contains(s)).map(|s| (s * 2.0).round() as u32)
    }
}

const OPEN: char = '\u{fdd0}';
const SET: char = '\u{fde1}';
const END: char = '\u{fde2}';
const MARKS: std::ops::RangeInclusive<char> = OPEN..=END;

const STEP: usize = 420;
/// A4 扣除邊距後的版心，單位 px
const MAX_W: f64 = 600.0;
const MAX_H: f64 = 860.0;
const EMU_PER_PX: f64 = 9525.0;
/// 版心寬，單位 twip
const TEXT_W: usize = 9026;

const NS: &str = r#"xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture""#;
const XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

#[derive(Clone, Copy, Default)]
struct Look {
    bold: bool,
    italic: bool,
    strike: bool,
    link: bool,
    code: bool,
}

#[derive(Clone, Default)]
struct Ctx {
    /// (編號 id, 層級)；首段用掉後，同一項的後續段落只縮排
    marker: Option<(usize, usize)>,
    indent: usize,
    quote: bool,
}

#[derive(Default)]
struct Para<'s> {
    style: Option<&'s str>,
    marker: Option<(usize, usize)>,
    indent: usize,
    quote: bool,
    rule: bool,
    align: Option<&'s str>,
}

struct Writer<'a> {
    looks: &'a Looks,
    /// 目前文字的樣子
    ink: Option<&'a Ink>,
    events: std::iter::Peekable<std::vec::IntoIter<Event<'a>>>,
    images: &'a HashMap<String, Image>,
    /// slug → 書籤名（Word 的書籤名不接受任意字元，因此另編）
    anchors: HashMap<String, String>,
    headings: usize,
    body: String,
    /// (有序, 起始值, 層級)
    lists: Vec<(bool, u64, usize)>,
    rels: Vec<(&'static str, String, bool)>,
    media: Vec<&'a [u8]>,
    /// href → 關係 id，同一張圖只存一份
    placed: HashMap<String, usize>,
}

/// XML 轉義，並去掉 XML 1.0 不允許的控制字元
fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' | '\n' | '\r' => out.push(c),
            c if c < ' ' || MARKS.contains(&c) || matches!(c, '\u{fffe}' | '\u{ffff}') => {}
            c => out.push(c),
        }
    }
    out
}

pub fn build(md: &str, images: &HashMap<String, Image>, looks: &Looks) -> Result<Vec<u8>> {
    let anchors = analyze(&md.replace(|c| MARKS.contains(&c), ""))
        .blocks
        .into_iter()
        .filter_map(|b| b.heading)
        .enumerate()
        .map(|(i, h)| (h.slug, format!("h{i}")))
        .collect();
    let mut w = Writer {
        events: Parser::new_ext(md, options()).collect::<Vec<_>>().into_iter().peekable(),
        looks,
        ink: None,
        images,
        anchors,
        headings: 0,
        body: String::new(),
        lists: vec![],
        rels: vec![("styles", "styles.xml".into(), false), ("numbering", "numbering.xml".into(), false)],
        media: vec![],
        placed: HashMap::new(),
    };
    w.blocks(&Ctx::default(), true);

    let mut rels = String::new();
    for (i, (kind, target, external)) in w.rels.iter().enumerate() {
        let mode = if *external { r#" TargetMode="External""# } else { "" };
        let _ = write!(rels, r#"<Relationship Id="r{i}" Type="{REL}/{kind}" Target="{}"{mode}/>"#, esc(target));
    }
    let pkg = "http://schemas.openxmlformats.org/package/2006";
    let main = "application/vnd.openxmlformats-officedocument.wordprocessingml";
    let parts = [
        ("[Content_Types].xml", format!(r#"{XML}<Types xmlns="{pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="{main}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="{main}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="{main}.numbering+xml"/></Types>"#)),
        ("_rels/.rels", format!(r#"{XML}<Relationships xmlns="{pkg}/relationships"><Relationship Id="r0" Type="{REL}/officeDocument" Target="word/document.xml"/></Relationships>"#)),
        ("word/document.xml", format!(r#"{XML}<w:document {NS}><w:body>{}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>"#, w.body)),
        ("word/_rels/document.xml.rels", format!(r#"{XML}<Relationships xmlns="{pkg}/relationships">{rels}</Relationships>"#)),
        ("word/styles.xml", styles(looks)),
        ("word/numbering.xml", numbering(&w.lists)),
    ];
    let zipped = || -> zip::result::ZipResult<Vec<u8>> {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let opt = SimpleFileOptions::default();
        for (name, xml) in &parts {
            z.start_file(*name, opt)?;
            z.write_all(xml.as_bytes())?;
        }
        for (i, png) in w.media.iter().enumerate() {
            z.start_file(format!("word/media/{i}.png"), opt)?;
            z.write_all(png)?;
        }
        Ok(z.finish()?.into_inner())
    };
    zipped().map_err(|e| say(format!("無法產生 DOCX：{e}"), format!("Couldn’t create the DOCX: {e}")))
}

fn styles(looks: &Looks) -> String {
    let of = |k: &str| looks.kinds.get(k).cloned().unwrap_or_default();
    let body = of("p");
    let (size, color) = (body.half_points().unwrap_or(22), body.color().unwrap_or("auto").to_string());
    let mut s = format!(
        r#"{XML}<w:styles {NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei" w:hAnsi="Calibri"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr><w:color w:val="{color}"/></w:rPr></w:style>"#
    );
    for (i, size) in [32, 27, 24, 22, 22, 22].into_iter().enumerate() {
        let n = i + 1;
        let own = of(&format!("h{n}"));
        let (size, color) = (own.half_points().unwrap_or(size), own.color().unwrap_or("auto").to_string());
        let _ = write!(s, r#"<w:style w:type="paragraph" w:styleId="Heading{n}"><w:name w:val="heading {n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="120"/><w:outlineLvl w:val="{i}"/></w:pPr><w:rPr><w:b/><w:color w:val="{color}"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr></w:style>"#);
    }
    s + r#"<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:customStyle="1" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F1EC"/><w:spacing w:line="276" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/></w:rPr></w:style></w:styles>"#
}

fn numbering(lists: &[(bool, u64, usize)]) -> String {
    let mut s = format!("{XML}<w:numbering {NS}>");
    for (id, ordered) in [(0, false), (1, true)] {
        let _ = write!(s, r#"<w:abstractNum w:abstractNumId="{id}"><w:multiLevelType w:val="hybridMultilevel"/>"#);
        for l in 0..9 {
            let (fmt, text) =
                if ordered { ("decimal", format!("%{}.", l + 1)) } else { ("bullet", ["•", "◦", "▪"][l % 3].into()) };
            let _ = write!(s, r#"<w:lvl w:ilvl="{l}"><w:start w:val="1"/><w:numFmt w:val="{fmt}"/><w:lvlText w:val="{text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{}" w:hanging="{STEP}"/></w:pPr></w:lvl>"#, STEP * (l + 1));
        }
        s.push_str("</w:abstractNum>");
    }
    // 每個列表各用一個實例，編號才不會接續上一個列表
    for (i, (ordered, start, level)) in lists.iter().enumerate() {
        let _ = write!(s, r#"<w:num w:numId="{}"><w:abstractNumId w:val="{}"/>"#, i + 1, *ordered as u8);
        if *ordered {
            let _ = write!(s, r#"<w:lvlOverride w:ilvl="{level}"><w:startOverride w:val="{start}"/></w:lvlOverride>"#);
        }
        s.push_str("</w:num>");
    }
    s + "</w:numbering>"
}

/// ink 是這幾個字自己的樣子，優先於連結色與等寬字的大小
fn run(text: &str, l: Look, ink: &Ink) -> String {
    let mut p = String::new();
    if l.code {
        p.push_str(r#"<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>"#);
    }
    for (on, tag) in [(l.bold, "<w:b/>"), (l.italic, "<w:i/>"), (l.strike, "<w:strike/>")] {
        if on {
            p.push_str(tag);
        }
    }
    if let Some(c) = ink.color() {
        let _ = write!(p, r#"<w:color w:val="{c}"/>"#);
    }
    if let Some(n) = ink.half_points().or(l.code.then_some(20)) {
        let _ = write!(p, r#"<w:sz w:val="{n}"/><w:szCs w:val="{n}"/>"#);
    }
    if l.link {
        p.push_str(r#"<w:u w:val="single"/>"#);
    }
    format!(r#"<w:r><w:rPr>{p}</w:rPr><w:t xml:space="preserve">{}</w:t></w:r>"#, esc(text))
}

impl Para<'_> {
    /// 元素順序由規範固定：pStyle, numPr, pBdr, ind, jc
    fn wrap(&self, runs: &str) -> String {
        let mut p = String::new();
        if let Some(s) = self.style.or(self.quote.then_some("Quote")) {
            let _ = write!(p, r#"<w:pStyle w:val="{s}"/>"#);
        }
        if let Some((id, level)) = self.marker {
            let _ = write!(p, r#"<w:numPr><w:ilvl w:val="{level}"/><w:numId w:val="{id}"/></w:numPr>"#);
        }
        if self.quote {
            p.push_str(r#"<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="C9C5BA"/></w:pBdr>"#);
        } else if self.rule {
            p.push_str(r#"<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="C9C5BA"/></w:pBdr>"#);
        }
        if self.marker.is_none() && self.indent > 0 {
            let _ = write!(p, r#"<w:ind w:left="{}"/>"#, self.indent);
        }
        if let Some(a) = self.align {
            let _ = write!(p, r#"<w:jc w:val="{a}"/>"#);
        }
        format!("<w:p><w:pPr>{p}</w:pPr>{runs}</w:p>")
    }
}

impl<'a> Writer<'a> {
    /// 依文字裡的記號切開，各自上色
    fn run(&mut self, text: &str, l: Look) -> String {
        let mut out = String::new();
        let mut rest = text;
        while !rest.is_empty() {
            let cut = rest.find([OPEN, END]).unwrap_or(rest.len());
            if cut > 0 {
                let mut ink = self.ink.cloned().unwrap_or_default();
                if ink.color.is_none() && l.link {
                    let link = self.looks.kinds.get("a").filter(|i| i.color().is_some());
                    ink.color = link.and_then(|i| i.color.clone()).or(Some("#A83F1F".into()));
                }
                out.push_str(&run(&rest[..cut], l, &ink));
            }
            rest = &rest[cut..];
            let mut chars = rest.chars();
            match chars.next() {
                Some(END) => self.ink = None,
                Some(OPEN) => {
                    let digits: String = chars.by_ref().take_while(|c| *c != SET).collect();
                    let n = digits.chars().fold(0usize, |n, c| (n * 16).saturating_add((c as usize).saturating_sub(0xfdd1)));
                    self.ink = self.looks.inks.get(n);
                }
                _ => {}
            }
            rest = chars.as_str();
        }
        out
    }

    fn rel(&mut self, kind: &'static str, target: String, external: bool) -> usize {
        self.rels.push((kind, target, external));
        self.rels.len() - 1
    }

    fn para(&mut self, ctx: &mut Ctx, style: Option<&str>, runs: &str) {
        let p = Para { style, marker: ctx.marker.take(), indent: ctx.indent, quote: ctx.quote, ..Para::default() };
        self.body.push_str(&p.wrap(runs));
    }

    /// 處理到目前容器的 End 為止
    fn blocks(&mut self, ctx: &Ctx, top: bool) {
        let mut ctx = ctx.clone();
        while let Some(e) = self.events.next() {
            match e {
                Event::End(_) => return,
                Event::Start(Tag::Heading { level, .. }) => {
                    let mut runs = self.inlines(Look::default());
                    // 只有頂層標題有 slug
                    if top {
                        let n = self.headings;
                        self.headings += 1;
                        runs = format!(r#"<w:bookmarkStart w:id="{n}" w:name="h{n}"/>{runs}<w:bookmarkEnd w:id="{n}"/>"#);
                    }
                    self.para(&mut ctx, Some(&format!("Heading{}", level as u8)), &runs);
                }
                Event::Start(Tag::Paragraph) => {
                    let runs = self.inlines(Look::default());
                    self.para(&mut ctx, None, &runs);
                }
                Event::Start(Tag::BlockQuote(_)) => self.blocks(&Ctx { quote: true, ..ctx.clone() }, false),
                Event::Start(Tag::List(start)) => {
                    let level = (ctx.indent / STEP).min(8);
                    self.lists.push((start.is_some(), start.unwrap_or(1), level));
                    let id = self.lists.len();
                    while let Some(Event::Start(Tag::Item)) = self.events.next() {
                        let item = Ctx { marker: Some((id, level)), indent: STEP * (level + 1), quote: ctx.quote };
                        self.blocks(&item, false);
                    }
                }
                Event::Start(Tag::CodeBlock(_)) => {
                    let text = self.raw_text();
                    let mut runs = String::new();
                    for (i, line) in text.trim_end_matches('\n').split('\n').enumerate() {
                        if i > 0 {
                            runs.push_str("<w:r><w:br/></w:r>");
                        }
                        runs.push_str(&self.run(line, Look { code: true, ..Look::default() }));
                    }
                    self.para(&mut ctx, Some("Code"), &runs);
                }
                Event::Start(Tag::Table(align)) => self.table(&align),
                Event::Rule => self.body.push_str(&Para { rule: true, ..Para::default() }.wrap("")),
                Event::Start(Tag::MetadataBlock(_)) => drop(self.raw_text()),
                // 原始 HTML 不執行也不丟棄，照原文輸出
                Event::Html(t) => {
                    let runs = self.run(t.trim_end(), Look::default());
                    self.para(&mut ctx, None, &runs)
                }
                Event::Start(Tag::HtmlBlock | Tag::FootnoteDefinition(_)) => self.blocks(&ctx, false),
                // 緊湊列表的項目沒有段落包裹，內文直接出現
                other => {
                    let mut runs = String::new();
                    self.inline(other, Look::default(), &mut runs);
                    while self.events.peek().is_some_and(is_inline) {
                        let e = self.events.next().unwrap();
                        self.inline(e, Look::default(), &mut runs);
                    }
                    self.para(&mut ctx, None, &runs);
                }
            }
        }
    }

    fn raw_text(&mut self) -> String {
        let mut out = String::new();
        for e in self.events.by_ref() {
            match e {
                Event::Text(t) => out.push_str(&t),
                Event::End(_) => break,
                _ => {}
            }
        }
        out
    }

    fn inlines(&mut self, l: Look) -> String {
        let mut out = String::new();
        while let Some(e) = self.events.next() {
            if matches!(e, Event::End(_)) {
                break;
            }
            self.inline(e, l, &mut out);
        }
        out
    }

    fn inline(&mut self, e: Event<'a>, l: Look, out: &mut String) {
        match e {
            Event::Text(t) | Event::InlineHtml(t) => out.push_str(&self.run(&t, l)),
            Event::Code(t) => out.push_str(&self.run(&t, Look { code: true, ..l })),
            Event::SoftBreak => out.push_str(&self.run(" ", l)),
            Event::HardBreak => out.push_str("<w:r><w:br/></w:r>"),
            Event::FootnoteReference(t) => out.push_str(&self.run(&format!("[{t}]"), l)),
            Event::TaskListMarker(done) => out.push_str(&self.run(if done { "☑ " } else { "☐ " }, l)),
            Event::Start(Tag::Strong) => out.push_str(&self.inlines(Look { bold: true, ..l })),
            Event::Start(Tag::Emphasis) => out.push_str(&self.inlines(Look { italic: true, ..l })),
            Event::Start(Tag::Strikethrough) => out.push_str(&self.inlines(Look { strike: true, ..l })),
            Event::Start(Tag::Link { dest_url, .. }) => {
                let lower = dest_url.to_ascii_lowercase();
                let attr = if ["http://", "https://", "mailto:"].iter().any(|p| lower.starts_with(p)) {
                    Some(format!(r#"r:id="r{}""#, self.rel("hyperlink", dest_url.to_string(), true)))
                } else {
                    dest_url.strip_prefix('#').and_then(|h| {
                        let slug = percent_encoding::percent_decode_str(h).decode_utf8_lossy();
                        self.anchors.get(slug.as_ref()).map(|a| format!(r#"w:anchor="{a}""#))
                    })
                };
                // 找不到目標的內鏈降級為純文字
                let inner = self.inlines(Look { link: attr.is_some(), ..l });
                match attr {
                    Some(a) => drop(write!(out, "<w:hyperlink {a}>{inner}</w:hyperlink>")),
                    None => out.push_str(&inner),
                }
            }
            Event::Start(Tag::Image { dest_url, .. }) => {
                let alt = self.inlines(l);
                let images = self.images;
                match images.get(dest_url.as_ref()) {
                    Some(i) => out.push_str(&self.picture(&dest_url, i)),
                    None => out.push_str(&alt),
                }
            }
            Event::Start(_) => out.push_str(&self.inlines(l)),
            _ => {}
        }
    }

    fn picture(&mut self, href: &str, i: &'a Image) -> String {
        let id = match self.placed.get(href) {
            Some(id) => *id,
            None => {
                let id = self.rel("image", format!("media/{}.png", self.media.len()), false);
                self.media.push(&i.png);
                self.placed.insert(href.into(), id);
                id
            }
        };
        let (w, h) = (i.width.max(1) as f64, i.height.max(1) as f64);
        let k = (MAX_W / w).min(MAX_H / h).min(1.0) * EMU_PER_PX;
        let (cx, cy) = ((w * k) as u64, (h * k) as u64);
        let n = self.body.len() + 1; // 只需在文件內唯一
        let name = say("圖片", "Picture");
        format!(r#"<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{n}" name="{name}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{n}" name="{name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="r{id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"#)
    }

    fn table(&mut self, align: &[Alignment]) {
        let width = TEXT_W / align.len().max(1);
        let edge = |n: &str| format!(r#"<w:{n} w:val="single" w:sz="4" w:space="0" w:color="C9C5BA"/>"#);
        let edges: String = ["top", "left", "bottom", "right", "insideH", "insideV"].map(edge).concat();
        let grid = format!(r#"<w:gridCol w:w="{width}"/>"#).repeat(align.len());
        let mut t = format!(r#"<w:tbl><w:tblPr><w:tblW w:w="{}" w:type="dxa"/><w:tblBorders>{edges}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>{grid}</w:tblGrid>"#, width * align.len());
        while let Some(e) = self.events.next() {
            let header = match e {
                Event::Start(Tag::TableHead) => true,
                Event::Start(Tag::TableRow) => false,
                _ => break,
            };
            let repeat = if header { "<w:tblHeader/>" } else { "" };
            let _ = write!(t, "<w:tr><w:trPr><w:cantSplit/>{repeat}</w:trPr>");
            let mut col = 0;
            while let Some(Event::Start(Tag::TableCell)) = self.events.next() {
                let runs = self.inlines(Look { bold: header, ..Look::default() });
                let side = match align.get(col) {
                    Some(Alignment::Right) => Some("right"),
                    Some(Alignment::Center) => Some("center"),
                    _ => None,
                };
                col += 1;
                let shade = if header { r#"<w:shd w:val="clear" w:color="auto" w:fill="F3F1EC"/>"# } else { "" };
                let p = Para { align: side, ..Para::default() }.wrap(&runs);
                // 儲存格內不需要段後距
                let p = p.replacen("<w:pPr>", r#"<w:pPr><w:spacing w:after="0"/>"#, 1);
                let _ = write!(t, r#"<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>{shade}</w:tcPr>{p}</w:tc>"#);
            }
            t.push_str("</w:tr>");
        }
        // 表格後補一個空段，避免緊貼下文或兩個表格相連
        self.body.push_str(&(t + "</w:tbl><w:p/>"));
    }
}

fn is_inline(e: &Event) -> bool {
    match e {
        Event::Text(_) | Event::Code(_) | Event::SoftBreak | Event::HardBreak | Event::InlineHtml(_)
        | Event::FootnoteReference(_) | Event::TaskListMarker(_) => true,
        Event::Start(t) => matches!(
            t,
            Tag::Strong | Tag::Emphasis | Tag::Strikethrough | Tag::Link { .. } | Tag::Image { .. }
        ),
        _ => false,
    }
}
