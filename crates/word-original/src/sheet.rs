//! 原檔主文件裡的每一段：看得到的每個字在哪個文字節點的第幾個。走法和 core 的 `word.rs` 相同，
//! 它讀得到的這裡才算數，否則對不上，那一段就不動。
use crate::inline::{Look, Unit, What};
use crate::why::Why;
use roxmltree::{Document, Node};
use std::collections::{HashMap, HashSet};
use std::ops::Range;

/// 一個 `<w:t>`
pub(crate) struct Text {
    /// 開頭的標籤，`<w:t …>`
    tag: Range<usize>,
    inner: Range<usize>,
    chars: Vec<char>,
}

#[derive(Clone)]
pub(crate) struct Spot {
    pub(crate) unit: Unit,
    /// (第幾個文字節點, 第幾個字)；換行與圖片沒有
    pub(crate) at: Option<(usize, usize)>,
    /// 看得到但不能改
    pub(crate) why: Option<Why>,
}

#[derive(Default)]
pub(crate) struct Sheet {
    pub(crate) paragraphs: Vec<Vec<Spot>>,
    texts: Vec<Text>,
    pub(crate) tracked: bool,
    fields: Vec<(String, bool)>,
}

#[derive(Clone, Debug)]
pub(crate) enum Edit {
    Drop(usize, usize),
    /// 放在這個節點的第幾個字之前
    Put(usize, usize, String),
}

fn child<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| c.is_element() && c.tag_name().name() == name)
}
fn attr<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attributes().find(|a| a.name() == name).map(|a| a.value())
}
fn on(props: Option<Node>, name: &str) -> bool {
    props.and_then(|p| child(p, name)).is_some_and(|n| !matches!(attr(n, "val"), Some("0" | "false" | "off" | "none")))
}

