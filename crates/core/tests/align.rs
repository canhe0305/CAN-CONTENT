use can_content_core::align::{align, Comparison};

/// 右邊每段：開頭四字 → 對應左邊的開頭四字
fn show(c: &Comparison) -> Vec<String> {
    let cut = |s: &str| s.chars().take(4).collect::<String>();
    c.right
        .iter()
        .map(|r| {
            let to = r.link.map_or("—".into(), |i| cut(&c.left[i].text));
            format!("{}>{to}{}{}", cut(&r.passage.text), if r.same { "=" } else { "" }, if r.moved { "~" } else { "" })
        })
        .collect()
}

const LEFT: &str = "# 標題\n\n甲段落講的是如何讀取正文並計算哈希。\n\n乙段落從頭到尾完全沒有改動過。\n\n丙段落後來整段被搬到了最前面。\n\n只有現在才有的新段落，歷史裡沒有。";

#[test]
fn each_paragraph_finds_its_counterpart() {
    let right = "# 標題\n\n丙段落後來整段被搬到了最前面。\n\n甲段落說的是怎樣讀取正文並計算哈希值。\n\n早就刪掉的一句話，現在找不到了。\n\n乙段落從頭到尾完全沒有改動過。";
    let c = align(LEFT, &format!("前言與左邊無關，放在標題之前。\n\n{right}"));
    assert_eq!(show(&c), ["前言與左>—", "# 標題>—", "丙段落後>丙段落後=~", "甲段落說>甲段落講", "早就刪掉>—", "乙段落完>乙段落完="].map(|s| s.replace("乙段落完", "乙段落從")));
    assert!(c.related);
    assert_eq!((c.left[1].start, c.left[1].end, c.left[0].level), (3, 3, Some(1)));
    assert!(align("", "").right.is_empty());
    assert_eq!(show(&align("", "新的")), ["新的>—"]);
}

#[test]
fn coincidences_are_not_matches() {
    let long = "系統先讀取正文並切成頂層區塊，為每個區塊計算標準化哈希。";
    // 短句與標題要有鄰居佐證
    let c = align(&format!("{long}\n\n小結\n\n甲"), &format!("{long}\n\n小結\n\n乙\n\n甲"));
    assert_eq!(show(&c), ["系統先讀>系統先讀=", "小結>小結=", "乙>—", "甲>—"]);
    let c = align("# 結論\n\n蘋果與香蕉都是水果，營養豐富。", "# 結論\n\n會議改到下週三舉行，請準時。");
    assert_eq!(show(&c), ["# 結論>—", "會議改到>—"]);
    assert!(!c.related);
    // 右邊重複出現的長段落，左邊都算已經有了
    let c = align(long, &format!("{long}\n\n{long}"));
    assert!(c.right.iter().all(|r| r.same && r.link == Some(0)));
}

#[test]
fn thousands_of_paragraphs_stay_fast() {
    let text = |f: u32| -> String {
        (0..3000u32)
            .map(|i| (0..80u32).map(|k| char::from_u32(0x4e00 + (i * 7919 + k * k * 31 + f * (k % 9)) % 5000).unwrap()).collect::<String>())
            .collect::<Vec<_>>()
            .join("\n\n")
    };
    let (a, b) = (text(0), text(1));
    let start = std::time::Instant::now();
    assert_eq!(align(&a, &b).right.len(), 3000);
    println!("3000 對 3000 段：{:?}", start.elapsed());
    assert!(start.elapsed().as_secs() < 20);
}
