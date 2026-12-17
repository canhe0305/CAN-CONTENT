//! Pure, versioned Word/Slides projection. Coordinates are in points on a
//! 960 × 540 slide. UTF-16 spans refer to the input, excluding structural prefixes.
//!
//! The slides read Markdown with the same parser as the Word (DOCX) projection, `can_format`,
//! so every block Word understands (headings 1–6, paragraphs, lists, tables, page breaks,
//! Word image directives) and every inline mark (bold, italic, strikethrough, underline,
//! superscript, subscript, colour, links) has one meaning in both views.
use can_format::{Document, Inline, Kind};
use serde::{Deserialize, Serialize};

pub const MAX_SLIDES: usize = 1500;

/// Automatic pictures laid out together on one slide.
pub const MAX_PICTURES: usize = 4;

/// An explicit slide break that Word and DOCX do not show (`---` is a visible rule in Word).
pub const PAGE: &str = "<!-- can:page -->";
/// Per-slide switch hiding all Word-derived speaker notes so only custom `<!-- can:note ... -->`
/// prompts appear in the slide card, presenter screen and PPTX notesSlide.
pub const OWN_NOTES: &str = "<!-- can:notes=own -->";
/// Trailing mark of a paragraph kept in Word only: off the slide, in the speaker notes.
pub const NOTES: &str = " <!-- can:notes -->";
/// A text box only on the slide, not in the paper: `<!-- can:only x,y,w,h text -->`.
pub const ONLY: &str = "<!-- can:only ";
/// A presenter's note only on the slide: `<!-- can:note text -->`.
pub const NOTE: &str = "<!-- can:note ";
/// A coloured shape only on the slide: `<!-- can:shape x,y,w,h,RRGGBB[,ellipse][,front] -->`.
/// Shapes lie under the text unless `front`; of two shapes, the later line lies on top. One that
/// covers the whole slide (0,0,960,540) under the text is the slide's background.
pub const SHAPE: &str = "<!-- can:shape ";

/// A shape's fill (0xRRGGBB), outline (rectangle, rounded rectangle, ellipse, line or arrow),
/// border, opacity and layer. A line (or arrow) runs corner to corner of its rectangle, from the
/// top left, or from the bottom left when flipped; flat rectangles make straight lines. Its colour
/// is `fill`.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct Shape {
    pub fill: u32,
    pub ellipse: bool,
    pub front: bool,
    pub round: bool,
    pub line: bool,
    pub arrow: bool,
    /// An arrow pointing back, to the line's start.
    pub back: bool,
    pub flip: bool,
    /// Border colour, for filled shapes.
    pub stroke: Option<u32>,
    /// Border (or line) thickness in points.
    pub weight: u8,
    /// Opacity, 1–100 percent.
    pub alpha: u8,
}

impl Shape {
    pub fn filled(fill: u32) -> Self {
        Shape {
            fill,
            ellipse: false,
            front: false,
            round: false,
            line: false,
            arrow: false,
            back: false,
            flip: false,
            stroke: None,
            weight: 0,
            alpha: 100,
        }
    }
}

/// A shape line: its rectangle on the slide and its look.
pub fn shape_line(line: &str) -> Option<([i64; 4], Shape)> {
    let spec = line
        .trim_end_matches(['\r', '\n'])
        .strip_prefix(SHAPE)?
        .strip_suffix(" -->")?;
    let mut parts = spec.split(',');
    let mut rect = [0i64; 4];
    for v in &mut rect {
        *v = parts.next()?.trim().parse().ok()?;
    }
    let hex = parts.next()?;
    if !valid(&rect) || hex.len() != 6 {
        return None;
    }
    let mut shape = Shape::filled(u32::from_str_radix(hex, 16).ok()?);
    for flag in parts {
        match flag {
            "ellipse" => shape.ellipse = true,
            "front" => shape.front = true,
            "round" => shape.round = true,
            "line" => shape.line = true,
            "arrow" => (shape.line, shape.arrow) = (true, true),
            "flip" => shape.flip = true,
            "back" => shape.back = true,
            _ => {
                let (key, value) = flag.split_once('=')?;
                match key {
                    "stroke" if value.len() == 6 => {
                        shape.stroke = Some(u32::from_str_radix(value, 16).ok()?)
                    }
                    "weight" => {
                        shape.weight = value.parse().ok().filter(|w| (1..=48).contains(w))?
                    }
                    "alpha" => {
                        shape.alpha = value.parse().ok().filter(|a| (1..=100).contains(a))?
                    }
                    _ => return None,
                }
            }
        }
    }
    if shape.line && shape.weight == 0 {
        shape.weight = 3;
    }
    Some((rect, shape))
}

/// Drawing order on a slide: the background, shapes under the text, the text and pictures,
/// shapes over them. Equal layers keep the order of their lines.
pub fn layer(b: &Block<'_>) -> u8 {
    match b.shape {
        Some(s) if s.front => 3,
        Some(_) if (b.x, b.y, b.width, b.height) == (0, 0, 960, 540) => 0,
        Some(_) => 1,
        None => 2,
    }
}
/// A long paragraph shows one sentence on its slide; the whole paragraph goes to the speaker
/// notes. A trailing ` <!-- can:point=K -->` picks the sentence (from 0), ` <!-- can:point=full -->`
/// shows the whole paragraph, ` <!-- can:point:text -->` shows the writer's own words.
pub const POINT: &str = " <!-- can:point";
/// Paragraphs at least this long (characters) are condensed by default.
pub const LONG: usize = 80;

/// A slide-only line: its position (None for a note), and where its text starts and ends in it.
pub fn slide_line(line: &str) -> Option<(Option<[i64; 4]>, usize, usize)> {
    // One space before `-->` belongs to the comment; spaces the writer typed are kept.
    let body = line.trim_end_matches(['\r', '\n']).strip_suffix("-->")?;
    let end = body.strip_suffix(' ').unwrap_or(body).len();
    if let Some(rest) = body.strip_prefix(ONLY) {
        let (coords, _) = rest.split_once(' ').unwrap_or((rest.trim_end(), ""));
        // x,y,w,h and, optionally, the alignment.
        let numbers = match coords.rsplit_once(',') {
            Some((head, tail)) if ALIGNS.contains(&tail) => head,
            _ => coords,
        };
        let v: Vec<i64> = numbers
            .split(',')
            .map(|n| n.trim().parse().ok())
            .collect::<Option<_>>()?;
        let place = <[i64; 4]>::try_from(v).ok().filter(valid)?;
        let start = (ONLY.len() + coords.len() + 1).min(end);
        return Some((Some(place), start, end.max(start)));
    }
    body.strip_prefix(NOTE)
        .map(|_| (None, NOTE.len().min(end), end.max(NOTE.len().min(end))))
}

/// How a paragraph is condensed on its slide.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Choice<'a> {
    Sentence(usize),
    Full,
    /// The slide's own words, and a hash of the Word text they were written from (`~hhhhhhhh:`).
    Own(&'a str, Option<u32>),
}

/// FNV-1a over UTF-8: notices when the Word text under the slide's own words has changed.
pub fn text_hash(text: &str) -> u32 {
    text.bytes().fold(0x811c_9dc5u32, |h, b| {
        (h ^ u32::from(b)).wrapping_mul(0x0100_0193)
    })
}

/// Runs of slide text, where `<br>` is a line break (comments hold one line).
pub fn slide_spans(text: &str) -> Vec<Span> {
    let mut out = Vec::new();
    for (i, line) in text.split("<br>").enumerate() {
        if i > 0 {
            push_span(&mut out, Span::plain("\n"));
        }
        for s in spans(line) {
            push_span(&mut out, s);
        }
    }
    out
}

/// Alignment of text on its slide only: a trailing ` <!-- can:align=center -->`.
pub const ALIGNS: [&str; 4] = ["left", "center", "right", "justify"];

fn align_mark(line: &str) -> (&str, Option<&'static str>) {
    let found = line.strip_suffix(" -->").and_then(|rest| {
        let at = rest.rfind(" <!-- can:align=")?;
        let value = &rest[at + 16..];
        ALIGNS
            .iter()
            .copied()
            .find(|a| *a == value)
            .map(|a| (&line[..at], a))
    });
    match found {
        Some((text, a)) => (text, Some(a)),
        None => (line, None),
    }
}

/// Font size on the slide only: a trailing ` <!-- can:size=24 -->` (6–200 slide points).
fn size_mark(line: &str) -> (&str, Option<i64>) {
    let found = line.strip_suffix(" -->").and_then(|rest| {
        let at = rest.rfind(" <!-- can:size=")?;
        let value: i64 = rest[at + 15..].parse().ok()?;
        (6..=200).contains(&value).then_some((&line[..at], value))
    });
    match found {
        Some((text, sz)) => (text, Some(sz)),
        None => (line, None),
    }
}

/// The slide-only marks after a text line's words (the position already taken off), in any
/// order: how it is condensed, its alignment, and its slide-only font size.
pub fn slide_marks(line: &str) -> (&str, Option<Choice<'_>>, Option<&'static str>, Option<i64>) {
    let (mut text, mut choice, mut align, mut size) = (line, None, None, None);
    loop {
        if choice.is_none() {
            if let (t, Some(c)) = point(text) {
                (text, choice) = (t, Some(c));
                continue;
            }
        }
        if align.is_none() {
            if let (t, Some(a)) = align_mark(text) {
                (text, align) = (t, Some(a));
                continue;
            }
        }
        if size.is_none() {
            if let (t, Some(s)) = size_mark(text) {
                (text, size) = (t, Some(s));
                continue;
            }
        }
        return (text, choice, align, size);
    }
}

/// Split a trailing point marker from a text line.
pub fn point(line: &str) -> (&str, Option<Choice<'_>>) {
    let Some(rest) = line.strip_suffix(" -->") else {
        return (line, None);
    };
    let Some(at) = rest.rfind(POINT) else {
        return (line, None);
    };
    let spec = &rest[at + POINT.len()..];
    // The words never hold a comment's end: one that does runs into the next mark.
    if spec.contains("-->") {
        return (line, None);
    }
    let choice = if let Some(own) = spec.strip_prefix(':') {
        Choice::Own(own, None)
    } else if let Some((hash, own)) = spec.strip_prefix('~').and_then(|s| s.split_once(':')) {
        match u32::from_str_radix(hash, 16) {
            Ok(h) => Choice::Own(own, Some(h)),
            Err(_) => return (line, None),
        }
    } else if spec == "=full" {
        Choice::Full
    } else if let Some(Ok(k)) = spec.strip_prefix('=').map(str::parse) {
        Choice::Sentence(k)
    } else {
        return (line, None);
    };
    (&line[..at], Some(choice))
}

