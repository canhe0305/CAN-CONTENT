use super::*;
const T: &str = "application/vnd.openxmlformats-officedocument.presentationml.";
const GROUP: &str = r#"<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>"#;
const MAP: &str = r#"<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>"#;
fn rels(links: &[(&str, String)]) -> String {
    let mut xml = String::from(
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    );
    for (i, (kind, target)) in links.iter().enumerate() {
        xml.push_str(&format!(
            r#"<Relationship Id="rId{}" Type="{R}/{kind}" Target="{target}"/>"#,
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
fn scaffold(parts: &mut Parts, count: usize, sizes: [i64; 3]) {
    let blank = format!("<p:cSld><p:spTree>{GROUP}</p:spTree></p:cSld>");
    // Custom style sizes are named on the master so they read back even without matching text.
    let master = if sizes == can_conversion::SIZES {
        blank.clone()
    } else {
        let [h1, h2, body] = sizes;
        format!(
            r#"<p:cSld name="{STYLE}h1={h1} h2={h2} body={body}"><p:spTree>{GROUP}</p:spTree></p:cSld>"#
        )
    };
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
    part(parts, "[Content_Types].xml", types + "</Types>");
    part(parts, "ppt/_rels/presentation.xml.rels", rels(&links));
    part(
        parts,
        "ppt/presentation.xml",
        wrap(
            "presentation",
            "",
            &format!(
                r#"<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>"#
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
    scaffold(&mut parts, pages.len(), plan.sizes);
    let mut total = 0;
    for (index, lines) in pages.iter().enumerate() {
        let num = index + 1;
        let mut links = vec![("slideLayout", "../slideLayouts/slideLayout1.xml".into())];
        let mut shapes = String::new();
        for (i, block) in lines.iter().enumerate() {
            let line = block.text;
            let id = i + 2;
            if block.role == "image" {
                let can_conversion::Image { alt, path, place } =
                    can_conversion::image(line).ok_or("invalid Markdown image")?;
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
                let pictures = links.len() - 1;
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
                // A placed picture keeps exactly the rectangle stored in the Markdown.
                let g = match place {
                    Some([x, y, w, h]) => geometry(x, y, w, h),
                    None => geometry(left + (mw - cw) / 2, top + (mh - ch) / 2, cw, ch),
                };
                let alt = escape(alt)?;
                let kind = if place.is_some() { PLACED } else { AUTO };
                shapes.push_str(&format!(r#"<p:pic><p:nvPicPr><p:cNvPr id="{id}" name="{kind}" descr="{alt}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{g}</p:spPr></p:pic>"#));
                continue;
            }
            let (role, text, size) = (block.role, block.text, block.size);
            if text.trim().is_empty() || text.contains("![") {
                return fail("empty block or inline picture; put a picture on its own line");
            }
            let title = role.starts_with('h');
            let free = if block.placed { "@" } else { "" };
            let g = geometry(block.x, block.y, block.width, block.height);
            let bullets = match role {
                "list" => {
                    r#"<a:pPr marL="285750" indent="-228600"><a:buChar char="•"/></a:pPr>"#.into()
                }
                "number" => format!(
                    r#"<a:pPr marL="431800" indent="-431800"><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod" startAt="{}"/></a:pPr>"#,
                    block.number
                ),
                _ => "<a:pPr><a:buNone/></a:pPr>".into(),
            };
            let sz = size * 100;
            // Bold and italic become separate runs; headings are bold throughout.
            let mut runs = String::new();
            for (part, bold, italic) in can_conversion::runs(text) {
                let b = u8::from(title || bold);
                let i = if italic { r#" i="1""# } else { "" };
                let txt = escape(part)?;
                runs.push_str(&format!(r#"<a:r><a:rPr lang="zh-TW" sz="{sz}" b="{b}"{i}><a:solidFill><a:srgbClr val="172927"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/></a:rPr><a:t>{txt}</a:t></a:r>"#));
            }
            shapes.push_str(&format!(r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="CAN:{role}{free}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>{g}<a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" wrap="square"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p>{bullets}{runs}<a:endParaRPr sz="{sz}"/></a:p></p:txBody></p:sp>"#));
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
        part(
            &mut parts,
            &format!("ppt/slides/_rels/slide{num}.xml.rels"),
            rels(&links),
        );
    }
    let raw = zip_parts(&parts)?;
    let projection = inspect(&raw)?;
    if projection.slides != pages.len()
        || projection.objects.len() != pages.iter().map(Vec::len).sum::<usize>()
    {
        return fail("slide verification failed");
    }
    Ok(raw)
}
