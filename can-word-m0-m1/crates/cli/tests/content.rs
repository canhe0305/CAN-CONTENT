use serde_json::{json, Value};
use std::{fs, process::Command};

#[test]
fn content_subcommands_are_usable_in_separate_processes() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("workspace");
    let source = temp.path().join("原文.txt");
    let patch = temp.path().join("patch.json");
    let original = "A文😀\r\n".as_bytes();
    fs::write(&source, original).unwrap();
    fs::write(&patch, r#"{"start":1,"end":4,"text":"改"}"#).unwrap();
    let cli = |op: &str, args: &[&str], status: i32| -> Value {
        let output = Command::new(env!("CARGO_BIN_EXE_canword"))
            .args(["content", op])
            .arg(&dir)
            .args(args)
            .output()
            .unwrap();
        assert_eq!(
            output.status.code(),
            Some(status),
            "{op}: {}",
            String::from_utf8_lossy(&output.stdout)
        );
        let report: Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(report["schemaVersion"], 1);
        report
    };
    cli("init", &[], 0);
    assert_eq!(cli("init", &[], 2)["error"]["code"], "invalid_input");
    let import = cli("import", &[source.to_str().unwrap(), "--json"], 0);
    let initial = import["data"]["revision"]["id"].as_str().unwrap();
    cli("checkpoint", &["--name", "V1"], 0);
    cli("branch", &["--name", "lecture", "--from", "V1"], 0);
    assert_eq!(
        cli("branch", &["--name", "lecture", "--from", "V1"], 2)["error"]["code"],
        "invalid_input"
    );
    cli(
        "reference",
        &[
            "--name", "quote", "--from", "V1", "--start", "1", "--end", "8",
        ],
        0,
    );
    let edited = cli(
        "edit",
        &[
            "--branch",
            "lecture",
            "--expected",
            initial,
            "--patch",
            patch.to_str().unwrap(),
        ],
        0,
    );
    let head = edited["data"]["revision"]["id"].as_str().unwrap();
    assert_eq!(
        cli("read", &["--branch", "lecture"], 0)["data"]["text"],
        "A改😀\r\n"
    );
    assert_eq!(
        cli("read", &["--revision", "V1"], 0)["data"]["text"],
        "A文😀\r\n"
    );
    assert_eq!(cli("read", &[], 0)["data"]["revision"]["id"], initial);
    assert_eq!(cli("resolve", &["quote"], 0)["data"]["text"], "文😀");
    assert_eq!(
        cli("branches", &[], 0)["data"]["branches"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        cli("diff", &["--from", "V1", "--to", "branch:lecture"], 0)["data"]["patch"],
        json!({"start":1,"end":4,"text":"改"})
    );
    let conflict = cli(
        "edit",
        &[
            "--branch",
            "lecture",
            "--expected",
            initial,
            "--patch",
            patch.to_str().unwrap(),
        ],
        3,
    );
    assert_eq!(conflict["error"]["actual"], head);
    let catalog = cli("catalog", &[], 0);
    assert_eq!(
        catalog["data"]["checkpoints"][0],
        json!({"name":"V1","revision":initial})
    );
    assert_eq!(catalog["data"]["references"], json!(["quote"]));
    let history = cli("history", &["--from", "branch:lecture"], 0);
    assert_eq!(history["data"]["revisions"][0]["id"], head);
    assert_eq!(history["data"]["revisions"][1]["id"], initial);
    assert_eq!(
        cli("history", &["--from", "V1", "--limit", "0"], 2)["error"]["code"],
        "invalid_input"
    );
    assert_eq!(cli("verify", &[], 0)["data"]["revisions"], 2);
    assert_eq!(cli("export", &[], 5)["error"]["code"], "unsupported");
    assert_eq!(fs::read(source).unwrap(), original);
    assert_eq!(
        fs::read_to_string(patch).unwrap(),
        r#"{"start":1,"end":4,"text":"改"}"#
    );
}

#[test]
fn m1_cli_exports_same_frozen_bytes_after_a_verified_restore() {
    let temp = tempfile::tempdir().unwrap();
    let workspace = temp.path().join("workspace");
    let restored = temp.path().join("restored");
    let archive = temp.path().join("demo.canpack");
    let source = temp.path().join("intro.md");
    let target = temp.path().join("target.md");
    let initial = temp.path().join("composed.md");
    let result = temp.path().join("restored.md");
    fs::write(&source, "前文 海洋\r\n").unwrap();
    fs::write(&target, "引用：").unwrap();
    let cli = |context: &std::path::Path, operation: &str, args: &[&str]| -> Value {
        let process = Command::new(env!("CARGO_BIN_EXE_canword"))
            .args(["content", operation])
            .arg(context)
            .args(args)
            .output()
            .unwrap();
        assert!(
            process.status.success(),
            "{}",
            String::from_utf8_lossy(&process.stdout)
        );
        serde_json::from_slice::<Value>(&process.stdout).unwrap()["data"].clone()
    };
    cli(&workspace, "init", &[]);
    let imported = cli(
        &workspace,
        "import",
        &[source.to_str().unwrap(), "--branch", "source"],
    );
    let revision = imported["revision"]["id"].as_str().unwrap();
    let second = cli(&workspace, "import", &[target.to_str().unwrap()]);
    let main = second["revision"]["id"].as_str().unwrap();
    let reference = cli(
        &workspace,
        "reference",
        &[
            "--mode",
            "live",
            "--name",
            "marine",
            "--branch",
            "source",
            "--expected",
            revision,
            "--start",
            "7",
            "--end",
            "13",
        ],
    );
    let address = reference["address"].as_str().unwrap();
    assert_eq!(cli(&workspace, "search", &["海"])["hits"][0]["text"], "海");
    assert_eq!(
        cli(&workspace, "origin", &["--from", revision])["source"]["label"],
        "intro.md"
    );
    cli(
        &workspace,
        "embed",
        &[address, "--expected", main, "--at", "9"],
    );
    cli(
        &workspace,
        "export",
        &["--format", "markdown", "--out", initial.to_str().unwrap()],
    );
    let pack = cli(&workspace, "pack", &["--out", archive.to_str().unwrap()]);
    assert_eq!(cli(&archive, "verify", &[]), pack);
    assert_eq!(
        cli(&archive, "restore", &["--out", restored.to_str().unwrap()]),
        pack
    );
    cli(
        &restored,
        "export",
        &["--format", "markdown", "--out", result.to_str().unwrap()],
    );
    assert_eq!(fs::read(initial).unwrap(), fs::read(&result).unwrap());
    assert_eq!(fs::read_to_string(result).unwrap(), "引用：海洋");
    assert_eq!(cli(&restored, "resolve", &[address])["text"], "海洋");
    assert_eq!(
        cli(&restored, "backlinks", &[address])["embedded_in"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        cli(&restored, "gc", &["--dry-run"])["reclaimable_object_bytes"],
        0
    );
}

#[test]
fn mapped_objects_cli_reopens_live_sources_and_rejects_invalid_requests() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("db");
    let source = temp.path().join("draft");
    fs::write(&source, "🌳 8000").unwrap();
    let cli = |op: &str, args: &[&str], code: i32| -> Value {
        let run = Command::new(env!("CARGO_BIN_EXE_canword"))
            .args(["content", op])
            .arg(&dir)
            .args(args)
            .output()
            .unwrap();
        let reply: Value = serde_json::from_slice(&run.stdout).unwrap();
        assert_eq!(run.status.code(), Some(code), "{reply}");
        reply
    };
    cli("init", &[], 0);
    let base = cli("import", &[source.to_str().unwrap()], 0);
    let rev = base["data"]["revision"]["id"].as_str().unwrap();
    cli(
        "reference",
        &[
            "--mode",
            "live",
            "--branch",
            "main",
            "--expected",
            rev,
            "--name",
            "cost",
            "--start",
            "5",
            "--end",
            "9",
        ],
        0,
    );
    cli(
        "bind-object",
        &["cost", "--kind", "cell", "--write-source"],
        2,
    );
    cli("bind-object", &["cost", "--kind", "aggregate"], 2);
    let bind = cli(
        "bind-object",
        &[
            "cost",
            "--kind",
            "cell",
            "--write-source",
            "--expected",
            rev,
        ],
        0,
    );
    let id = bind["data"]["object"]["id"].as_str().unwrap();
    assert_eq!(
        cli("objects", &[], 0)["data"]["objects"],
        json!([bind["data"]["object"]])
    );
    cli(
        "edit-object",
        &[id, "--expected", rev, "--text", "9", "--end-utf16", "1"],
        2,
    );
    cli(
        "edit-object",
        &[
            id,
            "--expected",
            rev,
            "--text",
            "9",
            "--start-utf16",
            "0",
            "--end-utf16",
            "1",
        ],
        0,
    );
    assert_eq!(cli("project", &[id], 0)["data"]["source"]["text"], "9000");
    assert_eq!(
        cli("project", &[id, "--revision", rev], 0)["data"]["source"]["text"],
        "8000"
    );
    assert_eq!(
        cli("edit-object", &[id, "--expected", rev, "--text", "old"], 3)["error"]["code"],
        "revision_conflict"
    );
    assert_eq!(cli("read", &[], 0)["data"]["text"], "🌳 9000");
    assert_eq!(fs::read_to_string(source).unwrap(), "🌳 8000");
}