/// Whether a `.` at `chars[dot]` ends an abbreviation or caption/section number (like `Figure 2.`,
/// `e.g.`, `Dr.`, `et al.`) rather than a sentence.
fn is_non_terminal_dot(chars: &[char], from: usize, dot: usize) -> bool {
    // Only protect dots followed by whitespace (a dot at the very end of the paragraph ends it).
    if chars.get(dot + 1).is_none_or(|n| !n.is_whitespace()) {
        return false;
    }
    let mut tok_start = dot;
    while tok_start > from && !chars[tok_start - 1].is_whitespace() {
        tok_start -= 1;
    }
    let raw: String = chars[tok_start..dot].iter().collect();
    let word = raw.trim_start_matches(['(', '[', '"', '\'', '“', '‘', '「', '（']);
    if word.is_empty() {
        return false;
    }
    // Chained abbreviations such as `e.g.`, `i.e.`, `Ph.D.`, `U.S.`.
    if word.contains('.') && word.chars().any(|c| c.is_ascii_alphabetic()) {
        return true;
    }
    // Single-letter initials (`J. Smith`, `A. Turing`).
    if word.chars().count() == 1 && word.chars().all(|c| c.is_ascii_alphabetic()) {
        return true;
    }
    let lower = word.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "fig"
            | "figs"
            | "tab"
            | "tabs"
            | "no"
            | "nos"
            | "vol"
            | "vols"
            | "ch"
            | "sec"
            | "p"
            | "pp"
            | "ed"
            | "eds"
            | "al"
            | "etc"
            | "vs"
            | "dr"
            | "mr"
            | "mrs"
            | "ms"
            | "prof"
            | "jr"
            | "sr"
            | "st"
            | "inc"
            | "ltd"
            | "co"
            | "jan"
            | "feb"
            | "mar"
            | "apr"
            | "jun"
            | "jul"
            | "aug"
            | "sep"
            | "sept"
            | "oct"
            | "nov"
            | "dec"
            | "cf"
            | "approx"
            | "est"
            | "dept"
            | "univ"
    ) {
        return true;
    }
    // Leading item/caption numbers such as `Figure 2. ...`, `Table 1. ...`, `Section 3. ...`, `1. ...`,
    // without catching years at the end of a sentence like `... published in 2023. Next ...`.
    let is_num = word.chars().all(|c| c.is_ascii_digit() || c == '.')
        && word.chars().any(|c| c.is_ascii_digit());
    let is_roman = !word.is_empty()
        && word.len() <= 5
        && word
            .chars()
            .all(|c| matches!(c, 'I' | 'V' | 'X' | 'L' | 'C'));
    if is_num || is_roman {
        let lead: String = chars[from..tok_start].iter().collect();
        let lead = lead.trim();
        if lead.is_empty() {
            return true;
        }
        let lead_lower = lead.trim_end_matches('.').to_ascii_lowercase();
        if matches!(
            lead_lower.as_str(),
            "figure"
                | "fig"
                | "table"
                | "tab"
                | "section"
                | "sec"
                | "chapter"
                | "ch"
                | "part"
                | "step"
                | "no"
                | "appendix"
                | "exhibit"
                | "plate"
                | "diagram"
                | "chart"
                | "box"
                | "case"
                | "item"
                | "圖"
                | "图"
                | "表"
        ) {
            return true;
        }
    }
    false
}

/// Where sentences end in a text, as character offsets.
fn sentences(text: &str) -> Vec<(usize, usize)> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut from = 0;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let end = match c {
            '。' | '！' | '？' | '!' | '?' | '；' => true,
            '.' => {
                chars.get(i + 1).is_none_or(|n| n.is_whitespace())
                    && !is_non_terminal_dot(&chars, from, i)
            }
            '\n' => true,
            _ => false,
        };
        i += 1;
        if end {
            // Closing quotes and brackets stay with their sentence.
            while i < chars.len() && matches!(chars[i], '」' | '』' | '）' | ')' | '"' | '”' | '’')
            {
                i += 1;
            }
            if chars[from..i].iter().any(|c| !c.is_whitespace()) {
                out.push((from, i));
            }
            from = i;
        }
    }
    if chars[from..].iter().any(|c| !c.is_whitespace()) {
        out.push((from, chars.len()));
    }
    // Footnote numbers and other short pieces are not sentences of their own.
    out.retain(|&(a, b)| chars[a..b].iter().filter(|c| !c.is_whitespace()).count() > 3);
    out
}

/// Collect the sentences not shown on the slide, in order, preserving paragraph breaks and spaces
/// between English sentences so speaker notes never repeat the sentence already on the canvas.
fn rest_sentences(
    spans: &[Span],
    joined: &str,
    found: &[(usize, usize)],
    shown: usize,
) -> Vec<Span> {
    let chars: Vec<char> = joined.chars().collect();
    let mut out = Vec::new();
    let mut prev_end: Option<usize> = None;
    for (idx, &(a, b)) in found.iter().enumerate() {
        if idx == shown {
            continue;
        }
        let piece = slice(spans, a, b);
        if piece.is_empty() {
            continue;
        }
        if let Some(pe) = prev_end {
            let between = &chars[pe.min(chars.len())..a.min(chars.len())];
            if between.contains(&'\n') {
                push_span(&mut out, Span::plain("\n"));
            } else {
                let last_ascii = out
                    .last()
                    .and_then(|s| s.text.chars().last())
                    .is_some_and(|c| c.is_ascii());
                let next_ascii = piece
                    .first()
                    .and_then(|s| s.text.chars().next())
                    .is_some_and(|c| c.is_ascii());
                if last_ascii || next_ascii {
                    push_span(&mut out, Span::plain(" "));
                }
            }
        }
        for s in piece {
            push_span(&mut out, s);
        }
        prev_end = Some(b);
    }
    out
}

/// The runs between two character offsets of their joined text, without surrounding spaces.
fn slice(spans: &[Span], from: usize, to: usize) -> Vec<Span> {
    let mut out = Vec::new();
    let mut at = 0;
    for s in spans {
        let n = s.text.chars().count();
        let (a, b) = (from.max(at), to.min(at + n));
        if a < b {
            let text: String = s.text.chars().skip(a - at).take(b - a).collect();
            push_span(&mut out, Span { text, ..s.clone() });
        }
        at += n;
    }
    if let Some(first) = out.first_mut() {
        first.text = first.text.trim_start().to_string();
    }
    if let Some(last) = out.last_mut() {
        last.text = last.text.trim_end().to_string();
    }
    out.retain(|s| !s.text.is_empty());
    out
}

/// How a paragraph shows on its slide when condensed.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct Point {
    /// The sentence shown, from 0.
    pub index: usize,
    /// Sentences to choose from.
    pub count: usize,
    /// The writer's own words are shown.
    #[serde(skip_serializing_if = "no")]
    pub own: bool,
    /// The whole paragraph is shown, by choice.
    #[serde(skip_serializing_if = "no")]
    pub off: bool,
    /// The Word text changed after the slide's own words were written.
    #[serde(skip_serializing_if = "no")]
    pub stale: bool,
}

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
    /// Slides (0-based) whose Word-derived speaker notes are suppressed in favour of custom prompts.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub own_notes: Vec<usize>,
    /// Colours and fonts of the slides only.
    pub theme: Theme,
}

/// The slides' look: background, text and title colours (0xRRGGBB), and the fonts of titles and
/// text by name (sans, serif, hei, kai). Written as `<!-- can:theme bg=FFFFFF ink=172927
/// title=172927 head=sans font=sans -->`; the paper does not use it.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct Theme {
    pub bg: u32,
    pub ink: u32,
    pub title: u32,
    pub head: &'static str,
    pub font: &'static str,
}

impl Default for Theme {
    fn default() -> Self {
        Self {
            bg: 0xFFFFFF,
            ink: 0x172927,
            title: 0x172927,
            head: "sans",
            font: "sans",
        }
    }
}

pub const FONTS: [&str; 4] = ["sans", "serif", "hei", "kai"];

/// Latin and East Asian typefaces for a font name, as PowerPoint and Keynote know them.
pub fn faces(font: &str) -> (&'static str, &'static str) {
    match font {
        "serif" => ("Georgia", "Songti TC"),
        "hei" => ("Helvetica Neue", "Heiti TC"),
        "kai" => ("Georgia", "Kaiti TC"),
        _ => ("Arial", "PingFang SC"),
    }
}

