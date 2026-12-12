"""Run CAN CONTENT M0 release benchmarks and write comparable JSON/CSV evidence."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
WORKLOADS = (
    "local-10k-chars", "local-100k", "local-1m", "append-100k", "paste-100k",
    "reorder-100k", "replace-1m", "independent-100-docs", "cross-branch-100k",
)
MEASURES = ("prepare", "durable_edit", "version_switch", "import", "create_branch")


def run(*args):
    return subprocess.check_output(args, text=True, cwd=ROOT).strip()


def worker(exe, engine, workload):
    system = platform.system()
    timer = {"Darwin": ["-l"], "Linux": ["-v"]}.get(system)
    result = subprocess.run(
        (["/usr/bin/time", *timer] if timer else []) + [str(exe), engine, workload],
        text=True, capture_output=True, check=True, cwd=ROOT,
        env={**os.environ, "LC_ALL": "C"},
    )
    report = json.loads(result.stdout)
    if system == "Darwin":
        report["peak_rss_bytes"] = int(re.search(r"([0-9]+)\s+maximum resident set size", result.stderr)[1])
    elif system == "Linux":
        report["peak_rss_bytes"] = 1024 * int(re.search(r"Maximum resident set size \(kbytes\):\s+(\d+)", result.stderr)[1])
    else:
        report["peak_rss_bytes"] = None
    return report


def metadata(exe):
    machine = {"platform": platform.platform(), "architecture": platform.machine()}
    if platform.system() == "Darwin":
        machine.update(os=run("sw_vers"), cpu=run("sysctl", "-n", "machdep.cpu.brand_string"),
                       memory_bytes=int(run("sysctl", "-n", "hw.memsize")))
    elif platform.system() == "Linux":
        machine["cpu"] = platform.processor()
        memory = re.search(r"MemTotal:\s+(\d+) kB", Path("/proc/meminfo").read_text())
        machine["memory_bytes"] = 1024 * int(memory[1])
    return {
        "machine": machine, "rustc": run("rustc", "-vV"), "cargo": run("cargo", "-V"),
        "commit": run("git", "rev-parse", "HEAD"), "dirty_tree": bool(run("git", "status", "--porcelain")),
        "benchmark_sha256": hashlib.sha256(exe.read_bytes()).hexdigest(),
        "lock_sha256": hashlib.sha256((ROOT / "Cargo.lock").read_bytes()).hexdigest(),
        "profile": "release: opt-level=z, lto=true, codegen-units=1, strip=true",
        "percentiles": "nearest rank per operation, one worker process per case",
    }


def flatten(case):
    row = {key: value for key, value in case.items() if key not in (*MEASURES, "storage")}
    for name in MEASURES:
        values = case[name] or {}
        for metric in ("samples", "p50_ms", "p95_ms"):
            row[f"{name}_{metric}"] = values.get(metric)
    for stage in ("active", "checkpointed"):
        values = (case["storage"] or {}).get(stage, {})
        for kind in ("db", "wal", "shm"):
            row[f"{stage}_{kind}_bytes"] = values.get(f"{kind}_bytes")
    for key in ("secondary_index_bytes", "external_objects_bytes", "search_index_bytes", "cache_bytes"):
        row[key] = (case["storage"] or {}).get(key)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--workload", choices=WORKLOADS, action="append")
    args = parser.parse_args()
    suffix = ".exe" if os.name == "nt" else ""
    exe = ROOT / "target" / "release" / "examples" / f"benchmark{suffix}"
    info = metadata(exe)
    cases = []
    for workload in args.workload or WORKLOADS:
        engines = ["16384", "full"]
        if workload != "cross-branch-100k":
            engines.append("arc")
        if workload in ("local-100k", "append-100k"):
            engines.extend(["4096", "65536"])
        case_set = []
        for engine in engines:
            print(f"{workload} / {engine}", file=sys.stderr)
            case_set.append(worker(exe, engine, workload))
        if len({case["blake3_fixture"] for case in case_set}) != 1:
            raise ValueError(f"fixture mismatch in {workload}")
        cases.extend(case_set)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "benchmark.json").write_text(
        json.dumps({"schema_version": 1, "metadata": info, "cases": cases}, indent=2) + "\n",
        encoding="utf-8",
    )
    rows = [flatten(case) for case in cases]
    with (args.out / "benchmark.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)


if __name__ == "__main__":
    main()
