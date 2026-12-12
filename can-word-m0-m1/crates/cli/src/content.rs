use can_content::{diff, Error, Patch, Result, Store};
use serde_json::{json, Value};
use std::{collections::BTreeMap, ffi::OsString, fs, path::PathBuf};

const HELP: &str = "CAN CONTENT M0 (UTF-8 text and local revision history)

  canword content init WORKSPACE
  canword content import WORKSPACE FILE [--branch NAME]
  canword content read WORKSPACE [--branch NAME | --revision REV]
  canword content edit WORKSPACE [--branch NAME] --expected UUID --patch FILE
  canword content checkpoint WORKSPACE --name NAME [--from REV]
  canword content branch WORKSPACE --name NAME --from REV
  canword content branches WORKSPACE
  canword content catalog WORKSPACE
  canword content history WORKSPACE --from REV [--limit COUNT]
  canword content diff WORKSPACE --from REV --to REV
  canword content reference WORKSPACE --name NAME --from REV --start BYTE --end BYTE [--mode pinned]
  canword content resolve WORKSPACE NAME
  canword content verify WORKSPACE

The workspace directory must be new. The default branch is main.
REV is a revision UUID, checkpoint name, or branch:NAME.
Patches are JSON objects with start, end (exclusive UTF-8 byte offsets) and text.
Selections and edits must start and end on grapheme boundaries.
Commands emit JSON. --json is accepted for compatibility.";

pub(crate) fn cli(mut args: impl Iterator<Item = OsString>) -> i32 {
    let operation = args
        .next()
        .and_then(|arg| arg.into_string().ok())
        .unwrap_or_default();
    if matches!(operation.as_str(), "-h" | "--help" | "help") {
        println!("{HELP}");
        return 0;
    }
    let (code, result) = match run(&operation, args) {
        Ok(data) => (
            0,
            json!({ "schemaVersion": 1, "operation": operation, "status": "ok", "data": data }),
        ),
        Err(error) => {
            let mut diagnostic = json!({ "code": error.code(), "message": error.to_string() });
            if let Error::Conflict { expected, actual } = &error {
                diagnostic["expected"] = json!(expected);
                diagnostic["actual"] = json!(actual);
            }
            (
                error.exit_code(),
                json!({ "schemaVersion": 1, "operation": operation, "status": "error", "error": diagnostic }),
            )
        }
    };
    println!("{result}");
    code
}

fn input(message: impl Into<String>) -> Error {
    Error::Input(message.into())
}

fn utf8(arg: OsString) -> Result<String> {
    arg.into_string()
        .map_err(|_| input("expected a UTF-8 argument"))
}

