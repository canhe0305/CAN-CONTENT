CREATE TABLE workspace (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    id BLOB NOT NULL CHECK (length(id) = 16),
    chunk_size INTEGER NOT NULL CHECK (chunk_size IN (4096, 16384, 65536))
) STRICT;

CREATE TABLE blobs (
    hash BLOB PRIMARY KEY CHECK (length(hash) = 32),
    bytes BLOB NOT NULL,
    size INTEGER NOT NULL CHECK (size = length(bytes) AND size BETWEEN 1 AND 65536),
    codec TEXT NOT NULL CHECK (codec = 'utf8/v1')
) STRICT, WITHOUT ROWID;

CREATE TABLE nodes (
    hash BLOB PRIMARY KEY CHECK (length(hash) = 32),
    encoding BLOB NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE revisions (
    seq INTEGER PRIMARY KEY,
    id BLOB NOT NULL UNIQUE CHECK (length(id) = 16),
    parent BLOB REFERENCES revisions(id),
    root BLOB NOT NULL REFERENCES nodes(hash)
) STRICT;

CREATE TABLE branches (
    name TEXT PRIMARY KEY,
    head BLOB NOT NULL REFERENCES revisions(id)
) STRICT, WITHOUT ROWID;

CREATE TABLE checkpoints (
    name TEXT PRIMARY KEY,
    revision BLOB NOT NULL REFERENCES revisions(id)
) STRICT, WITHOUT ROWID;

CREATE TABLE pinned_references (
    name TEXT PRIMARY KEY,
    revision BLOB NOT NULL REFERENCES revisions(id),
    occurrence BLOB NOT NULL CHECK (length(occurrence) = 16),
    start INTEGER NOT NULL CHECK (start >= 0),
    end INTEGER NOT NULL CHECK (end >= start)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER blobs_update BEFORE UPDATE ON blobs BEGIN SELECT RAISE(ABORT, 'immutable blob'); END;
CREATE TRIGGER nodes_update BEFORE UPDATE ON nodes BEGIN SELECT RAISE(ABORT, 'immutable node'); END;
CREATE TRIGGER revisions_update BEFORE UPDATE ON revisions BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER checkpoints_update BEFORE UPDATE ON checkpoints BEGIN SELECT RAISE(ABORT, 'immutable checkpoint'); END;
CREATE TRIGGER references_update BEFORE UPDATE ON pinned_references BEGIN SELECT RAISE(ABORT, 'immutable reference'); END;
