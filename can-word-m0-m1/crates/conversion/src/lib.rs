//! Pure, versioned Word/Slides projection. Coordinates are in points on a
//! 960 × 540 slide. UTF-16 spans refer to the input, excluding structural prefixes.
use serde::Serialize;

pub const MAX_SLIDES: usize = 1500;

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
    #[serde(skip)]
    weight: i64,
}

fn layout(page: &mut [Block<'_>]) -> bool {
    let title = page[0].role.starts_with('h');
    let image = page.iter().any(|b| b.role == "image");
    let alone = page.len() == 1 + usize::from(title);
    let mut y = 44;
    for b in page {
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
        let text = &line[prefix..];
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
            weight,
        });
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
    fn reports_invalid_without_losing_text() {
        let s = "字".repeat(5000);
        let p = plan(&s);
        assert!(p.warning.is_some());
        assert_eq!(p.pages[0][0].text, s);
        assert!(plan("   \n").pages.is_empty());
    }
}
