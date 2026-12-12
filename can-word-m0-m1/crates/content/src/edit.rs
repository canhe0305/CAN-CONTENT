use crate::{structure::contiguous, BlobId, ChunkSize, Error, Result, Revision, Span};
use serde::{Deserialize, Serialize};
use std::ops::Range;
use unicode_segmentation::{GraphemeCursor, UnicodeSegmentation};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Patch {
    pub start: usize,
    pub end: usize,
    pub text: String,
}

#[derive(Debug)]
pub struct Snapshot {
    pub revision: Revision,
    text: String,
    spans: Vec<Span>,
}

#[must_use]
#[derive(Debug)]
pub struct EditPlan<'a> {
    pub(crate) spans: Vec<Span>,
    pub(crate) new_blobs: Vec<(BlobId, &'a str)>,
}

impl Snapshot {
    pub(crate) fn new(revision: Revision, text: String, spans: Vec<Span>) -> Self {
        Self {
            revision,
            text,
            spans,
        }
    }

    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn spans(&self) -> &[Span] {
        &self.spans
    }

    pub fn plan_edit<'a>(&self, patch: &'a Patch, chunks: ChunkSize) -> Result<EditPlan<'a>> {
        let range = patch.start..patch.end;
        checked_range(&self.text, range.clone())?;
        let mut plan = EditPlan::from_text(&patch.text, chunks);
        plan.spans = replace_spans(&self.spans, range, &plan.spans);
        Ok(plan)
    }
}

impl<'a> EditPlan<'a> {
    pub(crate) fn from_text(mut text: &'a str, chunks: ChunkSize) -> Self {
        let mut spans = Vec::new();
        let mut new_blobs = Vec::new();
        while !text.is_empty() {
            let end = text.floor_char_boundary((chunks as usize).min(text.len()));
            let (chunk, remainder) = text.split_at(end);
            let blob = BlobId::for_text(chunk);
            spans.push(Span {
                blob,
                start: 0,
                len: end as u32,
            });
            new_blobs.push((blob, chunk));
            text = remainder;
        }
        Self { spans, new_blobs }
    }
}

pub(crate) fn checked_range(text: &str, range: Range<usize>) -> Result<&str> {
    let slice = text
        .get(range.clone())
        .ok_or_else(|| Error::Input("range must be ordered and lie on UTF-8 boundaries".into()))?;
    for offset in [range.start, range.end] {
        let mut cursor = GraphemeCursor::new(offset, text.len(), true);
        if cursor.is_boundary(text, 0) != Ok(true) {
            return Err(Error::Input(
                "range splits an extended grapheme cluster".into(),
            ));
        }
    }
    Ok(slice)
}

pub fn utf8_to_utf16(text: &str, bytes: Range<usize>) -> Result<Range<usize>> {
    let slice = checked_range(text, bytes.clone())?;
    let start = text[..bytes.start].encode_utf16().count();
    Ok(start..start + slice.encode_utf16().count())
}

pub fn utf16_to_utf8(text: &str, units: Range<usize>) -> Result<Range<usize>> {
    fn offset(text: &str, target: usize) -> Result<usize> {
        let mut units = 0;
        for (index, ch) in text.char_indices() {
            if units == target {
                return Ok(index);
            }
            units += ch.len_utf16();
            if units > target {
                break;
            }
        }
        if units == target {
            return Ok(text.len());
        }
        Err(Error::Input(
            "UTF-16 offset is out of range or splits a surrogate pair".into(),
        ))
    }
    let bytes = offset(text, units.start)?..offset(text, units.end)?;
    checked_range(text, bytes.clone())?;
    Ok(bytes)
}

pub(crate) fn replace_spans(spans: &[Span], removed: Range<usize>, added: &[Span]) -> Vec<Span> {
    let mut left = Vec::new();
    let mut right = Vec::new();
    let mut offset = 0;
    for span in spans {
        let end = offset + span.len as usize;
        if offset < removed.start {
            left.push(Span {
                len: (end.min(removed.start) - offset) as u32,
                ..*span
            });
        }
        if end > removed.end {
            let cut = removed.end.saturating_sub(offset) as u32;
            right.push(Span {
                start: span.start + cut,
                len: span.len - cut,
                ..*span
            });
        }
        offset = end;
    }
    left.extend_from_slice(added);
    left.append(&mut right);
    let mut merged: Vec<Span> = Vec::with_capacity(left.len());
    for span in left {
        match merged.last_mut() {
            Some(previous) if contiguous(previous, &span) => previous.len += span.len,
            _ => merged.push(span),
        }
    }
    merged
}

/// Express a revision comparison as one grapheme-aligned, contiguous replacement.
pub fn diff(from: &str, to: &str) -> Option<Patch> {
    if from == to {
        return None;
    }
    let shared_bytes = |pairs: &mut dyn Iterator<Item = (&str, &str)>| {
        pairs
            .take_while(|(a, b)| a == b)
            .map(|(a, _)| a.len())
            .sum::<usize>()
    };
    let start = shared_bytes(&mut from.graphemes(true).zip(to.graphemes(true)));
    let end_shared = shared_bytes(
        &mut from[start..]
            .graphemes(true)
            .rev()
            .zip(to[start..].graphemes(true).rev()),
    );
    Some(Patch {
        start,
        end: from.len() - end_shared,
        text: to[start..to.len() - end_shared].to_owned(),
    })
}
