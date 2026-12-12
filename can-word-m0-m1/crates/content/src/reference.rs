use crate::{OccurrenceId, RevisionId};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// A grapheme-aligned UTF-8 range in one immutable occurrence and revision.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Selection {
    pub workspace: Uuid,
    pub revision: RevisionId,
    pub occurrence: OccurrenceId,
    pub start: usize,
    pub end: usize,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct PinnedReference {
    pub name: String,
    pub selection: Selection,
    pub text: String,
}
