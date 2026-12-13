use serde_json::Value;
use std::{fs, path::Path, process::Command};
use tempfile::tempdir;

fn run(root: &Path, src: &str, dst: &str, success: bool) -> Value {
    let r = Command::new(env!("CARGO_BIN_EXE_canword"))
        .current_dir(root)
        .args(["content", "slides", src, "--out", dst])
        .output()
        .unwrap();
    assert_eq!(
        r.status.success(),
        success,
        "{}",
        String::from_utf8_lossy(&r.stdout)
    );
    let result: Value = serde_json::from_slice(&r.stdout).unwrap();
    assert_eq!(result["ok"], success);
    result["data"].clone()
}
fn fixture(root: &Path) {
    fs::create_dir(root.join("assets")).unwrap();
    fs::write(
        root.join("assets/image1.png"),
        include_bytes!("../../../docs/spec-v0.3/reference-v0.1/example/assets/work.png"),
    )
    .unwrap();
    fs::write(
        root.join("demo.md"),
        "# 交換 & mapping\n\n## 第二頁\n\n- 照明 <通行>\n\n![圖示](assets/image1.png)\n",
    )
    .unwrap();
    assert_eq!(run(root, "demo.md", "first.pptx", true)["slides"], 2);
    assert_eq!(run(root, "first.pptx", "project", true)["images"], 1);
}
#[test]
fn markdown_and_assets_survive_both_directions() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    let md = fs::read_to_string(root.join("demo.md")).unwrap();
    let doc = root.join("project/document.md");
    assert_eq!(md, fs::read_to_string(&doc).unwrap());
    assert_eq!(
        fs::read(root.join("assets/image1.png")).unwrap(),
        fs::read(root.join("project/assets/image1.png")).unwrap()
    );
    assert_eq!(
        run(root, "project", "same.pptx", true)["operation"],
        "original"
    );
    assert_eq!(
        fs::read(root.join("first.pptx")).unwrap(),
        fs::read(root.join("same.pptx")).unwrap()
    );
    let edited = md
        .replace("照明 <通行>", "通行 & 照明 🏔")
        .replace("第二頁", "邊界");
    fs::write(&doc, &edited).unwrap();
    assert_eq!(
        run(root, "project/document.md", "updated.pptx", true)["operation"],
        "patch"
    );
    run(root, "updated.pptx", "readback", true);
    assert_eq!(
        edited,
        fs::read_to_string(root.join("readback/document.md")).unwrap()
    );
}
#[test]
fn a_moved_picture_is_written_back_and_read_again() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    let doc = root.join("project/document.md");
    let md = fs::read_to_string(&doc).unwrap();
    let image = "![圖示](assets/image1.png)";
    // Moving a picture in an existing deck edits only its frame.
    let moved = md.replace(image, "![圖示](assets/image1.png \"can:600,40,300,200\")");
    fs::write(&doc, &moved).unwrap();
    assert_eq!(
        run(root, "project/document.md", "moved.pptx", true)["operation"],
        "patch"
    );
    run(root, "moved.pptx", "again", true);
    let again = root.join("again/document.md");
    assert_eq!(moved, fs::read_to_string(&again).unwrap());
    let twice = moved.replace("600,40,300,200", "30,300,150,100");
    fs::write(&again, &twice).unwrap();
    assert_eq!(
        run(root, "again/document.md", "twice.pptx", true)["operation"],
        "patch"
    );
    run(root, "twice.pptx", "third", true);
    assert_eq!(
        twice,
        fs::read_to_string(root.join("third/document.md")).unwrap()
    );
    // A new deck keeps the placed rectangle exactly.
    fs::write(root.join("placed.md"), &twice).unwrap();
    run(root, "placed.md", "placed.pptx", true);
    run(root, "placed.pptx", "fourth", true);
    assert_eq!(
        twice,
        fs::read_to_string(root.join("fourth/document.md")).unwrap()
    );
    // Resetting to automatic layout needs a rebuilt deck, never a silent loss.
    fs::write(&again, &md).unwrap();
    run(root, "again/document.md", "reset.pptx", false);
}
#[test]
fn a_moved_text_box_keeps_its_place_through_edits() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    let doc = root.join("project/document.md");
    let md = fs::read_to_string(&doc).unwrap();
    // Move one box and rewrite its text in the same save; the other boxes stay as they were.
    let moved = md.replace("- 照明 <通行>", "- 夜間 <照明> <!-- can:520,380,360,60 -->");
    fs::write(&doc, &moved).unwrap();
    assert_eq!(
        run(root, "project/document.md", "moved.pptx", true)["operation"],
        "patch"
    );
    run(root, "moved.pptx", "again", true);
    assert_eq!(
        moved,
        fs::read_to_string(root.join("again/document.md")).unwrap()
    );
    // A new deck from the same Markdown keeps the place; the box fits its text (one line).
    fs::write(root.join("again/new.md"), &moved).unwrap();
    run(root, "again/new.md", "new.pptx", true);
    run(root, "new.pptx", "third", true);
    assert_eq!(
        moved.replace("360,60 -->", "360,38 -->"),
        fs::read_to_string(root.join("third/document.md")).unwrap()
    );
    // DOCX does not show the position comment.
    let r = Command::new(env!("CARGO_BIN_EXE_canword"))
        .current_dir(root.join("again"))
        .args(["new", "new.md", "--out", "out.docx"])
        .output()
        .unwrap();
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stdout));
}
#[test]
fn formatting_numbers_and_sizes_survive_both_directions() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    let md = "# 標題\n\n正文 **粗體** 與 *斜體* 和 ***兩者***\n\n3. 第三項\n\n4. 第四項\n\n<!-- can:style h1=48 h2=30 body=24 -->\n";
    fs::write(root.join("f.md"), md).unwrap();
    run(root, "f.md", "f.pptx", true);
    run(root, "f.pptx", "back", true);
    assert_eq!(
        md,
        fs::read_to_string(root.join("back/document.md")).unwrap()
    );
    // Formatted text is rewritten in place as new runs; the original layout stays.
    let doc = root.join("back/document.md");
    fs::write(&doc, md.replace("第三項", "改過")).unwrap();
    assert_eq!(
        run(root, "back/document.md", "g.pptx", true)["operation"],
        "patch"
    );
    let edits = [
        md.replace("**粗體**", "**改**變"),
        md.replace("正文 **粗體** 與 *斜體* 和 ***兩者***", "全部 *重寫*"),
        md.replace("3. 第三項", "3. 加 **粗**"),
        md.replace("# 標題", "# 標題 *斜*"),
    ];
    for (i, edited) in edits.iter().enumerate() {
        fs::write(&doc, edited).unwrap();
        let out = format!("h{i}.pptx");
        assert_eq!(
            run(root, "back/document.md", &out, true)["operation"],
            "patch",
            "{edited}"
        );
        run(root, &out, &format!("r{i}"), true);
        assert_eq!(
            edited,
            &fs::read_to_string(root.join(format!("r{i}/document.md"))).unwrap()
        );
    }
}
#[test]
fn several_pictures_share_a_slide() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    fs::copy(
        root.join("assets/image1.png"),
        root.join("assets/image2.png"),
    )
    .unwrap();
    let md = "# 兩張\n\n![a](assets/image1.png \"can:60,150,300,200\")\n\n![b](assets/image2.png \"can:500,150,300,200\")\n\n<!-- can:page -->\n\n第二頁\n";
    fs::write(root.join("two.md"), md).unwrap();
    assert_eq!(run(root, "two.md", "two.pptx", true)["slides"], 2);
    run(root, "two.pptx", "two", true);
    let back = fs::read_to_string(root.join("two/document.md")).unwrap();
    // Both pictures come back on slide one with their rectangles; the hidden break reads back.
    assert!(
        back.starts_with(
            "# 兩張\n\n![a](assets/image1.png \"can:60,150,300,200\")\n\n![b](assets/image"
        ),
        "{back}"
    );
    assert!(
        back.contains("\"can:500,150,300,200\")\n\n<!-- can:page -->\n\n第二頁"),
        "{back}"
    );
}
#[test]
fn never_overwrite_or_lose_an_unmapped_edit() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    let source = fs::read(root.join("first.pptx")).unwrap();
    run(root, "demo.md", "first.pptx", false);
    run(root, "first.pptx", "project", false);
    assert_eq!(fs::read(root.join("first.pptx")).unwrap(), source);
    let doc = root.join("project/document.md");
    let md = fs::read_to_string(&doc).unwrap();
    for bad in [
        format!("{md}extra"),
        md.replace("## ", "# "),
        md.replace("![圖示]", "![changed]"),
        md.replace("\n\n", "\nadded\n"),
    ] {
        fs::write(&doc, bad).unwrap();
        run(root, "project", "no.pptx", false);
        assert!(!root.join("no.pptx").exists());
    }
    fs::write(doc, md).unwrap();
    fs::write(root.join("project/assets/image1.png"), b"bad").unwrap();
    run(root, "project", "no.pptx", false);
    fs::write(root.join("project/slides.json"), b"{}").unwrap();
    run(root, "project", "no.pptx", false);
}
#[test]
fn invalid_sources_and_unsafe_assets_are_rejected() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    for md in [
        "![](assets/../private.png)",
        "![](https://example.org/a.jpg)",
        "![](assets/missing.png)",
        "> - 引文",
        "~~~\n## fake\n~~~",
        "---\nkey: value\n---",
    ] {
        fs::write(root.join("a.md"), md).unwrap();
        run(root, "a.md", "new.pptx", false);
        assert!(!root.join("new.pptx").exists());
    }
    fs::write(root.join("bad.pptx"), "not a zip").unwrap();
    run(root, "bad.pptx", "no", false);
    assert!(!root.join("no").exists());
}
/// One document, one meaning: everything CAN WORD exports to Word also goes to slides and comes
/// back as Markdown that Word reads the same way.
#[test]
fn word_documents_round_trip_through_slides() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    let md = "# 論文\n\n### 小節\n\n文 ~~刪~~ <u>底</u> x<sup>2</sup> H<sub>2</sub>O [連結](https://example.org/a?b=1&c=2) <span style=\"color:#A24930\">紅</span> **粗** *斜*\n\n- 甲\n- 乙\n\n3. 丙\n4. 丁\n\n::pagebreak\n\n| 欄 | **粗** |\n| --- | --- |\n| 1 | [二](https://example.org) |\n\n<!-- can:id=p-1 -->\n第二段\n\n![圖示](assets/image1.png)\n";
    fs::write(root.join("paper.md"), md).unwrap();
    let word = |file: &str| {
        let r = Command::new(env!("CARGO_BIN_EXE_canword"))
            .current_dir(root)
            .args(["validate", file, "--json"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&r.stdout).contains("\"status\":\"ok\"")
    };
    assert!(word("paper.md"));
    let made = run(root, "paper.md", "paper.pptx", true);
    assert_eq!(made["slides"], 2);
    assert_eq!(made["objects"], 10);
    run(root, "paper.pptx", "back", true);
    let back = fs::read_to_string(root.join("back/document.md")).unwrap();
    for part in [
        "# 論文\n",
        "### 小節\n",
        "~~刪~~",
        "<u>底</u>",
        "x<sup>2</sup>",
        "H<sub>2</sub>O",
        "[連結](https://example.org/a?b=1&c=2)",
        "<span style=\"color:#A24930\">紅</span>",
        "**粗** *斜*",
        "- 甲\n",
        "3. 丙\n\n4. 丁",
        "<!-- can:page -->\n\n| 欄 | **粗** |\n| --- | --- |\n| 1 | [二](https://example.org) |",
        "第二段",
        "![圖示](assets/image1.png)",
    ] {
        assert!(back.contains(part), "{part}\n---\n{back}");
    }
    assert!(!back.contains("\n---\n"), "{back}");
    // The Markdown read back from the slides is a Word document too.
    assert!(word("back/document.md"), "{back}");
}
#[test]
fn paragraphs_kept_in_word_become_speaker_notes() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fs::write(
        root.join("talk.md"),
        "# 題目\n\n重點\n\n完整的論證只留在 Word。 <!-- can:notes -->\n\n## 第二頁\n\n內容\n",
    )
    .unwrap();
    assert_eq!(run(root, "talk.md", "talk.pptx", true)["slides"], 2);
    let file = fs::File::open(root.join("talk.pptx")).unwrap();
    let mut zip = zip::ZipArchive::new(file).unwrap();
    let mut read = |name: &str| {
        let mut s = String::new();
        std::io::Read::read_to_string(&mut zip.by_name(name).unwrap(), &mut s).unwrap();
        s
    };
    let slide = read("ppt/slides/slide1.xml");
    assert!(slide.contains("重點") && !slide.contains("完整的論證"));
    assert!(read("ppt/notesSlides/notesSlide1.xml").contains("完整的論證只留在 Word。"));
    assert!(read("ppt/slides/_rels/slide1.xml.rels").contains("notesSlide1.xml"));
    assert!(read("ppt/presentation.xml").contains("notesMasterIdLst"));
    assert!(read("[Content_Types].xml").contains("notesSlide1.xml"));
    // The second slide has no notes page.
    assert!(zip.by_name("ppt/notesSlides/notesSlide2.xml").is_err());
    // An imported deck is patched in place, which cannot move text to the notes: refused, not written.
    run(root, "talk.pptx", "project", true);
    let doc = root.join("project/document.md");
    let md = fs::read_to_string(&doc)
        .unwrap()
        .replace("內容", "內容 <!-- can:notes -->");
    fs::write(&doc, md).unwrap();
    run(root, "project/document.md", "patched.pptx", false);
    assert!(!root.join("patched.pptx").exists());
}

