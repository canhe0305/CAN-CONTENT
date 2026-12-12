-- A presentation object has its own identity. Several objects may share one
-- immutable reference. A live reference alone never authorizes write-back.
CREATE TABLE mapped_objects (
    id BLOB PRIMARY KEY CHECK(length(id) = 16),
    kind TEXT NOT NULL CHECK(kind IN ('text','cell','text-box')),
    link BLOB NOT NULL REFERENCES links(id),
    writable INTEGER NOT NULL CHECK(writable IN (0,1))
) STRICT, WITHOUT ROWID;
CREATE INDEX mapped_objects_link ON mapped_objects(link);
CREATE TRIGGER mapped_objects_update BEFORE UPDATE ON mapped_objects
BEGIN SELECT RAISE(ABORT, 'immutable object mapping'); END;