/// The theme line, on a line of its own; None for any other line.
pub fn theme(line: &str) -> Option<Theme> {
    let body = line
        .trim()
        .strip_prefix("<!-- can:theme ")?
        .strip_suffix("-->")?;
    let mut t = Theme::default();
    for pair in body.split_whitespace() {
        let (key, value) = pair.split_once('=')?;
        let colour = || {
            u32::from_str_radix(value, 16)
                .ok()
                .filter(|_| value.len() == 6)
        };
        let font = || FONTS.iter().copied().find(|f| *f == value);
        match key {
            "bg" => t.bg = colour()?,
            "ink" => t.ink = colour()?,
            "title" => t.title = colour()?,
            "head" => t.head = font()?,
            "font" => t.font = font()?,
            _ => return None,
        }
    }
    Some(t)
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

/// A run of text with the marks Word gives it.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq, Eq)]
#[serde(default)]
pub struct Span {
    pub text: String,
    #[serde(skip_serializing_if = "no")]
    pub bold: bool,
    #[serde(skip_serializing_if = "no")]
    pub italic: bool,
    #[serde(skip_serializing_if = "no")]
    pub strike: bool,
    #[serde(skip_serializing_if = "no")]
    pub underline: bool,
    #[serde(skip_serializing_if = "no")]
    pub sup: bool,
    #[serde(skip_serializing_if = "no")]
    pub sub: bool,
    /// 0xRRGGBB.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<u32>,
    /// Background, 0xRRGGBB; `<mark>` is yellow.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlight: Option<u32>,
    /// Its own point size, `<span style="font-size:24pt">`: in Word as on the slide.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u16>,
    /// Its own typeface, `<span style="font-family:Songti TC">`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
}

fn no(value: &bool) -> bool {
    !*value
}

impl Span {
    pub fn plain(text: &str) -> Self {
        Self {
            text: text.into(),
            ..Self::default()
        }
    }
    /// Same marks, any text.
    pub fn same_marks(&self, other: &Span) -> bool {
        (
            self.bold,
            self.italic,
            self.strike,
            self.underline,
            self.sup,
            self.sub,
            self.color,
            self.highlight,
            self.size,
            &self.font,
            &self.link,
        ) == (
            other.bold,
            other.italic,
            other.strike,
            other.underline,
            other.sup,
            other.sub,
            other.color,
            other.highlight,
            other.size,
            &other.font,
            &other.link,
        )
    }
}

/// Append, merging with the previous run when the marks are the same.
pub fn push_span(out: &mut Vec<Span>, span: Span) {
    if span.text.is_empty() {
        return;
    }
    match out.last_mut() {
        Some(last) if last.same_marks(&span) => last.text.push_str(&span.text),
        _ => out.push(span),
    }
}

/// Runs from Word's inline model. Hard breaks become "\n"; inline pictures are left out.
pub fn from_inlines(items: &[Inline]) -> Vec<Span> {
    fn walk(items: &[Inline], link: Option<&str>, out: &mut Vec<Span>) {
        for item in items {
            match item {
                Inline::Text(text, m) => push_span(
                    out,
                    Span {
                        text: text.clone(),
                        bold: m.bold,
                        italic: m.italic,
                        strike: m.strike,
                        underline: m.underline,
                        sup: m.superscript,
                        sub: m.subscript,
                        color: m.color_rgb,
                        highlight: m.background_rgb,
                        size: m.size_half_pt.map(|h| h.div_ceil(2)),
                        font: m.font_family.clone(),
                        link: link.map(str::to_owned),
                    },
                ),
                Inline::Break => push_span(
                    out,
                    Span {
                        link: link.map(str::to_owned),
                        ..Span::plain("\n")
                    },
                ),
                Inline::Link { url, content, .. } => walk(content, Some(url), out),
                Inline::Image(_) => {}
                // A footnote reference shows its label raised; the note itself stays in Word.
                Inline::Footnote(label) => push_span(
                    out,
                    Span {
                        sup: true,
                        ..Span::plain(label)
                    },
                ),
            }
        }
    }
    let mut out = Vec::new();
    walk(items, None, &mut out);
    out
}

/// The runs of one paragraph of inline Markdown, read as Word reads it. Text Word cannot read
/// as inline Markdown stays literal.
pub fn spans(text: &str) -> Vec<Span> {
    if text.is_empty() {
        return Vec::new();
    }
    can_format::inline_content(text)
        .map(|items| from_inlines(&items))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| vec![Span::plain(text)])
}

fn merged(spans: &[Span]) -> Vec<Span> {
    let mut out = Vec::new();
    for s in spans {
        push_span(&mut out, s.clone());
    }
    out
}

/// Markdown for runs, the inverse of [`spans`]: plain where that reads back the same,
/// with punctuation escaped otherwise.
pub fn markup(runs: &[Span]) -> String {
    let want = merged(runs);
    let plain = write_runs(&want, false);
    if spans(&plain) == want {
        return plain;
    }
    write_runs(&want, true)
}

fn write_runs(runs: &[Span], escape: bool) -> String {
    let mut out = String::new();
    let mut i = 0;
    while i < runs.len() {
        let link = &runs[i].link;
        let j = i + runs[i..].iter().take_while(|s| &s.link == link).count();
        let inner: String = runs[i..j].iter().map(|s| write_run(s, escape)).collect();
        match link {
            Some(url) => out.push_str(&format!("[{inner}]({url})")),
            None => out.push_str(&inner),
        }
        i = j;
    }
    out
}

fn write_run(s: &Span, escape: bool) -> String {
    if s.text.contains('\n') {
        return s
            .text
            .split('\n')
            .map(|piece| {
                write_run(
                    &Span {
                        text: piece.into(),
                        ..s.clone()
                    },
                    escape,
                )
            })
            .collect::<Vec<_>>()
            .join("  \n");
    }
    let core = s.text.trim();
    if core.is_empty() {
        return s.text.clone();
    }
    let lead = &s.text[..s.text.len() - s.text.trim_start().len()];
    let trail = &s.text[s.text.trim_end().len()..];
    let mut t: String = if escape {
        core.chars()
            .flat_map(|c| {
                let e = matches!(c, '\\' | '*' | '_' | '~' | '[' | ']' | '<' | '>' | '`');
                e.then_some('\\').into_iter().chain([c])
            })
            .collect()
    } else {
        core.into()
    };
    if s.sup {
        t = format!("<sup>{t}</sup>");
    } else if s.sub {
        t = format!("<sub>{t}</sub>");
    }
    if s.underline {
        t = format!("<u>{t}</u>");
    }
    if let Some(c) = s.color {
        t = format!("<span style=\"color:#{c:06X}\">{t}</span>");
    }
    if let Some(pt) = s.size {
        t = format!("<span style=\"font-size:{pt}pt\">{t}</span>");
    }
    if let Some(face) = &s.font {
        t = format!("<span style=\"font-family:{face}\">{t}</span>");
    }
    match s.highlight {
        Some(can_format::HIGHLIGHT) => t = format!("<mark>{t}</mark>"),
        Some(c) => t = format!("<span style=\"background-color:#{c:06X}\">{t}</span>"),
        None => {}
    }
    if s.strike {
        t = format!("~~{t}~~");
    }
    let m = match (s.bold, s.italic) {
        (true, true) => "***",
        (true, false) => "**",
        (false, true) => "*",
        _ => "",
    };
    format!("{lead}{m}{t}{m}{trail}")
}

/// The number of an ordered list line such as `12. text`, and the prefix length.
pub fn numbered(line: &str) -> Option<(u32, usize)> {
    let digits = line.bytes().take_while(u8::is_ascii_digit).count();
    if !(1..=3).contains(&digits) || !line[digits..].starts_with(". ") {
        return None;
    }
    Some((line[..digits].parse().ok()?, digits + 2))
}

/// Where formatted text sits in the source, in UTF-16 units from the block's start, so the Word
/// view can style the Markdown it shows. Characters of the block outside every mark are syntax.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct Mark {
    pub at: usize,
    pub len: usize,
    #[serde(flatten)]
    pub style: Span,
}

/// The marks of one paragraph of inline Markdown; empty when Word reads it as literal text.
pub fn marks(text: &str) -> Vec<Mark> {
    let Some(pieces) = can_format::inline_marks(text) else {
        return Vec::new();
    };
    pieces
        .into_iter()
        .map(|(range, m, link)| Mark {
            at: text[..range.start].encode_utf16().count(),
            len: text[range].encode_utf16().count(),
            style: Span {
                text: String::new(),
                bold: m.bold,
                italic: m.italic,
                strike: m.strike,
                underline: m.underline,
                sup: m.superscript,
                sub: m.subscript,
                color: m.color_rgb,
                highlight: m.background_rgb,
                size: m.size_half_pt.map(|h| h.div_ceil(2)),
                font: m.font_family.clone(),
                link,
            },
        })
        .collect()
}

/// The marks of a Markdown table's formatted cells, from the table's start, so the Word view can
/// style the words in its grid as in a paragraph. Cells of plain text have none.
pub fn table_marks(table: &str) -> Vec<Mark> {
    let mut out = Vec::new();
    let mut line_start = 0;
    for line in table.split_inclusive('\n') {
        let row = line.trim_end_matches(['\n', '\r']);
        // The cell borders: `|` not escaped as `\|`.
        let bytes = row.as_bytes();
        let pipes: Vec<usize> = (0..bytes.len())
            .filter(|&i| bytes[i] == b'|' && (i == 0 || bytes[i - 1] != b'\\'))
            .collect();
        let delimiter = row
            .chars()
            .all(|c| matches!(c, '|' | '-' | ':' | ' ' | '\t'));
        if !delimiter {
            for pair in pipes.windows(2) {
                let inner = &row[pair[0] + 1..pair[1]];
                let content = inner.trim();
                if content.is_empty() || spans(content) == [Span::plain(content)] {
                    continue;
                }
                let lead = inner.len() - inner.trim_start().len();
                let from = table[..line_start + pair[0] + 1 + lead]
                    .encode_utf16()
                    .count();
                out.extend(marks(content).into_iter().map(|mut m| {
                    m.at += from;
                    m
                }));
            }
        }
        line_start += line.len();
    }
    out
}

/// A picture: Markdown `![alt](path)` or a Word `::image[alt]{src=…}` directive.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct Picture {
    pub alt: String,
    pub path: String,
}

#[derive(Serialize, Debug, Clone)]
pub struct Block<'a> {
    /// Line of the block's first character, also its identity in the editor.
    pub line: usize,
    pub source: usize,
    pub start: usize,
    pub length: usize,
    /// h1, h2, h3 (Word headings 3–6), body, list, number, image or table.
    pub role: &'static str,
    pub text: &'a str,
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
    pub size: i64,
    /// True when the user placed this object freely; the flow layout ignores it.
    pub placed: bool,
    /// The number of an ordered list item, as Word numbers it; 0 otherwise.
    pub number: u32,
    /// Word heading level, 1–6; 0 for other blocks.
    #[serde(skip_serializing_if = "is_zero")]
    pub level: u8,
    /// The text as formatted runs.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub spans: Vec<Span>,
    /// Table cells as runs; the first row is the header.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub cells: Vec<Vec<Vec<Span>>>,
    /// Where the formatted text sits in `text`, for styling the Markdown in the Word view.
    /// Empty for plain text and for text Word reads literally.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<Mark>,
    /// Shown on the slide but changed only in Word: tables and Word image directives.
    #[serde(skip_serializing_if = "no")]
    pub fixed: bool,
    /// Kept in Word only: not on the slide, but in its speaker notes (the slide condenses the text).
    #[serde(skip_serializing_if = "no")]
    pub notes: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture: Option<Picture>,
    /// Only on the slide (a text box or a presenter's note), not in the paper.
    #[serde(skip_serializing_if = "no")]
    pub only: bool,
    /// Alignment on the slide (left, center, right, justify); the paper keeps its own.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub align: Option<&'static str>,
    /// A long paragraph condensed to one sentence (or the writer's words) on the slide.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub point: Option<Point>,
    /// The whole paragraph when condensed: it goes to the speaker notes.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub full: Vec<Span>,
    /// A coloured shape only on the slide (role "shape"); its line is its text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape: Option<Shape>,
    #[serde(skip)]
    weight: i64,
    #[serde(skip)]
    breaks: i64,
}

