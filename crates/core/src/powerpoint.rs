//! 讀 .pptx：每一頁的標題、文字、圖片與備註，變成投影片。
use crate::language::say;
use crate::merge::{Media, SlideDraft};
use crate::office::{Item, Look, Loss, Lossy, Out, Package, Piece, Rels, attr, child, escape, find, guard, inline, is, main_part, picture, plain, rel_attr, table, typed_item, web};
use crate::Result;
use roxmltree::{Document, Node};
use std::collections::HashMap;

struct Shape {
    /// (上, 左)，單位 EMU；繼承自版式時沒有
    at: Option<(i64, i64)>,
    kind: ShapeKind,
}
enum ShapeKind {
    Title(String),
    Text { md: String, lines: usize },
    Image(String),
}

pub fn read(bytes: Vec<u8>, media: &mut Media) -> Result<(Vec<SlideDraft>, Vec<String>)> {
    let mut pkg = Package::open(bytes)?;
    let part = main_part(&mut pkg, "ppt/presentation.xml");
    let xml = pkg.text(&part).ok_or(say("找不到簡報內容", "This presentation has no content"))?;
    let doc = Document::parse(&xml).map_err(|e| say(format!("簡報無法解析：{e}"), format!("Can’t read this presentation: {e}")))?;
    let rels = pkg.rels(&part);
    let order: Vec<String> = doc
        .descendants()
        .filter(|n| is(n, "sldId"))
        .filter_map(|n| Some(rels.get(rel_attr(n, "id")?)?.1.clone()))
        .collect();
    let mut lossy = Lossy::default();
    let mut out = vec![];
    for part in order {
        match pkg.text(&part) {
            Some(xml) => match Document::parse(&xml) {
                Ok(doc) => out.push(slide(&doc, &part, &mut pkg, media, &mut lossy)),
                Err(_) => lossy.add(Loss::Slide),
            },
            None => lossy.add(Loss::Slide),
        }
    }
    Ok((out, lossy.report()))
}

fn slide(doc: &Document, part: &str, pkg: &mut Package, media: &mut Media, lossy: &mut Lossy) -> SlideDraft {
    let rels = pkg.rels(part);
    let mut shapes = vec![];
    let mut cover = false;
    if let Some(tree) = find(doc.root(), "spTree") {
        walk(tree, pkg, &rels, media, lossy, &mut shapes, &mut cover);
    }
    // 位置齊全才依版面由上到下、由左到右排；否則保留檔案順序
    if shapes.iter().all(|s| s.at.is_some() || matches!(s.kind, ShapeKind::Title(_))) {
        shapes.sort_by_key(|s| s.at.map(|(y, x)| (y / 457_200, x)));
    }
    let mut draft = SlideDraft { cover, ..SlideDraft::default() };
    if let Some(i) = shapes.iter().position(|s| matches!(s.kind, ShapeKind::Title(_))) {
        if let ShapeKind::Title(t) = shapes.remove(i).kind {
            draft.title = t;
        }
    } else if let Some(Shape { kind: ShapeKind::Text { md, lines: 1 }, .. }) = shapes.first() {
        // 沒用標題版位的簡報：最上方的單行短文字就是標題
        if md.chars().count() <= 60 && !md.contains("](") && !md.starts_with("- ") {
            draft.title = md.replace("**", "").replace('\\', "");
            shapes.remove(0);
        }
    }
    let mut body = vec![];
    for s in shapes {
        match s.kind {
            ShapeKind::Title(t) => body.push(guard(&escape(&t))),
            ShapeKind::Text { md, .. } => body.push(md),
            ShapeKind::Image(p) => draft.images.push(p),
        }
    }
    draft.body = body.join("\n\n");
    if let Some((_, target)) = rels.values().find(|(k, _)| k == "notesSlide") {
        if let Some(xml) = pkg.text(target) {
            if let Ok(doc) = Document::parse(&xml) {
                let notes = doc.descendants().filter(|n| is(n, "sp") && ph(*n) == Some("body"));
                let text = notes.filter_map(|n| find(n, "txBody")).flat_map(|t| {
                    let ps: Vec<_> = t.children().filter(|p| is(p, "p")).collect();
                    ps.into_iter().map(|p| plain(&a_runs(p, &HashMap::new())))
                });
                draft.notes = text.collect::<Vec<_>>().join("\n").trim().to_string();
            }
        }
    }
    draft
}

/// 版位類型；有版位但未註明類型時視為 obj
fn ph<'a>(sp: Node<'a, '_>) -> Option<&'a str> {
    let nv = sp.children().find(|c| is(c, "nvSpPr") || is(c, "nvPicPr") || is(c, "nvGraphicFramePr"))?;
    find(nv, "ph").map(|p| attr(p, "type").unwrap_or("obj"))
}

fn position(n: Node) -> Option<(i64, i64)> {
    let off = n
        .children()
        .filter(|c| ["spPr", "xfrm", "grpSpPr"].iter().any(|k| is(c, k)))
        .find_map(|c| find(c, "off"))?;
    Some((attr(off, "y")?.parse().ok()?, attr(off, "x")?.parse().ok()?))
}

