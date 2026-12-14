use crate::{
    fail,
    opc::{zip_parts, Package, MAIN_TYPE},
    push_xml, Result, A, PIC, R, W, WP,
};
use can_format::{
    Block, BlockStyle, Document, Image, Inline, Kind, Marks, Metadata, Table, TextAlign,
};
use std::{collections::BTreeMap, fmt::Write as _, path::Path};

const DECL: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
const RELS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const TYPES: &str = "http://schemas.openxmlformats.org/package/2006/content-types";
const BASE: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.";

type AssetReader<'a> = dyn Fn(&Path) -> Result<Vec<u8>> + 'a;

pub(crate) fn generate(
    document: &Document<'_>,
    read_asset: impl Fn(&Path) -> Result<Vec<u8>>,
) -> Result<Vec<u8>> {
    generate_with_template(document, None, read_asset)
}

pub(crate) fn generate_with_template(
    document: &Document<'_>,
    template_docx: Option<&[u8]>,
    read_asset: impl Fn(&Path) -> Result<Vec<u8>>,
) -> Result<Vec<u8>> {
    let template_pkg = template_docx.and_then(|raw| Package::read(raw).ok());
    let mut writer = Writer::new(&read_asset, document.metadata.page.text_width());
    for block in &document.blocks {
        match &block.kind {
            Kind::FootnoteDef(label, content) => {
                writer.notes.insert(label.clone(), content.clone());
            }
            Kind::Heading(level, content) if *level <= 3 => {
                writer.contents.push((*level, flat_text(content)));
            }
            _ => {}
        }
    }
    let attached = anchors(&document.blocks)?;
    let mut main = format!("{DECL}<w:document xmlns:w=\"{W}\" xmlns:r=\"{R}\" xmlns:wp=\"{WP}\" xmlns:a=\"{A}\" xmlns:pic=\"{PIC}\"><w:body>");
    for (index, block) in document.blocks.iter().enumerate() {
        let floats = attached.get(&index).map_or(&[][..], Vec::as_slice);
        writer.block(&mut main, block, floats).map_err(|e| {
            let id = block.id.as_deref().unwrap_or("unassigned");
            format!(
                "{e} [node {id}, Markdown bytes {}..{}]",
                block.range.start, block.range.end
            )
        })?;
    }
    let page = &document.metadata.page;
    let mut sect_refs = String::new();
    let mut template_overrides = String::new();
    let mut preserve_title_pg = false;
    let mut preserve_doc_grid_pitch: Option<u32> = None;

    if let Some(ref tpl) = template_pkg {
        // Carry over self-contained Word theme, styles, settings, fontTable, and headers/footers
        if let Some(theme_bytes) = tpl.parts.get("word/theme/theme1.xml") {
            writer.relationship("theme", "theme/theme1.xml", false)?;
            writer
                .parts
                .insert("word/theme/theme1.xml".into(), theme_bytes.clone());
            write!(
                template_overrides,
                r#"<Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>"#
            )?;
        }
        if let Some(settings_bytes) = tpl.parts.get("word/settings.xml") {
            writer.relationship("settings", "settings.xml", false)?;
            writer
                .parts
                .insert("word/settings.xml".into(), settings_bytes.clone());
            write!(
                template_overrides,
                r#"<Override PartName="/word/settings.xml" ContentType="{BASE}settings+xml"/>"#
            )?;
        }
        if let Some(font_table_bytes) = tpl.parts.get("word/fontTable.xml") {
            writer.relationship("fontTable", "fontTable.xml", false)?;
            writer
                .parts
                .insert("word/fontTable.xml".into(), font_table_bytes.clone());
            write!(
                template_overrides,
                r#"<Override PartName="/word/fontTable.xml" ContentType="{BASE}fontTable+xml"/>"#
            )?;
        }
        if let Some(hdr_bytes) = tpl.parts.get("word/header1.xml") {
            let rid = writer.relationship("header", "header1.xml", false)?;
            writer
                .parts
                .insert("word/header1.xml".into(), hdr_bytes.clone());
            write!(
                template_overrides,
                r#"<Override PartName="/word/header1.xml" ContentType="{BASE}header+xml"/>"#
            )?;
            write!(
                sect_refs,
                r#"<w:headerReference w:type="default" r:id="rId{rid}"/>"#
            )?;
        }
        if let Some(ftr_bytes) = tpl.parts.get("word/footer1.xml") {
            let rid = writer.relationship("footer", "footer1.xml", false)?;
            writer
                .parts
                .insert("word/footer1.xml".into(), ftr_bytes.clone());
            write!(
                template_overrides,
                r#"<Override PartName="/word/footer1.xml" ContentType="{BASE}footer+xml"/>"#
            )?;
            write!(
                sect_refs,
                r#"<w:footerReference w:type="default" r:id="rId{rid}"/>"#
            )?;
        }
        if let Ok(doc_xml) = crate::opc::xml(&tpl.parts[&tpl.main]) {
            if let Ok(b) = crate::opc::body(&doc_xml) {
                if let Some(sect) = b
                    .children()
                    .find(|n| n.is_element() && n.has_tag_name((W, "sectPr")))
                {
                    preserve_title_pg = sect
                        .children()
                        .any(|n| n.is_element() && n.has_tag_name((W, "titlePg")));
                    preserve_doc_grid_pitch = sect
                        .children()
                        .find(|n| n.is_element() && n.has_tag_name((W, "docGrid")))
                        .and_then(|g| g.attribute((W, "linePitch")))
                        .and_then(|v| v.parse::<u32>().ok());
                }
            }
        }
    }

    // Header words, unless a template brings its own header.
    let meta = &document.metadata;
    // Word's paragraph alignment for a header or footer line; centred unless set.
    fn side(align: &str) -> &'static str {
        match align {
            "left" => "left",
            "right" => "right",
            _ => "center",
        }
    }
    if let Some(words) = meta.header.as_deref() {
        if !sect_refs.contains("headerReference") {
            let rid = writer.relationship("header", "header1.xml", false)?;
            let mut text = String::new();
            push_xml(&mut text, words)?;
            writer.parts.insert(
                "word/header1.xml".into(),
                format!(
                    r#"{DECL}<w:hdr xmlns:w="{W}" xmlns:r="{R}"><w:p><w:pPr><w:jc w:val="{jc}"/></w:pPr><w:r><w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t xml:space="preserve">{text}</w:t></w:r></w:p></w:hdr>"#,
                    jc = side(&meta.header_align)
                )
                .into_bytes(),
            );
            write!(
                template_overrides,
                r#"<Override PartName="/word/header1.xml" ContentType="{BASE}header+xml"/>"#
            )?;
            write!(
                sect_refs,
                r#"<w:headerReference w:type="default" r:id="rId{rid}"/>"#
            )?;
        }
    }
    // Footer words and page numbers, unless a template brings its own footer.
    if (meta.page_numbers || meta.footer.is_some()) && !sect_refs.contains("footerReference") {
        let rid = writer.relationship("footer", "footer1.xml", false)?;
        let field = |code: &str| {
            format!(
                r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> {code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#
            )
        };
        let words = |s: &str| -> Result<String> {
            let mut out = String::new();
            push_xml(&mut out, s)?;
            Ok(format!(
                r#"<w:r><w:t xml:space="preserve">{out}</w:t></w:r>"#
            ))
        };
        let mut runs = String::new();
        if let Some(text) = meta.footer.as_deref() {
            runs.push_str(&words(text)?);
            if meta.page_numbers {
                runs.push_str(&words("  ·  ")?);
            }
        }
        if meta.page_numbers {
            match meta.number_style.as_str() {
                "dash" => {
                    runs.push_str(&words("- ")?);
                    runs.push_str(&field("PAGE"));
                    runs.push_str(&words(" -")?);
                }
                "page" => {
                    runs.push_str(&words("第 ")?);
                    runs.push_str(&field("PAGE"));
                    runs.push_str(&words(" 頁")?);
                }
                "total" => {
                    runs.push_str(&field("PAGE"));
                    runs.push_str(&words(" / ")?);
                    runs.push_str(&field("NUMPAGES"));
                }
                _ => runs.push_str(&field("PAGE")),
            }
        }
        let jc = side(if meta.footer_align.is_empty() {
            &meta.number_align
        } else {
            &meta.footer_align
        });
        writer.parts.insert(
            "word/footer1.xml".into(),
            format!(
                r#"{DECL}<w:ftr xmlns:w="{W}" xmlns:r="{R}"><w:p><w:pPr><w:jc w:val="{jc}"/></w:pPr>{runs}</w:p></w:ftr>"#
            )
            .into_bytes(),
        );
        write!(
            template_overrides,
            r#"<Override PartName="/word/footer1.xml" ContentType="{BASE}footer+xml"/>"#
        )?;
        write!(
            sect_refs,
            r#"<w:footerReference w:type="default" r:id="rId{rid}"/>"#
        )?;
    }
    write!(
        main,
        r#"<w:sectPr>{sect_refs}<w:pgSz w:w="{}" w:h="{}"{} /><w:pgMar w:top="{}" w:right="{}" w:bottom="{}" w:left="{}" w:header="720" w:footer="720" w:gutter="0"/>"#,
        twips(page.width),
        twips(page.height),
        if page.landscape {
            r#" w:orient="landscape""#
        } else {
            ""
        },
        twips(page.margin[0]),
        twips(page.margin[1]),
        twips(page.margin[2]),
        twips(page.margin[3])
    )?;
    if let Some(start) = document.metadata.number_start {
        write!(main, r#"<w:pgNumType w:start="{start}"/>"#)?;
    }
    if preserve_title_pg || document.metadata.cover {
        main.push_str("<w:titlePg/>");
    }
    if let Some(pitch) = preserve_doc_grid_pitch {
        write!(main, r#"<w:docGrid w:type="lines" w:linePitch="{pitch}"/>"#)?;
    }
    main.push_str("</w:sectPr></w:body></w:document>");
    let template_styles = template_pkg
        .as_ref()
        .and_then(|tpl| tpl.parts.get("word/styles.xml").cloned());
    writer.finish(
        main,
        &document.metadata,
        template_styles,
        template_overrides,
    )
}

fn twips(emu: i64) -> i64 {
    (emu + 317) / 635
}

fn anchors<'a>(blocks: &'a [Block<'_>]) -> Result<BTreeMap<usize, Vec<&'a Image>>> {
    let paragraph_ids: BTreeMap<_, _> = blocks
        .iter()
        .enumerate()
        .filter(|(_, block)| matches!(block.kind, Kind::Paragraph(_) | Kind::Heading(_, _)))
        .filter_map(|(i, block)| block.id.as_deref().map(|id| (id, i)))
        .collect();
    let mut seen_paragraph = None;
    let mut attached = BTreeMap::<usize, Vec<&Image>>::new();
    for (index, block) in blocks.iter().enumerate() {
        match &block.kind {
            Kind::Paragraph(_) | Kind::Heading(_, _) => seen_paragraph = Some(index),
            Kind::Float(image) => {
                let target = match image.anchor.as_deref() {
                    Some(id) => *paragraph_ids
                        .get(id)
                        .ok_or_else(|| format!("missing image anchor: {id}"))?,
                    None => seen_paragraph.unwrap_or(index),
                };
                attached.entry(target).or_default().push(image);
            }
            _ => {}
        }
    }
    Ok(attached)
}

struct Writer<'a> {
    reader: &'a AssetReader<'a>,
    width: i64,
    parts: BTreeMap<String, Vec<u8>>,
    relations: String,
    relation_count: usize,
    pictures: usize,
    numbering: Vec<Option<u64>>,
    media: BTreeMap<String, (usize, i64, i64)>,
    /// Footnote texts by label, and the labels in the order they are first referenced.
    notes: BTreeMap<String, Vec<Inline>>,
    note_order: Vec<String>,
    /// Headings 1–3 for the table of contents, and whether the document has one.
    contents: Vec<(u8, String)>,
    has_toc: bool,
    /// Captions so far, per label, so each is numbered as Word's SEQ field will number it.
    captions: BTreeMap<String, usize>,
}

impl<'a> Writer<'a> {
    fn new(reader: &'a AssetReader<'a>, width: i64) -> Self {
        let mut writer = Self {
            reader,
            width,
            parts: BTreeMap::new(),
            relations: format!("{DECL}<Relationships xmlns=\"{RELS}\">"),
            relation_count: 0,
            pictures: 0,
            numbering: Vec::new(),
            media: BTreeMap::new(),
            notes: BTreeMap::new(),
            note_order: Vec::new(),
            contents: Vec::new(),
            has_toc: false,
            captions: BTreeMap::new(),
        };
        writer
            .relationship("styles", "styles.xml", false)
            .expect("static relationship");
        writer
    }

    fn relationship(&mut self, kind: &str, target: &str, external: bool) -> Result<usize> {
        self.relation_count += 1;
        let id = self.relation_count;
        write!(
            self.relations,
            r#"<Relationship Id="rId{id}" Type="{R}/{kind}" Target=""#
        )?;
        push_xml(&mut self.relations, target)?;
        self.relations.push('"');
        if external {
            self.relations.push_str(r#" TargetMode="External""#);
        }
        self.relations.push_str("/>");
        Ok(id)
    }

    fn finish(
        mut self,
        main: String,
        metadata: &Metadata,
        template_styles: Option<Vec<u8>>,
        template_overrides: String,
    ) -> Result<Vec<u8>> {
        self.parts
            .insert("word/document.xml".into(), main.into_bytes());
        self.parts.insert(
            "word/styles.xml".into(),
            match template_styles {
                Some(bytes) => bytes,
                None => styles(metadata)?.into_bytes(),
            },
        );
        let mut overrides = template_overrides;
        if !self.numbering.is_empty() {
            self.relationship("numbering", "numbering.xml", false)?;
            self.parts.insert(
                "word/numbering.xml".into(),
                numbering(&self.numbering)?.into_bytes(),
            );
            write!(
                overrides,
                r#"<Override PartName="/word/numbering.xml" ContentType="{BASE}numbering+xml"/>"#
            )?;
        }
        if !self.note_order.is_empty() {
            let mut xml = format!(
                "{DECL}<w:footnotes xmlns:w=\"{W}\" xmlns:r=\"{R}\"><w:footnote w:type=\"separator\" w:id=\"-1\"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type=\"continuationSeparator\" w:id=\"0\"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>"
            );
            let order = std::mem::take(&mut self.note_order);
            for (index, label) in order.iter().enumerate() {
                let content = plain_links(&self.notes[label]);
                write!(
                    xml,
                    r#"<w:footnote w:id="{}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>"#,
                    index + 1
                )?;
                self.inlines(&mut xml, &content)?;
                xml.push_str("</w:p></w:footnote>");
            }
            xml.push_str("</w:footnotes>");
            self.relationship("footnotes", "footnotes.xml", false)?;
            self.parts
                .insert("word/footnotes.xml".into(), xml.into_bytes());
            write!(
                overrides,
                r#"<Override PartName="/word/footnotes.xml" ContentType="{BASE}footnotes+xml"/>"#
            )?;
        }
        // Word fills in page numbers for the table of contents when it opens the document.
        if self.has_toc && !self.parts.contains_key("word/settings.xml") {
            self.relationship("settings", "settings.xml", false)?;
            self.parts.insert(
                "word/settings.xml".into(),
                format!(
                    r#"{DECL}<w:settings xmlns:w="{W}"><w:updateFields w:val="true"/></w:settings>"#
                )
                .into_bytes(),
            );
            write!(
                overrides,
                r#"<Override PartName="/word/settings.xml" ContentType="{BASE}settings+xml"/>"#
            )?;
        }
        let png = if self.media.is_empty() {
            ""
        } else {
            r#"<Default Extension="png" ContentType="image/png"/>"#
        };
        self.relations.push_str("</Relationships>");
        self.parts.insert(
            "word/_rels/document.xml.rels".into(),
            self.relations.into_bytes(),
        );
        self.parts.insert("_rels/.rels".into(), format!(
            r#"{DECL}<Relationships xmlns="{RELS}"><Relationship Id="rId1" Type="{R}/officeDocument" Target="word/document.xml"/></Relationships>"#
        ).into_bytes());
        self.parts.insert("[Content_Types].xml".into(), format!(
            r#"{DECL}<Types xmlns="{TYPES}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>{png}<Override PartName="/word/document.xml" ContentType="{MAIN_TYPE}"/><Override PartName="/word/styles.xml" ContentType="{BASE}styles+xml"/>{overrides}</Types>"#
        ).into_bytes());
        let raw = zip_parts(&self.parts)?;
        Package::read(&raw)?;
        Ok(raw)
    }

    fn block(&mut self, output: &mut String, block: &Block<'_>, floats: &[&Image]) -> Result<()> {
        match &block.kind {
            Kind::Paragraph(items) | Kind::Heading(_, items) => {
                output.push_str("<w:p>");
                let heading_level = match block.kind {
                    Kind::Heading(level, _) => Some(level),
                    _ => None,
                };
                write_paragraph_props(output, heading_level, &block.style)?;
                self.inlines(output, items)?;
                for image in floats {
                    self.image(output, image, true)?;
                }
                output.push_str("</w:p>");
            }
            Kind::Quote(items) => {
                output.push_str(r#"<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr>"#);
                self.inlines(output, items)?;
                output.push_str("</w:p>");
            }
            Kind::Caption(label, items) => {
                let n = self.captions.entry(label.clone()).or_insert(0);
                *n += 1;
                let n = *n;
                let after = can_format::CAPTION_LABELS
                    .iter()
                    .find(|(l, _)| l == label)
                    .map_or(": ", |(_, after)| *after);
                // `圖 1：…`, the number a SEQ field Word renumbers when figures move.
                output.push_str(r#"<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr><w:r><w:t xml:space="preserve">"#);
                push_xml(output, label)?;
                write!(
                    output,
                    r#" </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> SEQ {label} \* ARABIC </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>{n}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t xml:space="preserve">{after}</w:t></w:r>"#
                )?;
                self.inlines(output, items)?;
                output.push_str("</w:p>");
            }
            // Written with its reference, into the footnotes part.
            Kind::FootnoteDef(..) => {}
            Kind::Toc => {
                self.has_toc = true;
                output.push_str(r#"<w:p><w:pPr><w:pStyle w:val="TOCHeading"/></w:pPr><w:r><w:t>目錄</w:t></w:r></w:p>"#);
                const BEGIN: &str = r#"<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \o "1-3" \h \z \u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>"#;
                const END: &str = r#"<w:r><w:fldChar w:fldCharType="end"/></w:r>"#;
                // The entries are written out, so the contents read right before Word updates them.
                let entries = if self.contents.is_empty() {
                    vec![(1, "（更新目錄後顯示標題）".to_owned())]
                } else {
                    self.contents.clone()
                };
                let last = entries.len() - 1;
                for (index, (level, text)) in entries.iter().enumerate() {
                    write!(
                        output,
                        r#"<w:p><w:pPr><w:pStyle w:val="TOC{level}"/></w:pPr>"#
                    )?;
                    if index == 0 {
                        output.push_str(BEGIN);
                    }
                    output.push_str(r#"<w:r><w:t xml:space="preserve">"#);
                    push_xml(output, text)?;
                    output.push_str("</w:t></w:r>");
                    if index == last {
                        output.push_str(END);
                    }
                    output.push_str("</w:p>");
                }
            }
            Kind::PageBreak => output.push_str(r#"<w:p><w:r><w:br w:type="page"/></w:r></w:p>"#),
            Kind::Table(table) => self.table(output, table)?,
            Kind::List { start, items } => {
                if start.is_some_and(|start| start > i32::MAX as u64) {
                    return fail("numbered list start is outside Word limits");
                }
                self.numbering.push(*start);
                let id = self.numbering.len();
                for item in items {
                    write!(
                        output,
                        r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="{id}"/></w:numPr></w:pPr>"#
                    )?;
                    self.inlines(output, item)?;
                    output.push_str("</w:p>");
                }
            }
            Kind::Float(_) => {
                if !floats.is_empty() {
                    output.push_str("<w:p>");
                    for image in floats {
                        self.image(output, image, true)?;
                    }
                    output.push_str("</w:p>");
                }
            }
            Kind::Opaque(_) => return fail("opaque object requires the original DOCX package"),
            Kind::Unsupported(message) => return fail(message),
        }
        Ok(())
    }

    fn inlines(&mut self, output: &mut String, items: &[Inline]) -> Result<()> {
        for item in items {
            match item {
                Inline::Text(text, marks) => {
                    output.push_str("<w:r>");
                    if *marks != Marks::default() {
                        output.push_str("<w:rPr>");
                        if let Some(family) = &marks.font_family {
                            output.push_str(r#"<w:rFonts w:ascii=""#);
                            push_xml(output, family)?;
                            output.push_str(r#"" w:hAnsi=""#);
                            push_xml(output, family)?;
                            output.push_str(r#"" w:eastAsia=""#);
                            push_xml(output, family)?;
                            output.push_str(r#""/>"#);
                        }
                        if marks.bold {
                            output.push_str("<w:b/>");
                        }
                        if marks.italic {
                            output.push_str("<w:i/>");
                        }
                        if marks.strike {
                            output.push_str("<w:strike/>");
                        }
                        if let Some(rgb) = marks.color_rgb {
                            write!(output, r#"<w:color w:val="{rgb:06X}"/>"#)?;
                        }
                        if let Some(sz) = marks.size_half_pt {
                            write!(output, r#"<w:sz w:val="{sz}"/><w:szCs w:val="{sz}"/>"#)?;
                        }
                        if marks.background_rgb == Some(can_format::HIGHLIGHT) {
                            output.push_str(r#"<w:highlight w:val="yellow"/>"#);
                        }
                        if marks.underline {
                            output.push_str(r#"<w:u w:val="single"/>"#);
                        }
                        if let Some(bg) =
                            marks.background_rgb.filter(|&c| c != can_format::HIGHLIGHT)
                        {
                            write!(
                                output,
                                r#"<w:shd w:val="clear" w:color="auto" w:fill="{bg:06X}"/>"#
                            )?;
                        }
                        if marks.superscript {
                            output.push_str(r#"<w:vertAlign w:val="superscript"/>"#);
                        } else if marks.subscript {
                            output.push_str(r#"<w:vertAlign w:val="subscript"/>"#);
                        }
                        output.push_str("</w:rPr>");
                    }
                    for (index, segment) in text.split('\t').enumerate() {
                        if index != 0 {
                            output.push_str("<w:tab/>");
                        }
                        if !segment.is_empty() {
                            output.push_str(r#"<w:t xml:space="preserve">"#);
                            push_xml(output, segment)?;
                            output.push_str("</w:t>");
                        }
                    }
                    output.push_str("</w:r>");
                }
                Inline::Break => output.push_str("<w:r><w:br/></w:r>"),
                Inline::Link {
                    url,
                    title,
                    content,
                } => {
                    let Some((scheme, rest)) = url.split_once(':') else {
                        return fail("strict hyperlinks require an absolute HTTP(S) or mailto URL");
                    };
                    if !(matches!(scheme, "http" | "https")
                        && rest.starts_with("//")
                        && rest.len() > 2
                        || scheme == "mailto" && !rest.is_empty())
                        || url.chars().any(char::is_whitespace)
                    {
                        return fail("unsafe or unsupported hyperlink URL");
                    }
                    let id = self.relationship("hyperlink", url, true)?;
                    write!(output, r#"<w:hyperlink r:id="rId{id}""#)?;
                    if !title.is_empty() {
                        output.push_str(r#" w:tooltip=""#);
                        push_xml(output, title)?;
                        output.push('"');
                    }
                    output.push('>');
                    self.inlines(output, content)?;
                    output.push_str("</w:hyperlink>");
                }
                Inline::Image(image) => self.image(output, image, false)?,
                Inline::Footnote(label) => {
                    if !self.notes.contains_key(label) {
                        return fail(format!(
                            "footnote [^{label}] has no text; add a line [^{label}]: …"
                        ));
                    }
                    let id = match self.note_order.iter().position(|l| l == label) {
                        Some(at) => at + 1,
                        None => {
                            self.note_order.push(label.clone());
                            self.note_order.len()
                        }
                    };
                    write!(
                        output,
                        r#"<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="{id}"/></w:r>"#
                    )?;
                }
            }
        }
        Ok(())
    }

    fn table(&mut self, output: &mut String, table: &Table) -> Result<()> {
        let columns = table.alignment.len();
        if !(1..=63).contains(&columns) {
            return fail("table must contain 1–63 columns");
        }
        let widths: Vec<i64> = match &table.widths {
            Some(widths) => widths.iter().copied().map(twips).collect(),
            None => {
                let total = twips(self.width);
                let count = columns as i64;
                (0..count)
                    .map(|index| total * (index + 1) / count - total * index / count)
                    .collect()
            }
        };
        if widths.contains(&0) {
            return fail("table cells are too narrow");
        }
        let total: i64 = widths.iter().sum();
        let bdr_hex = format!("{:06X}", table.border_rgb.unwrap_or(0xB8BDC7));
        write!(
            output,
            r#"<w:tbl><w:tblPr><w:tblW w:w="{total}" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="{bdr_hex}"/><w:left w:val="single" w:sz="4" w:space="0" w:color="{bdr_hex}"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="{bdr_hex}"/><w:right w:val="single" w:sz="4" w:space="0" w:color="{bdr_hex}"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="{bdr_hex}"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="{bdr_hex}"/></w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>"#
        )?;
        for width in &widths {
            write!(output, r#"<w:gridCol w:w="{width}"/>"#)?;
        }
        output.push_str("</w:tblGrid>");
        for (index, row) in table.rows.iter().enumerate() {
            output.push_str("<w:tr>");
            if index == 0 && table.header {
                output.push_str("<w:trPr><w:tblHeader/></w:trPr>");
            }
            let mut column = 0;
            for cell in row {
                let span = cell.span;
                let width: i64 = widths[column..column + span].iter().sum();
                write!(
                    output,
                    r#"<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>"#
                )?;
                if span > 1 {
                    write!(output, r#"<w:gridSpan w:val="{span}"/>"#)?;
                }
                if cell.row_span > 1 {
                    output.push_str(r#"<w:vMerge w:val="restart"/>"#);
                } else if cell.row_span == 0 {
                    output.push_str("<w:vMerge/>");
                }
                if let Some(bg) = cell.bg_rgb {
                    write!(
                        output,
                        r#"<w:shd w:val="clear" w:color="auto" w:fill="{bg:06X}"/>"#
                    )?;
                }
                output.push_str("</w:tcPr><w:p>");
                let align = format!("{:?}", table.alignment[column]).to_ascii_lowercase();
                if align != "none" {
                    write!(output, r#"<w:pPr><w:jc w:val="{align}"/></w:pPr>"#)?;
                }
                let previous = std::mem::replace(&mut self.width, width * 635);
                let result = self.inlines(output, &cell.content);
                self.width = previous;
                result?;
                output.push_str("</w:p></w:tc>");
                column += span;
            }
            output.push_str("</w:tr>");
        }
        output.push_str("</w:tbl>");
        Ok(())
    }

    fn image(&mut self, output: &mut String, image: &Image, floating: bool) -> Result<()> {
        let path = Path::new(&image.path);
        if !image.path.starts_with("assets/")
            || image.path.contains(['\\', ':', '\0'])
            || image
                .path
                .split('/')
                .any(|part| matches!(part, "" | "." | ".."))
            || path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_none_or(|ext| !ext.eq_ignore_ascii_case("png"))
        {
            return fail("supported images must be local PNG files under assets/");
        }
        let (rel, natural_width, natural_height) = if let Some(&item) = self.media.get(&image.path)
        {
            item
        } else {
            let bytes = (self.reader)(path)?;
            let (width, height) = png_size(&bytes)?;
            let name = format!("media/image{}.png", self.media.len() + 1);
            let id = self.relationship("image", &name, false)?;
            self.parts.insert(format!("word/{name}"), bytes);
            self.media.insert(image.path.clone(), (id, width, height));
            (id, width, height)
        };
        let (width, height) = match (image.width, image.height) {
            (Some(width), Some(height)) => (width, height),
            (Some(width), None) => (width, scale(natural_height, width, natural_width)?),
            (None, Some(height)) => (scale(natural_width, height, natural_height)?, height),
            (None, None) => {
                let width = natural_width.min(self.width);
                (width, scale(natural_height, width, natural_width)?)
            }
        };
        if !(1..=100_000_000).contains(&width) || !(1..=100_000_000).contains(&height) {
            return fail("image dimensions exceed OOXML adapter bounds");
        }
        self.pictures += 1;
        let pic = self.pictures;
        let tag = if floating { "anchor" } else { "inline" };
        write!(
            output,
            r#"<w:r><w:drawing><wp:{tag} distT="{}" distB="{}" distL="{}" distR="{}""#,
            image.gap, image.gap, image.gap, image.gap
        )?;
        if floating {
            let overlap = u8::from(image.allow_overlap);
            write!(
                output,
                r#" simplePos="0" relativeHeight="{pic}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="{overlap}"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:align>{}</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>"#,
                image.align
            )?;
        } else {
            output.push('>');
        }
        write!(
            output,
            r#"<wp:extent cx="{width}" cy="{height}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>"#
        )?;
        if floating {
            write!(output, r#"<wp:wrapSquare wrapText="{}"/>"#, image.wrap_side)?;
        }
        write!(
            output,
            r#"<wp:docPr id="{pic}" name="Picture {pic}" descr=""#
        )?;
        push_xml(output, &image.alt)?;
        write!(
            output,
            r#""/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="{PIC}"><pic:pic><pic:nvPicPr><pic:cNvPr id="{pic}" name="Picture {pic}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId{rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{width}" cy="{height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:{tag}></w:drawing></w:r>"#
        )?;
        Ok(())
    }
}

fn scale(value: i64, numerator: i64, denominator: i64) -> Result<i64> {
    Ok(i64::try_from(
        (i128::from(value) * i128::from(numerator) + i128::from(denominator / 2))
            / i128::from(denominator),
    )?)
}

pub(crate) fn png_size(bytes: &[u8]) -> Result<(i64, i64)> {
    if bytes.len() < 45 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") {
        return fail("invalid PNG header");
    }
    let u32_at = |slice: &[u8]| u32::from_be_bytes(slice.try_into().expect("four-byte PNG field"));
    let width = i64::from(u32_at(&bytes[16..20]));
    let height = i64::from(u32_at(&bytes[20..24]));
    if width <= 0 || height <= 0 || width > 100_000_000 / height {
        return fail("PNG dimensions exceed limits");
    }
    let mut remaining = &bytes[8..];
    let mut pitch = (9525, 9525);
    let mut has_data = false;
    while remaining.len() >= 12 {
        let (header, data) = remaining.split_at(8);
        let size = u32_at(&header[..4]) as usize;
        if size > data.len() - 4 {
            return fail("truncated PNG chunk");
        }
        let body = &data[..size];
        remaining = &data[size + 4..];
        match &header[4..] {
            b"pHYs" if body.len() == 9 && body[8] == 1 => {
                let px = i64::from(u32_at(&body[..4]));
                let py = i64::from(u32_at(&body[4..8]));
                if px > 0 && py > 0 {
                    pitch = ((36_000_000 + px / 2) / px, (36_000_000 + py / 2) / py);
                }
            }
            b"IDAT" => has_data = true,
            b"IEND"
                if size == 0 && remaining.is_empty() && has_data && pitch.0 > 0 && pitch.1 > 0 =>
            {
                return Ok((width * pitch.0, height * pitch.1));
            }
            _ => {}
        }
    }
    fail("PNG is missing complete image chunks")
}

fn write_paragraph_props(
    output: &mut String,
    heading_level: Option<u8>,
    style: &BlockStyle,
) -> Result<()> {
    if heading_level.is_none() && style.is_empty() {
        return Ok(());
    }
    output.push_str("<w:pPr>");
    if let Some(level) = heading_level {
        write!(output, r#"<w:pStyle w:val="Heading{level}"/>"#)?;
    }
    if !style.borders.is_empty() {
        output.push_str("<w:pBdr>");
        for (tag, edge) in [
            ("top", style.borders.top),
            ("left", style.borders.left),
            ("bottom", style.borders.bottom),
            ("right", style.borders.right),
        ] {
            if let Some(e) = edge {
                write!(
                    output,
                    r#"<w:{tag} w:val="single" w:sz="{}" w:space="4" w:color="{:06X}"/>"#,
                    e.width_eighth_pt, e.color_rgb
                )?;
            }
        }
        output.push_str("</w:pBdr>");
    }
    if let Some(pbg) = style.pbg_rgb {
        write!(
            output,
            r#"<w:shd w:val="clear" w:color="auto" w:fill="{pbg:06X}"/>"#
        )?;
    }
    if style.space_before_twips.is_some()
        || style.space_after_twips.is_some()
        || style.line_240.is_some()
        || style.line_exact_twips.is_some()
    {
        output.push_str("<w:spacing");
        if let Some(before) = style.space_before_twips {
            write!(output, r#" w:before="{before}""#)?;
        }
        if let Some(after) = style.space_after_twips {
            write!(output, r#" w:after="{after}""#)?;
        }
        if let Some(exact) = style.line_exact_twips {
            write!(output, r#" w:line="{exact}" w:lineRule="exact""#)?;
        } else if let Some(line) = style.line_240 {
            write!(output, r#" w:line="{line}" w:lineRule="auto""#)?;
        }
        output.push_str("/>");
    }
    if style.left_indent_twips.is_some()
        || style.right_indent_twips.is_some()
        || style.first_line_twips.is_some()
        || style.hanging_twips.is_some()
    {
        output.push_str("<w:ind");
        if let Some(left) = style.left_indent_twips {
            write!(output, r#" w:left="{left}""#)?;
        }
        if let Some(right) = style.right_indent_twips {
            write!(output, r#" w:right="{right}""#)?;
        }
        if let Some(hang) = style.hanging_twips {
            write!(output, r#" w:hanging="{hang}""#)?;
        } else if let Some(first) = style.first_line_twips {
            write!(output, r#" w:firstLine="{first}""#)?;
        }
        output.push_str("/>");
    }
    if let Some(align) = style.align {
        let val = match align {
            TextAlign::Left => "left",
            TextAlign::Center => "center",
            TextAlign::Right => "right",
            TextAlign::Both => "both",
        };
        write!(output, r#"<w:jc w:val="{val}"/>"#)?;
    }
    output.push_str("</w:pPr>");
    Ok(())
}

fn styles(metadata: &Metadata) -> Result<String> {
    let mut xml = format!("{DECL}<w:styles xmlns:w=\"{W}\">");
    for level in 0..=6 {
        let (id, name, default) = if level == 0 {
            (
                "Normal".to_owned(),
                "Normal".to_owned(),
                r#" w:default="1""#,
            )
        } else {
            (format!("Heading{level}"), format!("heading {level}"), "")
        };
        let style = metadata.styles.get(&id).cloned().unwrap_or_default();
        write!(
            xml,
            r#"<w:style w:type="paragraph"{default} w:styleId="{id}"><w:name w:val="{name}"/>"#
        )?;
        if let Some(parent) = style
            .based_on
            .as_deref()
            .or((level != 0).then_some("Normal"))
        {
            write!(xml, r#"<w:basedOn w:val="{parent}"/>"#)?;
        }
        if level != 0 {
            xml.push_str(r#"<w:next w:val="Normal"/><w:qFormat/>"#);
        }
        xml.push_str("<w:pPr>");
        if let Some(keep) = style.keep_with_next.or((level != 0).then_some(true)) {
            write!(xml, r#"<w:keepNext w:val="{}"/>"#, u8::from(keep))?;
        }
        if style.space_after.is_some() || style.line_height.is_some() {
            xml.push_str("<w:spacing");
            if let Some(space) = style.space_after {
                write!(xml, r#" w:after="{}""#, twips(space))?;
            }
            if let Some(height) = style.line_height {
                write!(xml, r#" w:line="{height}" w:lineRule="auto""#)?;
            }
            xml.push_str("/>");
        }
        if level != 0 {
            write!(xml, r#"<w:outlineLvl w:val="{}"/>"#, level - 1)?;
        }
        xml.push_str("</w:pPr><w:rPr>");
        if let Some(font) = &style.font {
            let mut latin = String::new();
            let mut east = String::new();
            push_xml(&mut latin, font)?;
            push_xml(&mut east, style.east_asia_font.as_deref().unwrap_or(font))?;
            write!(
                xml,
                r#"<w:rFonts w:ascii="{latin}" w:hAnsi="{latin}" w:eastAsia="{east}"/>"#
            )?;
        }
        if let Some(bold) = style.bold.or((level != 0).then_some(true)) {
            write!(xml, r#"<w:b w:val="{}"/>"#, u8::from(bold))?;
        }
        if let Some(italic) = style.italic {
            write!(xml, r#"<w:i w:val="{}"/>"#, u8::from(italic))?;
        }
        if let Some(size) = style.font_size {
            let size = (size + 3175) / 6350;
            write!(xml, r#"<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>"#)?;
        } else if level != 0 {
            let size = 36 - level * 2;
            write!(xml, r#"<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>"#)?;
        }
        xml.push_str("</w:rPr></w:style>");
    }
    // Quotations, footnotes and the table of contents, as Word names them.
    xml.push_str(concat!(
        r#"<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="720" w:right="720"/></w:pPr><w:rPr><w:i/><w:color w:val="595959"/></w:rPr></w:style>"#,
        r#"<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>"#,
        r#"<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>"#,
        r#"<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>"#,
        r#"<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="100"/></w:pPr></w:style>"#,
        r#"<w:style w:type="paragraph" w:styleId="TOC2"><w:name w:val="toc 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="100"/><w:ind w:left="220"/></w:pPr></w:style>"#,
        r#"<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="60" w:after="200"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>"#,
        r#"<w:style w:type="paragraph" w:styleId="TOC3"><w:name w:val="toc 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="100"/><w:ind w:left="440"/></w:pPr></w:style>"#,
    ));
    xml.push_str("</w:styles>");
    Ok(xml)
}

/// The words of inline content, for table of contents entries.
fn flat_text(items: &[Inline]) -> String {
    let mut out = String::new();
    for item in items {
        match item {
            Inline::Text(text, _) => out.push_str(text),
            Inline::Link { content, .. } => out.push_str(&flat_text(content)),
            Inline::Break => out.push(' '),
            Inline::Image(_) | Inline::Footnote(_) => {}
        }
    }
    out
}

/// Footnotes live in their own part, without the document's relationships: links keep only their text.
fn plain_links(items: &[Inline]) -> Vec<Inline> {
    let mut out = Vec::new();
    for item in items {
        match item {
            Inline::Link { content, .. } => out.extend(plain_links(content)),
            Inline::Footnote(_) => {}
            other => out.push(other.clone()),
        }
    }
    out
}

fn numbering(lists: &[Option<u64>]) -> Result<String> {
    let mut xml = format!("{DECL}<w:numbering xmlns:w=\"{W}\">");
    for (index, start) in lists.iter().enumerate() {
        let id = index + 1;
        let (format, label) = if start.is_some() {
            ("decimal", "%1.")
        } else {
            ("bullet", "•")
        };
        write!(
            xml,
            r#"<w:abstractNum w:abstractNumId="{id}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="{}"/><w:numFmt w:val="{format}"/><w:lvlText w:val="{label}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>"#,
            start.unwrap_or(1)
        )?;
    }
    for id in 1..=lists.len() {
        write!(
            xml,
            r#"<w:num w:numId="{id}"><w:abstractNumId w:val="{id}"/></w:num>"#
        )?;
    }
    xml.push_str("</w:numbering>");
    Ok(xml)
}
