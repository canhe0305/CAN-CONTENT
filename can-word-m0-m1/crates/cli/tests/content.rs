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