fn run(operation: &str, mut args: impl Iterator<Item = OsString>) -> Result<Value> {
    let flags: &[&str] = match operation {
        "init" | "branches" | "catalog" | "verify" | "resolve" => &[],
        "history" => &["--from", "--limit"],
        "import" => &["--branch"],
        "read" => &["--branch", "--revision"],
        "edit" => &["--branch", "--expected", "--patch"],
        "checkpoint" | "branch" => &["--name", "--from"],
        "diff" => &["--from", "--to"],
        "reference" => &["--name", "--from", "--start", "--end", "--mode"],
        "search" | "project" | "export" | "pack" | "restore" | "gc" => {
            return Err(Error::Unsupported(format!(
                "{operation} is unavailable in M0"
            )));
        }
        _ => {
            return Err(input(
                "unknown or missing command; run canword content --help",
            ))
        }
    };
    let path = PathBuf::from(
        args.next()
            .ok_or_else(|| input("missing workspace directory"))?,
    );
    let operand = match operation {
        "import" | "resolve" => Some(
            args.next()
                .ok_or_else(|| input("missing file or reference name"))?,
        ),
        _ => None,
    };
    let mut options = BTreeMap::new();
    while let Some(argument) = args.next() {
        let flag = utf8(argument)?;
        let value = if flag == "--json" {
            OsString::new()
        } else if flags.contains(&flag.as_str()) {
            args.next()
                .ok_or_else(|| input(format!("{flag} requires a value")))?
        } else {
            return Err(input(format!("unexpected argument: {flag}")));
        };
        if options.insert(flag.clone(), value).is_some() {
            return Err(input(format!("duplicate option: {flag}")));
        }
    }
    let optional = |key| options.get(key).cloned().map(utf8).transpose();
    let required = |key| optional(key)?.ok_or_else(|| input(format!("{key} is required")));
    let branch =
        || -> Result<String> { Ok(optional("--branch")?.unwrap_or_else(|| "main".into())) };
    let offset = |key| {
        required(key)?
            .parse::<usize>()
            .map_err(|_| input(format!("{key} must be a byte offset")))
    };

    if operation == "init" {
        let store = Store::init(&path)?;
        return Ok(json!({ "workspace": store.workspace_id() }));
    }
    let mut store = Store::open(&path)?;
    let result = match operation {
        "import" => {
            let contents = fs::read(operand.unwrap())?;
            let text =
                std::str::from_utf8(&contents).map_err(|_| input("import file must be UTF-8"))?;
            let branch = branch()?;
            json!({ "branch": branch, "revision": store.import(&branch, text)? })
        }
        "read" => {
            let revision = match optional("--revision")? {
                Some(_) if options.contains_key("--branch") => {
                    return Err(input("use either --branch or --revision"))
                }
                Some(selector) => store.revision_id(&selector)?,
                None => store.head(&branch()?)?,
            };
            let snapshot = store.read(revision)?;
            json!({ "revision": snapshot.revision, "text": snapshot.text() })
        }
        "edit" => {
            let expected = required("--expected")?
                .parse()
                .map_err(|_| input("--expected must be a revision UUID"))?;
            let patch = options
                .get("--patch")
                .ok_or_else(|| input("--patch is required"))?;
            let patch: Patch = serde_json::from_slice(&fs::read(patch)?)
                .map_err(|error| input(format!("invalid patch: {error}")))?;
            json!({ "revision": store.edit(&branch()?, expected, &patch)? })
        }
        "checkpoint" => {
            let name = required("--name")?;
            let from = optional("--from")?.unwrap_or_else(|| "branch:main".into());
            json!({ "checkpoint": name, "revision": store.checkpoint(&name, &from)? })
        }
        "branch" => {
            let name = required("--name")?;
            json!({ "branch": name, "revision": store.branch(&name, &required("--from")?)? })
        }
        "branches" => json!({
            "branches": store.branches()?.into_iter().map(|(name, head)| json!({ "name": name, "head": head })).collect::<Vec<_>>()
        }),
        "catalog" => json!({
            "branches": store.branches()?.into_iter().map(|(name, head)| json!({ "name": name, "head": head })).collect::<Vec<_>>(),
            "checkpoints": store.checkpoints()?.into_iter().map(|(name, revision)| json!({ "name": name, "revision": revision })).collect::<Vec<_>>(),
            "references": store.reference_names()?,
        }),
        "history" => {
            let from = store.revision_id(&required("--from")?)?;
            let limit = optional("--limit")?
                .map_or(Ok(48), |value| value.parse::<usize>())
                .ok()
                .filter(|limit| (1..=1000).contains(limit))
                .ok_or_else(|| input("--limit must be between 1 and 1000"))?;
            json!({ "revisions": store.history(from, limit)? })
        }
        "diff" => {
            let from = store.read(store.revision_id(&required("--from")?)?)?;
            let to = store.read(store.revision_id(&required("--to")?)?)?;
            json!({ "from": from.revision.id, "to": to.revision.id, "patch": diff(from.text(), to.text()) })
        }
        "reference" => {
            if optional("--mode")?.is_some_and(|mode| mode != "pinned") {
                return Err(Error::Unsupported("M0 supports pinned references".into()));
            }
            json!(store.pin(
                &required("--name")?,
                &required("--from")?,
                offset("--start")?..offset("--end")?
            )?)
        }
        "resolve" => json!(store.resolve(&utf8(operand.unwrap())?)?),
        "verify" => json!(store.verify()?),
        _ => unreachable!(),
    };
    Ok(result)
}
