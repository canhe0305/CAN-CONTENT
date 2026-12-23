use can_content_core::tidy::{apply, pieces};

const BROKEN: &str = "# 報告\n\n第一章 緒論\n\n這是一個被切\n\n斷的句子，還沒說\n\n完。\n\nThis line was cut\nin the middle of it.\n\n• 甲\n\n• 乙\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n第一段說完了。第二段從這裡開始，和前面無關。";

fn after(reply: &str) -> String {
    apply(BROKEN, "", reply).map_or(BROKEN.into(), |a| a.0)
}

#[test]
fn asks_with_numbers_and_finds_its_place_again() {
    let p = pieces(BROKEN, "");
    assert_eq!(p.len(), 1);
    assert!(BROKEN.contains(&p[0].before));
    assert!(p[0].ask.contains("[1 # 報告]") && p[0].ask.contains("\n2 第一章 緒論\n") && p[0].ask.contains("[10 | a | b |]"), "{}", p[0].ask);
}

#[test]
fn joins_splits_heads_and_lists_without_changing_a_letter() {
    let (text, n) = apply(BROKEN, "", "H2 2\nJ 3 5\nJ 6 7\nL 8 9\nS 11 第二段從這裡").unwrap();
    assert_eq!(n, 5);
    assert_eq!(text, "# 報告\n\n## 第一章 緒論\n\n這是一個被切斷的句子，還沒說完。\n\nThis line was cut in the middle of it.\n\n- 甲\n- 乙\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n第一段說完了。\n\n第二段從這裡開始，和前面無關。");
}

#[test]
fn whatever_the_model_says_the_words_stay() {
    for reply in [
        "", "OK", "好的，以下是整理後的文章：\n# 新標題\n完全不同的內容", "H2 1", "J 0 99", "J 9 10", "L 10 10", "S 11 不存在的字", "S 11 第", "P 3", "H9 2", "J 99999999999999999999999 2",
        "<think>J 3 5</think>OK",
    ] {
        assert_eq!(after(reply), BROKEN, "{reply}");
    }
    // 多餘的裝飾認得出來
    assert!(after("```\n`J 3-5`\n```").contains("這是一個被切斷的句子，還沒說完。"));
    // 亂七八糟的組合：字一個都不少
    let plain = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    let ops = ["J", "L", "H2", "H3", "P", "S"];
    let mut seed = 7usize;
    let mut next = |n: usize| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    for _ in 0..3000 {
        let reply: String = (0..6).map(|_| format!("{} {} {}\n", ops[next(6)], next(13), next(13))).collect();
        assert_eq!(plain(&after(&reply)), plain(BROKEN), "{reply}");
    }
}

#[test]
fn what_was_there_before_the_import_is_left_alone() {
    let old = "# 我的\n\n我寫的\n\n兩行\n";
    let md = format!("{old}\n匯入的一\n\n句話。\n");
    let p = pieces(&md, old);
    assert!(p[0].ask.contains("[2 我寫的]") && p[0].ask.contains("[3 兩行]") && p[0].ask.contains("\n4 匯入的一"), "{}", p[0].ask);
    // 模型硬要動也不行
    let (t, n) = apply(&p[0].before, old, "J 2 3\nH2 2\nJ 4 5").unwrap();
    assert_eq!((t.as_str(), n), ("# 我的\n\n我寫的\n\n兩行\n\n匯入的一句話。", 1));
    assert!(pieces(old, old).is_empty());
}

#[test]
fn bold_stand_ins_become_headings_and_links_survive() {
    let md = "**小標**\n\n見 [這裡](https://a.b/c) 與\n\n![](_assets/x.png)\n\n後面。";
    let (t, _) = apply(md, "", "H2 1\nJ 2 4\nJ 2 3").unwrap();
    assert!(t.starts_with("## 小標\n\n見 [這裡](https://a.b/c) 與"), "{t}");
    assert!(t.contains("![](_assets/x.png)"));
}

#[test]
fn long_documents_are_asked_in_parts_that_cover_everything() {
    let md: String = (0..200).map(|i| format!("第 {i} 段的內容在這裡，說完了。\n\n")).collect();
    let p = pieces(&md, "");
    assert!(p.len() >= 5);
    for x in &p {
        let from: String = String::from_utf16(&md.encode_utf16().skip(x.at).collect::<Vec<_>>()).unwrap();
        assert!(from.starts_with(&x.before));
    }
    let joined: String = p.iter().map(|x| x.before.clone()).collect::<Vec<_>>().join("\n\n");
    assert_eq!(joined, md.trim_end());
}