#[test]
fn condensed_paragraphs_and_slide_only_text() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    let long = "第一句說明研究問題的背景與重要性。第二句提出本文的主要論點與方法，並交代材料來源。第三句補充細節與限制，讓論證更完整也更清楚，最後回到結論與後續章節的安排，並列出可以繼續研究的方向。";
    fs::write(
        root.join("talk.md"),
        format!("# 題目\n\n{long}\n\n<!-- can:only 600,300,300,60 只在投影片 -->\n\n<!-- can:note 這裡停一下 -->\n"),
    )
    .unwrap();
    assert_eq!(run(root, "talk.md", "talk.pptx", true)["slides"], 1);
    let file = fs::File::open(root.join("talk.pptx")).unwrap();
    let mut zip = zip::ZipArchive::new(file).unwrap();
    let mut read = |name: &str| {
        let mut s = String::new();
        std::io::Read::read_to_string(&mut zip.by_name(name).unwrap(), &mut s).unwrap();
        s
    };
    let slide = read("ppt/slides/slide1.xml");
    assert!(slide.contains("第一句說明研究問題的背景與重要性。") && !slide.contains("第二句"));
    assert!(slide.contains("只在投影片") && !slide.contains("這裡停一下"));
    let notes = read("ppt/notesSlides/notesSlide1.xml");
    assert!(notes.contains("第二句提出本文的主要論點") && notes.contains("這裡停一下"));
    // The paper has the whole paragraph and nothing that is only on the slide.
    let r = Command::new(env!("CARGO_BIN_EXE_canword"))
        .current_dir(root)
        .args(["new", "talk.md", "--out", "paper.docx"])
        .output()
        .unwrap();
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stdout));
    let file = fs::File::open(root.join("paper.docx")).unwrap();
    let mut zip = zip::ZipArchive::new(file).unwrap();
    let mut doc = String::new();
    std::io::Read::read_to_string(&mut zip.by_name("word/document.xml").unwrap(), &mut doc)
        .unwrap();
    assert!(
        doc.contains("第三句補充細節")
            && !doc.contains("只在投影片")
            && !doc.contains("這裡停一下")
    );
}

