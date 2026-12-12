"""Check M2 or M3.1 packages and reversible workspace migrations on macOS."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import sqlite3
import subprocess
import tempfile
import time
from xml.etree import ElementTree
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]


def run(*args, env=None):
    result = subprocess.run(args, cwd=ROOT, text=True, capture_output=True, env=env, timeout=120)
    if result.returncode:
        raise RuntimeError(f"{args} exited with {result.returncode}\n{result.stdout}\n{result.stderr}")
    return result.stdout.strip()


def timed(*args, env=None):
    start = time.perf_counter()
    output = run(*args, env=env)
    return output, round((time.perf_counter() - start) * 1000, 2)


def cli(executable, command, *args):
    return json.loads(run(executable, "content", command, *args))["data"]


def schema(db):
    with sqlite3.connect(f"{db.as_uri()}?mode=ro", uri=True) as connection:
        return connection.execute("PRAGMA user_version").fetchone()[0]


def hash_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def migrate_v2(old, new, scratch, target_schema=3):
    workspace = scratch / "v2"
    source = scratch / "old.md"
    quote = "舊版標記"
    source.write_bytes((quote + " 👩‍🔬\r\n").encode())
    archive = scratch / "v2.canpack"
    cli(old, "init", workspace)
    original = cli(old, "import", workspace, source)
    cli(old, "reference", workspace, "--name", "original", "--from", original["revision"]["id"],
        "--start", "0", "--end", str(len(quote.encode())))
    resolved = cli(old, "resolve", workspace, "original")
    cli(old, "pack", workspace, "--out", archive)
    assert schema(workspace / "content.sqlite") == 2
    loaded, elapsed = timed(new, "content", "read", workspace)
    assert schema(workspace / "content.sqlite") == target_schema
    assert json.loads(loaded)["data"]["revision"] == original["revision"]
    assert cli(new, "resolve", workspace, "original") == resolved
    backups = list(workspace.glob("m1-before-m2-*.sqlite"))
    assert len(backups) == 1 and schema(backups[0]) == 2
    old_copy = scratch / "old-copy"
    old_copy.mkdir()
    shutil.copyfile(backups[0], old_copy / "content.sqlite")
    assert cli(old, "resolve", old_copy, "original") == resolved
    new_copy = scratch / "restored-v2"
    cli(new, "restore", archive, "--out", new_copy)
    assert cli(new, "resolve", new_copy, "original") == resolved
    assert schema(new_copy / "content.sqlite") == target_schema
    return {
        "oldCliSha256": hash_file(old), "archiveBytes": archive.stat().st_size,
        "sameRevisionAndReference": True, "oldBinaryReadRollback": True,
        "oldPortableArchiveRestored": True, "migrateAndReadMs": elapsed,
    }


def migrate_v3(old, new, scratch, target_schema=4):
    workspace = scratch / "v3"
    source = scratch / "budget.md"
    prefix = "森林 8000 / "
    source.write_bytes((prefix + "8000").encode())
    cli(old, "init", workspace)
    rev = cli(old, "import", workspace, source)["revision"]["id"]
    offset = len(prefix.encode())
    cli(old, "reference", workspace, "--name", "budget", "--mode", "live", "--branch", "main",
        "--expected", rev, "--start", str(offset), "--end", str(offset + 4))
    original = cli(old, "read", workspace)
    archive = scratch / "v3.canpack"
    cli(old, "pack", workspace, "--out", archive)
    assert schema(workspace / "content.sqlite") == 3
    assert cli(new, "read", workspace) == original
    assert schema(workspace / "content.sqlite") == target_schema
    backup, = workspace.glob("m2-before-m3-*.sqlite")
    rollback = scratch / "rollback-v3"
    rollback.mkdir()
    shutil.copyfile(backup, rollback / "content.sqlite")
    assert schema(backup) == 3 and cli(old, "read", rollback) == original
    restored = scratch / "restored-v3"
    cli(new, "restore", archive, "--out", restored)
    assert cli(new, "read", restored) == original
    ids = [cli(new, "bind-object", workspace, "budget", "--kind", kind, "--write-source",
               "--expected", rev)["object"]["id"] for kind in ("text", "cell", "text-box")]
    assert len(set(ids)) == 3
    cli(new, "edit-object", workspace, ids[1], "--expected", rev, "--text", "9000")
    assert cli(new, "read", workspace)["text"] == prefix + "9000"
    mapped = scratch / "mapped.canpack"
    cli(new, "pack", workspace, "--out", mapped)
    destination = scratch / "restored-mapped"
    cli(new, "restore", mapped, "--out", destination)
    for obj in ids:
        assert cli(new, "project", destination, obj)["source"]["text"] == "9000"
        history = cli(new, "project", destination, obj, "--revision", rev)
        assert not history["editable"] and history["source"]["text"] == "8000"
    return {"inputSha256": hash_file(source), "m2CliSha256": hash_file(old),
            "schema": [3, target_schema], "oldBinaryReadRollback": True, "v3ArchiveRestored": True,
            f"v{target_schema}MappingsRestored": len(ids), "current": "9000", "historical": "8000"}


def execute(args, scratch):
    app = args.release / "Contents/MacOS/CanContent"
    cli_new = app.with_name("canword-engine")
    cli_old = args.m1 / "Contents/MacOS/canword-engine"
    debug = args.debug / "Contents/MacOS/CanContent" if args.debug else None
    run("codesign", "--verify", "--deep", "--strict", args.release)
    version = run("/usr/libexec/PlistBuddy", "-c", "Print :CFBundleShortVersionString",
                  args.release / "Contents/Info.plist")
    assert version in (("0.3.1", "0.3.2", "0.3.3") if args.m2 else ("0.3.0",))
    target_schema = {"0.3.0": 3, "0.3.1": 4, "0.3.2": 5, "0.3.3": 6}[version]
    if args.mapping_only:
        if not args.m2:
            raise ValueError("--mapping-only requires --m2")
        return {
            "scope": "packaged CLI and migrations only, no GUI",
            "release": {"version": version, "codesignStrict": True,
                        "appLogicalBytes": sum(p.stat().st_size for p in args.release.rglob("*") if p.is_file()),
                        "nativeExecutableSha256": hash_file(app), "cliSha256": hash_file(cli_new)},
            "environment": {"os": platform.mac_ver()[0], "arch": platform.machine(),
                            "rust": run("rustc", "-V"), "swift": run("swift", "--version")},
            "migration": migrate_v2(cli_old, cli_new, scratch, target_schema),
            "mapping": migrate_v3(args.m2 / "Contents/MacOS/canword-engine", cli_new, scratch, target_schema),
        }
    env = dict(os.environ, CAN_SUITE_HOME=str(scratch / "suite"),
               CAN_CONTENT_DEMO_HOME=str(scratch / "demo"))
    report = {}
    report["releaseContent"] = dict(zip(("result", "elapsedMs"), timed(app, "--content-smoke", env=env)))
    source = scratch / "reference.docx"
    run(cli_new, "new", "docs/spec-v0.3/reference-v0.1/example/document.md", "--out", source)
    debug_env = dict(env, CAN_CONTENT_SMOKE_DOCX=str(source))
    native = scratch / "managed"
    report["managedEditor"] = dict(zip(("result", "elapsedMs"), timed(
        debug, "--managed-smoke", env=dict(debug_env, CAN_CONTENT_SMOKE_OUTPUT=str(native))
    )))
    assert hash_file(source) == hash_file(native / "Untouched.docx")
    with ZipFile(native / "Managed-edited.docx") as package:
        xml = ElementTree.fromstring(package.read("word/document.xml"))
        assert "M2 原生編輯驗證" in "".join(xml.itertext())
        assert any(entry.startswith("word/media/") for entry in package.namelist())
    pdf = native / "Managed-edited.pdf"
    assert pdf.read_bytes().startswith(b"%PDF-")
    report["managedEditor"].update(untouchedDocxSha256=hash_file(source),
                                   editedDocxBytes=(native / "Managed-edited.docx").stat().st_size,
                                   pdfBytes=pdf.stat().st_size)
    if args.soffice:
        converted = scratch / "office-export"
        converted.mkdir()
        result, elapsed = timed(args.soffice, f"-env:UserInstallation={(scratch / 'lo-profile').as_uri()}",
                                "--headless", "--convert-to", "pdf", "--outdir", converted,
                                native / "Managed-edited.docx")
        assert (converted / "Managed-edited.pdf").read_bytes().startswith(b"%PDF-")
        report["officeImport"] = {"version": run(args.soffice, "--version"), "result": result,
                                  "elapsedMs": elapsed}
    report["legacyWriting"] = dict(zip(("result", "elapsedMs"), timed(
        debug, "--writing-smoke", scratch / "writing", env=env
    )))
    report["legacyProject"] = dict(zip(("result", "elapsedMs"), timed(
        debug, "--project-smoke", env=dict(debug_env, CAN_CONTENT_SMOKE_OUTPUT=str(scratch / "project"))
    )))

    report["migration"] = migrate_v2(cli_old, cli_new, scratch, target_schema)
    if args.m2:
        report["mapping"] = migrate_v3(args.m2 / "Contents/MacOS/canword-engine", cli_new, scratch, target_schema)
    workspace = native / "workspace"
    archive = scratch / "managed.canpack"
    packed, pack_ms = timed(cli_new, "content", "pack", workspace, "--out", archive)
    _, verify_ms = timed(cli_new, "content", "verify", archive)
    restored = scratch / "restored-m2"
    _, restore_ms = timed(cli_new, "content", "restore", archive, "--out", restored)
    assert cli(cli_new, "read", workspace) == cli(cli_new, "read", restored)
    repacked = scratch / "repacked.canpack"
    cli(cli_new, "pack", restored, "--out", repacked)
    assert hash_file(archive) == hash_file(repacked)
    report["managedBackup"] = {
        **json.loads(packed)["data"], "sha256": hash_file(archive),
        "repackedBytesMatch": True,
        "packMs": pack_ms, "verifyMs": verify_ms, "restoreMs": restore_ms,
    }
    report["environment"] = {
        "os": platform.mac_ver()[0], "arch": platform.machine(), "cpu": run("sysctl", "-n", "machdep.cpu.brand_string"),
        "memoryBytes": int(run("sysctl", "-n", "hw.memsize")),
        "rust": run("rustc", "-V"), "swift": run("swift", "--version"),
    }
    report["release"] = {"version": version, "codesignStrict": True,
                         "appLogicalBytes": sum(p.stat().st_size for p in args.release.rglob("*") if p.is_file()),
                         "nativeExecutableSha256": hash_file(app), "cliSha256": hash_file(cli_new)}
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", type=Path, required=True)
    parser.add_argument("--debug", type=Path)
    parser.add_argument("--mapping-only", action="store_true", help="run packaged M3.1 CLI checks without AppKit")
    parser.add_argument("--m1", type=Path, required=True)
    parser.add_argument("--m2", type=Path, help="test M3.1 against the previous M2 app as well")
    parser.add_argument("--soffice", help="also open the edited DOCX in headless LibreOffice")
    parser.add_argument("--out", type=Path, required=True)
    arguments = parser.parse_args()
    if not arguments.mapping_only and not arguments.debug:
        parser.error("--debug is required for AppKit checks")
    with tempfile.TemporaryDirectory(prefix="can-content-m2-") as directory:
        evidence = execute(arguments, Path(directory))
    arguments.out.write_text(json.dumps(evidence, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
