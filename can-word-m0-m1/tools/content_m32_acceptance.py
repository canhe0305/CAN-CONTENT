"""Test extracted 0.3.2 and the actual M1, M2, M3.1 engines, using synthetic data."""
from argparse import Namespace, ArgumentParser
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from content_m2_acceptance import cli, execute, hash_file, run, schema
import json
import shutil
import subprocess


def unpack(archive, destination):
    with ZipFile(archive) as z:
        assert z.testzip() is None
    run("ditto", "-x", "-k", archive, destination)
    app = destination / "CAN CONTENT.app"
    run("codesign", "--verify", "--deep", "--strict", app)
    return app


def check(args, root):
    old = unpack(args.m31, root / "previous") / "Contents/MacOS/canword-engine"
    app = unpack(args.release, root / "extracted")
    new = app / "Contents/MacOS/canword-engine"
    evidence = execute(Namespace(release=app, debug=None, mapping_only=True,
                                 m1=args.m1, m2=args.m2), root)
    db = root / "v4"
    draft = root / "plan.md"
    draft.write_bytes(b"8000 / 8000")
    cli(old, "init", db)
    head = cli(old, "import", db, draft)["revision"]["id"]
    cli(old, "reference", db, "--name", "cost", "--mode", "live", "--branch", "main",
        "--expected", head, "--start", "7", "--end", "11")
    obj = cli(old, "bind-object", db, "cost", "--kind", "cell", "--write-source", "--expected", head)
    pack = root / "v4.canpack"
    cli(old, "pack", db, "--out", pack)
    assert schema(db / "content.sqlite") == 4
    form = cli(new, "form", db, "--expected", head)
    assert schema(db / "content.sqlite") == 5 and form["projections"] == [obj]
    rollback = root / "v4-rollback"
    rollback.mkdir()
    backup, = db.glob("m31-before-m32-*.sqlite")
    shutil.copyfile(backup, rollback / "content.sqlite")
    assert cli(old, "project", rollback, obj["object"]["id"]) == obj
    restored = root / "restored-v4"
    cli(new, "restore", pack, "--out", restored)
    assert cli(new, "form", restored, "--expected", head) == form
    form = cli(new, "share", db, "--expected", head, "--name", "other", "--start", "0", "--end", "4")
    items = form["items"][::-1]
    items[0].update(x=480, y=564)
    save = ["--expected", head, "--base", "0", "--items", json.dumps(items)]
    assert cli(new, "save-layout", db, *save)["version"] == 1
    conflict = subprocess.run([new, "content", "save-layout", db, *save], capture_output=True)
    assert conflict.returncode == 3 and json.loads(conflict.stdout)["error"]["code"] == "layout_conflict"
    assert cli(new, "read", db)["revision"]["id"] == head
    update = cli(new, "edit-object", db, obj["object"]["id"], "--expected", head, "--text", "9000")
    next_head = update["source"]["selection"]["revision"]
    packed = root / "v5.canpack"
    out = root / "restored-v5"
    cli(new, "pack", db, "--out", packed)
    cli(new, "restore", packed, "--out", out)
    result = cli(new, "form", out, "--expected", next_head)
    assert result["items"] == items and result["version"] == 1
    assert cli(new, "read", out)["text"] == "8000 / 9000"
    assert cli(new, "read", out, "--revision", head)["text"] == "8000 / 8000"
    assert not any(path.suffix in {".docx", ".pptx", ".xlsx"} for path in db.rglob("*"))
    evidence["forms"] = dict(oldCliSha256=hash_file(old), sourceSha256=hash_file(draft),
                             schema=[4, 5], rollback=True, v4Restore=True, v5Restore=True,
                             layoutConflictRejected=True, textHeadPreservedOnMove=True,
                             old="8000 / 8000", current="8000 / 9000", intermediateOfficeFiles=0)
    evidence["archiveSha256"] = hash_file(args.release)
    return evidence


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    for flag in ("release", "m1", "m2", "m31", "out"):
        parser.add_argument("--" + flag, type=Path, required=True)
    args = parser.parse_args()
    with TemporaryDirectory() as directory:
        report = check(args, Path(directory))
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
