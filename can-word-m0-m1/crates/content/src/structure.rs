use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use std::{fmt, str::FromStr};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub struct BlobId(pub [u8; 32]);

impl BlobId {
    pub(crate) fn for_text(text: &str) -> Self {
        Self(blake3::derive_key(
            "can.content blob UTF-8 v1",
            text.as_bytes(),
        ))
    }
}

macro_rules! identity {
    ($name:ident) => {
        #[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
        #[serde(transparent)]
        pub struct $name(pub Uuid);

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                self.0.fmt(f)
            }
        }

        impl FromStr for $name {
            type Err = uuid::Error;

            fn from_str(s: &str) -> std::result::Result<Self, Self::Err> {
                s.parse().map(Self)
            }
        }
    };
}

identity!(OccurrenceId);
identity!(RevisionId);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    pub blob: BlobId,
    pub start: u32,
    pub len: u32,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
#[repr(u32)]
pub enum ChunkSize {
    KiB4 = 4096,
    #[default]
    KiB16 = 16384,
    KiB64 = 65536,
}

impl TryFrom<u32> for ChunkSize {
    type Error = Error;

    fn try_from(bytes: u32) -> Result<Self> {
        match bytes {
            4096 => Ok(Self::KiB4),
            16384 => Ok(Self::KiB16),
            65536 => Ok(Self::KiB64),
            _ => Err(Error::Input(
                "chunk size must be 4096, 16384 or 65536 bytes".into(),
            )),
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Revision {
    pub id: RevisionId,
    pub parent: Option<RevisionId>,
    pub occurrence: OccurrenceId,
    pub root: String,
}

#[derive(Debug)]
pub(crate) struct Node {
    pub occurrence: OccurrenceId,
    pub spans: Vec<Span>,
}

impl Node {
    const PREFIX: &'static [u8; 4] = b"CCT1";
    const HEADER: usize = 20;
    const PIECE: usize = 40;

    pub fn encode(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(Self::HEADER + self.spans.len() * Self::PIECE);
        bytes.extend(Self::PREFIX);
        bytes.extend(self.occurrence.0.as_bytes());
        for span in &self.spans {
            bytes.extend(span.blob.0);
            bytes.extend(span.start.to_le_bytes());
            bytes.extend(span.len.to_le_bytes());
        }
        bytes
    }

    pub fn hash(bytes: &[u8]) -> [u8; 32] {
        blake3::derive_key("can.content node v1", bytes)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self> {
        if bytes.len() < Self::HEADER
            || !bytes.starts_with(Self::PREFIX)
            || !(bytes.len() - Self::HEADER).is_multiple_of(Self::PIECE)
        {
            return Err(Error::Corrupt("invalid text node encoding".into()));
        }
        let occurrence = OccurrenceId(Uuid::from_bytes(bytes[4..20].try_into().unwrap()));
        let mut spans = Vec::new();
        for piece in bytes[Self::HEADER..].chunks_exact(Self::PIECE) {
            let span = Span {
                blob: BlobId(piece[..32].try_into().unwrap()),
                start: u32::from_le_bytes(piece[32..36].try_into().unwrap()),
                len: u32::from_le_bytes(piece[36..].try_into().unwrap()),
            };
            if span.len == 0 || span.start.checked_add(span.len).is_none() {
                return Err(Error::Corrupt("invalid span extent".into()));
            }
            if spans
                .last()
                .is_some_and(|previous| contiguous(previous, &span))
            {
                return Err(Error::Corrupt("adjacent spans must be coalesced".into()));
            }
            spans.push(span);
        }
        Ok(Self { occurrence, spans })
    }
}

pub(crate) fn contiguous(left: &Span, right: &Span) -> bool {
    left.blob == right.blob && left.start.checked_add(left.len) == Some(right.start)
}
