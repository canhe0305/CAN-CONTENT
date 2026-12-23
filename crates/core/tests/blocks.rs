use can_content_core::blocks::{analyze, slugify};

fn hashes(md: &str) -> Vec<String> {
    analyze(md).blocks.into_iter().map(|b| b.hash).collect()
}
fn same(a: &str, b: &str) {
    assert_eq!(hashes(a), hashes(b), "\n{a}\n----\n{b}");
}
fn differ(a: &str, b: &str) {
    assert_ne!(hashes(a), hashes(b), "\n{a}\n----\n{b}");
}

#[test]
fn formatting_only_changes_keep_hashes() {
    same("a b\nc\n\nd", "\n\na  b c\n\n\n\nd\n");
    same("a\r\nb\r\n", "a\nb\n");
    same("这是一段很长\n的中文，\n折行。", "这是一段很长的中文，折行。");
    same("e\u{301}", "\u{e9}");
    same("* a\n* b", "- a\n- b");
    same("1. a\n2. b", "1) a\n1) b");
    same("> a\n> b", "> a b");
    same("Title\n=====", "# Title");
    same("# Title #", "# Title");
    same("![x](./_assets/a.png)", "![x](_assets/a.png)");
    same("|a|b|\n|--|:-:|\n|1|2|", "| a   | b |\n| ----- | :---: |\n| 1 | 2 |");
    same("```rs\nfn a() {}  \n```", "~~~rs\nfn a() {}\n~~~");
}

#[test]
fn semantic_changes_change_hashes() {
    differ("a b", "a c");
    differ("a b", "a **b**");
    differ("[a](x)", "[a](y)");
    differ("costs 10", "costs 11");
    differ("- a", "1. a");
    differ("# a", "## a");
    differ("```\n  a\n```", "```\na\n```");
    differ("|a|\n|-|\n|1|", "|a|\n|-|\n|2|");
    differ("|a|\n|:-|\n|1|", "|a|\n|-:|\n|1|");
}

#[test]
fn index_has_path_ordinal_lines_and_type() {
    let a = analyze("# A\n\np1\n\np2\n\n## B\n\n![i](_assets/x.png)\n\n```\n# no\n```\n\n# C\n\n---\n");
    let got: Vec<_> = a
        .blocks
        .iter()
        .map(|b| (b.block_type, b.heading_path.join("/"), b.ordinal, b.start_line, b.end_line))
        .collect();
    assert_eq!(
        got,
        vec![
            ("heading", "".into(), 0, 1, 1),
            ("paragraph", "A".into(), 0, 3, 3),
            ("paragraph", "A".into(), 1, 5, 5),
            ("heading", "A".into(), 0, 7, 7),
            ("image", "A/B".into(), 0, 9, 9),
            ("code", "A/B".into(), 0, 11, 13),
            ("heading", "".into(), 1, 15, 15),
            ("rule", "C".into(), 0, 17, 17),
        ]
    );
}

#[test]
fn slugs() {
    assert_eq!(slugify("Hello, World!"), "hello-world");
    assert_eq!(slugify("数据 流 V2"), "数据-流-v2");
    let a = analyze("# a\n# a\n# a-1\n# a\n# !!");
    let s: Vec<_> = a.blocks.iter().map(|b| b.heading.as_ref().unwrap().slug.clone()).collect();
    assert_eq!(s.len(), s.iter().collect::<std::collections::HashSet<_>>().len(), "{s:?}");
    assert_eq!(s[4], "section");
}

#[test]
fn stats_count_cjk_and_words() {
    let s = analyze("# 你好 world\n\nit's **bo**ld 測試\n\n```\nignored code\n```\n").stats;
    assert_eq!((s.words, s.minutes), (7, 1)); // 你好測試 + world it's bold
    assert_eq!(analyze("").stats.minutes, 0);
}

#[test]
fn front_matter_is_tolerated_and_odd_input_never_panics() {
    assert_eq!(analyze("---\na: 1\n---\n\np").blocks.len(), 1);
    for md in ["\u{feff}# x", "|", "- ", ">", "```", "#", "<div>\n\nx", "[^1]: n\n\nx[^1]", "a\n\n\r\n", "|a|\n|-|"] {
        analyze(md);
    }
}
