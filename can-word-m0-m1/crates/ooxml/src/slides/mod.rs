//! PresentationML is a separate adapter. DOCX and PPTX share the bounded OPC reader.
use crate::{
    fail,
    opc::{xml, zip_parts},
    push_xml, Package, Result, A, MAX_PACKAGE, R,
};
use roxmltree::Node;
use std::{
    collections::{BTreeMap, BTreeSet},
    ops::Range,
    path::Path,
};
mod create;
pub use create::generate;
pub(crate) const P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
const PPTX: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";
const SLIDE: &str = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
use can_conversion::MAX_SLIDES;
type Parts = BTreeMap<String, Vec<u8>>;

fn escape(s: &str) -> Result<String> {
    let mut out = String::new();
    push_xml(&mut out, s)?;
    Ok(out)
}

#[derive(Debug)]
pub struct Projection {
    pub markdown: String,
    pub assets: Parts,
    pub slides: usize,
    pub warnings: BTreeSet<String>,
    pub objects: Vec<Object>,
}
#[derive(Debug)]
pub struct Object {
    pub page: usize,
    pub id: String,
    pub line: usize,
    pub part: String,
    pub prefix: String,
    pub rect: Option<[i64; 4]>,
    range: Option<Range<usize>>,
    frame: Option<Frame>,
    image: bool,
    /// One paragraph of plain runs: rewritten as new runs when formatted text changes.
    runs: Option<Runs>,
}
#[derive(Debug)]
struct Runs {
    /// From the first `a:r` to the end of the last one.
    span: Range<usize>,
    /// The first run's properties, the template for every new run.
    template: Option<Range<usize>>,
    heading: bool,
}
/// Copy a run property element with the given attributes set (Some) or removed (None).
fn with_attrs(template: &str, prefix: &str, set: &[(&str, Option<&str>)]) -> String {
    let tag = format!("<{prefix}:rPr");
    let base = if template.starts_with(&tag) {
        template.to_string()
    } else {
        format!("{tag}/>")
    };
    let head_end = base.find('>').unwrap_or(base.len());
    let (head, rest) = base.split_at(head_end);
    let mut head = head.trim_end_matches('/').to_string();
    let closing = if base[..head_end].ends_with('/') {
        "/"
    } else {
        ""
    };
    let mut flags = String::new();
    for (key, value) in set {
        let key_eq = format!(" {key}=\"");
        if let Some(at) = head.find(&key_eq) {
            let end = head[at + key_eq.len()..]
                .find('"')
                .map_or(head.len(), |e| at + key_eq.len() + e + 1);
            head.replace_range(at..end, "");
        }
        if let Some(v) = value {
            flags.push_str(&format!(" {key}=\"{v}\""));
        }
    }
    head.insert_str(tag.len(), &flags);
    format!("{head}{closing}{rest}")
}

/// A relationship id for a new hyperlink from this slide, reusing one already added for the URL.
fn add_link(
    package: &Package,
    links: &mut BTreeMap<String, Vec<(String, String)>>,
    part: &str,
    url: &str,
) -> Result<String> {
    let lower = url.to_ascii_lowercase();
    if !["http://", "https://", "mailto:"]
        .iter()
        .any(|p| lower.starts_with(p))
        || url.len() > 2048
        || url.chars().any(char::is_control)
    {
        return fail("only web and mail links can be added in place");
    }
    let added = links.entry(part.to_string()).or_default();
    if let Some((id, _)) = added.iter().find(|(_, u)| u == url) {
        return Ok(id.clone());
    }
    let taken =
        |id: &str| package.relationship(part, id).is_some() || added.iter().any(|(a, _)| a == id);
    let id = (1..)
        .map(|n| format!("rIdCAN{n}"))
        .find(|id| !taken(id))
        .unwrap_or_default();
    added.push((id.clone(), url.to_string()));
    Ok(id)
}

