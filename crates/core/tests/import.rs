use can_content_core::audit::{audit, discard, Use};
use can_content_core::blocks::analyze;
use can_content_core::merge::{scan, Draft, PdfItem, Target};
use can_content_core::project::Project;
use can_content_core::{docx, word};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::Path;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfake-image-bytes";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const LONG: &str = "系統先讀取正文並切成頂層區塊，為每個區塊計算標準化的哈希，接著與投影清單裡記錄的哈希比對，讓講者決定是否採用新的原文。";

fn pack(parts: &[(&str, String)]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
    for (name, body) in parts {
        z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(body.as_bytes()).unwrap();
    }
    z.start_file("word/media/a.png", zip::write::SimpleFileOptions::default()).unwrap();
    z.write_all(PNG).unwrap();
    z.start_file("ppt/media/a.png", zip::write::SimpleFileOptions::default()).unwrap();
    z.write_all(PNG).unwrap();
    z.start_file("word/media/b.emf", zip::write::SimpleFileOptions::default()).unwrap();
    z.write_all(b"\x01\0\0\0emf").unwrap();
    z.finish().unwrap().into_inner()
}

fn rels(items: &[(&str, &str, &str)]) -> String {
    let body: String = items
        .iter()
        .map(|(id, kind, target)| {
            let ext = if target.contains("://") { r#" TargetMode="External""# } else { "" };
            format!(r#"<Relationship Id="{id}" Type="{R}/{kind}" Target="{target}"{ext}/>"#)
        })
        .collect();
    format!(r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{body}</Relationships>"#)
}

fn word(body: &str) -> Vec<u8> {
    let ns = format!(r#"xmlns:w="w" xmlns:r="{R}" xmlns:a="a" xmlns:wp="wp" xmlns:m="m" xmlns:mc="mc" xmlns:v="v""#);
    pack(&[
        ("word/document.xml", format!("<w:document {ns}><w:body>{body}</w:body></w:document>")),
        ("word/_rels/document.xml.rels", rels(&[("r1", "image", "media/a.png"), ("r2", "hyperlink", "https://e.com/a (b)"), ("r3", "image", "media/b.emf")])),
        ("word/styles.xml", format!(r#"<w:styles {ns}>
            <w:style w:styleId="1"><w:name w:val="heading 1"/></w:style>
            <w:style w:styleId="My"><w:name w:val="Mine"/><w:basedOn w:val="1"/></w:style>
            <w:style w:styleId="T1"><w:name w:val="toc 1"/></w:style>
            <w:style w:styleId="C"><w:name w:val="Source Code"/></w:style>
            <w:style w:styleId="Q"><w:name w:val="Quote"/></w:style></w:styles>"#)),
        ("word/numbering.xml", format!(r#"<w:numbering {ns}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num></w:numbering>"#)),
        ("word/footnotes.xml", format!(r#"<w:footnotes {ns}><w:footnote w:id="2"><w:p><w:r><w:t>註腳內容</w:t></w:r></w:p></w:footnote></w:footnotes>"#)),
    ])
}
fn p(style: &str, runs: &str) -> String {
    format!(r#"<w:p><w:pPr><w:pStyle w:val="{style}"/></w:pPr>{runs}</w:p>"#)
}
fn t(s: &str) -> String {
    format!("<w:r><w:t>{s}</w:t></w:r>")
}
fn li(level: usize, s: &str) -> String {
    format!(r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="{level}"/><w:numId w:val="5"/></w:numPr></w:pPr>{}</w:p>"#, t(s))
}

fn parse(d: &Path, bytes: Vec<u8>) -> (String, Vec<String>, usize) {
    let mut draft = Draft::new(d);
    let (md, w) = word::read(&bytes, &mut draft.media).unwrap();
    (md, w, draft.media.files.len())
}

#[test]
fn docx_structure() {
    let dir = tempfile::tempdir().unwrap();
    let body = [
        p("T1", &t("目錄不要 1")),
        p("My", &format!(r#"<w:bookmarkStart w:name="bm"/>{}"#, "<w:r><w:rPr><w:b/></w:rPr><w:t>核心 管線</w:t></w:r>")),
        // 被切碎的粗體、刪除的修訂、緊貼中文的標點
        r#"<w:p><w:r><w:t>前</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>粗</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>體。</w:t></w:r><w:del><w:r><w:delText>刪</w:delText><w:t>刪</w:t></w:r></w:del><w:ins><w:r><w:t>後 a*b &lt;div&gt; snake_case</w:t></w:r></w:ins><w:r><w:rPr><w:b w:val="0"/></w:rPr><w:t>常</w:t></w:r></w:p>"#.into(),
        format!(r#"<w:p><w:hyperlink r:id="r2">{}</w:hyperlink>{}<w:hyperlink w:anchor="bm">{}</w:hyperlink></w:p>"#, t("外"), t("與"), t("內")),
        r#"<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK "https://f.com" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>欄位</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t>尾</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>"#.into(),
        li(0, "一"), li(1, "子"), "<w:p/>".into(), li(0, "二"),
        p("C", &t("fn a() {")), p("C", &t("  b")),
        p("Q", &t("引用")),
        p("", &t("# 不是標題")), p("", &t("1. 不是列表")),
        r#"<w:tbl><w:tr><w:tc><w:p><w:r><w:t>a|b</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>c</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>跨</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"#.into(),
        format!("<w:tbl><w:tr><w:tc>{}</w:tc></w:tr></w:tbl>", p("", &t("方框"))),
        r#"<w:p><w:r><mc:AlternateContent><mc:Choice><w:drawing><wp:docPr descr="圖[1]"/><a:blip r:embed="r1"/><w:txbxContent><w:p><w:r><w:t>框內</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t>框內</w:t></w:r></w:p></w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>"#.into(),
        r#"<w:p><w:r><w:drawing><a:blip r:embed="r3"/></w:drawing></w:r></w:p>"#.into(),
    ]
    .concat();
    let (md, warnings, images) = parse(dir.path(), word(&body));
    let tag = md.split("[^").nth(1).unwrap().split(']').next().unwrap().to_string();
    let img = md.split("](_assets/").nth(1).unwrap().split(')').next().unwrap().to_string();
    let want = [
        "# 核心 管線",
        r"前**粗體**。後 a\*b \<div> snake_case常",
        "[外](https://e.com/a%20%28b%29)與[內](#核心-管線)",
        &format!("[欄位](https://f.com)尾[^{tag}]"),
        "1. 一\n   - 子\n2. 二",
        "```\nfn a() {\n  b\n```",
        "> 引用",
        r"\# 不是標題",
        r"1\. 不是列表",
        "| a\\|b | c |\n| --- | --- |\n| 跨 |  |",
        "方框",
        &format!("![圖1](_assets/{img})"),
        "框內",
        &format!("[^{tag}]: 註腳內容"),
    ]
    .join("\n\n");
    assert_eq!(md, want);
    assert_eq!(images, 1);
    assert_eq!(warnings.len(), 2, "{warnings:?}");
    assert!(!dir.path().join("_assets").exists(), "解析階段不寫入任何檔案");
}

/// 自己匯出的 Word 再匯入，語義應該不變
#[test]
fn docx_roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    let md = "# 標題\n\n有**粗體**、*斜體*與[連結](https://e.com)，見[下節](#下節)。\n\n1. 一\n   - 子項\n2. 二\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n```\nlet x = 1;\n\n  y\n```\n\n> 引用\n\n## 下節\n\n結尾 2 * 3 * 4 與 [1]。\n";
    let (back, w, _) = parse(dir.path(), docx::build(md, &HashMap::new(), &Default::default()).unwrap());
    assert_eq!(back + "\n", md.replace("2 * 3 * 4", r"2 \* 3 \* 4"));
    assert!(w.is_empty(), "{w:?}");
}

fn deck() -> Vec<u8> {
    let ns = format!(r#"xmlns:p="p" xmlns:a="a" xmlns:r="{R}""#);
    let sp = |ph: &str, y: i64, paras: &str| {
        let off = if y < 0 { String::new() } else { format!(r#"<p:spPr><a:xfrm><a:off x="0" y="{y}"/></a:xfrm></p:spPr>"#) };
        format!(r#"<p:sp><p:nvSpPr><p:nvPr>{ph}</p:nvPr></p:nvSpPr>{off}<p:txBody>{paras}</p:txBody></p:sp>"#)
    };
    let para = |s: &str| format!("<a:p><a:r><a:t>{s}</a:t></a:r></a:p>");
    let slide = |body: String| format!("<p:sld {ns}><p:cSld><p:spTree>{body}</p:spTree></p:cSld></p:sld>");
    let title = |s: &str| sp(r#"<p:ph type="title"/>"#, -1, &para(s));
    let pic = r#"<p:pic><p:nvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="r1"/></p:blipFill></p:pic>"#;
    pack(&[
        ("ppt/presentation.xml", format!(r#"<p:presentation {ns}><p:sldIdLst><p:sldId id="256" r:id="r9"/><p:sldId id="257" r:id="r1"/><p:sldId id="258" r:id="r2"/></p:sldIdLst></p:presentation>"#)),
        // 檔名順序與放映順序相反
        ("ppt/_rels/presentation.xml.rels", rels(&[("r9", "slide", "slides/slide3.xml"), ("r1", "slide", "slides/slide1.xml"), ("r2", "slide", "slides/slide2.xml")])),
        ("ppt/slides/slide3.xml", slide(sp(r#"<p:ph type="ctrTitle"/>"#, -1, &para("封面")) + &sp(r#"<p:ph type="subTitle" idx="1"/>"#, -1, &para("副標")) + &sp(r#"<p:ph type="sldNum"/>"#, -1, &para("1")))),
        ("ppt/slides/slide1.xml", slide(title("管線") + &sp(r#"<p:ph idx="1"/>"#, -1, &(para("切成頂層區塊，為每個區塊計算標準化的哈希") + r#"<a:p><a:pPr lvl="1"/><a:r><a:rPr b="1"/><a:t>子項</a:t></a:r></a:p>"#)) + pic)),
        ("ppt/slides/_rels/slide1.xml.rels", rels(&[("r1", "image", "../media/a.png"), ("r2", "notesSlide", "../notesSlides/n1.xml")])),
        ("ppt/notesSlides/n1.xml", format!("<p:notes {ns}>{}</p:notes>", sp(r#"<p:ph type="body" idx="1"/>"#, -1, &(para("備註一") + &para("備註二"))))),
        // 沒有版位的簡報：由上到下排，最上方單行當標題
        ("ppt/slides/slide2.xml", slide(sp("", 3_000_000, &(para("第二段") + &para("第三段"))) + &sp("", 100_000, &para("自製標題")))),
    ])
}

fn write(d: &Path, name: &str, bytes: impl AsRef<[u8]>) {
    fs::write(d.join(name), bytes).unwrap();
}
/// 依序由新到舊
fn age(d: &Path, names: &[&str]) {
    for (i, name) in names.iter().enumerate() {
        let time = std::time::SystemTime::now() - std::time::Duration::from_secs(60 * i as u64);
        fs::File::options().write(true).open(d.join(name)).unwrap().set_modified(time).unwrap();
    }
}
fn load(d: &Path) -> Draft {
    let mut draft = Draft::new(d);
    for f in scan(d).unwrap() {
        match f.extension().unwrap().to_str().unwrap() {
            "pdf" => draft.pdf(
                &f,
                vec![
                    PdfItem::Heading { level: 1, text: "參考".into() },
                    PdfItem::Paragraph { text: LONG.into() },
                    PdfItem::Paragraph { text: "只出現在 PDF 的一段文字，內容完全不同，所以一定要保留下來。".into() },
                    PdfItem::Image { bytes: PNG.into() },
                ],
                vec![],
                None,
            ),
            _ => draft.office(&f),
        }
    }
    draft
}

/// 檔名說什麼都不算數，最近改過的排最前
#[test]
fn newest_file_leads_whatever_its_name() {
    let dir = tempfile::tempdir().unwrap();
    let names = ["æ–‡æ¡£.docx", "a_final.docx", "0.docx"];
    names.iter().for_each(|n| write(dir.path(), n, b""));
    age(dir.path(), &names);
    let found: Vec<_> = scan(dir.path()).unwrap().iter().map(|p| p.file_name().unwrap().to_str().unwrap().to_owned()).collect();
    assert_eq!(found, names);
}

/// 白皮書 Module 2 的驗收情境
#[test]
fn messy_folder_becomes_clean_project() {
    let dir = tempfile::tempdir().unwrap();
    let d = &fs::canonicalize(dir.path()).unwrap();
    let near = LONG.replace("讓講者決定是否採用新的原文", "由講者決定要不要採用");
    write(d, "paper.docx", word(&[p("1", &t("論文")), p("", &t(LONG)), r#"<w:p><w:r><w:drawing><a:blip r:embed="r1"/></w:drawing></w:r></w:p>"#.into()].concat()));
    write(d, "paper2.docx", word(&[p("1", &t("論文")), p("", &t(LONG)), p("1", &t("另一節")), p("", &t(&near))].concat()));
    write(d, "ref.pdf", b"%PDF");
    write(d, "talk.pptx", deck());
    write(d, "~$paper.docx", b"lock");
    write(d, "broken.docx", b"nope");
    age(d, &["broken.docx", "paper.docx", "paper2.docx", "ref.pdf", "talk.pptx"]);
    let project = Project::open(d).unwrap();
    let draft = load(d);
    let names: Vec<_> = draft.sources.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, ["broken.docx", "paper.docx", "paper2.docx", "ref.pdf", "talk.pptx"]);
    assert!(draft.sources[0].error.is_some());
    use Target::*;
    let targets = [Main, Main, Main, Main, Slides];
    let image = draft.media.files.keys().next().unwrap();
    let merged = format!("{}\n\n{}\n", draft.sources[1].text(), draft.sources[3].text());
    assert!(merged.contains(image.as_str()));
    let plan = project.plan_import(&draft, &targets, &merged).unwrap();
    assert_eq!((plan.slides, plan.linked, plan.images), (3, 1, 1));
    assert!(!d.join("main.md").exists(), "預覽不寫入");
    // 第二份論文：重複的認得出來，改寫過的對到原段
    let c = can_content_core::align::align(&merged, &draft.sources[2].text());
    let same: Vec<_> = c.right.iter().map(|r| (r.link.is_some(), r.same)).collect();
    assert_eq!((same[1], c.related), ((true, true), true), "{c:?}");

    assert!(project.apply_import(&draft, &targets, "別人剛改過", &merged).is_err(), "正文在對照期間變了就不寫入");
    project.apply_import(&draft, &targets, "", &merged).unwrap();
    let main = fs::read_to_string(d.join("main.md")).unwrap();
    assert_eq!(main, merged);
    assert_eq!(fs::read_dir(d.join("_assets")).unwrap().count(), 1, "同一張圖只存一份");

    let deck: serde_json::Value = serde_json::from_str(&fs::read_to_string(d.join("slides.json")).unwrap()).unwrap();
    let s = deck["slides"].as_array().unwrap();
    let get = |i: usize, k: &str| s[i][k].as_str().unwrap_or("").to_string();
    assert_eq!((get(0, "layout"), get(0, "title"), get(0, "body")), ("cover".into(), "封面".into(), "副標".into()));
    assert_eq!((get(1, "layout"), get(1, "mode"), get(1, "notes")), ("split".into(), "distill".into(), "備註一\n備註二".into()));
    assert_eq!(get(1, "body"), "- 切成頂層區塊，為每個區塊計算標準化的哈希\n  - **子項**");
    let linked = analyze(&main).blocks.into_iter().find(|b| b.source == LONG).unwrap();
    assert_eq!(s[1]["source"]["hash"], linked.hash);
    assert_eq!((get(2, "title"), get(2, "body")), ("自製標題".into(), "第二段\n\n第三段".into()));
    assert!(s.iter().all(|x| x["origin"] == "imported_pptx"));

    // 再匯入一次：全部認得出是重複
    let load = load(d);
    let again = project.plan_import(&load, &[Main, Main, Skip, Main, Slides], &main).unwrap();
    assert_eq!((again.slides, again.same_slides), (0, 3), "{again:?}");
    let c = can_content_core::align::align(&main, &load.sources[1].text());
    assert!(c.right.iter().all(|r| r.same), "{c:?}");
    // 原始檔案都還在，而且整批可以反悔
    assert!(d.join("paper.docx").exists() && d.join("talk.pptx").exists());
    let history = project.history().unwrap();
    assert_eq!(history[0].trigger, "import_merge");
    project.rollback(&history[1].id, false).unwrap();
    assert!(!d.join("main.md").exists() && !d.join("slides.json").exists(), "空專案匯入後也能完全反悔");
}

#[test]
fn import_can_be_undone() {
    let dir = tempfile::tempdir().unwrap();
    let d = &fs::canonicalize(dir.path()).unwrap();
    write(d, "main.md", "# 我的\r\n\r\n原有內容\r\n");
    write(d, "a.pptx", deck());
    let project = Project::open(d).unwrap();
    let old = "# 我的\r\n\r\n原有內容\r\n";
    let draft = load(d);
    assert!(draft.sources[0].text().starts_with("# 封面\n\n副標\n\n## 管線\n"));
    project.apply_import(&draft, &[Target::Main], old, &format!("{old}\r\n新內容\r\n")).unwrap();
    assert!(!d.join("slides.json").exists(), "拍平時不產生投影片");
    let before = project.history().unwrap().into_iter().find(|h| h.trigger == "before_import").unwrap();
    project.rollback(&before.id, false).unwrap();
    assert_eq!(fs::read_to_string(d.join("main.md")).unwrap(), "# 我的\r\n\r\n原有內容\r\n");
}

#[test]
fn audit_never_loses_referenced_images() {
    let dir = tempfile::tempdir().unwrap();
    let d = &fs::canonicalize(dir.path()).unwrap();
    fs::create_dir_all(d.join("_assets/sub")).unwrap();
    for f in ["main.png", "圖 一.png", "html.png", "media.svg", "body.png", "old.png", "code.png", "sub/lost.png"] {
        write(d, &format!("_assets/{f}"), PNG);
    }
    let project = Project::open(d).unwrap();
    write(d, "main.md", "![](_assets/old.png)\n");
    project.snapshot("", "manual").unwrap();
    write(d, "main.md", "![](./_assets/main.png) ![](_assets/%E5%9C%96%20%E4%B8%80.png)\n\n<img src=\"_assets/html.png\">\n\n```\n![](_assets/code.png)\n```\n");
    write(d, "slides.json", r#"{"schema_version":1,"slides":[{"media":["_assets/media.svg"],"body":"![](_assets/body.png)"}]}"#);
    let of = |u: Use| -> Vec<String> { audit(d).unwrap().into_iter().filter(|a| a.usage == u).map(|a| a.path[8..].to_string()).collect() };
    assert_eq!(of(Use::Active), ["body.png", "html.png", "main.png", "media.svg", "圖 一.png"]);
    assert_eq!(of(Use::History), ["old.png"]);
    assert_eq!(of(Use::Orphan), ["code.png", "sub/lost.png"]);
    let all: Vec<String> = audit(d).unwrap().into_iter().map(|a| a.path).collect();
    let n = discard(d, &all, |p| fs::remove_file(p).map_err(|e| e.to_string())).unwrap();
    assert_eq!((n, of(Use::Active).len()), (3, 5), "使用中的圖即使被要求刪除也保留");
    write(d, "slides.json", "{broken");
    assert!(audit(d).is_err(), "無法判斷時不給結果");
}

#[test]
fn compact_keeps_recent_versions_restorable() {
    let dir = tempfile::tempdir().unwrap();
    let d = &fs::canonicalize(dir.path()).unwrap();
    let project = Project::open(d).unwrap();
    for i in 0..30 {
        write(d, "main.md", format!("{}rev {i}\n", "same line\n".repeat(50)));
        project.snapshot(if i == 3 { "Unity" } else { "" }, "manual").unwrap();
    }
    let ids: Vec<_> = project.history().unwrap().into_iter().filter(|h| h.label == "Unity").map(|h| h.id).collect();
    let ids: Vec<_> = project.history().unwrap().into_iter().take(20).map(|h| h.id).chain(ids).collect();
    assert_eq!(project.compact_history(20).unwrap(), 9, "取過名字的不移除");
    assert_eq!(project.compact_history(20).unwrap(), 0);
    let items = project.history().unwrap();
    assert!(items.iter().all(|h| h.restorable));
    assert_eq!(items.iter().map(|h| h.id.clone()).collect::<Vec<_>>(), ids);
    project.rollback(&ids[19], false).unwrap();
    assert!(fs::read_to_string(d.join("main.md")).unwrap().ends_with("rev 10\n"));
    project.rollback(&ids[20], false).unwrap();
    assert!(fs::read_to_string(d.join("main.md")).unwrap().ends_with("rev 3\n"));
}

#[test]
fn documents_without_styles() {
    let dir = tempfile::tempdir().unwrap();
    let b = |size: u32, s: &str| format!(r#"<w:p><w:r><w:rPr><w:b/><w:sz w:val="{size}"/></w:rPr><w:t>{s}</w:t></w:r></w:p>"#);
    let body = [b(48, "總標"), t2("內文"), b(32, "一、小節"), b(24, "這是整句加粗的重點。"), t2("•\u{a0}甲"), t2("◦ 子"), t2("☐ 待辦"), b(32, "二、小節"), b(48, "附錄")].concat();
    let (md, _, _) = parse(dir.path(), word(&body));
    assert_eq!(md, "# 總標\n\n內文\n\n## 一、小節\n\n**這是整句加粗的重點。**\n\n- 甲\n  - 子\n- [ ] 待辦\n\n## 二、小節\n\n# 附錄");
}
fn t2(s: &str) -> String {
    p("", &t(s))
}

#[test]
fn noise_measures_what_is_left_behind() {
    let d = tempfile::tempdir().unwrap();
    let run = |s: &str| format!(r#"<w:r><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="標楷體"/><w:color w:val="ff0000"/><w:sz w:val="28"/><w:lang w:eastAsia="zh-TW"/></w:rPr><w:t>{s}</w:t></w:r>"#);
    let body = format!("{}{}", p("", &run("甲 &amp; 乙")), p("", &run(LONG)));
    write(d.path(), "a.docx", word(&body));
    let mut draft = Draft::new(d.path());
    draft.office(&d.path().join("a.docx"));
    let n = &draft.sources[0].noise;
    assert_eq!(n.fonts, ["Arial", "標楷體"]);
    assert_eq!((n.sizes, n.colors.as_slice(), n.images), (1, &["FF0000".to_string()][..], 0));
    assert!(n.kept as usize == draft.sources[0].md.len() && n.total > n.kept);
    let text: String = n.sample.iter().filter(|s| s.1).map(|s| s.0.as_str()).collect();
    assert_eq!(text, format!("甲 & 乙\n{LONG}\n"));
    assert!(n.sample.iter().filter(|s| !s.1).all(|s| s.0.starts_with('<') && s.0.chars().count() <= 190));
}
