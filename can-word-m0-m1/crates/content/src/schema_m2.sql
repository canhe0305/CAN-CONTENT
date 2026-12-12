CREATE TABLE managed_documents (
    occurrence BLOB PRIMARY KEY REFERENCES origins(occurrence),
    initial_revision BLOB NOT NULL UNIQUE REFERENCES revisions(id),
    format TEXT NOT NULL CHECK(format IN ('markdown','docx','legacy-project')),
    original_name TEXT NOT NULL,
    layout TEXT
) STRICT, WITHOUT ROWID;

CREATE TABLE asset_versions (
    revision BLOB PRIMARY KEY REFERENCES revisions(id)
) STRICT, WITHOUT ROWID;

CREATE TABLE attachment_blobs (
    hash BLOB PRIMARY KEY CHECK(length(hash) = 32),
    bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 65536)
) STRICT, WITHOUT ROWID;

CREATE TABLE revision_files (
    revision BLOB NOT NULL REFERENCES revisions(id),
    role TEXT NOT NULL CHECK(role IN ('original','asset')),
    path TEXT NOT NULL,
    hash BLOB NOT NULL CHECK(length(hash) = 32),
    size INTEGER NOT NULL CHECK(size BETWEEN 0 AND 67108864),
    PRIMARY KEY(revision, role, path)
) STRICT, WITHOUT ROWID;

CREATE TABLE file_chunks (
    revision BLOB NOT NULL,
    role TEXT NOT NULL,
    path TEXT NOT NULL,
    ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
    blob BLOB NOT NULL REFERENCES attachment_blobs(hash),
    PRIMARY KEY(revision,role,path,ordinal),
    FOREIGN KEY(revision,role,path) REFERENCES revision_files(revision,role,path)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER managed_documents_update BEFORE UPDATE ON managed_documents BEGIN SELECT RAISE(ABORT, 'immutable managed origin'); END;
CREATE TRIGGER asset_versions_update BEFORE UPDATE ON asset_versions BEGIN SELECT RAISE(ABORT, 'immutable asset snapshot'); END;
CREATE TRIGGER attachment_blobs_update BEFORE UPDATE ON attachment_blobs BEGIN SELECT RAISE(ABORT, 'immutable attachment blob'); END;
CREATE TRIGGER revision_files_update BEFORE UPDATE ON revision_files BEGIN SELECT RAISE(ABORT, 'immutable file record'); END;
CREATE TRIGGER file_chunks_update BEFORE UPDATE ON file_chunks BEGIN SELECT RAISE(ABORT, 'immutable attachment extent'); END;
