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

/// The explicit operation used to translate a selection across one revision edge.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Change {
    pub start: usize,
    pub end: usize,
    pub inserted: usize,
    pub destination: Option<usize>,
}

impl Change {
    pub fn replace(patch: &Patch) -> Self {
        Self {
            start: patch.start,
            end: patch.end,
            inserted: patch.text.len(),
            destination: None,
        }
    }

    pub fn record(self, conn: &rusqlite::Connection, revision: crate::RevisionId) -> Result<()> {
        conn.execute(
            "INSERT INTO changes VALUES (?1, ?2, ?3, ?4, ?5)",
            rusqlite::params![
                revision.0.as_bytes(),
                self.start as i64,
                self.end as i64,
                self.inserted as i64,
                self.destination.map(|d| d as i64)
            ],
        )?;
        Ok(())
    }

    pub fn load(conn: &rusqlite::Connection, revision: crate::RevisionId) -> Result<Option<Self>> {
        use rusqlite::OptionalExtension;
        let row = conn
            .query_row(
                "SELECT start,end,inserted,destination FROM changes WHERE revision = ?1",
                [revision.0.as_bytes()],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, Option<i64>>(3)?,
                    ))
                },
            )
            .optional()?;
        let Some((start, end, inserted, destination)) = row else {
            return Ok(None);
        };
        let value =
            |v| usize::try_from(v).map_err(|_| Error::Corrupt("invalid edit map extent".into()));
        Ok(Some(Self {
            start: value(start)?,
            end: value(end)?,
            inserted: value(inserted)?,
            destination: destination.map(value).transpose()?,
        }))
    }

    fn suffix(self, offset: usize) -> usize {
        offset - self.end + self.start + self.inserted
    }

    /// Positive-width selections exclude insertions at their outer boundaries.
    pub fn selection(
        self,
        range: Range<usize>,
    ) -> std::result::Result<Range<usize>, crate::Status> {
        use crate::Status::{Ambiguous, Missing};
        if let Some(destination) = self.destination {
            let moved = self.end - self.start;
            let new_start = if destination < self.start {
                destination
            } else {
                destination - moved
            };
            if range.start >= self.start && range.end <= self.end {
                return Ok(
                    new_start + (range.start - self.start)..new_start + (range.end - self.start)
                );
            }
            if range.start < self.end && self.start < range.end {
                return Err(Ambiguous);
            }
            let deletion = Self {
                inserted: 0,
                destination: None,
                ..self
            };
            let remaining = deletion.selection(range)?;
            if remaining.start < new_start && new_start < remaining.end {
                return Err(Ambiguous);
            }
            let insertion = Self {
                start: new_start,
                end: new_start,
                inserted: moved,
                destination: None,
            };
            return insertion.selection(remaining);
        }
        if self.end <= range.start {
            return Ok(self.suffix(range.start)..self.suffix(range.end));
        }
        if self.start >= range.end {
            return Ok(range);
        }
        if self.start <= range.start && self.end >= range.end && self.inserted == 0 {
            return Err(Missing);
        }
        if self.start >= range.start && self.end <= range.end {
            return Ok(range.start..self.suffix(range.end));
        }
        Err(Ambiguous)
    }

    pub fn point(self, offset: usize) -> usize {
        if let Some(destination) = self.destination {
            let moved = self.end - self.start;
            let new_start = if destination < self.start {
                destination
            } else {
                destination - moved
            };
            if (self.start..self.end).contains(&offset) {
                return new_start + (offset - self.start);
            }
            let deletion = Self {
                inserted: 0,
                destination: None,
                ..self
            };
            let point = deletion.point(offset);
            return if point > new_start {
                point + moved
            } else {
                point
            };
        }
        if offset <= self.start {
            offset
        } else if offset >= self.end {
            self.suffix(offset)
        } else {
            self.start
        }
    }
}

pub(crate) fn slice_spans(spans: &[Span], range: Range<usize>) -> Vec<Span> {
    let mut offset = 0;
    let mut selected = Vec::new();
    for span in spans {
        let end = offset + span.len as usize;
        let start = range.start.max(offset);
        let stop = range.end.min(end);
        if start < stop {
            selected.push(Span {
                start: span.start + (start - offset) as u32,
                len: (stop - start) as u32,
                ..*span
            });
        }
        if end >= range.end {
            break;
        }
        offset = end;
    }
    selected
}
