"""Exercise the release CLI and measure M1 search, backup, and restore on synthetic data."""
import argparse
import hashlib
import json
import platform
import statistics
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "target/release/canword"


def run(workspace, command, *args):
    completed = subprocess.run(
        [CLI, "content", command, workspace, *args],
        capture_output=True, text=True, check=False,
    )
    report = json.loads(completed.stdout)
    if completed.returncode:
        raise RuntimeError(report)
    return report["data"]


def measured(workspace, command, *args):
    start = time.perf_counter_ns()
    report = run(workspace, command, *args)
    return report, (time.perf_counter_ns() - start) / 1_000_000


def latency(samples):
    return {
        "samples": len(samples),
        "p50_ms": statistics.median(samples),
        "p95_ms": sorted(samples)[(len(samples) * 95 + 99) // 100 - 1],
    }


def evidence(directory):
    workspace = directory / "live"
    restored = directory / "recovered"
    archive = directory / "workspace.canpack"
    run(workspace, "init")
    revision_ids = []
    corpus = hashlib.sha256()
    heading = "需求材料 海洋研究\n".encode()
    for index in range(20):
        data = heading + hashlib.shake_256(str(index).encode()).hexdigest(
            (102400 - len(heading) + 1) // 2
        ).encode()
        data = data[:102400]
        corpus.update(data)
        file = directory / f"file-{index:02}.md"
        file.write_bytes(data)
        branch = "main" if index == 0 else f"draft-{index:02}"
        revision_ids.append(run(workspace, "import", file, "--branch", branch)["revision"]["id"])

    start = heading.index("海洋研究".encode())
    end = start + len("海洋研究".encode())
    reference = run(workspace, "reference", "--mode", "live", "--name", "marine",
                    "--branch", "draft-01", "--expected", revision_ids[1],
                    "--start", str(start), "--end", str(end))
    run(workspace, "reference", "--name", "fixed", "--from", revision_ids[1],
        "--start", str(start), "--end", str(end))
    run(workspace, "copy", "--name", "independent", "--from", revision_ids[1],
        "--start", str(start), "--end", str(end))
    attached = run(workspace, "embed", reference["address"], "--expected", revision_ids[0],
                   "--at", str(len(heading)))["revision"]["id"]
    external = directory / "external.md"
    external.write_text("另一份海洋研究來源", encoding="utf-8")
    tracked = run(workspace, "track", external)
    run(workspace, "reference", "--mode", "external", "--name", "external-quote",
        "--source", tracked["id"], "--start", "9", "--end", "21")
    patch = directory / "patch.json"
    head = revision_ids[1]
    for edit in range(100):
        start_at = len(heading) + 700 * edit
        patch.write_text(json.dumps({"start": start_at, "end": start_at + 1, "text": "Z"}))
        head = run(workspace, "edit", "--branch", "draft-01", "--expected", head,
                   "--patch", patch)["revision"]["id"]

    cold, cold_ms = measured(workspace, "search", "海洋研究")
    assert len(cold["hits"]) == 22 and not cold["truncated"]
    warm = [measured(workspace, "search", "海洋研究")[1] for _ in range(25)]
    cjk = [measured(workspace, "search", "海")[1] for _ in range(25)]
    rebuild, rebuild_ms = measured(workspace, "reindex")
    assert rebuild["documents"] == 22
    sizes = {name: (workspace / name).stat().st_size for name in ("content.sqlite", "search.sqlite")}
    pack, pack_ms = measured(workspace, "pack", "--out", archive)
    verify, verify_ms = measured(archive, "verify")
    received, restore_ms = measured(archive, "restore", "--out", restored)
    assert pack == verify == received
    before = directory / "before.md"
    after = directory / "after.md"
    run(workspace, "export", "--revision", attached, "--format", "markdown", "--out", before)
    run(restored, "export", "--revision", attached, "--format", "markdown", "--out", after)
    assert before.read_bytes() == after.read_bytes()
    assert run(restored, "compose", "--revision", attached) == run(workspace, "compose", "--revision", attached)
    assert run(restored, "verify") == run(workspace, "verify")
    assert run(restored, "resolve", "external-quote")["status"] == "inaccessible"
    assert not (restored / "search.sqlite").exists()
    repeat = directory / "repeat.canpack"
    assert run(restored, "pack", "--out", repeat) == pack and archive.read_bytes() == repeat.read_bytes()
    return {
        "platform": platform.platform(),
        "rustc": subprocess.check_output(["rustc", "--version"], text=True).strip(),
        "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        "release_cli_sha256": hashlib.sha256(CLI.read_bytes()).hexdigest(),
        "corpus_sha256": corpus.hexdigest(),
        "input_documents": 20, "input_document_bytes": 102400, "local_edits": 100,
        "search_documents": 22, "search_cold_ms": cold_ms,
        "search_warm_trigram": latency(warm), "search_warm_single_cjk": latency(cjk),
        "rebuild_ms": rebuild_ms, "workspace_file_bytes": sizes,
        "pack": pack, "pack_ms": pack_ms, "verify_pack_ms": verify_ms, "restore_ms": restore_ms,
        "matching_export_sha256": hashlib.sha256(before.read_bytes()).hexdigest(),
        "verified": ["revision and dependency equality", "archive re-export byte equality",
                     "UTF-8 export byte equality", "external access remains unbound"],
    }


def main():
    arguments = argparse.ArgumentParser(description=__doc__)
    arguments.add_argument("--out", required=True, type=Path)
    args = arguments.parse_args()
    with tempfile.TemporaryDirectory(prefix="can-content-m1-measure-") as temporary:
        data = evidence(Path(temporary))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(args.out)


if __name__ == "__main__":
    main()
