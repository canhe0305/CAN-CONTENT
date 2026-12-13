//! Pure, versioned Word/Slides projection. Coordinates are in points on a
//! 960 × 540 slide. UTF-16 spans refer to the input, excluding structural prefixes.
use serde::Serialize;

pub const MAX_SLIDES: usize = 1500;

/// Automatic pictures laid out together on one slide.
pub const MAX_PICTURES: usize = 4;

/// An explicit slide break that Word and DOCX do not show (`---` is a visible rule in Word).
pub const PAGE: &str = "<!-- can:page -->";

/// A Markdown image line. A free position on the slide is kept in the image title as
/// `"can:x,y,w,h"` (points on the 960 × 540 slide); Word readers ignore the title.
#[derive(Debug, PartialEq, Eq)]
pub struct Image<'a> {
    pub alt: &'a str,
    pub path: &'a str,
    pub place: Option<[i64; 4]>,
}

/// Parse `![alt](path)` or `![alt](path "can:x,y,w,h")`. Any other title is rejected.
pub fn image(line: &str) -> Option<Image<'_>> {
    let (alt, rest) = line
        .strip_prefix("![")?
        .strip_suffix(')')?
        .split_once("](")?;
    let (path, place) = match rest.split_once(' ') {
        None => (rest, None),
        Some((path, title)) => {
            let nums = title.strip_prefix("\"can:")?.strip_suffix('"')?;
            let v: Vec<i64> = nums
                .split(',')
                .map(|n| n.trim().parse().ok())
                .collect::<Option<_>>()?;
            (path, Some(<[i64; 4]>::try_from(v).ok().filter(valid)?))
        }
    };
    (!path.is_empty() && !alt.contains(['[', ']'])).then_some(Image { alt, path, place })
}

/// Split a trailing free position ` <!-- can:x,y,w,h -->` from a text line. The comment is
/// invisible in Markdown readers and Word; on the slide, h is a minimum height.
pub fn marker(line: &str) -> (&str, Option<[i64; 4]>) {
    let parsed = line.strip_suffix(" -->").and_then(|rest| {
        let at = rest.rfind(" <!-- can:")?;
        let v: Vec<i64> = rest[at + 10..]
            .split(',')
            .map(|n| n.trim().parse().ok())
            .collect::<Option<_>>()?;
        let place = <[i64; 4]>::try_from(v).ok().filter(valid)?;
        Some((&line[..at], place))
    });
    match parsed {
        Some((text, place)) => (text, Some(place)),
        None => (line, None),
    }
}

/// Write the trailing marker for a text line.
pub fn marker_text(place: [i64; 4]) -> String {
    let [x, y, w, h] = place;
    format!(" <!-- can:{x},{y},{w},{h} -->")
}

fn valid(p: &[i64; 4]) -> bool {
    let [x, y, w, h] = *p;
    (1..=3840).contains(&w) && (1..=2160).contains(&h) && x.abs() <= 3840 && y.abs() <= 2160
}

/// Write an image line, with or without a free position.
pub fn image_line(alt: &str, path: &str, place: Option<[i64; 4]>) -> String {
    match place {
        Some([x, y, w, h]) => format!("![{alt}]({path} \"can:{x},{y},{w},{h}\")"),
        None => format!("![{alt}]({path})"),
    }
}

#[derive(Serialize, Debug)]
pub struct Plan<'a> {
    pub version: u32,
    pub pages: Vec<Vec<Block<'a>>>,
    pub warning: Option<String>,
    /// Point sizes for h1, h2 and body text, shared by the Word view and the slides.
    pub sizes: [i64; 3],
}

/// Default point sizes for h1, h2 and body text.
pub const SIZES: [i64; 3] = [40, 29, 19];

/// The document's style line, `<!-- can:style h1=40 h2=29 body=19 -->`, on a line of its own.
/// Word readers do not show it. Returns None for any other line.
pub fn style(line: &str) -> Option<[i64; 3]> {
    let body = line
        .trim()
        .strip_prefix("<!-- can:style ")?
        .strip_suffix("-->")?;
    let mut sizes = SIZES;
    for pair in body.split_whitespace() {
        let (key, value) = pair.split_once('=')?;
        let slot = ["h1", "h2", "body"].iter().position(|k| *k == key)?;
        sizes[slot] = value.parse().ok().filter(|v| (8..=120).contains(v))?;
    }
    Some(sizes)
}

/// Write the style line.
pub fn style_line(sizes: [i64; 3]) -> String {
    let [h1, h2, body] = sizes;
    format!("<!-- can:style h1={h1} h2={h2} body={body} -->")
}