impl Block<'_> {
    /// Show one sentence of a long paragraph, or the slide's own words for any text, and keep the
    /// remaining unshown sentences (or the whole original text when rewritten) in `full` for the
    /// speaker notes (not for headings).
    fn condense(&mut self, choice: Option<Choice<'_>>) {
        let body = self.role == "body";
        let joined: String = self.spans.iter().map(|s| s.text.as_str()).collect();
        let found = if body { sentences(&joined) } else { Vec::new() };
        // Visual weight threshold: 80 CJK characters (880) or ~147 ASCII characters (~25 words).
        let long = body && weigh(&joined) >= (LONG as i64) * 11 && found.len() >= 2;
        let at = |index| Point {
            index,
            count: found.len(),
            own: false,
            off: false,
            stale: false,
        };
        let (shown, picked, point) = match choice {
            Some(Choice::Own(own, hash)) => (
                slide_spans(own),
                None,
                Point {
                    own: true,
                    stale: hash.is_some_and(|h| h != text_hash(self.text)),
                    ..at(0)
                },
            ),
            Some(Choice::Full) if body => {
                self.point = Some(Point { off: true, ..at(0) });
                return;
            }
            Some(Choice::Sentence(k)) if found.len() >= 2 => {
                let k = k % found.len();
                (slice(&self.spans, found[k].0, found[k].1), Some(k), at(k))
            }
            _ if long => (slice(&self.spans, found[0].0, found[0].1), Some(0), at(0)),
            _ => return,
        };
        if shown.is_empty() {
            return;
        }
        let notes = match picked {
            Some(k) => rest_sentences(&self.spans, &joined, &found, k),
            None => {
                let shown_joined: String = shown.iter().map(|s| s.text.as_str()).collect();
                if same_words(&joined, &shown_joined) {
                    Vec::new()
                } else if point.stale || !mostly_same(&joined, &shown_joined) {
                    self.spans.clone()
                } else {
                    Vec::new()
                }
            }
        };
        self.spans = shown;
        if !self.role.starts_with('h') {
            self.full = notes;
        }
        self.measure();
        self.point = Some(point);
    }

    /// Weight and line breaks of the text, for its height.
    fn measure(&mut self) {
        // Words in a larger size take more room.
        let base = self.size.max(1);
        self.weight = self
            .spans
            .iter()
            .map(|s| weigh(&s.text) * s.size.map_or(base, i64::from) / base)
            .sum();
        self.breaks = self
            .spans
            .iter()
            .map(|s| s.text.matches('\n').count() as i64)
            .sum();
    }
}

fn is_zero(v: &u8) -> bool {
    *v == 0
}

fn same_words(a: &str, b: &str) -> bool {
    a.chars()
        .filter(|c| !c.is_whitespace())
        .eq(b.chars().filter(|c| !c.is_whitespace()))
}

