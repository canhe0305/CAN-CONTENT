//! Local, versioned UTF-8 workspace for the CAN CONTENT.
pub mod command;
mod edit;
mod embeds;
pub mod forms;
mod index;
mod managed;
mod portable;
mod reference;
pub mod runtime;
pub mod sheet;
mod sources;
mod store;
mod structure;

pub use edit::{diff, utf16_to_utf8, utf8_to_utf16, EditPlan, Patch, Snapshot};
pub use embeds::{Composed, EmbedEdit, Embedded};
pub use index::{SearchHit, SearchReport, SearchScope};
pub use managed::{
    validate_path, Artifact, Checkout, DocumentFormat, ManagedDocument, Migration,
    MAX_ATTACHMENT_BYTES, MAX_CAPTURE_BYTES,
};
pub use portable::{GcPreview, PackReport};
pub use reference::{LinkMode, PinnedReference, Reference, Selection, Status};
pub use sources::{Backlinks, Origin, Relation, RelationDraft, Source};
pub use store::{Store, Verification};
pub use structure::{BlobId, ChunkSize, OccurrenceId, Revision, RevisionId, Span};

use std::{error, fmt, io};

#[derive(Debug)]
pub enum Error {
    Input(String),
    Conflict {
        expected: RevisionId,
        actual: RevisionId,
    },
    LayoutConflict {
        expected: u64,
        actual: u64,
    },
    Unsupported(String),
    Corrupt(String),
    Io(io::Error),
    Sql(rusqlite::Error),
}

impl Error {
    pub fn code(&self) -> &'static str {
        use rusqlite::ErrorCode;
        match self {
            Self::Input(_) => "invalid_input",
            Self::Conflict { .. } => "revision_conflict",
            Self::LayoutConflict { .. } => "layout_conflict",
            Self::Unsupported(_) => "unsupported",
            Self::Corrupt(_) => "corrupt_workspace",
            Self::Io(e) if e.kind() == io::ErrorKind::PermissionDenied => "permission_denied",
            Self::Io(e) if e.kind() == io::ErrorKind::NotFound => "invalid_input",
            Self::Sql(rusqlite::Error::SqliteFailure(e, _)) => match e.code {
                ErrorCode::PermissionDenied
                | ErrorCode::ReadOnly
                | ErrorCode::AuthorizationForStatementDenied => "permission_denied",
                ErrorCode::DatabaseCorrupt
                | ErrorCode::NotADatabase
                | ErrorCode::ConstraintViolation => "corrupt_workspace",
                ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked => "workspace_busy",
                ErrorCode::DiskFull => "disk_full",
                _ => "storage_error",
            },
            Self::Io(_) | Self::Sql(_) => "storage_error",
        }
    }

    pub fn exit_code(&self) -> i32 {
        match self.code() {
            "invalid_input" => 2,
            "revision_conflict" | "layout_conflict" => 3,
            "permission_denied" => 4,
            "unsupported" => 5,
            "corrupt_workspace" => 6,
            "workspace_busy" => 7,
            _ => 1,
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Input(message) | Self::Unsupported(message) | Self::Corrupt(message) => {
                f.write_str(message)
            }
            Self::LayoutConflict { expected, actual } => {
                write!(f, "expected layout {expected}, found {actual}")
            }
            Self::Conflict { expected, actual } => {
                write!(f, "expected revision {expected}, found {actual}")
            }
            Self::Io(error) => error.fmt(f),
            Self::Sql(error) => error.fmt(f),
        }
    }
}

impl error::Error for Error {}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sql(error)
    }
}

pub type Result<T> = std::result::Result<T, Error>;