fn walk(tree: Node, pkg: &mut Package, rels: &Rels, media: &mut Media, lossy: &mut Lossy, out: &mut Vec<Shape>, cover: &mut bool) {
    for n in tree.children().filter(Node::is_element) {
        let at = position(n);
        match n.tag_name().name() {
            "sp" => {
                let kind = ph(n);
                if matches!(kind, Some("dt" | "ftr" | "sldNum" | "hdr")) {
                    continue;
                }
                let Some(body) = child(n, "txBody") else { continue };
                if matches!(kind, Some("title" | "ctrTitle")) {
                    *cover |= kind == Some("ctrTitle");
                    let lines = body.children().filter(|p| is(p, "p")).map(|p| plain(&a_runs(p, rels)));
                    let text = lines.collect::<Vec<_>>().join(" ").split_whitespace().collect::<Vec<_>>().join(" ");
                    if !text.is_empty() {
                        out.push(Shape { at, kind: ShapeKind::Title(text) });
                    }
                } else {
                    let (md, lines) = text_body(body, matches!(kind, Some("body" | "obj")), rels);
                    if !md.is_empty() {
                        out.push(Shape { at, kind: ShapeKind::Text { md, lines } });
                    }
                }
            }
            "pic" => {
                if n.descendants().any(|d| is(&d, "videoFile") || is(&d, "audioFile")) {
                    lossy.add(Loss::Media);
                }
                if let Some(p) = picture(n, pkg, rels, media, lossy) {
                    out.push(Shape { at, kind: ShapeKind::Image(p) });
                }
            }
            "graphicFrame" => {
                if let Some(t) = find(n, "tbl") {
                    let rows = t.children().filter(|r| is(r, "tr")).map(|r| {
                        r.children()
                            .filter(|c| is(c, "tc"))
                            .map(|c| {
                                let ps = c.descendants().filter(|p| is(p, "p")).map(|p| inline(a_runs(p, rels), true));
                                ps.filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ")
                            })
                            .collect()
                    });
                    if let Some(md) = table(rows.collect()) {
                        out.push(Shape { at, kind: ShapeKind::Text { md, lines: 2 } });
                    }
                } else {
                    lossy.add(Loss::Chart);
                }
            }
            "grpSp" => {
                // 群組內座標自成一套，整組沿用群組的位置
                let from = out.len();
                walk(n, pkg, rels, media, lossy, out, cover);
                out[from..].iter_mut().for_each(|s| s.at = at);
            }
            "AlternateContent" => {
                if let Some(c) = child(n, "Choice").or_else(|| child(n, "Fallback")) {
                    walk(c, pkg, rels, media, lossy, out, cover);
                }
            }
            _ => {}
        }
    }
}

fn a_runs(p: Node, rels: &Rels) -> Vec<Piece> {
    let mut out = vec![];
    for n in p.children().filter(Node::is_element) {
        match n.tag_name().name() {
            "br" => out.push(Piece::Break),
            "r" | "fld" => {
                if attr(n, "type") == Some("slidenum") {
                    continue;
                }
                let pr = child(n, "rPr");
                let flag = |k: &str| pr.and_then(|p| attr(p, k)).is_some_and(|v| v == "1" || v == "true");
                let look = Look {
                    bold: flag("b"),
                    italic: flag("i"),
                    strike: pr.and_then(|p| attr(p, "strike")).is_some_and(|v| v != "noStrike"),
                    href: pr
                        .and_then(|p| child(p, "hlinkClick"))
                        .and_then(|h| rels.get(rel_attr(h, "id")?))
                        .map(|r| r.1.clone())
                        .filter(|u| web(u)),
                };
                let text = child(n, "t").and_then(|t| t.text()).unwrap_or("");
                out.push(Piece::Text(text.replace(['\t', '\u{b}'], " "), look));
            }
            _ => {}
        }
    }
    out
}

/// 回傳 (Markdown, 段落數)
fn text_body(body: Node, bulleted: bool, rels: &Rels) -> (String, usize) {
    let mut out = Out::default();
    let ps: Vec<_> = body.children().filter(|p| is(p, "p")).collect();
    let texts: Vec<_> = ps.iter().map(|p| inline(a_runs(*p, rels), false)).collect();
    let count = texts.iter().filter(|t| !t.is_empty()).count();
    for (p, text) in ps.iter().zip(texts).filter(|(_, t)| !t.is_empty()) {
        let pr = child(*p, "pPr");
        let has = |k: &str| pr.is_some_and(|p| child(p, k).is_some());
        let level = pr.and_then(|p| attr(p, "lvl")?.parse().ok()).unwrap_or(0);
        let explicit = has("buChar") || has("buAutoNum") || has("buBlip");
        // 內容版位預設帶項目符號；只有一段時通常是說明文字
        if let Some((level, text)) = typed_item(&text).filter(|_| !explicit) {
            out.item(Item { level, ordered: false, text });
        } else if explicit || bulleted && !has("buNone") && count > 1 {
            out.item(Item { level, ordered: has("buAutoNum"), text });
        } else {
            out.block(guard(&text));
        }
    }
    (out.finish(), count)
}
