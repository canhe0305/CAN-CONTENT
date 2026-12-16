use super::*;
const T: &str = "application/vnd.openxmlformats-officedocument.presentationml.";
const GROUP: &str = r#"<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>"#;
const MAP: &str = r#"<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>"#;
fn rels(links: &[(&str, String)]) -> String {
    let mut xml = String::from(
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    );
    for (i, (kind, target)) in links.iter().enumerate() {
        // Links leave the package; their URL was checked and escaped by `link`.
        let mode = if *kind == "hyperlink" {
            r#" TargetMode="External""#
        } else {
            ""
        };
        xml.push_str(&format!(
            r#"<Relationship Id="rId{}" Type="{R}/{kind}" Target="{target}"{mode}/>"#,
            i + 1
        ));
    }
    xml + "</Relationships>"
}
fn part(parts: &mut Parts, path: &str, text: String) {
    parts.insert(path.into(), text.into_bytes());
}
fn wrap(tag: &str, attrs: &str, body: &str) -> String {
    format!(r#"<p:{tag} xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{R}" {attrs}>{body}</p:{tag}>"#)
}
fn theme() -> String {
    let fill = r#"<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>"#;
    let line = format!(r#"<a:ln w="9525">{fill}<a:prstDash val="solid"/></a:ln>"#);
    let effect = "<a:effectStyle><a:effectLst/></a:effectStyle>";
    let fonts =
        r#"<a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/><a:cs typeface="Arial"/>"#;
    format!(
        r#"<a:theme xmlns:a="{A}" name="CAN"><a:themeElements><a:clrScheme name="CAN"><a:dk1><a:srgbClr val="17191B"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="203246"/></a:dk2><a:lt2><a:srgbClr val="EEEFEF"/></a:lt2><a:accent1><a:srgbClr val="165044"/></a:accent1><a:accent2><a:srgbClr val="A24930"/></a:accent2><a:accent3><a:srgbClr val="466890"/></a:accent3><a:accent4><a:srgbClr val="624183"/></a:accent4><a:accent5><a:srgbClr val="6D7A3A"/></a:accent5><a:accent6><a:srgbClr val="A77733"/></a:accent6><a:hlink><a:srgbClr val="174891"/></a:hlink><a:folHlink><a:srgbClr val="5E3B82"/></a:folHlink></a:clrScheme><a:fontScheme name="CAN"><a:majorFont>{fonts}</a:majorFont><a:minorFont>{fonts}</a:minorFont></a:fontScheme><a:fmtScheme name="CAN"><a:fillStyleLst>{fill}{fill}{fill}</a:fillStyleLst><a:lnStyleLst>{line}{line}{line}</a:lnStyleLst><a:effectStyleLst>{effect}{effect}{effect}</a:effectStyleLst><a:bgFillStyleLst>{fill}{fill}{fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>"#
    )
}
/// The notes master: required by every notes page, styled by its own copy of the theme.
fn notes_master(parts: &mut Parts) {
    part(parts, "ppt/theme/theme2.xml", theme());
    part(
        parts,
        "ppt/notesMasters/notesMaster1.xml",
        wrap(
            "notesMaster",
            "",
            &format!(
                r#"<p:cSld><p:spTree>{GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>"#
            ),
        ),
    );
    part(
        parts,
        "ppt/notesMasters/_rels/notesMaster1.xml.rels",
        rels(&[("theme", "../theme/theme2.xml".into())]),
    );
}

/// A slide's speaker notes page: the slide picture above, the paragraphs Word keeps below.
/// `links` starts with the notes master and the slide; links in the text follow.
fn notes_page(parts: &mut Parts, num: usize, paragraphs: &[String], links: &[(&str, String)]) {
    let body: String = paragraphs
        .iter()
        .map(|p| format!("<a:p>{p}</a:p>"))
        .collect();
    let xml = wrap(
        "notes",
        "",
        &format!(
            r#"<p:cSld><p:spTree>{GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>{body}</p:txBody></p:sp></p:spTree></p:cSld>{MAP}"#
        ),
    );
    part(parts, &format!("ppt/notesSlides/notesSlide{num}.xml"), xml);
    part(
        parts,
        &format!("ppt/notesSlides/_rels/notesSlide{num}.xml.rels"),
        rels(links),
    );
}

/// `notes` lists the slides (1-based) that have speaker notes.
fn scaffold(parts: &mut Parts, count: usize, sizes: [i64; 3], background: u32, notes: &[usize]) {
    let blank = format!("<p:cSld><p:spTree>{GROUP}</p:spTree></p:cSld>");
    // A white page in every application (Keynote draws a master without a background black).
    let bg = format!(
        r#"<p:bg><p:bgPr><a:solidFill><a:srgbClr val="{background:06X}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>"#
    );
    // Custom style sizes are named on the master so they read back even without matching text.
    let name = if sizes == can_conversion::SIZES {
        String::new()
    } else {
        let [h1, h2, body] = sizes;
        format!(r#" name="{STYLE}h1={h1} h2={h2} body={body}""#)
    };
    let master = format!("<p:cSld{name}>{bg}<p:spTree>{GROUP}</p:spTree></p:cSld>");
    part(
        parts,
        "_rels/.rels",
        rels(&[("officeDocument", "ppt/presentation.xml".into())]),
    );
    part(parts, "ppt/theme/theme1.xml", theme());
    part(
        parts,
        "ppt/slideMasters/slideMaster1.xml",
        wrap(
            "sldMaster",
            "",
            &format!(
                r#"{master}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles>"#
            ),
        ),
    );
    part(
        parts,
        "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        rels(&[
            ("slideLayout", "../slideLayouts/slideLayout1.xml".into()),
            ("theme", "../theme/theme1.xml".into()),
        ]),
    );
    part(
        parts,
        "ppt/slideLayouts/slideLayout1.xml",
        wrap(
            "sldLayout",
            r#"type="blank" preserve="1""#,
            &format!("{blank}{MAP}"),
        ),
    );
    part(
        parts,
        "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
        rels(&[("slideMaster", "../slideMasters/slideMaster1.xml".into())]),
    );
    let mut types = format!(
        r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="{PPTX}"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="{T}slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="{T}slideLayout+xml"/>"#
    );
    let mut links = vec![("slideMaster", "slideMasters/slideMaster1.xml".into())];
    let mut ids = String::new();
    for i in 1..=count {
        links.push(("slide", format!("slides/slide{i}.xml")));
        ids.push_str(&format!(
            r#"<p:sldId id="{}" r:id="rId{}"/>"#,
            255 + i,
            i + 1
        ));
        types.push_str(&format!(
            r#"<Override PartName="/ppt/slides/slide{i}.xml" ContentType="{SLIDE}"/>"#
        ));
    }
    let mut master_notes = String::new();
    if !notes.is_empty() {
        notes_master(parts);
        links.push(("notesMaster", "notesMasters/notesMaster1.xml".into()));
        master_notes = format!(
            r#"<p:notesMasterIdLst><p:notesMasterId r:id="rId{}"/></p:notesMasterIdLst>"#,
            links.len()
        );
        types.push_str(&format!(
            r#"<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="{T}notesMaster+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>"#
        ));
        for n in notes {
            types.push_str(&format!(
                r#"<Override PartName="/ppt/notesSlides/notesSlide{n}.xml" ContentType="{T}notesSlide+xml"/>"#
            ));
        }
    }
    part(parts, "[Content_Types].xml", types + "</Types>");
    part(parts, "ppt/_rels/presentation.xml.rels", rels(&links));
    part(
        parts,
        "ppt/presentation.xml",
        wrap(
            "presentation",
            "",
            &format!(
                r#"<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>{master_notes}<p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>"#
            ),
        ),
    );
}
fn geometry(x: i64, y: i64, w: i64, h: i64) -> String {
    format!(
        r#"<a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>"#,
        x * 12700,
        y * 12700,
        w * 12700,
        h * 12700
    )
}
fn jpeg(b: &[u8]) -> Result<(i64, i64)> {
    if !b.starts_with(&[255, 216]) || !b.ends_with(&[255, 217]) {
        return fail("invalid JPEG");
    }
    let mut rest = &b[2..];
    while rest.len() >= 9 && rest[0] == 255 {
        let n = u16::from_be_bytes([rest[2], rest[3]]) as usize;
        if n < 2 || n + 2 > rest.len() {
            break;
        }
        if matches!(rest[1], 0xc0..=0xc2) && n >= 8 {
            let h = u16::from_be_bytes([rest[5], rest[6]]) as i64;
            let w = u16::from_be_bytes([rest[7], rest[8]]) as i64;
            if w * h > 0 && w * h <= 100_000_000 {
                return Ok((w, h));
            }
            break;
        }
        rest = &rest[2 + n..];
    }
    fail("invalid or unsupported JPEG dimensions")
}

/// Prefix of the master name that records the document's style sizes.
pub(crate) const STYLE: &str = "CAN:style ";

/// Pictures laid out by the plan; import leaves their position to the plan.
pub(crate) const AUTO: &str = "CAN:image";
/// Pictures the user placed; import records their position in the Markdown.
pub(crate) const PLACED: &str = "CAN:placed";

/// Text CAN writes in its own colour; other colours come from the Markdown.
pub(crate) const INK: &str = "172927";

/// Web and mail links become hyperlinks; anything else stays plain text.
fn link(url: &str) -> Option<String> {
    let lower = url.to_ascii_lowercase();
    (["http://", "https://", "mailto:"]
        .iter()
        .any(|p| lower.starts_with(p))
        && url.len() <= 2048
        && !url.chars().any(char::is_control))
    .then(|| escape(url).ok())
    .flatten()
}

/// The slides' colours and typefaces (can_conversion::Theme).
#[derive(Clone, Copy)]
struct Look {
    ink: u32,
    title: u32,
    text: (&'static str, &'static str),
    head: (&'static str, &'static str),
}

impl Look {
    fn of(t: &can_conversion::Theme) -> Self {
        Self {
            ink: t.ink,
            title: t.title,
            text: can_conversion::faces(t.font),
            head: can_conversion::faces(t.head),
        }
    }
}

/// Runs for formatted text. A heading is bold throughout, in the title colour and font; "\n" is a
/// line break.
fn runs_xml(
    spans: &[can_conversion::Span],
    size: i64,
    bold_all: bool,
    look: &Look,
    links: &mut Vec<(&'static str, String)>,
) -> Result<String> {
    let sz = size * 100;
    let mut out = String::new();
    for span in spans {
        let b = u8::from(bold_all || span.bold);
        let sz = span.size.map_or(sz, |pt| i64::from(pt) * 100);
        let mut attrs = format!(r#"lang="zh-TW" sz="{sz}" b="{b}""#);
        if span.italic {
            attrs.push_str(r#" i="1""#);
        }
        if span.underline {
            attrs.push_str(r#" u="sng""#);
        }
        if span.strike {
            attrs.push_str(r#" strike="sngStrike""#);
        }
        if span.sup {
            attrs.push_str(r#" baseline="30000""#);
        } else if span.sub {
            attrs.push_str(r#" baseline="-25000""#);
        }
        let ink = if bold_all { look.title } else { look.ink };
        let color = format!("{:06X}", span.color.unwrap_or(ink));
        let (latin, ea) = if bold_all { look.head } else { look.text };
        // Words in a typeface of their own keep it for both scripts.
        let own = span.font.as_deref().map(escape).transpose()?;
        let (latin, ea) = match own.as_deref() {
            Some(f) => (f, f),
            None => (latin, ea),
        };
        let mut hlink = String::new();
        if let Some(target) = span.link.as_deref().and_then(link) {
            links.push(("hyperlink", target));
            hlink = format!(r#"<a:hlinkClick r:id="rId{}"/>"#, links.len());
        }
        let mark = span.highlight.map_or(String::new(), |c| {
            format!(r#"<a:highlight><a:srgbClr val="{c:06X}"/></a:highlight>"#)
        });
        let props = format!(
            r#"<a:rPr {attrs}><a:solidFill><a:srgbClr val="{color}"/></a:solidFill>{mark}<a:latin typeface="{latin}"/><a:ea typeface="{ea}"/>{hlink}</a:rPr>"#
        );
        for (k, piece) in span.text.split('\n').enumerate() {
            if k > 0 {
                out.push_str(&format!("<a:br>{props}</a:br>"));
            }
            if !piece.is_empty() {
                out.push_str(&format!("<a:r>{props}<a:t>{}</a:t></a:r>", escape(piece)?));
            }
        }
    }
    Ok(out)
}

/// A Word table as a PowerPoint table: thin rules, the header row on a light fill.
fn table_xml(
    id: usize,
    block: &can_conversion::Block<'_>,
    links: &mut Vec<(&'static str, String)>,
) -> Result<String> {
    let cols = block.cells.iter().map(Vec::len).max().unwrap_or(0);
    let rows = block.cells.len();
    if cols == 0 || rows == 0 || cols > 64 || rows > 500 {
        return fail("unsupported table size");
    }
    let width = block.width * EMU_PT;
    let col = width / cols as i64;
    let row_h = block.height * EMU_PT / rows as i64;
    let rule = r#"<a:solidFill><a:srgbClr val="C9CCCB"/></a:solidFill>"#;
    let edges: String = ["lnL", "lnR", "lnT", "lnB"]
        .iter()
        .map(|e| format!(r#"<a:{e} w="6350">{rule}</a:{e}>"#))
        .collect();
    let grid: String = (0..cols)
        .map(|_| format!(r#"<a:gridCol w="{col}"/>"#))
        .collect();
    let sz = block.size * 100;
    let mut body = String::new();
    for (r, row) in block.cells.iter().enumerate() {
        body.push_str(&format!(r#"<a:tr h="{row_h}">"#));
        for c in 0..cols {
            let text = match row.get(c) {
                // A table stays black on white on any background, as Word prints it.
                Some(spans) => runs_xml(
                    spans,
                    block.size,
                    false,
                    &Look::of(&Default::default()),
                    links,
                )?,
                None => String::new(),
            };
            let fill = if r == 0 {
                r#"<a:solidFill><a:srgbClr val="EEEFEF"/></a:solidFill>"#
            } else {
                r#"<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>"#
            };
            body.push_str(&format!(r#"<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>{text}<a:endParaRPr sz="{sz}"/></a:p></a:txBody><a:tcPr marL="68580" marR="68580" marT="34290" marB="34290">{edges}{fill}</a:tcPr></a:tc>"#));
        }
        body.push_str("</a:tr>");
    }
    Ok(format!(
        r#"<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{id}" name="{TABLE}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="{}" y="{}"/><a:ext cx="{width}" cy="{}"/></p:xfrm><a:graphic><a:graphicData uri="{TBL}"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>{grid}</a:tblGrid>{body}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>"#,
        block.x * EMU_PT,
        block.y * EMU_PT,
        block.height * EMU_PT
    ))
}

/// Tables CAN laid out from Markdown.
pub(crate) const TABLE: &str = "CAN:table";
pub(crate) const TBL: &str = "http://schemas.openxmlformats.org/drawingml/2006/table";
const EMU_PT: i64 = 12700;

/// 960 x 540 points. The editor can reposition every object separately.
pub fn generate(md: &str, read: impl Fn(&Path) -> Result<Vec<u8>>) -> Result<Vec<u8>> {
    if md.len() > can_format::MAX_MARKDOWN {
        return fail("Markdown limit exceeded");
    }
    let plan = can_conversion::plan(md);
    if let Some(error) = plan.warning {
        return fail(error);
    }
    let pages = plan.pages;
    if pages.is_empty() {
        return fail("empty Markdown");
    }
    let mut parts = Parts::new();
    let with_notes: Vec<usize> = pages
        .iter()
        .enumerate()
        .filter(|(i, page)| {
            let own = plan.own_notes.contains(i);
            page.iter()
                .any(|b| (b.notes && (!own || b.only)) || (!own && !b.full.is_empty()))
        })
        .map(|(i, _)| i + 1)
        .collect();
    let look = Look::of(&plan.theme);
    // Speaker notes are printed on white: they keep the plain look.
    let plain = Look::of(&can_conversion::Theme::default());
    scaffold(
        &mut parts,
        pages.len(),
        plan.sizes,
        plan.theme.bg,
        &with_notes,
    );
    let mut total = 0;
    for (index, lines) in pages.iter().enumerate() {
        let num = index + 1;
        let mut links = vec![("slideLayout", "../slideLayouts/slideLayout1.xml".into())];
        let mut shapes = String::new();
        // Paragraphs kept in Word only become this slide's speaker notes.
        let mut notes = Vec::new();
        let mut note_links = vec![
            (
                "notesMaster",
                "../notesMasters/notesMaster1.xml".to_string(),
            ),
            ("slide", format!("../slides/slide{num}.xml")),
        ];
        // Drawn in layers: the background, shapes under the text, the text, shapes over it.
        let mut layered: Vec<_> = lines.iter().collect();
        layered.sort_by_key(|b| can_conversion::layer(b));
        let own_notes = plan.own_notes.contains(&index);
        for (i, block) in layered.into_iter().enumerate() {
            let id = i + 2;
            if let Some(shape) = block.shape {
                shapes.push_str(&shape_xml(id, block, &shape));
                continue;
            }
            if block.notes {
                if !own_notes || block.only {
                    notes.push(runs_xml(&block.spans, 12, false, &plain, &mut note_links)?);
                }
                continue;
            }
            // A condensed paragraph: one sentence on the slide, the whole of it in the notes.
            if !own_notes && !block.full.is_empty() {
                notes.push(runs_xml(&block.full, 12, false, &plain, &mut note_links)?);
            }
            if block.role == "table" {
                shapes.push_str(&table_xml(id, block, &mut links)?);
                continue;
            }
            if block.role == "image" {
                let picture = block.picture.as_ref().ok_or("invalid Markdown image")?;
                let (alt, path) = (picture.alt.as_str(), picture.path.as_str());
                if !path.starts_with("assets/")
                    || path.contains(['\\', ':', '%', '(', ')'])
                    || path.split('/').any(|s| matches!(s, "" | "." | ".."))
                    || alt.contains(['[', ']'])
                {
                    return fail("expected ![alt](assets/local.png) or local JPEG");
                }
                let bytes = read(Path::new(path))?;
                total += bytes.len();
                if total > MAX_PACKAGE {
                    return fail("media limit exceeded");
                }
                let (ext, (w, h)) = if bytes.starts_with(b"\x89PNG") {
                    ("png", crate::generate::png_size(&bytes)?)
                } else {
                    ("jpg", jpeg(&bytes)?)
                };
                // Several pictures on one slide each get their own part and relationship.
                let pictures = links.iter().filter(|l| l.0 == "image").count();
                let file = if pictures == 0 {
                    format!("media/image{num}.{ext}")
                } else {
                    format!("media/image{num}-{}.{ext}", pictures + 1)
                };
                parts.insert(format!("ppt/{file}"), bytes);
                links.push(("image", format!("../{file}")));
                let rid = format!("rId{}", links.len());
                let (top, left, mw, mh) = (block.y, block.x, block.width, block.height);
                let (cw, ch) = if mw * h < mh * w {
                    (mw, mw * h / w)
                } else {
                    (mh * w / h, mh)
                };
                if cw == 0 || ch == 0 {
                    return fail("unsupported image aspect ratio");
                }
                // A placed picture keeps exactly its rectangle on the slide.
                let g = if block.placed {
                    geometry(left, top, mw, mh)
                } else {
                    geometry(left + (mw - cw) / 2, top + (mh - ch) / 2, cw, ch)
                };
                let alt = escape(alt)?;
                let kind = if block.placed { PLACED } else { AUTO };
                shapes.push_str(&format!(r#"<p:pic><p:nvPicPr><p:cNvPr id="{id}" name="{kind}" descr="{alt}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{g}</p:spPr></p:pic>"#));
                continue;
            }
            let (role, size) = (block.role, block.size);
            if block.spans.iter().all(|s| s.text.trim().is_empty()) {
                return fail("empty block");
            }
            let title = role.starts_with('h');
            let free = if block.placed { "@" } else { "" };
            // Word heading levels 3–6 keep their level in the name.
            let name = if role == "h3" {
                format!("h{}", block.level.clamp(3, 6))
            } else {
                role.to_string()
            };
            let g = geometry(block.x, block.y, block.width, block.height);
            let bullets = match role {
                "list" => {
                    r#"<a:pPr marL="285750" indent="-228600"><a:buChar char="•"/></a:pPr>"#.into()
                }
                "number" => format!(
                    r#"<a:pPr marL="431800" indent="-431800"><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod" startAt="{}"/></a:pPr>"#,
                    block.number
                ),
                "quote" => r#"<a:pPr marL="457200"><a:buNone/></a:pPr>"#.into(),
                _ => "<a:pPr><a:buNone/></a:pPr>".into(),
            };
            let sz = size * 100;
            // Alignment on the slide.
            let bullets = match block.align {
                Some(a @ ("center" | "right" | "justify")) => {
                    let algn = match a {
                        "center" => "ctr",
                        "right" => "r",
                        _ => "just",
                    };
                    bullets.replacen("<a:pPr", &format!(r#"<a:pPr algn="{algn}""#), 1)
                }
                _ => bullets,
            };
            let runs = runs_xml(&block.spans, size, title, &look, &mut links)?;
            shapes.push_str(&format!(r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="CAN:{name}{free}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>{g}<a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" wrap="square"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p>{bullets}{runs}<a:endParaRPr sz="{sz}"/></a:p></p:txBody></p:sp>"#));
        }
        let xml = wrap(
            "sld",
            "",
            &format!("<p:cSld><p:spTree>{GROUP}{shapes}</p:spTree></p:cSld>{MAP}"),
        );
        total += xml.len();
        if total > MAX_PACKAGE {
            return fail("slide size limit exceeded");
        }
        part(&mut parts, &format!("ppt/slides/slide{num}.xml"), xml);
        if !notes.is_empty() {
            links.push(("notesSlide", format!("../notesSlides/notesSlide{num}.xml")));
            notes_page(&mut parts, num, &notes, &note_links);
        }
        part(
            &mut parts,
            &format!("ppt/slides/_rels/slide{num}.xml.rels"),
            rels(&links),
        );
    }
    let raw = zip_parts(&parts)?;
    let projection = inspect(&raw)?;
    if projection.slides != pages.len()
        || projection.objects.len()
            != pages
                .iter()
                .flatten()
                .filter(|b| !b.notes && b.shape.is_none())
                .count()
    {
        return fail("slide verification failed");
    }
    Ok(raw)
}

/// A slide shape: rectangle, rounded rectangle, ellipse, or a line or arrow from corner to corner.
fn shape_xml(
    id: usize,
    block: &can_conversion::Block<'_>,
    shape: &can_conversion::Shape,
) -> String {
    let emu = |v: i64| v * 12700;
    let colour = |rgb: u32| {
        if shape.alpha < 100 {
            format!(
                r#"<a:srgbClr val="{:06X}"><a:alpha val="{}"/></a:srgbClr>"#,
                rgb & 0xFF_FFFF,
                u32::from(shape.alpha) * 1000
            )
        } else {
            format!(r#"<a:srgbClr val="{:06X}"/>"#, rgb & 0xFF_FFFF)
        }
    };
    let (mut x, mut y, mut w, mut h) = (block.x, block.y, block.width, block.height);
    if shape.line {
        // A flat box is a straight line through its middle.
        if h < 6 {
            y += h / 2;
            h = 0;
        }
        if w < 6 {
            x += w / 2;
            w = 0;
        }
        let flip = if shape.flip && w > 0 && h > 0 {
            r#" flipV="1""#
        } else {
            ""
        };
        let head = match (shape.arrow, shape.back) {
            (true, false) => r#"<a:tailEnd type="triangle" w="med" len="med"/>"#,
            (true, true) => r#"<a:headEnd type="triangle" w="med" len="med"/>"#,
            _ => "",
        };
        return format!(
            r#"<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="{id}" name="CAN:shape"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm{flip}><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="{}"><a:solidFill>{}</a:solidFill>{head}</a:ln></p:spPr></p:cxnSp>"#,
            emu(x),
            emu(y),
            emu(w),
            emu(h),
            emu(i64::from(shape.weight.max(1))),
            colour(shape.fill)
        );
    }
    let prst = if shape.ellipse {
        "ellipse"
    } else if shape.round {
        "roundRect"
    } else {
        "rect"
    };
    let line = match shape.stroke {
        Some(rgb) => format!(
            r#"<a:ln w="{}"><a:solidFill>{}</a:solidFill></a:ln>"#,
            emu(i64::from(shape.weight.max(1))),
            colour(rgb)
        ),
        None => "<a:ln><a:noFill/></a:ln>".to_string(),
    };
    format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="CAN:shape"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm><a:prstGeom prst="{prst}"><a:avLst/></a:prstGeom><a:solidFill>{}</a:solidFill>{line}</p:spPr></p:sp>"#,
        emu(x),
        emu(y),
        emu(w),
        emu(h),
        colour(shape.fill)
    )
}
