//! Pure, versioned Word/Slides projection. Coordinates are in points on a
//! 960 × 540 slide. UTF-16 spans refer to the input, excluding structural prefixes.
use serde::Serialize;

pub const MAX_SLIDES: usize = 1500;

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
    #[serde(skip)]
    weight: i64,
}

fn layout(page: &mut [Block<'_>]) -> bool {
    let title = page[0].role.starts_with('h');
    let image = page.iter().any(|b| b.role == "image" && !b.placed);
    let alone = page.iter().filter(|b| !b.placed).count() == 1 + usize::from(title);
    let mut y = 44;
    for b in page {
        if b.placed {
            if b.role != "image" {
                // A placed text box grows downward when its text needs more room.
                let width = (b.width - if b.role == "list" { 23 } else { 0 }).max(20) * 10;
                let rows = ((b.weight * b.size + width - 1) / width).max(1);
                b.height = b.height.max(rows * (b.size * 3 / 2) + 10);
            }
            continue;
        }
        if b.role == "image" {
            b.x = if alone { 52 } else { 490 };
            b.y = if title { 150 } else { 44 };
            b.width = 908 - b.x;
            b.height = 490 - b.y;
            continue;
        }
        let heading = b.role.starts_with('h');
        b.width = if image && !heading { 404 } else { 856 };
        let width = (b.width - if b.role == "list" { 23 } else { 0 }) * 10;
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
    for (i, raw) in md.split_inclusive('\n').enumerate() {
        let line = raw.trim_end_matches(['\r', '\n']);
        let base = offset;
        offset += raw.encode_utf16().count();
        if line.trim().is_empty() {
            continue;
        }
        if ["\x60\x60\x60", "~~~", "<!--", "|", "### "]
            .iter()
            .any(|p| line.starts_with(p))
            || (i == 0 && line == "---")
        {
            warning.get_or_insert_with(|| format!("第 {} 行的結構無法以基本版式匯出", i + 1));
        }
        let (role, prefix, size) = if line.starts_with("# ") {
            ("h1", 2, 40)
        } else if line.starts_with("## ") {
            ("h2", 3, 29)
        } else if line.starts_with("- ") {
            ("list", 2, 19)
        } else if line.starts_with("![") {
            ("image", 0, 0)
        } else {
            ("body", 0, 19)
        };
        if !current.is_empty()
            && (line == "---"
                || role.starts_with('h')
                || current.len() >= 20
                // One picture per slide, placed or not, so moving one never reflows the others.
                || (role == "image" && current.iter().any(|b| b.role == "image")))
        {
            pages.push(std::mem::take(&mut current));
        }
        if line == "---" {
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
            weight,
        });
        if let (Some([x, y, w, h]), Some(b)) = (place, current.last_mut()) {
            (b.x, b.y, b.width, b.height) = (x, y, w, h);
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
            .all(|pg| pg.iter().filter(|b| b.role == "image").count() <= 1
                && pg.iter().all(|b| b.y + b.height <= 500)));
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
        assert_eq!((pic.x, pic.y, pic.width, pic.height), (600, -20, 300, 200));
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
        // Placing a picture never pulls the next picture onto its slide.
        let two = "# T\n\n![a](assets/a.png \"can:1,1,10,10\")\n\n![b](assets/b.png)";
        assert_eq!(plan(two).pages.len(), 2);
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
