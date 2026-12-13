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
        "| unsupported |",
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