/// 標籤到哪裡結束；屬性值裡的 > 不算
fn tag_end(s: &str) -> usize {
    let mut quote = None;
    for (i, b) in s.bytes().enumerate() {
        match (quote, b) {
            (None, b'>') => return i + 1,
            (None, b'"' | b'\'') => quote = Some(b),
            (Some(q), b) if q == b => quote = None,
            _ => {}
        }
    }
    s.len()
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

impl Sheet {
    pub(crate) fn read(xml: &str) -> Option<Sheet> {
        let doc = Document::parse(xml).ok()?;
        let mut s = Sheet::default();
        s.tracked = doc.descendants().any(|n| {
            let name = n.tag_name().name();
            matches!(name, "ins" | "del" | "moveFrom" | "moveTo" | "cellIns" | "cellDel" | "cellMerge") || name.ends_with("PrChange") || matches!(name, "tblGridChange" | "numberingChange")
        });
        s.walk(xml, doc.root(), None, None);
        Some(s)
    }

    fn push(&mut self, p: Option<usize>, what: What, look: Look, at: Option<(usize, usize)>, why: Option<Why>) {
        if let Some(p) = p {
            self.paragraphs[p].push(Spot { unit: Unit { what, look }, at, why });
        }
    }

    fn walk(&mut self, xml: &str, node: Node, p: Option<usize>, why: Option<Why>) {
        for n in node.children().filter(Node::is_element) {
            match n.tag_name().name() {
                "p" => {
                    self.paragraphs.push(vec![]);
                    self.walk(xml, n, Some(self.paragraphs.len() - 1), why);
                }
                "r" => self.run(xml, n, p, why),
                "del" | "moveFrom" | "pPr" => {}
                "oMath" | "oMathPara" => {
                    for c in n.descendants().filter(|x| x.is_element() && x.tag_name().name() == "t").filter_map(|x| x.text()).flat_map(str::chars) {
                        self.push(p, What::Char(c), Look::default(), None, Some(Why::Formula));
                    }
                }
                "fldSimple" => self.walk(xml, n, p, why.or(Some(Why::Field))),
                "sdt" => {
                    let bound = child(n, "sdtPr").is_some_and(|x| ["lock", "dataBinding"].iter().any(|k| child(x, k).is_some()));
                    self.walk(xml, n, p, why.or(bound.then_some(Why::Control)));
                }
                "AlternateContent" => self.walk(xml, n, p, why.or(Some(Why::Drawing))),
                _ => self.walk(xml, n, p, why),
            }
        }
    }

    fn run(&mut self, xml: &str, r: Node, p: Option<usize>, why: Option<Why>) {
        let props = child(r, "rPr");
        if on(props, "vanish") {
            return;
        }
        let look = Look { bold: on(props, "b"), italic: on(props, "i"), strike: on(props, "strike") || on(props, "dstrike"), ..Look::default() };
        for n in r.children().filter(Node::is_element) {
            let name = n.tag_name().name();
            match name {
                "fldChar" => match attr(n, "fldCharType") {
                    Some("begin") => self.fields.push((String::new(), false)),
                    Some("separate") => {
                        if let Some(f) = self.fields.last_mut() {
                            f.1 = true;
                        }
                    }
                    _ => drop(self.fields.pop()),
                },
                "instrText" => {
                    if let Some(f) = self.fields.last_mut() {
                        f.0.push_str(n.text().unwrap_or(""));
                    }
                }
                "drawing" | "pict" | "object" | "AlternateContent" => {
                    self.push(p, What::Picture(String::new()), Look::default(), None, None);
                    // 文字方塊裡的段落；不在段落裡的字不算這一段的
                    let twice = (name == "AlternateContent").then_some(Why::Drawing);
                    self.walk(xml, n, None, why.or(twice));
                }
                _ if self.fields.last().is_some_and(|f| !f.1) => {}
                "footnoteReference" | "endnoteReference" => self.push(p, What::Note(String::new()), Look::default(), None, None),
                "br" | "cr" if !matches!(attr(n, "type"), Some("page" | "column")) => self.push(p, What::Break, Look::default(), None, Some(Why::Break)),
                "tab" => self.push(p, What::Char(' '), look.clone(), None, Some(Why::Special)),
                "noBreakHyphen" => self.push(p, What::Char('-'), look.clone(), None, Some(Why::Special)),
                "t" => {
                    let Some(text) = n.text() else { continue };
                    let field = self.fields.iter().any(|f| !f.0.trim_start().starts_with("HYPERLINK")).then_some(Why::Field);
                    let all = n.range();
                    let source = &xml[all.clone()];
                    let (head, tail) = (tag_end(source), source.rfind("</").unwrap_or(0));
                    // 節點裡還夾著別的東西（CDATA、註解）就只讀不改
                    let odd = (tail < head || source[head..tail].contains('<')).then_some(Why::Special);
                    let why = why.or(field).or(odd);
                    let id = self.texts.len();
                    self.texts.push(Text { tag: all.start..all.start + head, inner: all.start + head..all.start + tail.max(head), chars: text.chars().collect() });
                    for (i, c) in text.chars().enumerate() {
                        self.push(p, What::Char(c), look.clone(), Some((id, i)), why);
                    }
                }
                _ => {}
            }
        }
    }

    /// 每一段換上一個獨有的字，讀出來就知道它成了 Markdown 的哪一塊。
    /// 只換每個節點的第一個字母或漢字，標點、長短與格式都不變，讀的人會作同樣的判斷。
    pub(crate) fn probe(&self, xml: &str) -> (String, HashMap<char, usize>) {
        let used: HashSet<char> = self.texts.iter().flat_map(|t| &t.chars).copied().filter(|c| *c >= '\u{20000}').collect();
        let spare = ['\u{20000}'..='\u{2A6DF}', '\u{2A700}'..='\u{2B738}', '\u{2B820}'..='\u{2CEA1}', '\u{2CEB0}'..='\u{2EBE0}', '\u{30000}'..='\u{3134A}'];
        let mut spare = spare.into_iter().flatten().filter(|c| !used.contains(c));
        let (mut marks, mut edits) = (HashMap::new(), vec![]);
        for (p, spots) in self.paragraphs.iter().enumerate() {
            let mut done = HashSet::new();
            let firsts: Vec<_> = spots
                .iter()
                .filter(|s| matches!(s.unit.what, What::Char(c) if c.is_alphanumeric()) && s.why != Some(Why::Special))
                .filter_map(|s| s.at)
                .filter(|at| done.insert(at.0))
                .collect();
            if firsts.is_empty() {
                continue;
            }
            let Some(mark) = spare.next() else { break };
            marks.insert(mark, p);
            for (t, i) in firsts {
                edits.extend([Edit::Drop(t, i), Edit::Put(t, i, mark.into())]);
            }
        }
        (self.apply(xml, &edits), marks)
    }

    /// 只重寫動到的文字節點，其餘一個位元組都不動
    pub(crate) fn apply(&self, xml: &str, edits: &[Edit]) -> String {
        let mut touched: HashMap<usize, (HashSet<usize>, Vec<(usize, &str)>)> = HashMap::new();
        for e in edits {
            match e {
                Edit::Drop(t, i) => drop(touched.entry(*t).or_default().0.insert(*i)),
                Edit::Put(t, i, s) => touched.entry(*t).or_default().1.push((*i, s)),
            }
        }
        let mut ids: Vec<usize> = touched.keys().copied().collect();
        ids.sort_by_key(|t| self.texts[*t].tag.start);
        let (mut out, mut from) = (String::with_capacity(xml.len()), 0);
        for t in ids {
            let (gone, puts) = &touched[&t];
            let text = &self.texts[t];
            let mut new = String::new();
            for i in 0..=text.chars.len() {
                puts.iter().filter(|p| p.0 == i).for_each(|p| new.push_str(p.1));
                if let Some(c) = text.chars.get(i).filter(|_| !gone.contains(&i)) {
                    new.push(*c);
                }
            }
            out.push_str(&xml[from..text.tag.start]);
            out.push_str(&spaced(&xml[text.tag.clone()], &new));
            out.push_str(&escape(&new));
            from = text.inner.end;
        }
        out + &xml[from..]
    }
}

/// 頭尾有空格時要註明保留，否則 Word 會吃掉
fn spaced(tag: &str, text: &str) -> String {
    if text.trim() == text || tag.contains("\"preserve\"") || tag.contains("'preserve'") {
        return tag.into();
    }
    if tag.contains("xml:space") {
        return tag.replace("\"default\"", "\"preserve\"").replace("'default'", "'preserve'");
    }
    let name = tag.find(|c: char| c.is_whitespace() || c == '>').unwrap_or(tag.len());
    format!("{} xml:space=\"preserve\"{}", &tag[..name], &tag[name..])
}
