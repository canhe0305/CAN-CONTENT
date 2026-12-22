use can_input_core::align::{align, Row};

fn show(rows: &[Row]) -> Vec<String> {
    let cut = |p: &Option<can_input_core::align::Passage>| p.as_ref().map_or("—".into(), |p| p.text.chars().take(4).collect::<String>());
    rows.iter()
        .map(|r| format!("{}|{}{}{}", cut(&r.left), cut(&r.right), if r.same { "=" } else { "" }, if r.moved { "~" } else { "" }))
        .collect()
}

#[test]
fn each_paragraph_finds_its_counterpart() {
    let left = "# 標題\n\n甲段落講的是如何讀取正文並計算哈希。\n\n乙段落完全沒有改動過。\n\n丙段落後來被搬到了最前面。\n\n只有現在才有的新段落，歷史裡沒有。";
    let right = "# 標題\n\n丙段落後來被搬到了最前面。\n\n甲段落說的是怎樣讀取正文並計算哈希值。\n\n早就刪掉的一句話，現在找不到了。\n\n乙段落完全沒有改動過。";
    assert_eq!(show(&align(left, right)), ["# 標題|# 標題=", "甲段落講|甲段落說", "—|早就刪掉", "乙段落完|乙段落完=", "丙段落後|丙段落後=~", "只有現在|—"]);
    assert!(align("", "").is_empty());
    assert_eq!(show(&align("", "新的")), ["—|新的"]);
    // 每一段恰好出現一次
    let rows = align(right, left);
    assert_eq!(rows.iter().filter(|r| r.left.is_some()).count(), 5);
    assert_eq!(rows.iter().filter(|r| r.right.is_some()).count(), 5);
}