/// Whether `shown` already carries almost the entire text of `orig` (minor wording tweaks or line
/// breaks), so repeating `orig` in speaker notes would duplicate the slide canvas.
fn mostly_same(orig: &str, shown: &str) -> bool {
    let a: Vec<char> = orig.chars().filter(|c| !c.is_whitespace()).collect();
    let b: Vec<char> = shown.chars().filter(|c| !c.is_whitespace()).collect();
    if a.is_empty() || a == b {
        return true;
    }
    if a.len().saturating_mul(b.len()) > 250_000 {
        return false;
    }
    let mut prev = vec![0usize; b.len() + 1];
    let mut curr = vec![0usize; b.len() + 1];
    for &ca in &a {
        for (j, &cb) in b.iter().enumerate() {
            curr[j + 1] = if ca == cb {
                prev[j] + 1
            } else {
                prev[j + 1].max(curr[j])
            };
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[b.len()] * 100 >= a.len() * 75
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

fn weigh(text: &str) -> i64 {
    text.chars()
        .map(|c| match c {
            '\t' => 24,
            c if c.is_ascii() => 6,
            _ => 11,
        })
        .sum()
}

/// Rows of text a block of this weight needs at this width.
fn rows(weight: i64, size: i64, width: i64) -> i64 {
    let width = width.max(20) * 10;
    ((weight * size + width - 1) / width).max(1)
}

fn layout(page: &mut [Block<'_>]) -> bool {
    // Notes take no room on the slide.
    let title = page
        .iter()
        .find(|b| !b.notes)
        .is_some_and(|b| b.role.starts_with('h'));
    let pictures = page
        .iter()
        .filter(|b| b.role == "image" && !b.placed)
        .count() as i64;
    let image = pictures > 0;
    let alone =
        page.iter().filter(|b| !b.placed && !b.notes).count() as i64 == pictures + i64::from(title);
    // Update placed text heights first and remember placed Word text blocks so any newly split or
    // inserted automatic paragraph on a manually-arranged slide never jumps to y=44 on top of them.
    let mut placed_text: Vec<(i64, i64, i64, i64)> = Vec::new();
    for b in page.iter_mut() {
        if b.notes || !b.placed {
            continue;
        }
        if b.role != "image" && b.role != "shape" {
            // A placed text box fits its text, as in Keynote: it grows and shrinks with it.
            let rows = rows(b.weight, b.size, b.width - indent(b.role)) + b.breaks;
            b.height = (rows * (b.size * 3 / 2) + 10).min(540 - b.y.clamp(0, 539));
            if !b.only {
                placed_text.push((b.x, b.y, b.width, b.height));
            }
        }
    }
    let mut y = 44;
    let mut slot = 0;
    for b in page {
        if b.notes || b.placed {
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
        b.height = if b.role == "table" {
            // Each row is as tall as its fullest cell.
            let cols = b.cells.iter().map(Vec::len).max().unwrap_or(1).max(1) as i64;
            let cell = b.width / cols - 12;
            b.cells
                .iter()
                .map(|row| {
                    let need = row
                        .iter()
                        .map(|c| rows(c.iter().map(|s| weigh(&s.text)).sum(), b.size, cell))
                        .max()
                        .unwrap_or(1);
                    need * (b.size * 3 / 2) + 10
                })
                .sum()
        } else {
            (rows(b.weight, b.size, b.width - indent(b.role)) + b.breaks) * (b.size * 3 / 2) + 10
        };
        if !placed_text.is_empty() {
            let mut cy = y;
            for _ in 0..placed_text.len() + 1 {
                let hit = placed_text.iter().copied().find(|&(px, py, pw, ph)| {
                    52 < px + pw && px < 52 + b.width && cy < py + ph && py < cy + b.height
                });
                let Some((_, py, _, ph)) = hit else { break };
                let next = (py + ph + 10).max(cy + 10);
                if next + b.height > 500 {
                    break;
                }
                cy = next;
            }
            if cy + b.height <= 500 {
                y = cy;
            }
        }
        b.y = y;
        y += b.height;
        if y > 500 || (heading && image && y > 146) {
            return false;
        }
        y += if heading { 22 } else { 10 };
    }
    true
}

/// Byte offsets to lines and UTF-16 offsets.
struct Index<'a> {
    md: &'a str,
    starts: Vec<usize>,
    units: Vec<usize>,
}

impl<'a> Index<'a> {
    fn new(md: &'a str) -> Self {
        let (mut starts, mut units) = (vec![0], vec![0]);
        let (mut byte, mut unit) = (0, 0);
        for raw in md.split_inclusive('\n') {
            byte += raw.len();
            unit += raw.encode_utf16().count();
            starts.push(byte);
            units.push(unit);
        }
        Self { md, starts, units }
    }
    fn line(&self, byte: usize) -> usize {
        self.starts
            .partition_point(|&s| s <= byte)
            .saturating_sub(1)
    }
    fn utf16(&self, byte: usize) -> usize {
        let l = self.line(byte);
        self.units[l] + self.md[self.starts[l]..byte].encode_utf16().count()
    }
    /// Lines within a byte range, as (start, end without the line break).
    fn lines(&self, range: std::ops::Range<usize>) -> Vec<(usize, usize)> {
        let mut out = Vec::new();
        let mut at = range.start;
        for raw in self.md[range].split_inclusive('\n') {
            let text = raw.trim_end_matches(['\r', '\n']);
            out.push((at, at + text.len()));
            at += raw.len();
        }
        out
    }
}

/// Builds slides block by block: a new slide at every h1 or h2, every break, after 20 blocks,
/// for a fifth automatic picture, and when the next block no longer fits.
struct Pager<'a> {
    pages: Vec<Vec<Block<'a>>>,
    own_notes: Vec<usize>,
    current: Vec<Block<'a>>,
    current_own_notes: bool,
    warning: Option<String>,
    full: bool,
}

impl<'a> Pager<'a> {
    fn new() -> Self {
        Self {
            pages: Vec::new(),
            own_notes: Vec::new(),
            current: Vec::new(),
            current_own_notes: false,
            warning: None,
            full: false,
        }
    }
    fn mark_own_notes(&mut self) {
        self.current_own_notes = true;
    }
    fn flush(&mut self) {
        if !self.current.is_empty() && self.current.iter().all(|b| b.notes) {
            // Notes with no slide of their own belong to the slide before.
            if let Some(last) = self.pages.last_mut() {
                last.append(&mut self.current);
                if self.current_own_notes {
                    let idx = self.pages.len() - 1;
                    if !self.own_notes.contains(&idx) {
                        self.own_notes.push(idx);
                    }
                    self.current_own_notes = false;
                }
                return;
            }
        }
        if !self.current.is_empty() {
            let idx = self.pages.len();
            self.pages.push(std::mem::take(&mut self.current));
            if self.current_own_notes {
                self.own_notes.push(idx);
            }
            self.current_own_notes = false;
            self.full = self.pages.len() >= MAX_SLIDES;
        }
    }
    fn push(&mut self, b: Block<'a>) {
        if self.full {
            self.warning = Some("超過 1500 頁，請拆分文稿".into());
            return;
        }
        let auto_image = b.role == "image" && !b.placed;
        // Notes before the first object of a slide wait for it rather than make a slide of their own.
        let shown = self.current.iter().filter(|b| !b.notes).count();
        if shown > 0
            && !b.notes
            && (b.role == "h1"
                || b.role == "h2"
                || shown >= 20
                || (auto_image
                    && self
                        .current
                        .iter()
                        .filter(|b| b.role == "image" && !b.placed)
                        .count()
                        >= MAX_PICTURES))
        {
            self.flush();
            if self.full {
                self.warning = Some("超過 1500 頁，請拆分文稿".into());
                return;
            }
        }
        let line = b.line;
        self.current.push(b);
        if !layout(&mut self.current) {
            if self.current.len() > 1 {
                let last = self.current.pop().unwrap();
                layout(&mut self.current);
                self.flush();
                if self.full {
                    self.warning = Some("超過 1500 頁，請拆分文稿".into());
                    return;
                }
                self.current.push(last);
            }
            if !layout(&mut self.current) {
                self.warning.get_or_insert_with(|| {
                    format!("第 {} 行過長，請在 Word 分段後再匯出", line + 1)
                });
            }
        }
    }
}

fn fits_alone(b: &Block<'_>) -> bool {
    layout(&mut [b.clone()])
}

struct Builder<'a> {
    ix: Index<'a>,
    sizes: [i64; 3],
    pager: Pager<'a>,
}

impl<'a> Builder<'a> {
    fn block(&self, from: usize, prefix: usize, end: usize, role: &'static str) -> Block<'a> {
        let md = self.ix.md;
        let raw = &md[from + prefix..end];
        let notes =
            role != "image" && role != "table" && !role.starts_with('h') && raw.ends_with(NOTES);
        let (text, place) = if notes {
            (&raw[..raw.len() - NOTES.len()], None)
        } else {
            marker(raw)
        };
        let (text, choice, align, size_override) = if role == "image" || role == "table" {
            (text, None, None, None)
        } else {
            slide_marks(text)
        };
        let [h1, h2, body] = self.sizes;
        let base_size = match role {
            "h1" => h1,
            "h2" => h2,
            "h3" => (h2 + body) / 2,
            "table" => (body * 4 / 5).max(12),
            "image" => 0,
            _ => body,
        };
        let size = size_override.unwrap_or(base_size);
        let mut b = Block {
            line: self.ix.line(from),
            source: self.ix.utf16(from),
            start: self.ix.utf16(from + prefix),
            length: text.encode_utf16().count(),
            role,
            text,
            x: 52,
            y: 0,
            width: 0,
            height: 0,
            size,
            placed: place.is_some(),
            number: 0,
            level: 0,
            spans: Vec::new(),
            cells: Vec::new(),
            marks: Vec::new(),
            fixed: false,
            notes,
            picture: None,
            only: false,
            align,
            point: None,
            full: Vec::new(),
            shape: None,
            weight: 0,
            breaks: 0,
        };
        if role != "image" && role != "table" {
            b.spans = spans(text);
            b.measure();
            // Plain text needs no marks: one unmarked span that is the text itself.
            if b.spans != [Span::plain(text)] {
                b.marks = marks(text);
            }
            if !notes {
                b.condense(choice);
            }
            if size_override.is_some() {
                let mut sizes = b
                    .spans
                    .iter()
                    .filter(|s| !s.text.trim().is_empty())
                    .map(|s| s.size);
                if let Some(Some(first)) = sizes.next() {
                    if sizes.all(|s| s == Some(first)) {
                        for s in &mut b.spans {
                            s.size = None;
                        }
                    }
                }
                b.measure();
            }
        }
        if let Some(rect) = place {
            (b.x, b.y, b.width, b.height) = inside(rect).into();
        }
        b
    }

    /// A text box or a presenter's note that exists only on the slide.
    fn slide_only(&mut self, from: usize, end: usize) {
        let md = self.ix.md;
        if let Some((rect, shape)) = shape_line(&md[from..end]) {
            // The whole line is the object: moving or recolouring it rewrites the line.
            let mut b = self.block(from, 0, end, "image");
            b.role = "shape";
            b.text = &md[from..end];
            b.start = b.source;
            b.length = b.text.encode_utf16().count();
            b.only = true;
            b.placed = true;
            b.shape = Some(shape);
            (b.x, b.y, b.width, b.height) = inside(rect).into();
            self.pager.push(b);
            return;
        }
        let Some((place, a, z)) = slide_line(&md[from..end]) else {
            return;
        };
        let mut b = self.block(from, a, from + z, "body");
        b.only = true;
        b.notes = place.is_none();
        let coords = md[from..end]
            .strip_prefix(ONLY)
            .and_then(|r| r.split(' ').next())
            .unwrap_or("");
        b.align = coords
            .rsplit(',')
            .next()
            .and_then(|a| ALIGNS.iter().copied().find(|x| *x == a));
        b.spans = slide_spans(b.text);
        b.marks.clear();
        b.measure();
        if let Some(rect) = place {
            b.placed = true;
            (b.x, b.y, b.width, b.height) = inside(rect).into();
        }
        self.pager.push(b);
    }

    fn picture(&mut self, from: usize, end: usize) {
        let md = self.ix.md;
        let line = &md[from..end];
        let Some(img) = image(line) else { return };
        let mut b = self.block(from, 0, end, "image");
        b.text = line;
        b.length = line.encode_utf16().count();
        b.placed = img.place.is_some();
        if let Some(rect) = img.place {
            (b.x, b.y, b.width, b.height) = inside(rect).into();
        }
        b.picture = Some(Picture {
            alt: img.alt.into(),
            path: img.path.into(),
        });
        self.pager.push(b);
    }

    /// Paragraph lines; a line holding only a picture becomes a picture of its own. A long
    /// paragraph that cannot fit on one slide is split at its line breaks.
    fn paragraph(&mut self, range: std::ops::Range<usize>, literal: bool) {
        let lines = self.ix.lines(range);
        if literal {
            // Text Word does not read as Markdown stays as written, a line per object.
            for (from, end) in lines {
                if !self.ix.md[from..end].trim().is_empty() {
                    self.text_run(&[(from, end)], true);
                }
            }
            return;
        }
        let mut run: Vec<(usize, usize)> = Vec::new();
        for &(from, end) in &lines {
            let text = &self.ix.md[from..end];
            if text.trim().is_empty() {
                continue;
            }
            if !literal && image(text).is_some() {
                self.text_run(&run, literal);
                run.clear();
                self.picture(from, end);
            } else {
                run.push((from, end));
            }
        }
        self.text_run(&run, literal);
    }

    fn text_run(&mut self, run: &[(usize, usize)], literal: bool) {
        let (Some(first), Some(last)) = (run.first(), run.last()) else {
            return;
        };
        let mut b = self.block(first.0, 0, last.1, "body");
        if literal {
            b.spans = vec![Span::plain(b.text)];
            b.marks.clear();
            b.full.clear();
            b.point = None;
        }
        if run.len() > 1 && !fits_alone(&b) {
            for &(from, end) in run {
                self.text_run(&[(from, end)], literal);
            }
            return;
        }
        self.pager.push(b);
    }

    fn heading(&mut self, range: std::ops::Range<usize>, level: u8) {
        let Some(&(from, end)) = self.ix.lines(range).first() else {
            return;
        };
        let line = &self.ix.md[from..end];
        let hashes = line.bytes().take_while(|&b| b == b'#').count();
        let prefix = if hashes > 0 {
            hashes + line[hashes..].bytes().take_while(|&b| b == b' ').count()
        } else {
            0
        };
        let role = match level {
            1 => "h1",
            2 => "h2",
            _ => "h3",
        };
        let mut b = self.block(from, prefix, end, role);
        b.level = level;
        self.pager.push(b);
    }

    /// One slide object per item, numbered as Word numbers them.
    fn list(&mut self, range: std::ops::Range<usize>, start: Option<u64>, count: usize) -> bool {
        let mut items: Vec<(usize, usize, usize)> = Vec::new();
        for (from, end) in self.ix.lines(range) {
            let text = &self.ix.md[from..end];
            if let Some(prefix) = list_marker(text) {
                items.push((from, prefix, end));
            } else if text.trim().is_empty() {
                continue;
            } else if let Some(item) = items.last_mut() {
                item.2 = end;
            } else {
                return false;
            }
        }
        if items.len() != count {
            return false;
        }
        for (i, (from, prefix, end)) in items.into_iter().enumerate() {
            let role = if start.is_some() { "number" } else { "list" };
            let mut b = self.block(from, prefix, end, role);
            b.number = start.map_or(0, |s| (s as u32).saturating_add(i as u32));
            self.pager.push(b);
        }
        true
    }

    /// A quotation: one object per line, without its `>`.
    fn quote(&mut self, range: std::ops::Range<usize>) {
        for (from, end) in self.ix.lines(range) {
            let text = &self.ix.md[from..end];
            let prefix = text.len() - text.trim_start_matches(['>', ' ']).len();
            if text[prefix..].trim().is_empty() {
                continue;
            }
            let b = self.block(from, prefix, end, "quote");
            self.pager.push(b);
        }
    }

    fn table(&mut self, range: std::ops::Range<usize>, table: &can_format::Table) {
        let end = range.start + self.ix.md[range.clone()].trim_end().len();
        let mut b = self.block(range.start, 0, end, "table");
        b.fixed = true;
        b.cells = table
            .rows
            .iter()
            .map(|row| row.iter().map(|c| from_inlines(&c.content)).collect())
            .collect();
        b.marks = table_marks(b.text);
        self.pager.push(b);
    }
}

/// The prefix length of a list item line: up to three spaces, `-`, `*`, `+`, `N.` or `N)`,
/// and the spaces after it.
fn list_marker(line: &str) -> Option<usize> {
    let indent = line.bytes().take_while(|&b| b == b' ').count();
    if indent > 3 {
        return None;
    }
    let rest = &line[indent..];
    let mark = match rest.bytes().next()? {
        b'-' | b'*' | b'+' => 1,
        b'0'..=b'9' => {
            let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
            if digits > 9 || !matches!(rest.as_bytes().get(digits), Some(b'.' | b')')) {
                return None;
            }
            digits + 1
        }
        _ => return None,
    };
    let spaces = rest[mark..].bytes().take_while(|&b| b == b' ').count();
    (spaces > 0 || rest.len() == mark).then_some(indent + mark + spaces)
}

pub fn plan(md: &str) -> Plan<'_> {
    let sizes = md.lines().filter_map(style).next_back().unwrap_or(SIZES);
    let mut builder = Builder {
        ix: Index::new(md),
        sizes,
        pager: Pager::new(),
    };
    // Hidden slide breaks and slide-only lines are not Word blocks; find them by line.
    let mut hidden = builder
        .ix
        .lines(0..md.len())
        .into_iter()
        .filter(|&(from, end)| {
            let line = &md[from..end];
            let trimmed = line.trim();
            trimmed == PAGE
                || trimmed == OWN_NOTES
                || slide_line(line).is_some()
                || shape_line(line).is_some()
        })
        .collect::<Vec<_>>()
        .into_iter()
        .peekable();
    let mut numbers = can_format::CaptionNumbers::new();
    match Document::parse(md) {
        Ok(doc) => {
            numbers = can_format::caption_numbers(&doc.blocks);
            for block in &doc.blocks {
                while let Some((from, end)) = hidden.next_if(|&(at, _)| at < block.range.start) {
                    let trimmed = md[from..end].trim();
                    if trimmed == PAGE {
                        builder.pager.flush();
                    } else if trimmed == OWN_NOTES {
                        builder.pager.mark_own_notes();
                    } else {
                        builder.slide_only(from, end);
                    }
                }
                if builder.pager.full {
                    break;
                }
                let range = block.range.clone();
                let raw = block.source.trim();
                match &block.kind {
                    Kind::PageBreak => builder.pager.flush(),
                    Kind::Heading(level, _) => builder.heading(range, *level),
                    Kind::Paragraph(items)
                        if raw.starts_with("::")
                            && matches!(items.as_slice(), [Inline::Image(_)]) =>
                    {
                        if let [Inline::Image(img)] = items.as_slice() {
                            directive_picture(&mut builder, range, img);
                        }
                    }
                    Kind::Float(img) => directive_picture(&mut builder, range, img),
                    Kind::Paragraph(_) => builder.paragraph(range, false),
                    Kind::List { start, items } => {
                        if !builder.list(range.clone(), *start, items.len()) {
                            builder.paragraph(range, true);
                        }
                    }
                    Kind::Table(table) => builder.table(range, table),
                    Kind::Quote(_) => builder.quote(range),
                    // Shown as written; Word numbers it.
                    Kind::Caption(..) => builder.paragraph(range, false),
                    // Footnotes and the table of contents belong to the Word document.
                    Kind::FootnoteDef(..) | Kind::Toc => {}
                    Kind::Opaque(_) => {}
                    // `---` separates slides; Word has no rule, and the hidden break replaces it.
                    Kind::Unsupported(_) if matches!(raw, "---" | "***" | "___") => {
                        builder.pager.flush()
                    }
                    Kind::Unsupported(_) if raw.starts_with("<!--") && raw.ends_with("-->") => {}
                    // What Word cannot export stays on the slide as written, and neither exports.
                    Kind::Unsupported(_) => {
                        let line = builder.ix.line(range.start) + 1;
                        builder.pager.warning.get_or_insert_with(|| {
                            format!(
                                "第 {line} 行的寫法 Word 無法匯出，投影片也一樣；請改寫後再匯出"
                            )
                        });
                        builder.paragraph(range, true)
                    }
                }
            }
        }
        Err(error) => {
            hidden = Vec::new().into_iter().peekable();
            // Word cannot read the draft either; preview it line by line and say why.
            builder.pager.warning = Some(format!("Word 也無法讀取這份文稿：{}", error.message));
            for (from, end) in builder.ix.lines(0..md.len()) {
                let line = &md[from..end];
                if line.trim().is_empty() || style(line).is_some() {
                    continue;
                }
                if slide_line(line).is_some() || shape_line(line).is_some() {
                    builder.slide_only(from, end);
                } else if line == "---" || line.trim() == PAGE {
                    builder.pager.flush();
                } else if line.trim() == OWN_NOTES {
                    builder.pager.mark_own_notes();
                } else if image(line).is_some() {
                    builder.picture(from, end);
                } else {
                    builder.text_run(&[(from, end)], true);
                }
                if builder.pager.full {
                    break;
                }
            }
        }
    }
    for (from, end) in hidden {
        if builder.pager.full {
            break;
        }
        let trimmed = md[from..end].trim();
        if trimmed == PAGE {
            builder.pager.flush();
        } else if trimmed == OWN_NOTES {
            builder.pager.mark_own_notes();
        } else {
            builder.slide_only(from, end);
        }
    }
    let mut pager = builder.pager;
    pager.flush();
    // A cross-reference reads as its caption's number on the slide, as in Word.
    if !numbers.is_empty() || md.contains("[[") {
        let fix = |spans: &mut Vec<Span>| {
            for s in spans.iter_mut() {
                if let Some(done) = can_format::resolve_refs(&s.text, &numbers) {
                    s.text = done;
                }
            }
        };
        for block in pager.pages.iter_mut().flatten() {
            fix(&mut block.spans);
            fix(&mut block.full);
            block.cells.iter_mut().flatten().for_each(fix);
        }
    }
    Plan {
        version: 1,
        pages: pager.pages,
        warning: pager.warning,
        sizes,
        own_notes: pager.own_notes,
        // The slides take their colours from the text and from shapes; an old theme line is kept
        // in the draft but no longer read.
        theme: Theme::default(),
    }
}

fn directive_picture(
    builder: &mut Builder<'_>,
    range: std::ops::Range<usize>,
    img: &can_format::Image,
) {
    let Some(&(from, end)) = builder.ix.lines(range).first() else {
        return;
    };
    let mut b = builder.block(from, 0, end, "image");
    b.text = &builder.ix.md[from..end];
    b.length = b.text.encode_utf16().count();
    b.placed = false;
    b.fixed = true;
    b.picture = Some(Picture {
        alt: img.alt.clone(),
        path: img.path.clone(),
    });
    builder.pager.push(b);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn notes_stay_in_word_and_off_the_slide() {
        let src = "# 題目\n\n重點\n\n很長的論證，只留在 Word。 <!-- can:notes -->\n\n<!-- can:page -->\n\n補充說明 <!-- can:notes -->\n\n## 下一節\n\n內容\n";
        let p = plan(src);
        assert_eq!(p.pages.len(), 2);
        let first = &p.pages[0];
        fn notes<'a>(page: &[Block<'a>]) -> Vec<&'a str> {
            page.iter().filter(|b| b.notes).map(|b| b.text).collect()
        }
        assert_eq!(notes(first), ["很長的論證，只留在 Word。"]);
        // After a break, notes wait for the next slide's first object.
        assert_eq!(notes(&p.pages[1]), ["補充說明"]);
        assert_eq!(p.pages[1].iter().find(|b| !b.notes).unwrap().text, "下一節");
        // Notes with no slide after them join the slide before.
        let end = plan("# 題\n\n文\n\n---\n\n尾註 <!-- can:notes -->\n");
        assert_eq!(end.pages.len(), 1);
        assert_eq!(notes(&end.pages[0]), ["尾註"]);
        // The visible text is laid out as if the notes were not there.
        let shown = first.iter().find(|b| b.text == "重點").unwrap();
        assert_eq!(shown.y, plan("# 題目\n\n重點\n").pages[0][1].y);
        // A heading cannot be a note; the marker is then just text Word ignores.
        assert!(!plan("# 題 <!-- can:notes -->\n").pages[0][0].notes);
    }
    #[test]
    fn slide_only_lines_and_condensed_paragraphs() {
        let long = "這是第一句，說明研究問題的背景與重要性。第二句提出本文的主要論點與方法。第三句補充細節與限制，讓論證更完整也更清楚，並說明後續章節如何逐步展開這些問題與材料，最後回到結論。";
        let src = format!("# 題\n\n{long}\n\n<!-- can:only 600,100,300,60 **只在**投影片 -->\n\n<!-- can:note 停一下 -->\n");
        let p = plan(&src);
        assert_eq!(p.pages.len(), 1);
        let page = &p.pages[0];
        let body = page.iter().find(|b| b.role == "body" && !b.only).unwrap();
        let shown: String = body.spans.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(shown, "這是第一句，說明研究問題的背景與重要性。");
        assert_eq!(
            body.point,
            Some(Point {
                index: 0,
                count: 3,
                own: false,
                off: false,
                stale: false
            })
        );
        // Speaker notes keep only the sentences not already shown on the slide (no duplication).
        assert_eq!(
            body.full
                .iter()
                .map(|s| s.text.as_str())
                .collect::<String>(),
            "第二句提出本文的主要論點與方法。第三句補充細節與限制，讓論證更完整也更清楚，並說明後續章節如何逐步展開這些問題與材料，最後回到結論。"
        );
        // The block still names the whole paragraph in the draft.
        assert_eq!(body.text, long);
        let only = page.iter().find(|b| b.only && !b.notes).unwrap();
        assert_eq!(
            (only.x, only.y, only.width, only.height, only.placed),
            (600, 100, 300, 38, true)
        );
        assert_eq!(only.text, "**只在**投影片");
        assert!(only.spans[0].bold);
        let note = page.iter().find(|b| b.only && b.notes).unwrap();
        assert_eq!(note.text, "停一下");
        // Choices: another sentence, the whole paragraph, the writer's words.
        let pick = |m: &str| {
            let md = format!("{long} <!-- can:point{m} -->\n");
            let p = plan(&md);
            let b = &p.pages[0][0];
            let shown: String = b.spans.iter().map(|s| s.text.as_str()).collect();
            let rest: String = b.full.iter().map(|s| s.text.as_str()).collect();
            (shown, rest, b.point.clone().unwrap(), b.text == long)
        };
        let s1 = pick("=1");
        assert_eq!(s1.0, "第二句提出本文的主要論點與方法。");
        assert!(!s1.1.contains("第二句") && s1.1.contains("第一句") && s1.1.contains("第三句"));
        let full = pick("=full");
        assert!(full.1.is_empty() && full.2.off);
        let own = pick(":自己的話");
        assert_eq!(
            (own.0.as_str(), own.1.as_str(), own.2.own, own.3),
            ("自己的話", long, true, true)
        );
        // Short paragraphs stay whole.
        assert!(plan("短句一。短句二。\n").pages[0][0].point.is_none());
        // A placed paragraph keeps its choice before the position.
        let md = format!("{long} <!-- can:point=2 --> <!-- can:10,20,300,60 -->\n");
        let both = plan(&md);
        assert_eq!(
            (
                both.pages[0][0].x,
                both.pages[0][0].point.clone().unwrap().index
            ),
            (10, 2)
        );
    }
    #[test]
    fn english_abbreviations_and_weight_threshold() {
        // Caption numbers like `Figure 2.` must not split into a stub sentence.
        let caption = "Figure 2. CAN CONTENT, an experimental software project investigating the relationship between digital content and its forms of presentation (2026).";
        let md1 = format!("# Visual\n\n{caption}\n");
        let p = plan(&md1);
        let b = &p.pages[0][1];
        assert!(b.point.is_none());
        assert_eq!(
            b.spans.iter().map(|s| s.text.as_str()).collect::<String>(),
            caption
        );
        // Short English (~105 chars, 2 sentences) stays whole instead of triggering a CJK-sized threshold.
        let short_en = "First sentence introduces the topic clearly. Second sentence adds a brief follow-up note.";
        let md2 = format!("# T\n\n{short_en}\n");
        assert!(plan(&md2).pages[0][1].point.is_none());
        // Long English condenses cleanly, respects abbreviations (e.g., Dr., 2023.), and never repeats the canvas sentence in notes.
        let long_en = "My early research, e.g. on sound-based virtual jewellery with Dr. Smith, was published in 2023. Studying Art and Science broadened this inquiry from objects to technical systems. Their investigations examine how computational infrastructures shape visibility.";
        let md3 = format!("# T\n\n{long_en}\n");
        let p = plan(&md3);
        let b = &p.pages[0][1];
        let shown: String = b.spans.iter().map(|s| s.text.as_str()).collect();
        let rest: String = b.full.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(
            shown,
            "My early research, e.g. on sound-based virtual jewellery with Dr. Smith, was published in 2023."
        );
        assert!(!rest.contains("published in 2023"));
        assert!(rest.contains("Studying Art and Science"));
        assert!(rest.contains("computational infrastructures"));
    }

    #[test]
    fn slide_words_never_change_the_paper() {
        let h = text_hash("原文標題");
        let md = format!("# 原文標題 <!-- can:point~{h:08x}:投影片標題 -->\n\n短句。 <!-- can:point~00000000:第一行<br>第二行 -->\n");
        let p = plan(&md);
        let (title, body) = (&p.pages[0][0], &p.pages[0][1]);
        assert_eq!(
            (title.text, title.spans[0].text.as_str()),
            ("原文標題", "投影片標題")
        );
        assert!(title.full.is_empty() && !title.point.clone().unwrap().stale);
        assert_eq!(body.text, "短句。");
        assert_eq!(
            body.spans
                .iter()
                .map(|s| s.text.as_str())
                .collect::<String>(),
            "第一行\n第二行"
        );
        assert!(body.point.clone().unwrap().stale);
        assert_eq!(body.full[0].text, "短句。");
        // A line break makes the box taller.
        let one = plan("短句。 <!-- can:point:一行 -->\n").pages[0][0].height;
        assert!(body.height > one);
    }
    #[test]
    fn theme_line() {
        let line = "<!-- can:theme bg=101820 ink=F2F2F2 title=E8C547 head=serif font=hei -->";
        // The slides no longer read it (colours come from the text and from shapes); old drafts keep it hidden.
        let md = format!("# 題\n\n{line}\n");
        let p = plan(&md);
        assert_eq!(p.pages.iter().flatten().count(), 1);
        assert_eq!(p.theme, Theme::default());
        assert_eq!(
            theme(line),
            Some(Theme {
                bg: 0x101820,
                ink: 0xF2F2F2,
                title: 0xE8C547,
                head: "serif",
                font: "hei"
            })
        );
        assert!(theme("<!-- can:theme bg=12 -->").is_none());
    }
    #[test]
    fn cross_references_read_as_caption_numbers() {
        let p = plan("# 題\n\n圖：甲\n\n圖：研究流程\n\n如[[圖：研究流程]]與[[表：無]]所示\n");
        let text: String = p
            .pages
            .iter()
            .flatten()
            .flat_map(|b| b.spans.iter())
            .map(|s| s.text.as_str())
            .collect();
        assert!(text.contains("如圖 2與表 ?所示"), "{text}");
        let long = format!(
            "# 題\n\n圖：流程\n\n{}見[[圖：流程]]。\n",
            "很長的一句話，".repeat(40)
        );
        let p = plan(&long);
        let full: String = p
            .pages
            .iter()
            .flatten()
            .flat_map(|b| b.full.iter())
            .map(|s| s.text.as_str())
            .collect();
        assert!(!full.contains("[["), "{full}");
    }

    #[test]
    fn header_and_footer_lines_stay_off_slides() {
        let p = plan("# 題\n\n文\n\n<!-- can:header 我的論文 -->\n\n<!-- can:footer 學校 -->\n");
        assert_eq!(p.pages.len(), 1);
        assert!(
            p.pages[0]
                .iter()
                .all(|b| !b.text.contains("論文") && !b.text.contains("學校")),
            "{:?}",
            p.pages
        );
    }

    #[test]
    fn shapes_lie_in_layers() {
        let md = "# 題\n\n文字\n\n<!-- can:shape 600,100,200,120,FF3D8F,ellipse -->\n\n<!-- can:shape 0,0,960,540,FAE040 -->\n\n<!-- can:shape 10,10,50,50,5473FA,front -->\n\n<!-- can:shape 1,2,3 -->\n";
        let p = plan(md);
        assert_eq!(p.pages.len(), 1);
        let page = &p.pages[0];
        let shapes: Vec<_> = page.iter().filter(|b| b.role == "shape").collect();
        assert_eq!(shapes.len(), 3, "a malformed shape line is not a shape");
        let oval = shapes[0];
        assert_eq!(
            (oval.x, oval.y, oval.width, oval.height),
            (600, 100, 200, 120)
        );
        assert_eq!(
            oval.shape,
            Some(Shape {
                ellipse: true,
                ..Shape::filled(0xFF3D8F)
            })
        );
        assert!(oval.only && oval.placed && oval.start == oval.source);
        assert_eq!(
            oval.text,
            "<!-- can:shape 600,100,200,120,FF3D8F,ellipse -->"
        );
        assert_eq!(oval.length, oval.text.encode_utf16().count());
        assert_eq!(page.iter().map(layer).collect::<Vec<_>>(), [2, 2, 1, 0, 3]);
        // The text keeps its flow place; a shape does not push it.
        assert_eq!(page[1].y, plan("# 題\n\n文字\n").pages[0][1].y);
        assert!(shape_line("<!-- can:shape 0,0,960,540,GGGGGG -->").is_none());
        assert!(shape_line("<!-- can:shape 0,0,960,540,FFFFFF,wobbly -->").is_none());
        let (_, round) = shape_line(
            "<!-- can:shape 0,0,960,540,FFFFFF,round,stroke=121214,weight=2,alpha=60 -->",
        )
        .unwrap();
        assert!(
            round.round && round.stroke == Some(0x121214) && round.weight == 2 && round.alpha == 60
        );
        let (r, arrow) = shape_line("<!-- can:shape 100,200,300,1,5473FA,arrow,flip -->").unwrap();
        assert!(
            arrow.line && arrow.arrow && arrow.flip && arrow.weight == 3 && r == [100, 200, 300, 1]
        );
        assert!(shape_line("<!-- can:shape 0,0,9,9,FFFFFF,alpha=0 -->").is_none());
    }
    #[test]
    fn slide_alignment_and_markup() {
        let md = "# 題 <!-- can:align=center -->\n\n文字 <!-- can:point~00000000:**改** --> <!-- can:align=right --> <!-- can:10,20,300,60 -->\n\n<!-- can:only 600,100,300,60,center 框 -->\n";
        let p = plan(md);
        let page = &p.pages[0];
        assert_eq!((page[0].text, page[0].align), ("題", Some("center")));
        assert_eq!(
            (page[1].text, page[1].align, page[1].x),
            ("文字", Some("right"), 10)
        );
        assert!(page[1].spans[0].bold);
        assert_eq!(
            (page[2].text, page[2].align, page[2].x),
            ("框", Some("center"), 600)
        );
        // Runs back to Markdown, the inverse of `spans`.
        let runs = spans("一**粗**<u>線</u>");
        assert_eq!(markup(&runs), "一**粗**<u>線</u>");
    }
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
        let src = "段落\n\n".repeat(25) + "![x](assets/1.png)\n![y](assets/2.png)";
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
        let b = |t: &str| Span {
            bold: true,
            ..Span::plain(t)
        };
        let i = |t: &str| Span {
            italic: true,
            ..Span::plain(t)
        };
        assert_eq!(
            spans("a **b** *c*"),
            vec![Span::plain("a "), b("b"), Span::plain(" "), i("c")]
        );
        assert_eq!(spans("2 * 3"), vec![Span::plain("2 * 3")]);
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

    #[test]
    fn reads_markdown_as_word_does() {
        let src = "# 論文\n\n### 小節\n\n文 ~~刪~~ <u>底</u> x<sup>2</sup> H<sub>2</sub>O [連結](https://a.b) <span style=\"color:#A24930\">紅</span>\n\n* 甲\n* 乙\n\n3) 丙\n4) 丁\n\n| 欄 | **粗** |\n|---|---|\n| 1 | 2 |\n\n::pagebreak\n\n<!-- can:id=p-1 -->\n第二段\n續行\n\n![圖](assets/a.png)\n\n::image[說明]{src=\"assets/b.png\" width=\"50%\"}\n";
        assert!(can_format::Document::parse(src).is_ok());
        let p = plan(src);
        assert!(p.warning.is_none(), "{:?}", p.warning);
        // The table no longer fits under the lists, so it opens the next slide; the Word page
        // break then starts another.
        assert_eq!(p.pages.len(), 3);
        let all: Vec<_> = p.pages.iter().flatten().collect();
        let roles: Vec<_> = all.iter().map(|b| b.role).collect();
        assert_eq!(
            roles,
            [
                "h1", "h3", "body", "list", "list", "number", "number", "table", "body", "image",
                "image"
            ]
        );
        assert_eq!(p.pages[1][0].role, "table");
        assert_eq!((all[1].level, all[1].text), (3, "小節"));
        let marks = &all[2].spans;
        assert!(marks.iter().any(|s| s.strike && s.text == "刪"));
        assert!(marks.iter().any(|s| s.underline && s.text == "底"));
        assert!(marks.iter().any(|s| s.sup && s.text == "2"));
        assert!(marks.iter().any(|s| s.sub && s.text == "2"));
        assert!(marks
            .iter()
            .any(|s| s.link.as_deref() == Some("https://a.b") && s.text == "連結"));
        assert!(marks
            .iter()
            .any(|s| s.color == Some(0xA24930) && s.text == "紅"));
        assert_eq!((all[3].text, all[5].number, all[6].number), ("甲", 3, 4));
        let table = all[7];
        assert!(table.fixed);
        assert_eq!(table.cells.len(), 2);
        assert!(table.cells[0][1][0].bold);
        // A paragraph over two lines is one object; a picture line stays a picture.
        assert_eq!(all[8].text, "第二段\n續行");
        assert_eq!(all[8].line, 19);
        assert_eq!(all[9].picture.as_ref().unwrap().path, "assets/a.png");
        let directive = all[10];
        assert!(directive.fixed);
        assert_eq!(
            directive.picture,
            Some(Picture {
                alt: "說明".into(),
                path: "assets/b.png".into()
            })
        );
        // Every block's span points at its own text.
        let units: Vec<u16> = src.encode_utf16().collect();
        for b in p.pages.iter().flatten() {
            let text = String::from_utf16(&units[b.start..b.start + b.length]).unwrap();
            assert_eq!(text, b.text);
        }
    }
    #[test]
    fn table_marks_locate_formatted_cells() {
        let src = "| 名稱 | 數值 |\n| --- | --- |\n| <span style=\"color:#C0392B\">甲乙</span> | **12** |\n| 丙丁 | 34 |";
        let m = table_marks(src);
        let units: Vec<u16> = src.encode_utf16().collect();
        let text = |m: &Mark| String::from_utf16(&units[m.at..m.at + m.len]).unwrap();
        assert!(m
            .iter()
            .any(|m| m.style.color == Some(0xC0392B) && text(m) == "甲乙"));
        assert!(m.iter().any(|m| m.style.bold && text(m) == "12"));
        assert!(!m.iter().any(|m| text(m).contains("丙丁")));
    }

    #[test]
    fn marks_locate_formatted_text_in_the_source() {
        let src = "甲 **粗** [連](https://a.b) \\*";
        let m = marks(src);
        let units: Vec<u16> = src.encode_utf16().collect();
        let at = |mark: &Mark| String::from_utf16(&units[mark.at..mark.at + mark.len]).unwrap();
        let bold = m.iter().find(|x| x.style.bold).unwrap();
        assert_eq!(at(bold), "粗");
        let link = m.iter().find(|x| x.style.link.is_some()).unwrap();
        assert_eq!(at(link), "連");
        // The escape's backslash is syntax; the star is text.
        assert_eq!(at(m.last().unwrap()), "*");
        let p = plan("# T\n\n純文字\n\n有 ~~刪~~\n");
        assert!(p.pages[0][1].marks.is_empty());
        assert_eq!(p.pages[0][2].marks.len(), 2);
    }
    #[test]
    fn markup_inverts_spans() {
        for src in [
            "文 ~~刪~~ <u>底</u> x<sup>2</sup> [連結](https://a.b) **粗** ***斜***",
            "<span style=\"color:#A24930\">紅</span> 2 * 3",
            "<span style=\"font-family:Songti TC\">宋</span>體",
            "大<span style=\"font-size:28pt\">字</span><span style=\"font-size:12pt\"><span style=\"color:#A24930\">小紅</span></span>",
            "a  \nb",
        ] {
            assert_eq!(markup(&spans(src)), src);
        }
        // Literal punctuation from a slide is escaped only where it would change meaning.
        let literal = vec![Span::plain("*不是斜體*")];
        assert_eq!(markup(&literal), "\\*不是斜體\\*");
        assert_eq!(spans(&markup(&literal)), literal);
    }
    #[test]
    fn a_long_paragraph_splits_at_line_breaks_and_rules_separate_slides() {
        let long = "很長的一行文字，".repeat(12);
        let src = format!("# T\n\n{}", [long.as_str(); 8].join("\n"));
        let p = plan(&src);
        assert!(p.warning.is_none());
        assert!(
            p.pages
                .iter()
                .flatten()
                .filter(|b| b.role == "body")
                .count()
                > 1
        );
        let p = plan("# A\n\n文\n\n---\n\n文\n\n<!-- 註解 -->\n");
        assert_eq!(p.pages.len(), 2);
        assert_eq!(p.pages.iter().flatten().count(), 3);
        assert!(p.warning.is_none());
        // A quotation is a Word quote: its text, without `>`.
        let p = plan("# A\n\n> 引文\n");
        assert_eq!((p.pages[0][1].role, p.pages[0][1].text), ("quote", "引文"));
        assert!(p.warning.is_none());
        // Footnotes and contents stay in Word; the reference shows raised on the slide.
        let p = plan("# A\n\n::toc\n\n正文[^1]\n\n[^1]: 註\n");
        assert_eq!(p.pages[0].len(), 2);
        assert!(p.pages[0][1].spans.iter().any(|s| s.sup && s.text == "1"));
        assert!(p.warning.is_none());
        // A list inside a quote Word cannot export: shown as written, and the reason names the line.
        let p = plan("# A\n\n> - 引文\n");
        assert_eq!(p.pages[0][1].text, "> - 引文");
        assert!(p.warning.unwrap().starts_with("第 3 行"));
        // Word cannot read it: still previewed, with the reason.
        let p = plan("<!-- can:id=x -->\n");
        assert!(p.warning.unwrap().contains("Word"));
    }

    #[test]
    fn unplaced_paragraphs_avoid_placed_word_blocks() {
        let src = format!(
            "## 標題{}\n\n新拆出的段落\n",
            marker_text([52, 44, 856, 53])
        );
        let p = plan(&src);
        assert_eq!(p.pages.len(), 1);
        let (title, body) = (&p.pages[0][0], &p.pages[0][1]);
        assert!(title.placed);
        assert!(!body.placed);
        assert!(
            body.y >= title.y + title.height,
            "unplaced paragraph must not jump to y=44 over placed title: title=({}, {}), body.y={}",
            title.y,
            title.height,
            body.y
        );
        // Trailing page break followed by a slide-only box must open a new slide (while a bare trailing break does not).
        let trailing_new = plan(
            "# Last\n\nBody\n\n<!-- can:page -->\n\n<!-- can:only 52,44,856,70 新投影片 -->\n",
        );
        assert_eq!(trailing_new.pages.len(), 2);
        assert!(trailing_new.pages[1][0].only);
        let trailing_bare = plan("# Last\n\nBody\n\n<!-- can:page -->\n");
        assert_eq!(trailing_bare.pages.len(), 1);
        // Per-slide own-notes flag marks only the slide containing it and stays invisible to Word.
        let own_md = "# Slide 1\n\nBody 1\n\n<!-- can:notes=own -->\n\n## Slide 2\n\nBody 2\n";
        assert!(can_format::Document::parse(own_md).is_ok());
        let own_plan = plan(own_md);
        assert_eq!(own_plan.pages.len(), 2);
        assert_eq!(own_plan.own_notes, vec![0]);
    }

    #[test]
    fn slide_size_mark_and_notes_dedup() {
        // Slide-only font size overrides block.size and clears uniform inherited Word span size.
        let sized = "# 題\n\n<span style=\"font-size:18pt\">一段正文。</span> <!-- can:size=24 --> <!-- can:align=center --> <!-- can:40,80,860,60 -->\n";
        assert!(can_format::Document::parse(sized).is_ok());
        let p = plan(sized);
        let b = &p.pages[0][1];
        assert_eq!(b.size, 24);
        assert_eq!(b.align, Some("center"));
        assert!(b.spans.iter().all(|s| s.size.is_none()));
        assert!(b.full.is_empty());

        // Minor wording tweak or formatting-only rewrite in can:point~ does not duplicate full text into speaker notes.
        let orig = "本研究將日常軟件視為一種具有歷史性、物質性與制度性的數字基礎設施，探討既有的媒介分類如何被轉化為計算系統中的技術規則。";
        let tweaked = "本內容將日常軟件視為一種具有歷史性、物質性與制度性的數字基礎設施，探討既有的媒介分類如何被轉化為計算系統中的技術規則。";
        let h = text_hash(orig);
        let md_tweak = format!("# 題\n\n{orig} <!-- can:point~{h:08x}:<span style=\"font-size:24pt\">{tweaked}</span> -->\n");
        let p_tweak = plan(&md_tweak);
        assert!(
            p_tweak.pages[0][1].full.is_empty(),
            "minor wording/style tweak must not duplicate paragraph into speaker notes"
        );

        // Genuine condensing into a short slide bullet still keeps the full Word paragraph in speaker notes.
        let md_short =
            format!("# 題\n\n{orig} <!-- can:point~{h:08x}:日常軟件作為數字基礎設施 -->\n");
        let p_short = plan(&md_short);
        assert!(
            !p_short.pages[0][1].full.is_empty(),
            "genuine slide rewrite must keep original Word text in speaker notes"
        );
    }
}
