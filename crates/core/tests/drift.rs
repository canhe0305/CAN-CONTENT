use can_content_core::blocks::analyze;
use can_content_core::drift::{resolve, Card, SourceRef, Status};

const DOC: &str = "# 管線

第一段說明系統如何讀取檔案，並且在記憶體中建立索引。

第二段談的是完全不同的主題：投影機亮度、教室燈光與座位安排。

第三段描述版本歷史，每一次快照都會附加一行紀錄，並校驗哈希。接著說明還原流程，先寫入暫存檔，再以改名覆蓋原檔。

收入 10

# Usage

The quick brown fox jumps over the lazy dog near the river bank.
";

fn card(needle: &str) -> Card {
    let b = analyze(DOC).blocks.into_iter().find(|b| b.source.contains(needle)).unwrap();
    Card {
        id: "s-001".into(),
        title: "T".into(),
        source: Some(SourceRef {
            heading_path: b.heading_path,
            block_type: b.block_type.into(),
            ordinal: b.ordinal,
            hash: b.hash,
        }),
        snapshot: b.source,
    }
}

fn check(needle: &str, doc: &str) -> (Status, String) {
    let blocks = analyze(doc).blocks;
    let l = &resolve(&blocks, &[card(needle)])[0];
    (l.status, l.block.map(|i| blocks[i].source.clone()).unwrap_or_default())
}

#[test]
fn whitespace_and_moves_are_silent() {
    assert_eq!(check("第一段", &DOC.replace("\n\n", "\n\n\n")).0, Status::Matched);
    assert_eq!(check("第一段", &DOC.replace("檔案，", "檔案，\n")).0, Status::Matched);
    assert_eq!(check("第一段", &DOC.replace("# 管線", "# 改名")).0, Status::Matched);
    assert_eq!(check("第一段", &format!("前面新增一段。\n\n{DOC}")).0, Status::Matched);
}

#[test]
fn edits_are_found() {
    let (s, t) = check("第一段", &DOC.replace("建立索引", "建立完整索引"));
    assert_eq!(s, Status::Modified);
    assert!(t.starts_with("第一段"));
    assert_eq!(check("quick", &DOC.replace("lazy", "sleepy")).0, Status::Modified);
    assert_eq!(check("收入 10", &DOC.replace("收入 10", "收入 25")), (Status::Modified, "收入 25".into()));
}

/// 白皮書原案在這裡會把別的段落誤報成「已更新」
#[test]
fn deletion_and_shifted_edit_never_point_at_a_neighbour() {
    let p = "第一段說明系統如何讀取檔案，並且在記憶體中建立索引。\n\n";
    assert_eq!(check("第一段", &DOC.replace(p, "")).0, Status::Missing);
    let shifted = DOC
        .replace("# 管線\n\n", "# 管線\n\n插入一段毫不相干的開場白，談談天氣。\n\n")
        .replace("建立索引", "建立完整索引");
    let (s, t) = check("第一段", &shifted);
    assert_eq!(s, Status::Modified);
    assert!(t.starts_with("第一段"), "{t}");
}

#[test]
fn split_in_two() {
    let (s, t) = check("第三段", &DOC.replace("校驗哈希。接著", "校驗哈希。\n\n接著"));
    assert_eq!(s, Status::Split);
    assert!(t.starts_with("第三段"), "{t}");
}

#[test]
fn unbound_never_warns() {
    let c = Card { source: None, ..card("第一段") };
    assert_eq!(resolve(&[], &[c])[0].status, Status::Unbound);
}