/// Split `**bold**` and `*italic*` into runs of (text, bold, italic). Unbalanced markers stay literal.
pub fn runs(text: &str) -> Vec<(&str, bool, bool)> {
    let mut out = Vec::new();
    let (mut bold, mut italic, mut from, mut i) = (false, false, 0, 0);
    let bytes = text.as_bytes();
    while i < bytes.len() {
        if bytes[i] == b'*' {
            let double = bytes.get(i + 1) == Some(&b'*');
            if from < i {
                out.push((&text[from..i], bold, italic));
            }
            if double {
                bold = !bold;
                i += 2;
            } else {
                italic = !italic;
                i += 1;
            }
            from = i;
        } else {
            i += 1;
        }
    }
    if bold || italic {
        return vec![(text, false, false)];
    }
    if from < text.len() {
        out.push((&text[from..], bold, italic));
    }
    out
}

/// The number of an ordered list line such as `12. text`, and the prefix length.
pub fn numbered(line: &str) -> Option<(u32, usize)> {
    let digits = line.bytes().take_while(u8::is_ascii_digit).count();
    if !(1..=3).contains(&digits) || !line[digits..].starts_with(". ") {
        return None;
    }
    Some((line[..digits].parse().ok()?, digits + 2))
}

#[derive(Serialize, Debug)]
pub struct Block<'a> {
    pub line: usize,
    pub source: usize,
    pub start: usize,
    pub length: usize,
    pub role: &'static str,
    pub text: &'a str,
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
    pub size: i64,
    /// True when the user placed this object freely; the flow layout ignores it.
    pub placed: bool,
    /// The number of an ordered list item, 0 otherwise.
    pub number: u32,
    #[serde(skip)]
    weight: i64,
}

/// Keep a placed object wholly on the 960 × 540 slide, shrinking it (aspect kept) when larger,
/// so nothing can be lost off the edge.
pub fn inside([x, y, w, h]: [i64; 4]) -> [i64; 4] {
    let scale = (960.0 / w as f64).min(540.0 / h as f64).min(1.0);
    let (w, h) = (
        ((w as f64) * scale).round().max(1.0) as i64,
        ((h as f64) * scale).round().max(1.0) as i64,
    );
    [x.clamp(0, 960 - w), y.clamp(0, 540 - h), w, h]
}

fn indent(role: &str) -> i64 {
    match role {
        "list" => 23,
        "number" => 34,
        _ => 0,
    }
}

