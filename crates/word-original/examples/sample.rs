//! 給真的 Word 開的一份樣本：標題、混合格式、頁首頁尾、表格、圖片、註解、註腳、清單。
//!   cargo run -p can-word-original --example sample -- <資料夾>
//! 寫出 sample.docx，和改了三段再放回去的 sample-back.docx。src-tauri 的測試也用這一份。
use std::io::{Cursor, Write};

/// 改這三段：標題、混合格式的一段、有註解與註腳的一段
pub const EDITS: &[(&str, &str)] =
    &[("## 觀察方法", "## 觀察與記錄的方法"), ("紅色的重點", "磚紅色的重點"), ("這一句有人留了註解", "這一句已經照註解改過")];

const HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG: &str = "http://schemas.openxmlformats.org/package/2006";
const IMAGE: &[u8] = include_bytes!("../../../src-tauri/icons/128x128.png");

fn t(s: &str) -> String {
    r("", s)
}
fn r(props: &str, s: &str) -> String {
    let props = if props.is_empty() { String::new() } else { format!("<w:rPr>{props}</w:rPr>") };
    format!(r#"<w:r>{props}<w:t xml:space="preserve">{s}</w:t></w:r>"#)
}
fn p(style: &str, runs: &str) -> String {
    let style = if style.is_empty() { String::new() } else { format!("<w:pPr>{style}</w:pPr>") };
    format!("<w:p>{style}{runs}</w:p>")
}
fn styled(id: &str, runs: &str) -> String {
    p(&format!(r#"<w:pStyle w:val="{id}"/>"#), runs)
}
fn field(code: &str) -> String {
    let c = |k: &str| format!(r#"<w:r><w:fldChar w:fldCharType="{k}"/></w:r>"#);
    format!(r#"{}<w:r><w:instrText xml:space="preserve"> {code} </w:instrText></w:r>{}{}{}"#, c("begin"), c("separate"), t("1"), c("end"))
}
fn table(rows: &[[&str; 3]]) -> String {
    let edge = |k: &str| format!(r#"<w:{k} w:val="single" w:sz="4" w:space="0" w:color="8A8676"/>"#);
    let edges: String = ["top", "left", "bottom", "right", "insideH", "insideV"].map(edge).concat();
    let cell = |s: &str, head: bool| {
        let (fill, bold) = if head { (r#"<w:shd w:val="clear" w:color="auto" w:fill="E8E4DA"/>"#, "<w:b/>") } else { ("", "") };
        format!(r#"<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/>{fill}</w:tcPr>{}</w:tc>"#, p("", &r(bold, s)))
    };
    let rows: String = rows.iter().enumerate().map(|(i, row)| format!("<w:tr>{}</w:tr>", row.map(|s| cell(s, i == 0)).concat())).collect();
    format!(r#"<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>{edges}</w:tblBorders></w:tblPr><w:tblGrid>{}</w:tblGrid>{rows}</w:tbl>"#, r#"<w:gridCol w:w="3000"/>"#.repeat(3))
}
fn picture() -> String {
    let size = 1_219_200;
    format!(
        r#"<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{size}" cy="{size}"/><wp:docPr id="1" name="圖 1" descr="圖示"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId7"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{size}" cy="{size}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"#
    )
}

fn body() -> String {
    let li = |s: &str| p(r#"<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>"#, &t(s));
    [
        styled("Heading1", &t("田野筆記整理")),
        p("", &[t("這一段混著幾種格式："), r(r#"<w:b/><w:color w:val="B23A2A"/>"#, "紅色的重點"), t("、"), r("<w:i/>", "italic words"), t("，還有"), r(r#"<w:sz w:val="32"/>"#, "大一點的字"), t("，以及"), r(r#"<w:highlight w:val="yellow"/>"#, "螢光筆"), t("。")].concat()),
        p(r#"<w:spacing w:line="480" w:lineRule="auto"/><w:ind w:firstLine="480"/><w:jc w:val="both"/>"#, &t("這一段首行縮排、行距兩倍、左右對齊。改了別的段落之後，這些都應該和原來一模一樣，連一個空格也不差。")),
        styled("Heading2", &t("觀察方法")),
        p("", &[r#"<w:commentRangeStart w:id="0"/>"#.into(), t("這一句有人留了註解"), r#"<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>"#.into(), t("，後面還有一個註腳"), r#"<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="1"/></w:r>"#.into(), t("。")].concat()),
        li("先看，不急著記"),
        li("同一個地方去三次"),
        styled("Heading2", &t("時間表")),
        table(&[["月份", "地點", "做什麼"], ["三月", "港口", "錄音"], ["五月", "市場", "訪談"]]),
        p("", ""),
        p(r#"<w:jc w:val="center"/>"#, &picture()),
        p("", &t("最後一段是一般的字，前面的圖片與表格都留在原來的位置。")),
    ]
    .concat()
}

pub fn docx() -> Vec<u8> {
    let ns = format!(r#"xmlns:w="{W}" xmlns:r="{R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing""#);
    let kind = "application/vnd.openxmlformats-officedocument.wordprocessingml";
    let names = ["styles", "numbering", "header1", "footer1", "footnotes", "comments"];
    let types: String = names.iter().map(|n| format!(r#"<Override PartName="/word/{n}.xml" ContentType="{kind}.{}+xml"/>"#, n.trim_end_matches('1'))).collect();
    let rels: String = names.iter().enumerate().map(|(i, n)| format!(r#"<Relationship Id="rId{}" Type="{R}/{}" Target="{n}.xml"/>"#, i + 1, n.trim_end_matches('1'))).collect();
    let heading = |n: u8, size: u8| format!(r#"<w:style w:type="paragraph" w:styleId="Heading{n}"><w:name w:val="heading {n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="120"/><w:outlineLvl w:val="{}"/></w:pPr><w:rPr><w:b/><w:color w:val="3A63A0"/><w:sz w:val="{size}"/></w:rPr></w:style>"#, n - 1);
    let text = |tag: &str, inner: String| format!("{HEAD}<w:{tag} {ns}>{inner}</w:{tag}>");
    let mark = r#"<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>"#;
    let parts: Vec<(&str, Vec<u8>)> = vec![
        ("[Content_Types].xml", format!(r#"{HEAD}<Types xmlns="{PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="{kind}.document.main+xml"/>{types}</Types>"#).into()),
        ("_rels/.rels", format!(r#"{HEAD}<Relationships xmlns="{PKG}/relationships"><Relationship Id="rId1" Type="{R}/officeDocument" Target="word/document.xml"/></Relationships>"#).into()),
        ("word/document.xml", text("document", format!(r#"<w:body>{}<w:sectPr><w:headerReference w:type="default" r:id="rId3"/><w:footerReference w:type="default" r:id="rId4"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body>"#, body())).into()),
        ("word/_rels/document.xml.rels", format!(r#"{HEAD}<Relationships xmlns="{PKG}/relationships">{rels}<Relationship Id="rId7" Type="{R}/image" Target="media/image1.png"/></Relationships>"#).into()),
        ("word/styles.xml", text("styles", format!(r#"<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="PingFang TC" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>{}{}<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>"#, heading(1, 36), heading(2, 28))).into()),
        ("word/numbering.xml", text("numbering", r#"<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="480" w:hanging="480"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>"#.into()).into()),
        ("word/header1.xml", text("hdr", p(r#"<w:jc w:val="right"/>"#, &r(r#"<w:color w:val="8A8676"/>"#, "頁首：田野筆記　內部傳閱"))).into()),
        ("word/footer1.xml", text("ftr", p(r#"<w:jc w:val="center"/>"#, &format!("{}{}{}", t("第 "), field("PAGE"), t(" 頁")))).into()),
        ("word/footnotes.xml", text("footnotes", format!(r#"<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote><w:footnote w:id="1">{}</w:footnote>"#, p("", &format!("{mark}{}", t(" 註腳：出自第三本筆記。"))))).into()),
        ("word/comments.xml", text("comments", format!(r#"<w:comment w:id="0" w:author="讀者" w:date="2026-01-01T00:00:00Z" w:initials="讀">{}</w:comment>"#, p("", &t("這裡可以說得更具體。")))).into()),
        ("word/media/image1.png", IMAGE.into()),
    ];
    let mut z = zip::ZipWriter::new(Cursor::new(vec![]));
    for (name, body) in parts {
        z.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(&body).unwrap();
    }
    z.finish().unwrap().into_inner()
}

fn main() {
    let dir = std::path::PathBuf::from(std::env::args().nth(1).expect("要寫到哪個資料夾"));
    std::fs::create_dir_all(&dir).unwrap();
    let docx = docx();
    let mut media = can_content_core::merge::Media::new(&dir);
    let mut md = can_content_core::word::read(&docx, &mut media).unwrap().0;
    for (a, b) in EDITS {
        assert!(md.contains(a), "{a}\n{md}");
        md = md.replacen(a, b, 1);
    }
    std::fs::write(dir.join("sample.docx"), &docx).unwrap();
    std::fs::write(dir.join("sample-back.docx"), can_word_original::write(&docx, &md).unwrap()).unwrap();
    println!("{md}");
}