#[test]
fn slide_shapes_in_layers() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    // A text box first, then a shape under the text, the slide's background, and a shape on top;
    // an old theme line is no longer read.
    fs::write(
        root.join("talk.md"),
        "# 題目\n\n內文 <!-- can:align=center -->\n\n<span style=\"font-size:32pt\">大</span><span style=\"font-family:Songti TC\">宋</span>\n\n<!-- can:shape 600,100,200,120,FF3D8F,ellipse -->\n\n<!-- can:shape 0,0,960,540,FAE040 -->\n\n<!-- can:shape 10,10,50,50,5473FA,front -->\n\n<!-- can:shape 100,400,300,1,121214,arrow,flip -->\n\n<!-- can:shape 500,400,200,80,E8E8E8,round,stroke=121214,weight=2,alpha=60 -->\n\n<!-- can:theme bg=101820 ink=F2F2F2 title=E8C547 head=serif font=hei -->\n",
    )
    .unwrap();
    assert_eq!(run(root, "talk.md", "talk.pptx", true)["slides"], 1);
    let file = fs::File::open(root.join("talk.pptx")).unwrap();
    let mut zip = zip::ZipArchive::new(file).unwrap();
    let mut read = |name: &str| {
        let mut s = String::new();
        std::io::Read::read_to_string(&mut zip.by_name(name).unwrap(), &mut s).unwrap();
        s
    };
    assert!(!read("ppt/slideMasters/slideMaster1.xml").contains("101820"));
    let lines = read("ppt/slides/slide1.xml");
    assert!(
        lines.contains(r#"<a:prstGeom prst="line">"#)
            && lines.contains(r#"<a:tailEnd type="triangle""#)
            && lines.contains("<p:cxnSp>")
    );
    assert!(
        lines.contains(r#"prst="roundRect""#)
            && lines.contains(r#"<a:alpha val="60000"/>"#)
            && lines.contains(r#"<a:ln w="25400">"#)
    );
    let slide = read("ppt/slides/slide1.xml");
    assert!(!slide.contains("E8C547") && !slide.contains("F2F2F2"));
    let at = |needle: &str| {
        slide
            .find(needle)
            .unwrap_or_else(|| panic!("{needle} missing"))
    };
    // Background, then the shape under the text, then the text, then the shape over it.
    let (bg, under, text, over) = (
        at(r#"<a:srgbClr val="FAE040"/>"#),
        at(r#"<a:srgbClr val="FF3D8F"/>"#),
        at("內文"),
        at(r#"<a:srgbClr val="5473FA"/>"#),
    );
    assert!(bg < under && under < text && text < over, "{slide}");
    assert!(slide.contains(r#"<a:prstGeom prst="ellipse">"#));
    assert!(
        slide.contains(r#"sz="3200""#)
            && slide.contains(r#"<a:latin typeface="Songti TC"/><a:ea typeface="Songti TC"/>"#)
    );
    assert!(slide.contains(r#"<a:ext cx="12192000" cy="6858000"/>"#));
    // Centred on the slide only.
    assert!(slide.contains(r#"<a:pPr algn="ctr"><a:buNone/></a:pPr><a:r>"#));
    // The paper has no shapes.
    let r = Command::new(env!("CARGO_BIN_EXE_canword"))
        .current_dir(root)
        .args(["new", "talk.md", "--out", "paper.docx"])
        .output()
        .unwrap();
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stdout));
    let file = fs::File::open(root.join("paper.docx")).unwrap();
    let mut zip = zip::ZipArchive::new(file).unwrap();
    let mut doc = String::new();
    std::io::Read::read_to_string(&mut zip.by_name("word/document.xml").unwrap(), &mut doc)
        .unwrap();
    assert!(!doc.contains("can:shape") && !doc.contains("FAE040"));
}