/// Set a run property element's colour (when given) and its link: the template's fill is
/// replaced only by a new colour, while its link always goes, so one link does not spread to
/// every run.
fn with_children(
    props: &str,
    prefix: &str,
    color: Option<u32>,
    highlight: Option<u32>,
    link: Option<&str>,
) -> String {
    let open = format!("<{prefix}:rPr");
    let close = format!("</{prefix}:rPr>");
    let mut xml = props.to_string();
    if !xml.starts_with(&open) {
        return xml;
    }
    // Self-closing: open it so children can go in.
    if xml.ends_with("/>") && !xml.contains(&close) {
        xml.truncate(xml.len() - 2);
        xml.push('>');
        xml.push_str(&close);
    }
    let remove = |xml: &mut String, tag: &str| {
        let start_tag = format!("<{prefix}:{tag}");
        while let Some(at) = xml.find(&start_tag) {
            let rest = &xml[at..];
            let gt = rest.find('>').unwrap_or(rest.len());
            let end = if rest[..gt].ends_with('/') {
                at + gt + 1
            } else {
                let end_tag = format!("</{prefix}:{tag}>");
                match rest.find(&end_tag) {
                    Some(e) => at + e + end_tag.len(),
                    None => return,
                }
            };
            xml.replace_range(at..end, "");
        }
    };
    if let Some(c) = color {
        for tag in [
            "noFill",
            "solidFill",
            "gradFill",
            "blipFill",
            "pattFill",
            "grpFill",
        ] {
            remove(&mut xml, tag);
        }
        // After the outline, before everything else.
        let head = xml.find('>').map_or(0, |i| i + 1);
        let ln_end = format!("</{prefix}:ln>");
        let ln_empty = format!("<{prefix}:ln ");
        let after_ln = xml
            .find(&ln_end)
            .map(|i| i + ln_end.len())
            .or_else(|| {
                let i = xml.find(&ln_empty)?;
                Some(i + xml[i..].find("/>")? + 2)
            })
            .unwrap_or(head);
        xml.insert_str(
            after_ln,
            &format!(
                r#"<{prefix}:solidFill><{prefix}:srgbClr val="{c:06X}"/></{prefix}:solidFill>"#
            ),
        );
    }
    // Highlight: after the fill and effects, before the fonts.
    remove(&mut xml, "highlight");
    if let Some(c) = highlight {
        let at = [
            "uLnTx",
            "uLn",
            "uFillTx",
            "uFill",
            "latin",
            "ea",
            "cs",
            "sym",
            "hlinkClick",
            "hlinkMouseOver",
            "rtl",
            "extLst",
        ]
        .iter()
        .filter_map(|t| {
            let tag = format!("<{prefix}:{t}");
            xml.match_indices(&tag)
                .find(|(i, _)| {
                    matches!(xml.as_bytes().get(i + tag.len()), Some(b' ' | b'/' | b'>'))
                })
                .map(|(i, _)| i)
        })
        .min()
        .unwrap_or_else(|| xml.rfind(&close).unwrap_or(xml.len()));
        xml.insert_str(
            at,
            &format!(
                r#"<{prefix}:highlight><{prefix}:srgbClr val="{c:06X}"/></{prefix}:highlight>"#
            ),
        );
    }
    remove(&mut xml, "hlinkClick");
    if let Some(rid) = link {
        let at = ["hlinkMouseOver", "rtl", "extLst"]
            .iter()
            .filter_map(|t| xml.find(&format!("<{prefix}:{t}")))
            .min()
            .unwrap_or_else(|| xml.rfind(&close).unwrap_or(xml.len()));
        xml.insert_str(at, &format!(r#"<{prefix}:hlinkClick r:id="{rid}"/>"#));
    }
    xml
}

/// A run's text with its marks and its own colour; links only to web and mail addresses.
/// [`plain_colour`] then drops the colour the whole box is written in.
fn read_span(
    p: &Package,
    part: &str,
    props: Option<Node<'_, '_>>,
    text: &str,
) -> can_conversion::Span {
    let attr = |k: &str| props.and_then(|n| n.attribute(k));
    let on = |k: &str| attr(k).is_some_and(|v| v == "1" || v == "true");
    let baseline = attr("baseline")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let color = props
        .and_then(|n| child(n, A, "solidFill"))
        .and_then(|f| child(f, A, "srgbClr"))
        .and_then(|c| c.attribute("val"))
        .filter(|v| v.len() == 6)
        .and_then(|v| u32::from_str_radix(v, 16).ok());
    let highlight = props
        .and_then(|n| child(n, A, "highlight"))
        .and_then(|f| child(f, A, "srgbClr"))
        .and_then(|c| c.attribute("val"))
        .filter(|v| v.len() == 6)
        .and_then(|v| u32::from_str_radix(v, 16).ok());
    let link = props
        .and_then(|n| child(n, A, "hlinkClick"))
        .and_then(|h| h.attribute((R, "id")))
        .and_then(|id| p.relationship(part, id))
        .filter(|r| r.external && r.kind.ends_with("/hyperlink"))
        .map(|r| r.target.clone())
        .filter(|t| {
            let t = t.to_ascii_lowercase();
            ["http://", "https://", "mailto:"]
                .iter()
                .any(|p| t.starts_with(p))
                && !t.contains([' ', '(', ')', '<', '>'])
        });
    can_conversion::Span {
        text: text.into(),
        bold: on("b"),
        italic: on("i"),
        underline: attr("u").is_some_and(|v| v != "none"),
        strike: attr("strike").is_some_and(|v| v != "noStrike"),
        sup: baseline > 0,
        sub: baseline < 0,
        color,
        highlight,
        // Sizes of an imported deck stay with its boxes.
        size: None,
        font: None,
        link,
    }
}

/// Text is written in one colour: CAN's ink in its own boxes, elsewhere the colour that covers
/// most of the text. Only runs in another colour keep a colour mark.
fn plain_colour(pieces: Vec<can_conversion::Span>, own: bool) -> Vec<can_conversion::Span> {
    let base = if own {
        u32::from_str_radix(create::INK, 16).ok()
    } else {
        let mut count = BTreeMap::<Option<u32>, usize>::new();
        for piece in &pieces {
            *count.entry(piece.color).or_default() += piece.text.chars().count();
        }
        count
            .into_iter()
            .max_by_key(|(_, n)| *n)
            .and_then(|(c, _)| c)
    };
    let mut out = Vec::new();
    for mut piece in pieces {
        if piece.color == base {
            piece.color = None;
        }
        can_conversion::push_span(&mut out, piece);
    }
    out
}

/// A table read as a Markdown table: the first row is the header, every row as wide as the grid.
fn read_table(p: &Package, part: &str, tbl: Node<'_, '_>, own: bool) -> Option<String> {
    let cols = child(tbl, A, "tblGrid")?
        .children()
        .filter(|n| n.has_tag_name((A, "gridCol")))
        .count();
    if cols == 0 {
        return None;
    }
    let mut lines = Vec::new();
    for (r, tr) in tbl
        .children()
        .filter(|n| n.has_tag_name((A, "tr")))
        .enumerate()
    {
        let mut cells = Vec::new();
        for tc in tr.children().filter(|n| n.has_tag_name((A, "tc"))) {
            let mut spans = Vec::new();
            for (k, para) in tc
                .descendants()
                .filter(|n| n.has_tag_name((A, "p")))
                .enumerate()
            {
                if k > 0 {
                    can_conversion::push_span(&mut spans, can_conversion::Span::plain(" "));
                }
                for t in para.descendants().filter(|n| n.has_tag_name((A, "t"))) {
                    let props = t.parent().and_then(|r| child(r, A, "rPr"));
                    let span = read_span(p, part, props, t.text().unwrap_or_default());
                    can_conversion::push_span(&mut spans, span);
                }
            }
            let spans = plain_colour(spans, own);
            let text = can_conversion::markup(&spans).replace('|', "\\|");
            cells.push(text.replace('\n', " ").trim().to_string());
        }
        cells.resize(cols, String::new());
        lines.push(format!("| {} |", cells.join(" | ")));
        if r == 0 {
            lines.push(format!("|{}|", vec![" --- "; cols].join("|")));
        }
    }
    (lines.len() >= 2).then(|| lines.join("\n"))
}

/// Where an object's position lives in the slide XML, so a move can be written back.
#[derive(Debug)]
struct Frame {
    off: Range<usize>,
    ext: Range<usize>,
    /// A CAN name for an automatic object and the name it takes once placed.
    rename: Option<(Range<usize>, String)>,
}
/// Text boxes CAN placed carry this suffix on their `CAN:role` name.
const FREE: char = '@';
fn placed_name(name: &str, image: bool) -> Option<String> {
    if image {
        (name == create::AUTO).then(|| create::PLACED.into())
    } else {
        (name.starts_with("CAN:") && !name.ends_with(FREE)).then(|| format!("{name}{FREE}"))
    }
}
const EMU: i64 = 12700;
fn points(rect: [i64; 4]) -> [i64; 4] {
    rect.map(|v| (v as f64 / EMU as f64).round() as i64)
}
fn frame(
    shape: Node<'_, '_>,
    name: Option<roxmltree::Attribute<'_, '_>>,
    image: bool,
) -> Option<Frame> {
    let xf = child(child(shape, P, "spPr")?, A, "xfrm")?;
    Some(Frame {
        off: child(xf, A, "off")?.range(),
        ext: child(xf, A, "ext")?.range(),
        rename: name.and_then(|n| Some((n.range_value(), placed_name(n.value(), image)?))),
    })
}
/// Rewrite only a:off and a:ext (keeping rotation and flips), and mark a CAN object as placed.
fn move_frame(
    changes: &mut Vec<(Range<usize>, String)>,
    source: &[u8],
    frame: &Frame,
    [x, y, w, h]: [i64; 4],
) -> Result<()> {
    let source = std::str::from_utf8(source).map_err(|_| "invalid slide XML")?;
    let tag = |r: &Range<usize>| -> String {
        source[r.start + 1..r.end]
            .split(|c: char| c.is_whitespace() || c == '/' || c == '>')
            .next()
            .unwrap_or_default()
            .to_string()
    };
    if let Some((range, name)) = &frame.rename {
        changes.push((range.clone(), name.clone()));
    }
    let (off, ext) = (tag(&frame.off), tag(&frame.ext));
    changes.push((
        frame.off.clone(),
        format!(r#"<{off} x="{}" y="{}"/>"#, x * EMU, y * EMU),
    ));
    changes.push((
        frame.ext.clone(),
        format!(r#"<{ext} cx="{}" cy="{}"/>"#, w * EMU, h * EMU),
    ));
    Ok(())
}
impl Object {
    pub fn editable(&self) -> bool {
        self.range.is_some()
    }
}
fn child<'a, 'b>(n: Node<'a, 'b>, ns: &str, tag: &str) -> Option<Node<'a, 'b>> {
    n.children().find(|e| e.has_tag_name((ns, tag)))
}
fn rect(shape: Node<'_, '_>) -> Option<[i64; 4]> {
    let xf = child(child(shape, P, "spPr")?, A, "xfrm")?;
    let pos = child(xf, A, "off")?;
    let dim = child(xf, A, "ext")?;
    Some([
        pos.attribute("x")?.parse().ok()?,
        pos.attribute("y")?.parse().ok()?,
        dim.attribute("cx")?.parse().ok()?,
        dim.attribute("cy")?.parse().ok()?,
    ])
}
fn relation<'a>(p: &'a Package, owner: &str, id: &str, kind: &str) -> Result<&'a str> {
    let r = p.relationship(owner, id).ok_or("missing relationship")?;
    if r.external || r.kind != format!("{R}/{kind}") {
        return fail("expected internal slide or image");
    }
    Ok(&r.target)
}

pub fn inspect(raw: &[u8]) -> Result<Projection> {
    project(&Package::read_as(raw, PPTX)?)
}

fn project(p: &Package) -> Result<Projection> {
    let mut out = Projection {
        markdown: String::new(),
        assets: Parts::new(),
        slides: 0,
        warnings: BTreeSet::new(),
        objects: Vec::new(),
    };
    let doc = xml(&p.parts[&p.main])?;
    let root = doc.root_element();
    let list = child(root, P, "sldIdLst").ok_or("missing slide list")?;
    let mut seen = BTreeSet::new();
    let mut media = BTreeMap::new();
    let mut line = 1;
    let mut asset_size = 0;
    // Style sizes seen on CAN text, so a deck built with custom sizes reads back with its style line.
    let mut sizes = can_conversion::SIZES;
    let mut named = None;
    for (key, bytes) in &p.parts {
        if key.starts_with("ppt/slideMasters/") && key.ends_with(".xml") {
            let master = xml(bytes)?;
            named = named.or_else(|| {
                let name = child(master.root_element(), P, "cSld")?.attribute("name")?;
                can_conversion::style(&format!(
                    "<!-- can:style {} -->",
                    name.strip_prefix(create::STYLE)?
                ))
            });
        }
    }
    if p.parts.keys().any(|k| k.contains("/notesSlides/")) {
        out.warnings
            .insert("Speaker notes retained in original only".into());
    }
    if p.relationships.values().any(|rels| {
        rels.values()
            .any(|r| r.external && !r.kind.ends_with("/hyperlink"))
    }) {
        out.warnings
            .insert("External links not fetched; retained in original".into());
    }
    for slide in list.children().filter(|n| n.has_tag_name((P, "sldId"))) {
        let part = relation(
            p,
            &p.main,
            slide.attribute((R, "id")).ok_or("missing slide id")?,
            "slide",
        )?;
        if !seen.insert(part) || seen.len() > MAX_SLIDES || p.types[part] != SLIDE {
            return fail("invalid or duplicate slide");
        }
        out.slides += 1;
        let page = out.slides;
        let sx = xml(&p.parts[part])?;
        let root = sx.root_element();
        if !root.has_tag_name((P, "sld")) {
            return fail("invalid slide root");
        }
        let tree = child(root, P, "cSld")
            .and_then(|c| child(c, P, "spTree"))
            .ok_or("missing slide shape tree")?;
        if child(root, P, "timing").is_some() || child(root, P, "transition").is_some() {
            out.warnings.insert(format!(
                "Slide {page}: timing or transition retained only in PPTX"
            ));
        }
        let mut ids = BTreeSet::new();
        let mut first = true;
        for shape in tree.children().filter(|s| s.is_element()) {
            if shape.has_tag_name((P, "nvGrpSpPr")) || shape.has_tag_name((P, "grpSpPr")) {
                continue;
            }
            let image = shape.has_tag_name((P, "pic"));
            if shape.has_tag_name((P, "graphicFrame")) {
                let nv = shape.descendants().find(|n| n.has_tag_name((P, "cNvPr")));
                let own = nv.and_then(|n| n.attribute("name")) == Some(create::TABLE);
                let value = shape
                    .descendants()
                    .find(|n| n.has_tag_name((A, "tbl")))
                    .and_then(|tbl| read_table(p, part, tbl, own));
                let (Some(nv), Some(value)) = (nv, value) else {
                    out.warnings
                        .insert(format!("Slide {page}: graphicFrame retained only in PPTX"));
                    continue;
                };
                let id = nv.attribute("id").ok_or("missing shape id")?;
                if id.len() > 16 || id.parse::<u32>().is_err() || !ids.insert(id) {
                    return fail("duplicate shape id");
                }
                if first && page > 1 {
                    out.markdown.push_str(can_conversion::PAGE);
                    out.markdown.push_str("\n\n");
                    line += 2;
                }
                first = false;
                out.objects.push(Object {
                    page,
                    id: id.into(),
                    line,
                    part: part.into(),
                    prefix: String::new(),
                    rect: None,
                    range: None,
                    frame: None,
                    image: false,
                    runs: None,
                });
                out.markdown.push_str(&value);
                out.markdown.push_str("\n\n");
                line += value.matches('\n').count() + 2;
                continue;
            }
            if !image && !shape.has_tag_name((P, "sp")) {
                out.warnings.insert(format!(
                    "Slide {page}: {} retained only in PPTX",
                    shape.tag_name().name()
                ));
                continue;
            }
            let nv = shape
                .descendants()
                .find(|n| n.has_tag_name((P, "cNvPr")))
                .ok_or("missing nonvisual properties")?;
            let id = nv.attribute("id").ok_or("missing shape id")?;
            if id.len() > 16 || id.parse::<u32>().is_err() || !ids.insert(id) {
                return fail("duplicate shape id");
            }
            let name = nv.attribute("name").unwrap_or_default();
            let mut range = None;
            let mut prefix = String::new();
            let mut rich_runs = None;
            let value = if image {
                let Some(rid) = shape
                    .descendants()
                    .find(|n| n.has_tag_name((A, "blip")))
                    .and_then(|n| n.attribute((R, "embed")))
                else {
                    out.warnings
                        .insert(format!("Slide {page}: linked image retained only in PPTX"));
                    continue;
                };
                let target = relation(p, part, rid, "image")?;
                let bytes = &p.parts[target];
                let ext = match p.types[target].as_str() {
                    "image/png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => "png",
                    "image/jpeg" if bytes.starts_with(&[255, 216]) => "jpg",
                    _ => {
                        out.warnings.insert(format!(
                            "Slide {page}: unsupported image retained only in PPTX"
                        ));
                        continue;
                    }
                };
                let next = media.len() + 1;
                let path = media
                    .entry(target)
                    .or_insert_with(|| format!("assets/image{next}.{ext}"));
                if !out.assets.contains_key(path) {
                    asset_size += bytes.len();
                    if asset_size > MAX_PACKAGE {
                        return fail("media limit");
                    }
                    out.assets.insert(path.clone(), bytes.clone());
                }
                let alt = nv
                    .attribute("descr")
                    .unwrap_or("")
                    .replace(['\r', '\n', ']', '['], " ");
                // Pictures laid out by CAN follow the plan; any other picture keeps its own frame.
                let at = rect(shape)
                    .map(points)
                    .filter(|_| name != create::AUTO)
                    .filter(|r| {
                        can_conversion::image(&can_conversion::image_line("", "p", Some(*r)))
                            .is_some()
                    });
                can_conversion::image_line(&alt, path, at)
            } else {
                let Some(body) = child(shape, P, "txBody") else {
                    out.warnings
                        .insert(format!("Slide {page}: drawing retained only in PPTX"));
                    continue;
                };
                let mut text = String::new();
                // Runs with their marks, merged when the format repeats.
                let own = name.starts_with("CAN:");
                let mut pieces: Vec<can_conversion::Span> = Vec::new();
                let mut runs = 0;
                let mut paragraphs = 0;
                let mut simple = true;
                let mut span: Option<Range<usize>> = None;
                let mut template = None;
                for para in body.children().filter(|n| n.has_tag_name((A, "p"))) {
                    if paragraphs > 0 {
                        text.push_str("  \n");
                        can_conversion::push_span(&mut pieces, can_conversion::Span::plain("\n"));
                    }
                    paragraphs += 1;
                    for elem in para.descendants().filter(|n| n.is_element()) {
                        if elem.has_tag_name((A, "br")) {
                            text.push_str("  \n");
                            can_conversion::push_span(
                                &mut pieces,
                                can_conversion::Span::plain("\n"),
                            );
                            simple = false;
                        }
                        if elem.has_tag_name((A, "fld")) {
                            simple = false;
                        }
                        if elem.has_tag_name((A, "t")) {
                            runs += 1;
                            let value = elem.text().unwrap_or_default();
                            text.push_str(value);
                            let props = elem.parent().and_then(|r| child(r, A, "rPr"));
                            can_conversion::push_span(
                                &mut pieces,
                                read_span(p, part, props, value),
                            );
                            if let Some(run) = elem.parent().filter(|r| r.has_tag_name((A, "r"))) {
                                let r = run.range();
                                if span.is_none() {
                                    template = child(run, A, "rPr").map(|p| p.range());
                                }
                                span = Some(span.map_or(r.clone(), |s| s.start..r.end));
                            }
                            if elem.parent().is_some_and(|r| r.has_tag_name((A, "r")))
                                && elem.children().count() == 1
                            {
                                range = elem
                                    .first_child()
                                    .filter(|c| c.is_text())
                                    .map(|c| c.range());
                            } else {
                                simple = false;
                            }
                        }
                    }
                }
                if text.trim().is_empty() {
                    continue;
                }
                let rich = (paragraphs == 1 && simple && !text.contains(['\n', '\r']))
                    .then_some(span)
                    .flatten();
                rich_runs = rich.map(|span| (span, template.clone()));
                if runs != 1 || paragraphs != 1 || !simple || text.contains(['\n', '\r']) {
                    range = None;
                    out.warnings.insert(format!(
                        "Slide {page}: complex text is read-only in Markdown"
                    ));
                }
                let ph = shape
                    .descendants()
                    .find(|n| n.has_tag_name((P, "ph")))
                    .and_then(|n| n.attribute("type"));
                let base = name.trim_end_matches(FREE);
                let start = body
                    .descendants()
                    .find(|n| n.has_tag_name((A, "buAutoNum")))
                    .and_then(|n| n.attribute("startAt").unwrap_or("1").parse::<u32>().ok());
                let level = base
                    .strip_prefix("CAN:h")
                    .and_then(|n| n.parse::<usize>().ok())
                    .filter(|n| (3..=6).contains(n));
                prefix = match (base, ph) {
                    _ if level.is_some() => format!("{} ", "#".repeat(level.unwrap_or(3))),
                    ("CAN:h1", _) | (_, Some("ctrTitle")) => "# ".into(),
                    ("CAN:h2", _) | (_, Some("title")) => "## ".into(),
                    ("CAN:list", _) => "- ".into(),
                    ("CAN:quote", _) => "> ".into(),
                    ("CAN:number", _) => format!("{}. ", start.unwrap_or(1)),
                    _ => String::new(),
                };
                // Bold and italic runs come back as Markdown; a heading is bold throughout.
                let slot = match base {
                    "CAN:h1" => Some(0),
                    "CAN:h2" => Some(1),
                    "CAN:body" | "CAN:list" | "CAN:number" | "CAN:quote" => Some(2),
                    _ => None,
                };
                if let Some(size) = slot.and_then(|_| {
                    body.descendants()
                        .find(|n| n.has_tag_name((A, "rPr")))?
                        .attribute("sz")?
                        .parse::<i64>()
                        .ok()
                }) {
                    sizes[slot.unwrap_or(2)] = size / 100;
                }
                let heading = prefix.starts_with('#');
                let mut pieces = plain_colour(pieces, own);
                if heading {
                    for piece in &mut pieces {
                        piece.bold = false;
                    }
                }
                let marked = can_conversion::markup(&pieces);
                if marked != text {
                    // Formatted text maps to several runs: read it, rebuild to change it.
                    range = None;
                    text = marked;
                }
                let mut text = text.replace("\r\n", "\n").replace('\r', "\n");
                // Text CAN laid out follows the plan; placed or foreign boxes keep their frame.
                let free = !name.starts_with("CAN:") || name.ends_with(FREE);
                if let Some(at) = rect(shape)
                    .map(points)
                    .filter(|_| free && !text.contains('\n'))
                {
                    let mark = can_conversion::marker_text(at);
                    if can_conversion::marker(&format!("x{mark}")).1.is_some() {
                        text.push_str(&mark);
                    }
                }
                text
            };
            let place = frame(shape, nv.attribute_node("name"), image);
            // A slide that does not open with h1 or h2 gets a hidden break; Word shows none.
            if first && page > 1 && prefix != "# " && prefix != "## " {
                out.markdown.push_str(can_conversion::PAGE);
                out.markdown.push_str("\n\n");
                line += 2;
            }
            first = false;
            out.objects.push(Object {
                page,
                id: id.into(),
                line,
                part: part.into(),
                prefix: prefix.clone(),
                rect: rect(shape),
                range,
                frame: place,
                image,
                runs: rich_runs.map(|(span, template)| Runs {
                    span,
                    template,
                    heading: prefix.starts_with('#'),
                }),
            });
            out.markdown.push_str(&prefix);
            out.markdown.push_str(&value);
            out.markdown.push_str("\n\n");
            line += value.matches('\n').count() + 2;
            if out.markdown.len() > can_format::MAX_MARKDOWN || out.objects.len() > 50_000 {
                return fail("projection size limit");
            }
        }
        if first {
            out.markdown.push_str(can_conversion::PAGE);
            out.markdown.push_str("\n\n");
            line += 2;
            out.warnings
                .insert(format!("Slide {page}: no projected content"));
        }
    }
    if out.slides == 0 {
        return fail("empty presentation");
    }
    let sizes = named.unwrap_or(sizes);
    if sizes != can_conversion::SIZES
        && can_conversion::style(&can_conversion::style_line(sizes)).is_some()
    {
        out.markdown.push_str(&can_conversion::style_line(sizes));
        out.markdown.push_str("\n\n");
    }
    out.markdown.pop();
    Ok(out)
}

/// Reconstruct the mapping from the actual package. Never take XML offsets from disk.
pub fn patch(raw: &[u8], md: &str) -> Result<Vec<u8>> {
    let mut package = Package::read_as(raw, PPTX)?;
    let before = project(&package)?;
    if md == before.markdown {
        return Ok(raw.to_vec());
    }
    let main = xml(&package.parts[&package.main])?;
    if main
        .descendants()
        .any(|n| n.has_tag_name((P, "modifyVerifier")))
    {
        return fail("protected presentation");
    }
    if md.len() > can_format::MAX_MARKDOWN
        || md.matches('\n').count() > 200_000
        || before.markdown.matches('\n').count() > 200_000
    {
        return fail("text patch limit exceeded");
    }
    let old: Vec<_> = before.markdown.split('\n').collect();
    let new: Vec<_> = md.split('\n').collect();
    if old.len() != new.len() {
        return fail("line structure changed; create a new presentation");
    }
    let mut edits = BTreeMap::<&str, Vec<(Range<usize>, String)>>::new();
    // What the patched deck reads back as: the slide's own words in place of the Word text.
    let mut expected: Vec<String> = new.iter().map(|l| l.to_string()).collect();
    // New hyperlinks per slide part: (relationship id, URL).
    let mut links = BTreeMap::<String, Vec<(String, String)>>::new();
    for obj in &before.objects {
        let i = obj.line - 1;
        if old[i] == new[i] {
            continue;
        }
        let source = &package.parts[&obj.part];
        if obj.image {
            let (Some(was), Some(now)) =
                (can_conversion::image(old[i]), can_conversion::image(new[i]))
            else {
                return fail("a picture line can only change its position");
            };
            let Some(place) = now.place else {
                return fail("picture position reset requires a new presentation");
            };
            if (was.alt, was.path) != (now.alt, now.path) {
                return fail("replacing a picture requires a new presentation");
            }
            let frame = obj
                .frame
                .as_ref()
                .ok_or("picture position comes from the layout")?;
            move_frame(edits.entry(&obj.part).or_default(), source, frame, place)?;
            continue;
        }
        if new[i].ends_with(can_conversion::NOTES) {
            return fail("moving text to the speaker notes requires a new presentation");
        }
        let ((was, old_place), (now, new_place)) = (
            can_conversion::marker(old[i]),
            can_conversion::marker(new[i]),
        );
        // In an imported deck the slide is the original: the slide's own words are its new text.
        let shown = |line: &'_ str| -> std::result::Result<Option<String>, &'static str> {
            match can_conversion::slide_marks(line) {
                (_, None, None, None) => Ok(None),
                (_, _, Some(_), _) => Err("slide alignment requires a new presentation"),
                (_, _, _, Some(_)) => Err("slide font size requires a new presentation"),
                (_, Some(can_conversion::Choice::Own(own, _)), None, None)
                    if !own.contains("<br>") =>
                {
                    Ok(Some(format!("{}{own}", obj.prefix)))
                }
                _ => Err("condensing text requires a new presentation"),
            }
        };
        let (was_own, now_own) = (shown(was)?, shown(now)?);
        if let Some(own) = &now_own {
            expected[i] = format!(
                "{own}{}",
                new_place
                    .map(can_conversion::marker_text)
                    .unwrap_or_default()
            );
        }
        let was = was_own.as_deref().unwrap_or(was);
        let now = now_own.as_deref().unwrap_or(now);
        if old_place != new_place {
            let place = new_place.ok_or("text position reset requires a new presentation")?;
            let frame = obj
                .frame
                .as_ref()
                .ok_or("text position comes from the layout")?;
            move_frame(edits.entry(&obj.part).or_default(), source, frame, place)?;
        }
        if was == now {
            continue;
        }
        let text = now
            .strip_prefix(&obj.prefix)
            .filter(|t| !t.trim().is_empty())
            .ok_or("changed block type or empty text")?;
        if text.contains('\r')
            || ["# ", "## ", "- ", "!["]
                .iter()
                .any(|s| text.starts_with(s))
            || text == "---"
        {
            return fail("ambiguous block change");
        }
        let plain = |t: &str| can_conversion::spans(t) == [can_conversion::Span::plain(t)];
        let formatted = !plain(text) || !plain(&was[obj.prefix.len().min(was.len())..]);
        match (&obj.range, &obj.runs) {
            (Some(range), _) if !formatted => {
                edits
                    .entry(&obj.part)
                    .or_default()
                    .push((range.clone(), escape(text)?));
            }
            (_, Some(runs)) => {
                // Rebuild the runs of the paragraph from the Markdown, keeping the first run's properties.
                let xml = std::str::from_utf8(source).map_err(|_| "invalid slide XML")?;
                let prefix = xml[runs.span.start + 1..]
                    .split_once(':')
                    .map(|(p, _)| p)
                    .filter(|p| p.len() < 12 && !p.contains(['<', '>', ' ']))
                    .unwrap_or("a");
                let template = runs.template.clone().map_or("", |r| &xml[r]);
                let mut out = String::new();
                for span in can_conversion::spans(text) {
                    // A line break changes the line structure: a new presentation.
                    if span.text.contains('\n') {
                        return fail("line breaks need a new presentation");
                    }
                    let rid = match &span.link {
                        Some(url) => {
                            if !xml.contains("xmlns:r=") {
                                return fail("slide has no relationship namespace for links");
                            }
                            Some(add_link(&package, &mut links, &obj.part, url)?)
                        }
                        None => None,
                    };
                    let flag = |on: bool| Some(if on { "1" } else { "0" });
                    let mut set = vec![
                        ("i", flag(span.italic)),
                        ("u", Some(if span.underline { "sng" } else { "none" })),
                        (
                            "strike",
                            Some(if span.strike { "sngStrike" } else { "noStrike" }),
                        ),
                        (
                            "baseline",
                            span.sup.then_some("30000").or(span.sub.then_some("-25000")),
                        ),
                    ];
                    if !runs.heading {
                        set.push(("b", flag(span.bold)));
                    }
                    let props = with_children(
                        &with_attrs(template, prefix, &set),
                        prefix,
                        span.color,
                        span.highlight,
                        rid.as_deref(),
                    );
                    out.push_str(&format!(
                        "<{prefix}:r>{props}<{prefix}:t>{}</{prefix}:t></{prefix}:r>",
                        escape(&span.text)?
                    ));
                }
                edits
                    .entry(&obj.part)
                    .or_default()
                    .push((runs.span.clone(), out));
            }
            _ => return fail("complex text cannot be edited in place"),
        }
    }
    for (part, added) in &links {
        let (dir, file) = part.rsplit_once('/').ok_or("invalid slide part")?;
        let rels = format!("{dir}/_rels/{file}.rels");
        let mut xml = match package.parts.get(&rels) {
            Some(bytes) => String::from_utf8(bytes.clone()).map_err(|_| "invalid relationships")?,
            None => r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>"#.into(),
        };
        let at = xml
            .rfind("</Relationships>")
            .ok_or("invalid relationships")?;
        let entries: String = added
            .iter()
            .map(|(id, url)| {
                Ok(format!(
                    r#"<Relationship Id="{id}" Type="{R}/hyperlink" Target="{}" TargetMode="External"/>"#,
                    escape(url)?
                ))
            })
            .collect::<Result<_>>()?;
        xml.insert_str(at, &entries);
        package.parts.insert(rels, xml.into_bytes());
    }
    for (part, mut changes) in edits {
        changes.sort_by_key(|c| c.0.start);
        let bytes = package.parts.get_mut(part).ok_or("missing slide part")?;
        let mut new_bytes = Vec::new();
        let mut start = 0;
        for (range, text) in changes {
            new_bytes.extend_from_slice(&bytes[start..range.start]);
            new_bytes.extend_from_slice(text.as_bytes());
            start = range.end;
        }
        new_bytes.extend_from_slice(&bytes[start..]);
        *bytes = new_bytes;
    }
    let bytes = zip_parts(&package.parts)?;
    if inspect(&bytes)?.markdown != expected.join("\n") {
        return fail("unsupported structural or non-text change");
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    const PART: &str = "ppt/slides/slide2.xml";
    fn sample() -> Package {
        let raw = generate("# First\n\n## Second\n\nHello\n", |_| unreachable!()).unwrap();
        assert!(Package::read(&raw).is_err());
        Package::read_as(&raw, PPTX).unwrap()
    }
    fn change(p: &mut Package, key: &str, old: &str, new: &str) {
        let s = String::from_utf8(p.parts.remove(key).unwrap()).unwrap();
        assert!(s.contains(old));
        p.parts
            .insert(key.into(), s.replacen(old, new, 1).into_bytes());
    }
    #[test]
    fn indented_text_survives_export_and_reverse_edit() {
        // Word reads indented lines as code it cannot export, so CAN never writes them;
        // a deck that has them still reads back and takes edits in place.
        let md = "# Example\n\n    {\n\n\t\"type\": \"text\"\n\n    }\n";
        assert!(generate(md, |_| unreachable!()).is_err());
        let mut p = Package::read_as(
            &generate("# Example\n\nA\n\nB\n", |_| unreachable!()).unwrap(),
            PPTX,
        )
        .unwrap();
        change(
            &mut p,
            "ppt/slides/slide1.xml",
            "<a:t>A</a:t>",
            "<a:t>    {</a:t>",
        );
        change(
            &mut p,
            "ppt/slides/slide1.xml",
            "<a:t>B</a:t>",
            "<a:t>\ttext</a:t>",
        );
        let raw = zip_parts(&p.parts).unwrap();
        let md = "# Example\n\n    {\n\n\ttext\n";
        assert_eq!(inspect(&raw).unwrap().markdown, md);
        let changed = md.replace("text", "文字");
        let edited = patch(&raw, &changed).unwrap();
        assert_eq!(inspect(&edited).unwrap().markdown, changed);
    }

    #[test]
    fn presentation_edits_and_position_survive_markdown_patch() {
        let mut deck = sample();
        change(&mut deck, PART, "Hello", "Edited in presentation");
        change(&mut deck, PART, "x=\"660400\"", "x=\"799000\"");
        let bytes = zip_parts(&deck.parts).unwrap();
        let read = inspect(&bytes).unwrap();
        assert_eq!(read.objects[1].rect.unwrap()[0], 799000);
        assert!(read.markdown.contains("Edited in presentation"));
        let out = patch(&bytes, &read.markdown.replace("Second", "第二頁")).unwrap();
        let patched = Package::read_as(&out, PPTX).unwrap();
        change(&mut deck, PART, "Second", "第二頁");
        assert_eq!(deck.parts, patched.parts);
    }
    #[test]
    fn respects_slide_list_order_instead_of_zip_names() {
        let mut deck = sample();
        change(
            &mut deck,
            "ppt/presentation.xml",
            "r:id=\"rId2\"",
            "r:id=\"tmp\"",
        );
        change(
            &mut deck,
            "ppt/presentation.xml",
            "r:id=\"rId3\"",
            "r:id=\"rId2\"",
        );
        change(
            &mut deck,
            "ppt/presentation.xml",
            "r:id=\"tmp\"",
            "r:id=\"rId3\"",
        );
        let bytes = zip_parts(&deck.parts).unwrap();
        let read = inspect(&bytes).unwrap();
        assert_eq!(read.markdown, "## Second\n\nHello\n\n# First\n");
    }
    #[test]
    fn multiple_runs_and_unknown_objects_remain_intact() {
        let mut deck = sample();
        change(&mut deck, PART, "Hello", "Hel</a:t></a:r><a:r><a:t>lo");
        change(
            &mut deck,
            PART,
            "</p:spTree>",
            "<p:graphicFrame/></p:spTree>",
        );
        let bytes = zip_parts(&deck.parts).unwrap();
        let read = inspect(&bytes).unwrap();
        assert!(!read.objects[2].editable());
        assert_eq!(read.warnings.len(), 2);
        // Split runs are rewritten from the first run's properties; the unknown object stays.
        let changed = read.markdown.replace("Hello", "changed");
        let rewritten = patch(&bytes, &changed).unwrap();
        assert_eq!(inspect(&rewritten).unwrap().markdown, changed);
        assert!(
            String::from_utf8_lossy(&Package::read_as(&rewritten, PPTX).unwrap().parts[PART])
                .contains("<p:graphicFrame/>")
        );
        let edited = patch(&bytes, &read.markdown.replace("First", "Title")).unwrap();
        assert_eq!(
            deck.parts[PART],
            Package::read_as(&edited, PPTX).unwrap().parts[PART]
        );
    }
    #[test]
    fn colour_and_links_are_added_in_place() {
        let raw = generate("# First\n\n## Second\n\nHello world\n", |_| unreachable!()).unwrap();
        let md = inspect(&raw).unwrap().markdown;
        let changed = md.replace(
            "Hello world",
            "Hello <span style=\"color:#A24930\">red</span> [world](https://example.org/?a=1&b=2)",
        );
        let edited = patch(&raw, &changed).unwrap();
        assert_eq!(inspect(&edited).unwrap().markdown, changed);
        let p = Package::read_as(&edited, PPTX).unwrap();
        let xml = String::from_utf8(p.parts[PART].clone()).unwrap();
        assert_eq!(xml.matches("<a:hlinkClick").count(), 1);
        assert!(xml.contains("A24930"));
        // Taking them out again also works in place.
        let back = patch(&edited, &md).unwrap();
        assert_eq!(inspect(&back).unwrap().markdown, md);
        // A highlight goes in place, before the fonts, and reads back as `<mark>`.
        let marked = md.replace("Hello world", "Hello <mark>bright</mark> world");
        let edited = patch(&raw, &marked).unwrap();
        assert_eq!(inspect(&edited).unwrap().markdown, marked);
        let xml = String::from_utf8(Package::read_as(&edited, PPTX).unwrap().parts[PART].clone())
            .unwrap();
        assert!(
            xml.contains(r#"<a:highlight><a:srgbClr val="FFFF00"/></a:highlight><a:latin"#),
            "{xml}"
        );
        let fresh = generate(&marked, |_| unreachable!()).unwrap();
        assert_eq!(inspect(&fresh).unwrap().markdown, marked);
    }
    #[test]
    fn foreign_text_reads_without_its_base_colour() {
        let mut p = sample();
        // Only the body box becomes foreign and black; the heading stays CAN's.
        let xml = String::from_utf8(p.parts.remove(PART).unwrap()).unwrap();
        let at = xml.find("name=\"CAN:body\"").unwrap();
        let (head, tail) = xml.split_at(at);
        let tail = tail
            .replace("name=\"CAN:body\"", "name=\"TextBox 3\"")
            .replace(
                r#"<a:srgbClr val="172927"/>"#,
                r#"<a:srgbClr val="000000"/>"#,
            );
        p.parts
            .insert(PART.into(), format!("{head}{tail}").into_bytes());
        let raw = zip_parts(&p.parts).unwrap();
        // Black throughout is the box's own colour, not a mark; the box keeps its frame.
        let md = inspect(&raw).unwrap().markdown;
        assert!(
            md.contains("\nHello <!-- can:") && !md.contains("span"),
            "{md}"
        );
    }
    #[test]
    fn external_slide_and_malformed_package_are_rejected() {
        let mut deck = sample();
        change(
            &mut deck,
            "ppt/_rels/presentation.xml.rels",
            "Target=\"slides/slide2.xml\"",
            "TargetMode=\"External\" Target=\"https://example.org/2.xml\"",
        );
        assert!(inspect(&zip_parts(&deck.parts).unwrap()).is_err());
        let mut deck = sample();
        deck.parts.insert("../bad".into(), vec![]);
        assert!(inspect(&zip_parts(&deck.parts).unwrap()).is_err());
    }
}
