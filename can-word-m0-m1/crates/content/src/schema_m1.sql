CREATE TABLE branch_keys (
    id BLOB PRIMARY KEY CHECK(length(id) = 16),
    name TEXT UNIQUE REFERENCES branches(name) ON UPDATE CASCADE ON DELETE SET NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE changes (
    revision BLOB PRIMARY KEY REFERENCES revisions(id),
    start INTEGER NOT NULL CHECK(start >= 0),
    end INTEGER NOT NULL CHECK(end >= start),
    inserted INTEGER NOT NULL CHECK(inserted >= 0),
    destination INTEGER CHECK(destination >= 0 AND (destination <= start OR destination >= end))
) STRICT, WITHOUT ROWID;

CREATE TABLE sources (
    id BLOB PRIMARY KEY CHECK(length(id) = 16),
    kind TEXT NOT NULL CHECK(kind IN ('external','file','inline','copy','legacy')),
    label TEXT NOT NULL,
    fingerprint BLOB CHECK(length(fingerprint) = 32),
    parent_revision BLOB REFERENCES revisions(id),
    start INTEGER CHECK(start >= 0),
    end INTEGER CHECK(end >= start),
    CHECK((kind = 'copy') = (parent_revision IS NOT NULL AND start IS NOT NULL AND end IS NOT NULL))
) STRICT, WITHOUT ROWID;

CREATE TABLE origins (
    occurrence BLOB PRIMARY KEY CHECK(length(occurrence) = 16),
    source BLOB NOT NULL UNIQUE REFERENCES sources(id),
    revision BLOB NOT NULL UNIQUE REFERENCES revisions(id)
) STRICT, WITHOUT ROWID;

-- Local consent to read a specific path. It is intentionally excluded from portable packs.
CREATE TABLE source_bindings (
    source BLOB PRIMARY KEY REFERENCES sources(id),
    path TEXT NOT NULL,
    identity TEXT
) STRICT, WITHOUT ROWID;

CREATE TABLE links (
    id BLOB PRIMARY KEY CHECK(length(id) = 16),
    name TEXT NOT NULL UNIQUE,
    mode TEXT NOT NULL CHECK(mode IN ('pinned','live','external')),
    revision BLOB REFERENCES revisions(id),
    occurrence BLOB CHECK(length(occurrence) = 16),
    start INTEGER NOT NULL CHECK(start >= 0),
    end INTEGER NOT NULL CHECK(end >= start),
    branch BLOB REFERENCES branch_keys(id),
    source BLOB REFERENCES sources(id),
    fingerprint BLOB CHECK(length(fingerprint) = 32),
    exact TEXT,
    prefix TEXT,
    suffix TEXT,
    CHECK(
        (mode IN ('pinned','live') AND revision IS NOT NULL AND occurrence IS NOT NULL
         AND source IS NULL AND fingerprint IS NULL AND exact IS NULL AND prefix IS NULL AND suffix IS NULL
         AND (mode = 'live') = (branch IS NOT NULL))
        OR
        (mode = 'external' AND revision IS NULL AND occurrence IS NULL AND branch IS NULL
         AND source IS NOT NULL AND fingerprint IS NOT NULL AND exact IS NOT NULL AND prefix IS NOT NULL
         AND suffix IS NOT NULL AND end > start)
    )
) STRICT, WITHOUT ROWID;
CREATE INDEX links_revision ON links(revision);
CREATE INDEX links_branch ON links(branch);
CREATE INDEX links_source ON links(source);

CREATE TABLE embeds (
    revision BLOB NOT NULL REFERENCES revisions(id),
    slot BLOB NOT NULL CHECK(length(slot) = 16),
    position INTEGER NOT NULL CHECK(position >= 0),
    ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
    link BLOB NOT NULL REFERENCES links(id),
    status TEXT NOT NULL CHECK(status IN ('resolved','ambiguous','missing','inaccessible')),
    source_revision BLOB REFERENCES revisions(id),
    source_start INTEGER CHECK(source_start >= 0),
    source_end INTEGER CHECK(source_end >= source_start),
    external_hash BLOB CHECK(length(external_hash) = 32),
    external_text TEXT,
    external_quote_hash BLOB CHECK(length(external_quote_hash) = 32),
    PRIMARY KEY(revision, slot),
    UNIQUE(revision, ordinal),
    CHECK(
       (status = 'resolved' AND source_start IS NOT NULL AND source_end IS NOT NULL
          AND ((source_revision IS NOT NULL AND external_hash IS NULL AND external_text IS NULL AND external_quote_hash IS NULL)
            OR (source_revision IS NULL AND external_hash IS NOT NULL AND external_text IS NOT NULL AND external_quote_hash IS NOT NULL)))
       OR (status <> 'resolved' AND source_revision IS NULL AND source_start IS NULL
          AND source_end IS NULL AND external_hash IS NULL AND external_text IS NULL AND external_quote_hash IS NULL)
    )
) STRICT, WITHOUT ROWID;
CREATE INDEX embeds_link ON embeds(link);
CREATE INDEX embeds_source_revision ON embeds(source_revision);

CREATE TABLE relations (
    id BLOB PRIMARY KEY CHECK(length(id) = 16),
    subject TEXT NOT NULL,
    predicate TEXT NOT NULL,
    object TEXT NOT NULL,
    context TEXT NOT NULL,
    author TEXT NOT NULL,
    evidence TEXT NOT NULL,
    previous BLOB UNIQUE REFERENCES relations(id)
) STRICT, WITHOUT ROWID;
CREATE INDEX relations_subject ON relations(subject);
CREATE INDEX relations_object ON relations(object);

CREATE TRIGGER changes_update BEFORE UPDATE ON changes BEGIN SELECT RAISE(ABORT, 'immutable edit map'); END;
CREATE TRIGGER sources_update BEFORE UPDATE ON sources BEGIN SELECT RAISE(ABORT, 'immutable source'); END;
CREATE TRIGGER origins_update BEFORE UPDATE ON origins BEGIN SELECT RAISE(ABORT, 'immutable origin'); END;
CREATE TRIGGER links_update BEFORE UPDATE ON links BEGIN SELECT RAISE(ABORT, 'immutable link'); END;
CREATE TRIGGER embeds_update BEFORE UPDATE ON embeds BEGIN SELECT RAISE(ABORT, 'immutable dependency snapshot'); END;
CREATE TRIGGER relations_update BEFORE UPDATE ON relations BEGIN SELECT RAISE(ABORT, 'immutable relation'); END;
