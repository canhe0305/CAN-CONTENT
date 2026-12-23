use can_input_core::merge::Media;
use can_input_core::{audit, merge, word};
use can_word_original::{keep, kept, plan, write, write_partial, State, Why};
use std::io::{Cursor, Read, Write};
use std::path::Path;

const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfake-image-bytes";

type Parts = Vec<(String, Vec<u8>)>;

fn pack(parts: &Parts) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(Cursor::new(vec![]));
    for (i, (name, body)) in parts.iter().enumerate() {
        // 真的檔案裡壓縮方式不一，圖片常常不壓
        let how = if i % 3 == 2 { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated };
        z.start_file(name, zip::write::SimpleFileOptions::default().compression_method(how)).unwrap();
        z.write_all(body).unwrap();
    }
    z.finish().unwrap().into_inner()
}
fn parts(docx: &[u8]) -> Parts {
    let mut z = zip::ZipArchive::new(Cursor::new(docx)).unwrap();
    (0..z.len())
        .map(|i| {
            let mut f = z.by_index(i).unwrap();
            let mut b = vec![];
            f.read_to_end(&mut b).unwrap();
            (String::from_utf8(f.name_raw().to_vec()).unwrap(), b)
        })
        .collect()
}
fn xml(docx: &[u8]) -> String {
    String::from_utf8(parts(docx).into_iter().find(|p| p.0 == "word/document.xml").unwrap().1).unwrap()
}
fn rels(items: &[(&str, &str, &str)]) -> String {
    let one = |(id, kind, to): &(&str, &str, &str)| {
        let ext = if to.contains("://") { r#" TargetMode="External""# } else { "" };
        format!(r#"<Relationship Id="{id}" Type="{R}/{kind}" Target="{to}"{ext}/>"#)
    };
    format!(r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{}</Relationships>"#, items.iter().map(one).collect::<String>())
}
fn all(body: &str, settings: &str) -> Parts {
    let ns = format!(r#"xmlns:w="{W}" xmlns:r="{R}" xmlns:a="a" xmlns:wp="wp" xmlns:m="m" xmlns:mc="mc""#);
    let head = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
    let s = |id: &str, name: &str| format!(r#"<w:style w:styleId="{id}"><w:name w:val="{name}"/></w:style>"#);
    vec![
        ("[Content_Types].xml".into(), "<Types/>".into()),
        ("_rels/.rels".into(), rels(&[("r1", "officeDocument", "word/document.xml")]).into()),
        ("word/header1.xml".into(), format!("{head}<w:hdr {ns}><w:p><w:r><w:t>頁首：機密</w:t></w:r></w:p></w:hdr>").into()),
        ("word/document.xml".into(), format!("{head}\r\n<w:document {ns}><w:body>{body}<w:sectPr><w:headerReference r:id=\"r4\"/></w:sectPr></w:body></w:document>").into()),
        ("word/_rels/document.xml.rels".into(), rels(&[("r1", "image", "media/a.png"), ("r2", "hyperlink", "https://e.com/a"), ("r4", "header", "header1.xml"), ("r5", "settings", "settings.xml"), ("r6", "comments", "comments.xml")]).into()),
        ("word/styles.xml".into(), format!("<w:styles {ns}>{}{}{}{}{}</w:styles>", s("1", "heading 1"), s("2", "heading 2"), s("T1", "toc 1"), s("C", "Source Code"), s("Q", "Quote")).into()),
        ("word/numbering.xml".into(), format!(r#"<w:numbering {ns}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num></w:numbering>"#).into()),
        ("word/footnotes.xml".into(), format!(r#"<w:footnotes {ns}><w:footnote w:id="2">{}</w:footnote></w:footnotes>"#, p(&t("註腳內容"))).into()),
        ("word/comments.xml".into(), format!(r#"<w:comments {ns}><w:comment w:id="7">{}</w:comment></w:comments>"#, p(&t("這裡再想想"))).into()),
        ("word/settings.xml".into(), format!("<w:settings {ns}>{settings}</w:settings>").into()),
        ("word/media/a.png".into(), PNG.into()),
        ("customXml/空 白.bin".into(), vec![0, 1, 2, 255]),
    ]
}
fn docx(body: &str) -> Vec<u8> {
    pack(&all(body, r#"<w:trackRevisions w:val="0"/>"#))
}
fn p(runs: &str) -> String {
    format!("<w:p>{runs}</w:p>")
}
fn h(level: u8, runs: &str) -> String {
    format!(r#"<w:p><w:pPr><w:pStyle w:val="{level}"/><w:spacing w:before="240"/></w:pPr>{runs}</w:p>"#)
}
fn t(s: &str) -> String {
    format!(r#"<w:r><w:t xml:space="preserve">{s}</w:t></w:r>"#)
}
fn r(props: &str, s: &str) -> String {
    format!(r#"<w:r w:rsidR="00AB"><w:rPr>{props}</w:rPr><w:t xml:space="preserve">{s}</w:t></w:r>"#)
}
fn li(s: &str) -> String {
    format!(r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="5"/></w:numPr></w:pPr>{}</w:p>"#, t(s))
}
fn field(code: &str, shown: &str) -> String {
    let c = |k: &str| format!(r#"<w:r><w:fldChar w:fldCharType="{k}"/></w:r>"#);
    format!("{}<w:r><w:instrText> {code} </w:instrText></w:r>{}{}{}", c("begin"), c("separate"), t(shown), c("end"))
}
fn table() -> String {
    let c = |s: &str| format!("<w:tc>{}</w:tc>", p(&t(s)));
    format!("<w:tbl><w:tr>{}{}</w:tr><w:tr>{}{}</w:tr></w:tbl>", c("項目"), c("數量"), c("蘋果"), c("三"))
}

/// 各種東西都有的一份
fn rich() -> Vec<u8> {
    docx(&[
        // 目錄的字和標題一模一樣，不能改到目錄去
        r#"<w:p><w:pPr><w:pStyle w:val="T1"/></w:pPr><w:r><w:t>研究背景</w:t></w:r></w:p>"#.into(),
        h(1, &format!(r#"<w:bookmarkStart w:id="0" w:name="bm"/>{}<w:bookmarkEnd w:id="0"/>"#, r("<w:b/>", "研究背景"))),
        p(&format!("{}{}{}", t("這一段有"), r(r#"<w:b/><w:color w:val="FF0000"/>"#, "紅色粗體。"), r(r#"<w:rFonts w:eastAsia="楷體"/>"#, "後面是楷體，A &amp; B &lt;tag&gt;。"))),
        p(&t("重複的一段話，一字不差。")),
        "<w:p/>".into(),
        p(&t("重複的一段話，一字不差。")),
        h(2, &t("方法 Methods")),
        p(&format!(r#"{}<w:hyperlink r:id="r2">{}</w:hyperlink>{}<w:hyperlink w:anchor="bm">{}</w:hyperlink>{}"#, t("請看"), r("<w:u/>", "外部網站"), t("以及"), t("前面那節"), t("的說明。"))),
        p(&format!(r#"<w:commentRangeStart w:id="7"/>{}<w:commentRangeEnd w:id="7"/><w:r><w:commentReference w:id="7"/></w:r>{}<w:r><w:footnoteReference w:id="2"/></w:r>{}"#, t("這句被註解過"), t("，也有註腳"), t("。"))),
        p(&format!("{}{}{}", t("The quick "), r("<w:i/>", "brown"), t(" fox jumps over the lazy dog."))),
        li("第一項"),
        li("第二項"),
        table(),
        p(r#"<w:r><w:drawing><wp:docPr descr="圖"/><a:blip r:embed="r1"/></w:drawing></w:r>"#),
        p(&format!("{}{}{}", t("見第 "), field("PAGEREF bm", "12"), t(" 頁的表。"))),
        p(&format!("{}<w:r><w:br/></w:r>{}", t("上一行"), t("下一行"))),
        format!(r#"<w:p><w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent>{0}</w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>{0}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>"#, p(&t("文字方塊裡的字"))),
        // 目錄外的一般段落，跟標題同字
        p(&t("研究背景")),
    ]
    .concat())
}

fn md(docx: &[u8]) -> String {
    word::read(docx.to_vec(), &mut Media::new(Path::new("\0"))).unwrap().0
}
/// 註腳編號帶著檔案哈希，每個檔案不同；站內連結的網址跟著標題的字走
fn tagless(md: &str) -> String {
    let mut links = md.split("](#");
    let first = links.next().unwrap().to_string();
    let md = links.fold(first, |s, p| s + "](#" + p.find(')').map_or(p, |i| &p[i..]));
    let mut parts = md.split("[^");
    let first = parts.next().unwrap().to_string();
    parts.fold(first, |s, p| s + "[^" + p.split_once('-').map_or(p, |x| x.1))
}
/// 主文件去掉文字節點的內容
fn frame(xml: &str) -> String {
    let mut out = String::new();
    for (i, piece) in xml.split("<w:t").enumerate() {
        match piece.split_once("</w:t>") {
            Some((_, rest)) if i > 0 && piece.starts_with([' ', '>']) => out.push_str(&format!("<w:t/>{rest}")),
            _ if i > 0 => out.push_str(&format!("<w:t{piece}")),
            _ => out.push_str(piece),
        }
    }
    out
}
/// 只有主文件的文字節點不同
fn untouched(before: &[u8], after: &[u8]) {
    let (a, b) = (parts(before), parts(after));
    assert_eq!(a.len(), b.len());
    for (x, y) in a.iter().zip(&b) {
        assert_eq!(x.0, y.0);
        if x.0 == "word/document.xml" {
            assert_eq!(frame(std::str::from_utf8(&x.1).unwrap()), frame(std::str::from_utf8(&y.1).unwrap()));
        } else {
            assert_eq!(x.1, y.1, "{}", x.0);
        }
    }
}
fn edit(from: &[(&str, &str)]) -> (Vec<u8>, String, std::result::Result<Vec<u8>, can_word_original::Refusal>) {
    let d = rich();
    let mut m = md(&d);
    for (a, b) in from {
        assert!(m.contains(a), "{a} 不在\n{m}");
        m = m.replacen(a, b, 1);
    }
    let out = write(&d, &m);
    (d, m, out)
}
/// 改得成：讀回來正是改過的正文，其餘不變
fn fine(from: &[(&str, &str)]) -> String {
    let (d, m, out) = edit(from);
    let out = out.unwrap_or_else(|e| panic!("{from:?} {e:#?}"));
    untouched(&d, &out);
    assert_eq!(tagless(&md(&out)), tagless(&m));
    xml(&out)
}
/// 改不成：說得出是哪一行、為什麼
fn refused(from: &[(&str, &str)]) -> Vec<(Why, usize)> {
    edit(from).2.unwrap_err().places.iter().map(|p| (p.why.unwrap(), p.start)).collect()
}
fn line(of: &str) -> usize {
    md(&rich()).lines().position(|l| l.contains(of)).unwrap() + 1
}

#[test]
fn nothing_changed_is_the_same_file() {
    let d = rich();
    let m = md(&d);
    assert_eq!(write(&d, &m).unwrap(), d);
    // 換行符號、重新折行、另一種粗體寫法都不算改
    assert_eq!(write(&d, &m.replace('\n', "\r\n")).unwrap(), d);
    assert_eq!(write(&d, &m.replace("*brown*", "_brown_").replace("一段話，", "一段話，\n")).unwrap(), d);
    assert!(plan(&d, &m).unwrap().paragraphs.iter().all(|p| p.state == State::Same));
}

#[test]
fn words_go_back_into_their_own_run() {
    let x = fine(&[("紅色粗體", "藍色粗體字")]);
    assert!(x.contains(r#"<w:color w:val="FF0000"/></w:rPr><w:t xml:space="preserve">藍色粗體字。</w:t>"#), "{x}");
    let x = fine(&[("後面是楷體", "後面仍然是楷體 & 其他")]);
    assert!(x.contains(r#"楷體"/></w:rPr><w:t xml:space="preserve">後面仍然是楷體 &amp; 其他，A &amp; B &lt;tag&gt;。"#), "{x}");
    // 接在兩小段中間，跟左邊
    let x = fine(&[("quick *brown*", "very quick *red brown*"), ("lazy dog", "sleeping dog")]);
    assert!(x.contains(">The very quick </w:t>") && x.contains(">red brown</w:t>") && x.contains("the sleeping dog."), "{x}");
}

#[test]
fn headings_links_notes_and_comments() {
    // 標題改了，目錄與同字的段落不動；別處指向它的連結也還在
    let x = fine(&[("# 研究背景", "# 研究的背景")]);
    assert_eq!(x.matches("研究的背景").count(), 1);
    assert!(x.contains("<w:b/></w:rPr><w:t xml:space=\"preserve\">研究的背景"));
    let x = fine(&[("## 方法 Methods", "## 研究方法 Method"), ("外部網站", "官方網站"), ("以及", "還有")]);
    assert!(x.contains(r#"<w:u/></w:rPr><w:t xml:space="preserve">官方網站</w:t></w:r></w:hyperlink>"#));
    fine(&[("這句被註解過", "這句話曾被註解"), ("也有註腳", "還有註腳")]);
    fine(&[("下一行", "第二行")]);
    fine(&[("頁的表", "頁的圖")]);
}

#[test]
fn repeated_paragraphs_are_told_apart_by_place() {
    let m = md(&rich());
    let twice = "重複的一段話，一字不差。";
    for which in 0..2 {
        let at = m.match_indices(twice).nth(which).unwrap().0;
        let new = format!("{}重複的一段話，改了幾個字。{}", &m[..at], &m[at + twice.len()..]);
        let out = write(&rich(), &new).unwrap();
        assert_eq!(tagless(&md(&out)), tagless(&new));
        let x = xml(&out);
        assert_eq!(x.find("改了幾個字").unwrap() < x.find("一字不差").unwrap(), which == 0);
    }
    // 整段重寫、位置沒變，也是這一段
    fine(&[("The quick *brown* fox jumps over the lazy dog.", "完全不同的一句話。")]);
}

#[test]
fn what_cannot_be_done_is_named() {
    let same = "重複的一段話，一字不差。\n\n";
    assert_eq!(refused(&[("## 方法", "新的一段。\n\n## 方法")]), [(Why::Added, line("## 方法"))]);
    assert_eq!(refused(&[(same, "")]).iter().map(|x| x.0).collect::<Vec<_>>(), [Why::Removed]);
    assert_eq!(refused(&[("第二項", "第二個")]), [(Why::List, line("1. 第一項"))]);
    assert_eq!(refused(&[("蘋果", "香蕉")]), [(Why::Table, line("| 項目"))]);
    assert_eq!(refused(&[("註腳內容", "註腳")]), [(Why::Footnote, line("註腳內容"))]);
    assert_eq!(refused(&[("## 方法", "### 方法")]), [(Why::Kind, line("## 方法"))]);
    assert_eq!(refused(&[("**紅色粗體**", "紅色粗體")]), [(Why::Format, line("紅色"))]);
    assert_eq!(refused(&[("fox", "**fox**")]), [(Why::Format, line("fox"))]);
    assert_eq!(refused(&[("lazy", "**《懶》**的")]), [(Why::Format, line("fox"))]);
    assert_eq!(refused(&[("https://e.com/a", "https://e.com/b")]), [(Why::Format, line("外部網站"))]);
    assert_eq!(refused(&[("第 12 頁", "第 13 頁")]), [(Why::Field, line("第 12"))]);
    assert_eq!(refused(&[("上一行\\\n", "上一行")]), [(Why::Break, line("上一行"))]);
    assert_eq!(refused(&[("文字方塊裡的字", "方塊裡的字")]), [(Why::Drawing, line("文字方塊"))]);
    assert_eq!(refused(&[("![圖]", "![新圖]")]), [(Why::Picture, line("![圖]"))]);
    let note = md(&rich()).split("[^").nth(1).unwrap().split(']').next().unwrap().to_string();
    assert_eq!(refused(&[(&format!("註腳[^{note}]"), "註腳")])[0], (Why::Note, line("這句被註解")));
}

#[test]
fn split_joined_and_moved() {
    let why = |v: Vec<(Why, usize)>| v.into_iter().map(|x| x.0).collect::<Vec<_>>();
    assert_eq!(why(refused(&[("fox jumps", "fox\n\njumps")])), [Why::Split, Why::Split]);
    assert_eq!(refused(&[("\n\n請看", "請看")]).len(), 2);
    let d = docx(&[p(&t("第一段講的是春天的花。")), p(&t("第二段講的是夏天的海。")), p(&t("第三段講的是秋天的山。"))].concat());
    let get = |m: &str| write(&d, m).unwrap_err().places.iter().map(|p| p.why.unwrap()).collect::<Vec<_>>();
    assert_eq!(get("第一段講的是春天的花。第二段講的是夏天的海。\n\n第三段講的是秋天的山。"), [Why::Merged, Why::Merged]);
    assert_eq!(get("第二段講的是夏天的海。\n\n第三段講的是秋天的山。\n\n第一段講的是春天的花。"), [Why::Moved, Why::Moved]);
    assert_eq!(get(""), [Why::Removed; 3]);
}

#[test]
fn the_rest_can_still_be_written_when_asked() {
    let (d, m, out) = edit(&[("lazy", "sleepy"), ("蘋果", "香蕉"), ("## 方法", "插進來的一段。\n\n## 方法")]);
    assert_eq!(out.unwrap_err().places.len(), 2);
    let got = write_partial(&d, &m).unwrap();
    assert_eq!(got.left.iter().map(|p| p.why.unwrap()).collect::<Vec<_>>(), [Why::Added, Why::Table]);
    untouched(&d, &got.bytes);
    assert_eq!(tagless(&md(&got.bytes)), tagless(&md(&d)).replace("lazy", "sleepy"));
    // 拆開的一段不會只放回前半
    let (d, m, _) = edit(&[("fox jumps", "fox\n\njumps")]);
    assert_eq!(write_partial(&d, &m).unwrap().bytes, d);
}

#[test]
fn locked_files_are_left_alone() {
    let body = p(&t("這一段會被改。"));
    let check = |d: Vec<u8>, why: Why| {
        assert_eq!(write(&d, "這一段會被改。").unwrap(), d, "沒改就是原檔");
        let e = write(&d, "這一段已經改了。").unwrap_err();
        assert_eq!((e.reason, e.places[0].why), (why.tell(), Some(why)));
        assert!(write_partial(&d, "這一段已經改了。").is_err());
        assert_eq!(plan(&d, "這一段會被改。").unwrap().locked, Some(why.tell()));
    };
    let ins = format!("<w:p>{}<w:ins>{}</w:ins></w:p>", t("這一段"), t("會被改。"));
    check(docx(&ins), Why::Tracked);
    check(pack(&all(&body, "<w:trackRevisions/>")), Why::Tracked);
    check(pack(&all(&body, r#"<w:documentProtection w:enforcement="1"/>"#)), Why::Protected);
    let plus = |name: &str| pack(&[all(&body, ""), vec![(name.into(), b"x".to_vec())]].concat());
    check(plus("_xmlsignatures/sig1.xml"), Why::Signed);
    check(plus("word/vbaProject.bin"), Why::Macros);
    assert!(write(&[0xD0, 0xCF, 0x11, 0xE0, 0], "x").unwrap_err().reason.contains("密碼"));
    assert!(plan(b"not a zip", "x").is_err());
}

#[test]
fn too_many_parts_are_refused() {
    let many = (0..5000).map(|i| (format!("x/{i}"), vec![])).collect();
    assert!(plan(&pack(&[all("", ""), many].concat()), "").is_err());
}

#[test]
fn spaces_at_the_edge_are_kept() {
    let d = docx(&p("<w:r><w:t>Hello</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>World</w:t></w:r>"));
    assert_eq!(md(&d), "Hello**World**");
    let out = write(&d, "Hello big **World**").unwrap();
    assert!(xml(&out).contains(r#"<w:t xml:space="preserve">Hello big </w:t>"#), "{}", xml(&out));
}

#[test]
fn a_word_cut_in_two_keeps_both_halves() {
    let d = docx(&p(&format!("{}{}", t("That is un"), r(r#"<w:color w:val="FF0000"/>"#, "believable."))));
    let out = xml(&write(&d, "That is unbelievably good.").unwrap());
    assert!(out.contains(">That is un</w:t>") && out.contains(">believably good.</w:t>"), "{out}");
}

/// 整份尋找取代：沒有一段完全相同，仍要一段對一段
#[test]
fn a_long_document_changed_throughout() {
    let body = |i: usize| p(&format!("{}{}", t(&format!("第{i}段講一件很長的事，")), r("<w:b/>", &format!("重點{i}"))));
    let d = docx(&(0..1500).map(body).collect::<String>());
    let new = md(&d).replace("很長", "極短");
    let out = write(&d, &new).unwrap();
    untouched(&d, &out);
    assert_eq!(md(&out), new);
    let e = write(&d, &new.replacen("第700段", "插進來的一段話。\n\n第700段", 1)).unwrap_err();
    assert_eq!(e.places.iter().map(|p| (p.why.unwrap(), p.start)).collect::<Vec<_>>(), [(Why::Added, 1401)]);
}

#[test]
fn originals_live_beside_the_text() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let (a, b) = (docx(&p(&t("甲"))), docx(&p(&t("乙"))));
    assert_eq!(keep(root, "/x/報告.DOCX", &a).unwrap(), "_word/報告.docx");
    assert_eq!(keep(root, "報告.docx", &a).unwrap(), "_word/報告.docx");
    let second = keep(root, "報告.docx", &b).unwrap();
    assert!(second.starts_with("_word/報告-") && second != "_word/報告.docx");
    assert_eq!(keep(root, "../..", &b).unwrap(), "_word/Word.docx");
    assert_eq!(kept(root).len(), 3);
    assert_eq!(std::fs::read(root.join("_word/報告.docx")).unwrap(), a);
    assert!(audit::audit(root).unwrap().is_empty(), "不是沒用到的圖片");
    assert!(merge::scan(root).unwrap().is_empty(), "不會又被當成待匯入的檔案");
    assert!(kept(&root.join("沒有")).is_empty());
}

// ── 隨機改 ───────────────────────────────────────────────

/// 可以隨意改的字的位置：不碰連結網址、註腳編號、圖片與標記
fn letters(md: &str) -> Vec<usize> {
    let mut out = vec![];
    let mut skip: Option<char> = None;
    for (i, c) in md.char_indices() {
        match skip {
            Some(end) => {
                if c == end {
                    skip = None;
                }
            }
            None if md[i..].starts_with("](") => skip = Some(')'),
            None if md[i..].starts_with("[^") => skip = Some(']'),
            None if c.is_alphanumeric() => out.push(i),
            None => {}
        }
    }
    out
}

const WORDS: &[&str] = &["新", "改寫", "春天的海", "word", "甲乙丙", "Q3", "一二三四五六七", "x"];

#[test]
fn random_word_edits_come_back_exactly() {
    let d = rich();
    let base = md(&d);
    let mut rng = fastrand::Rng::with_seed(7);
    let open = ["# 研究", "這一段有", "重複的", "## 方法", "請看", "這句被", "The quick", "上一行", "研究背景"];
    for round in 0..400 {
        let mut blocks: Vec<String> = base.split("\n\n").map(String::from).collect();
        for b in blocks.iter_mut().filter(|b| open.iter().any(|o| b.starts_with(o))) {
            if rng.bool() {
                continue;
            }
            for _ in 0..rng.usize(1..4) {
                let at = letters(b);
                let i = at[rng.usize(..at.len())];
                let c = b[i..].chars().next().unwrap();
                let word = WORDS[rng.usize(..WORDS.len())];
                match rng.u8(..3) {
                    0 => b.replace_range(i..i + c.len_utf8(), word),
                    1 => b.insert_str(i, word),
                    // 旁邊還有字才刪，免得留下空的標記
                    _ if at.contains(&(i + c.len_utf8())) => b.replace_range(i..i + c.len_utf8(), ""),
                    _ => {}
                }
            }
        }
        let new = blocks.join("\n\n");
        let out = write(&d, &new).unwrap_or_else(|e| panic!("第 {round} 次\n{new}\n{e:#?}"));
        untouched(&d, &out);
        assert_eq!(tagless(&md(&out)), tagless(&new), "第 {round} 次");
    }
}

/// 亂改：不是老實拒絕，就是讀回來一字不差；放得回去的部分也絕不弄壞別的
#[test]
fn wild_edits_are_refused_or_right() {
    let d = rich();
    let base = md(&d);
    let plain = |s: &str| can_input_core::blocks::analyze(&tagless(s).replace("&amp;", "&")).blocks.iter().flat_map(|b| b.source.chars().collect::<Vec<_>>()).filter(|c| c.is_alphanumeric()).collect::<String>();
    let mut rng = fastrand::Rng::with_seed(11);
    let bits = ["**", "*", "~~", "`", "\n\n", "\n", " ", "# ", "- ", "\\", "[", "](", "<b>", "&amp;", "，", "。", "|", "![", "\u{b}", "字"];
    let (mut wrote, mut no) = (0, 0);
    for round in 0..400 {
        let mut c: Vec<char> = base.chars().collect();
        for _ in 0..rng.usize(1..4) {
            let i = rng.usize(..c.len());
            let n = rng.usize(..12).min(c.len() - i);
            match rng.u8(..3) {
                0 => drop(c.drain(i..i + n)),
                1 => drop(c.splice(i..i, bits[rng.usize(..bits.len())].chars())),
                _ => drop(c.splice(i..i + n, WORDS[rng.usize(..WORDS.len())].chars())),
            }
        }
        let new: String = c.into_iter().collect();
        match write(&d, &new) {
            Ok(out) => {
                wrote += 1;
                untouched(&d, &out);
                assert_eq!(plain(&md(&out)), plain(&new), "第 {round} 次\n{new}");
            }
            Err(e) => {
                no += 1;
                assert!(!e.places.is_empty() && e.places.iter().all(|p| p.reason.is_some() && p.start > 0));
            }
        }
        untouched(&d, &write_partial(&d, &new).unwrap().bytes);
    }
    assert!(wrote > 40 && no > 40, "{wrote} {no}");
}
