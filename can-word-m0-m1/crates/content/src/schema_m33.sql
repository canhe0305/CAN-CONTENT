-- Sparse manual positions are attached to spreadsheet addresses within a branch.
CREATE TABLE sheet_layouts (
    branch BLOB NOT NULL REFERENCES branch_keys(id),
    version INTEGER NOT NULL CHECK(version > 0),
    revision BLOB NOT NULL REFERENCES revisions(id),
    items TEXT NOT NULL CHECK(length(CAST(items AS BLOB)) <= 1048576),
    PRIMARY KEY(branch,version)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER sheet_layouts_update BEFORE UPDATE ON sheet_layouts
BEGIN SELECT RAISE(ABORT, 'immutable sheet layout'); END;
