-- Layout history belongs to the stable branch, independent of text revisions.
CREATE TABLE form_layouts (
    branch BLOB NOT NULL REFERENCES branch_keys(id),
    version INTEGER NOT NULL CHECK(version > 0),
    revision BLOB NOT NULL REFERENCES revisions(id),
    items TEXT NOT NULL CHECK(length(CAST(items AS BLOB)) <= 262144),
    PRIMARY KEY(branch,version)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER form_layouts_update BEFORE UPDATE ON form_layouts
BEGIN SELECT RAISE(ABORT, 'immutable form layout'); END;