fn layout(page: &mut [Block<'_>]) -> bool {
    let title = page[0].role.starts_with('h');
    let pictures = page
        .iter()
        .filter(|b| b.role == "image" && !b.placed)
        .count() as i64;
    let image = pictures > 0;
    let alone = page.iter().filter(|b| !b.placed).count() as i64 == pictures + i64::from(title);
    let mut y = 44;
    let mut slot = 0;
    for b in page {
        if b.placed {
            if b.role != "image" {
                // A placed text box grows downward when its text needs more room.
                let width = (b.width - indent(b.role)).max(20) * 10;
                let rows = ((b.weight * b.size + width - 1) / width).max(1);
                b.height = b.height.max(rows * (b.size * 3 / 2) + 10);
            }
            continue;
        }
        if b.role == "image" {
            // Automatic pictures share the picture area: a row when alone, else a column or a 2 × 2 grid.
            let (x0, y0) = (if alone { 52 } else { 490 }, if title { 150 } else { 44 });
            let (w, h) = (908 - x0, 490 - y0);
            let (cols, rows) = match (alone, pictures) {
                (true, n) => (n, 1),
                (false, n) if n <= 2 => (1, n),
                _ => (2, 2),
            };
            let gap = 16;
            let (cw, ch) = ((w - gap * (cols - 1)) / cols, (h - gap * (rows - 1)) / rows);
            b.x = x0 + (slot % cols) * (cw + gap);
            b.y = y0 + (slot / cols) * (ch + gap);
            (b.width, b.height) = (cw, ch);
            slot += 1;
            continue;
        }
        let heading = b.role.starts_with('h');
        b.width = if image && !heading { 404 } else { 856 };
        let width = (b.width - indent(b.role)) * 10;
        let rows = ((b.weight * b.size + width - 1) / width).max(1);
        b.y = y;
        b.height = rows * (b.size * 3 / 2) + 10;
        y += b.height;
        if y > 500 || (heading && image && y > 146) {
            return false;
        }
        y += if heading { 22 } else { 10 };
    }
    true
}

pub fn plan(md: &str) -> Plan<'_> {
    let mut pages = Vec::new();
    let mut current: Vec<Block<'_>> = Vec::new();
    let mut warning = None;
    let mut offset = 0;
    let sizes = md.lines().filter_map(style).next_back().unwrap_or(SIZES);
    for (i, raw) in md.split_inclusive('\n').enumerate() {
        let line = raw.trim_end_matches(['\r', '\n']);
        let base = offset;
        offset += raw.encode_utf16().count();
        if line.trim().is_empty() || style(line).is_some() {
            continue;
        }
        let brk = line == "---" || line.trim() == PAGE;
        if ["\x60\x60\x60", "~~~", "<!--", "|", "### "]
            .iter()
            .any(|p| line.starts_with(p))
            && line.trim() != PAGE
            || (i == 0 && line == "---")
        {
            warning.get_or_insert_with(|| format!("第 {} 行的結構無法以基本版式匯出", i + 1));
        }
        let [h1, h2, normal] = sizes;
        let number = numbered(line);
        let (role, prefix, size) = if line.starts_with("# ") {
            ("h1", 2, h1)
        } else if line.starts_with("## ") {
            ("h2", 3, h2)
        } else if line.starts_with("- ") {
            ("list", 2, normal)
        } else if let Some((_, prefix)) = number {
            ("number", prefix, normal)
        } else if line.starts_with("![") {
            ("image", 0, 0)
        } else {
            ("body", 0, normal)
        };
        // An automatic picture gets a slide of its own next to text; placed pictures share a slide.
        let auto_image = role == "image" && image(line).is_some_and(|i| i.place.is_none());
        if !current.is_empty()
            && (brk
                || role.starts_with('h')
                || current.len() >= 20
                // Up to four automatic pictures share a slide.
                || (auto_image
                    && current
                        .iter()
                        .filter(|b| b.role == "image" && !b.placed)
                        .count()
                        >= MAX_PICTURES))
        {
            pages.push(std::mem::take(&mut current));
        }
        if brk {
            continue;
        }
        if pages.len() >= MAX_SLIDES {
            warning = Some("超過 1500 頁，請拆分文稿".into());
            break;
        }
        let (body, place) = if role == "image" {
            (line, image(line).and_then(|i| i.place))
        } else {
            marker(line)
        };
        let text = body.get(prefix..).unwrap_or_default();
        let weight = text
            .chars()
            .map(|c| match c {
                '*' => 0,
                '\t' => 24,
                c if c.is_ascii() => 6,
                _ => 11,
            })
            .sum();
        current.push(Block {
            line: i,
            source: base,
            start: base + prefix,
            length: text.encode_utf16().count(),
            role,
            text,
            x: 52,
            y: 0,
            width: 0,
            height: 0,
            size,
            placed: place.is_some(),
            number: if role == "number" {
                number.map_or(0, |n| n.0)
            } else {
                0
            },
            weight,
        });
        if let (Some(rect), Some(b)) = (place, current.last_mut()) {
            (b.x, b.y, b.width, b.height) = inside(rect).into();
        }
        if !layout(&mut current) {
            if current.len() > 1 {
                let last = current.pop().unwrap();
                layout(&mut current);
                pages.push(std::mem::take(&mut current));
                if pages.len() >= MAX_SLIDES {
                    warning = Some("超過 1500 頁，請拆分文稿".into());
                    break;
                }
                current.push(last);
            }
            if !layout(&mut current) {
                warning
                    .get_or_insert_with(|| format!("第 {} 行過長，請在 Word 分段後再匯出", i + 1));
            }
        }
    }
    if !current.is_empty() {
        pages.push(current)
    }
    Plan {
        version: 1,
        pages,
        warning,
        sizes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn utf16_spans() {
        let p = plan("# 🌳\r\n\r\n- 文字\r\n---\n## B");
        assert_eq!(p.pages.len(), 2);
        let b = &p.pages[0][1];
        assert_eq!((b.line, b.start, b.length, b.text), (2, 10, 2, "文字"));
        assert_eq!(p.pages[1][0].start, 21);
    }
    #[test]
    fn flow_preserves_content() {
        let src = "段落\n".repeat(25) + "![x](assets/1.png)\n![y](assets/2.png)";
        let p = plan(&src);
        assert!(p.warning.is_none());
        assert_eq!(p.pages.iter().flatten().count(), 27);
        assert!(p
            .pages
            .iter()
            .all(
                |pg| pg.iter().filter(|b| b.role == "image").count() <= MAX_PICTURES
                    && pg.iter().all(|b| b.y + b.height <= 500)
            ));
    }
    #[test]
    fn automatic_pictures_share_a_slide_without_overlap() {
        let pics = |n: usize| {
            (0..n)
                .map(|i| format!("![p](assets/{i}.png)"))
                .collect::<Vec<_>>()
                .join("\n\n")
        };
        for (src, slides) in [
            (format!("# T\n\n{}", pics(2)), 1),
            (format!("# T\n\n文字\n\n{}", pics(4)), 1),
            (format!("# T\n\n{}", pics(5)), 2),
        ] {
            let p = plan(&src);
            assert_eq!(p.pages.len(), slides, "{src}");
            let boxes: Vec<_> = p.pages[0].iter().filter(|b| b.role == "image").collect();
            for (i, a) in boxes.iter().enumerate() {
                assert!(a.x >= 52 && a.x + a.width <= 908 && a.y + a.height <= 490);
                for b in &boxes[i + 1..] {
                    let apart = a.x + a.width <= b.x
                        || b.x + b.width <= a.x
                        || a.y + a.height <= b.y
                        || b.y + b.height <= a.y;
                    assert!(apart, "{src}");
                }
            }
        }
    }
    #[test]
    fn placed_images_keep_their_position_and_free_the_text() {
        let line = image_line("圖", "assets/a.png", Some([600, -20, 300, 200]));
        assert_eq!(line, "![圖](assets/a.png \"can:600,-20,300,200\")");
        assert_eq!(
            image(&line),
            Some(Image {
                alt: "圖",
                path: "assets/a.png",
                place: Some([600, -20, 300, 200])
            })
        );
        assert_eq!(image("![x](assets/a.png)").unwrap().place, None);
        assert!(image("![x](assets/a.png \"other\")").is_none());
        assert!(image("![x](assets/a.png \"can:1,2,0,4\")").is_none());
        let src = format!("# T\n\n正文\n\n{line}");
        let p = plan(&src);
        assert_eq!(p.pages.len(), 1);
        let pic = &p.pages[0][2];
        assert!(pic.placed);
        // Off-slide parts are pulled back onto the slide.
        assert_eq!((pic.x, pic.y, pic.width, pic.height), (600, 0, 300, 200));
        assert_eq!(inside([409, 516, 418, 418]), [409, 122, 418, 418]);
        assert_eq!(inside([0, 0, 1920, 540]), [0, 0, 960, 270]);
        assert_eq!(p.pages[0][1].width, 856);
        let auto = plan("# T\n\n正文\n\n![x](assets/a.png)");
        assert_eq!(auto.pages[0][1].width, 404);
    }
    #[test]
    fn placed_text_keeps_position_and_hides_the_marker() {
        let src = format!(
            "# 標題{}\n\n正文{}",
            marker_text([500, 300, 400, 40]),
            marker_text([60, 400, 200, 30])
        );
        let p = plan(&src);
        let (title, body) = (&p.pages[0][0], &p.pages[0][1]);
        assert_eq!((title.text, title.start, title.length), ("標題", 2, 2));
        assert!(title.placed && body.placed);
        assert_eq!(
            (title.x, title.y, title.width, title.height),
            (500, 300, 400, 70)
        );
        assert_eq!(
            (body.text, body.x, body.y, body.width),
            ("正文", 60, 400, 200)
        );
        assert_eq!(
            marker("a <!-- can:1,2,3 -->"),
            ("a <!-- can:1,2,3 -->", None)
        );
        assert_eq!(marker("a <!-- note -->").1, None);
        // Placed pictures share a slide; an explicit hidden break still separates them.
        let two =
            "# T\n\n![a](assets/a.png \"can:1,1,10,10\")\n\n![b](assets/b.png \"can:20,1,10,10\")";
        assert_eq!(plan(two).pages.len(), 1);
        let split = two.replace("\n\n![b]", &format!("\n\n{PAGE}\n\n![b]"));
        let p = plan(&split);
        assert_eq!(p.pages.len(), 2);
        assert!(p.warning.is_none());
        assert_eq!(
            plan("![a](assets/a.png)\n\n![b](assets/b.png)").pages.len(),
            1
        );
    }
    #[test]
    fn formatting_numbers_and_style_sizes() {
        assert_eq!(
            runs("a **b** *c*"),
            vec![
                ("a ", false, false),
                ("b", true, false),
                (" ", false, false),
                ("c", false, true)
            ]
        );
        assert_eq!(runs("2 * 3"), vec![("2 * 3", false, false)]);
        assert_eq!(numbered("12. 項目"), Some((12, 4)));
        assert_eq!(numbered("2024.12"), None);
        let src = format!("# 標題\n\n3. 第三\n\n正文\n\n{}", style_line([48, 30, 24]));
        let p = plan(&src);
        assert_eq!(p.sizes, [48, 30, 24]);
        let b = &p.pages[0];
        assert_eq!(b.len(), 3);
        assert_eq!(
            (b[0].size, b[1].role, b[1].number, b[1].text, b[2].size),
            (48, "number", 3, "第三", 24)
        );
        assert!(p.warning.is_none());
        assert_eq!(style("<!-- can:style h1=999 -->"), None);
    }
    #[test]
    fn reports_invalid_without_losing_text() {
        let s = "字".repeat(5000);
        let p = plan(&s);
        assert!(p.warning.is_some());
        assert_eq!(p.pages[0][0].text, s);
        assert!(plan("   \n").pages.is_empty());
    }
}
