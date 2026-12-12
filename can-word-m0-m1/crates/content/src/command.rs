use crate::forms::Access;
use crate::{diff, EmbedEdit, Error, Patch, RelationDraft, Result, RevisionId, SearchScope, Store};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    ffi::OsString,
    fs,
    io::Write,
    path::{Path, PathBuf},
};

pub const HELP: &str = "CAN CONTENT (local text, references, search and portable backups)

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
  canword content reference WORKSPACE --name NAME --start BYTE --end BYTE --from REV
  canword content reference WORKSPACE --mode live --name NAME --start BYTE --end BYTE --branch NAME --expected UUID
  canword content reference WORKSPACE --mode external --name NAME --start BYTE --end BYTE --source UUID [--fingerprint BLAKE3]
  canword content resolve WORKSPACE NAME_OR_ADDRESS
  canword content bind-object WORKSPACE NAME_OR_ADDRESS --kind text|cell|text-box [--write-source --expected UUID]
  canword content share WORKSPACE [--branch NAME] --expected UUID --name NAME --start BYTE --end BYTE
  canword content form WORKSPACE [--branch NAME] --expected UUID
  canword content save-layout WORKSPACE [--branch NAME] --expected UUID --base VERSION --items JSON
  canword content objects WORKSPACE
  canword content project WORKSPACE OBJECT_UUID [--revision REV]
  canword content edit-object WORKSPACE OBJECT_UUID --expected UUID --text VALUE [--start-utf16 N --end-utf16 N]
  canword content copy WORKSPACE --name NEW_BRANCH --from REV --start BYTE --end BYTE
  canword content move WORKSPACE [--branch NAME] --expected UUID --start BYTE --end BYTE --at BYTE
  canword content rename-branch WORKSPACE OLD --name NEW
  canword content drop-branch WORKSPACE NAME --expected UUID
  canword content embed WORKSPACE NAME_OR_ADDRESS [--branch NAME] --expected UUID --at BYTE
  canword content unembed WORKSPACE SLOT_UUID [--branch NAME] --expected UUID
  canword content refresh WORKSPACE [--branch NAME] --expected UUID
  canword content compose WORKSPACE [--branch NAME | --revision REV]
  canword content export WORKSPACE [--branch NAME | --revision REV] --format text|markdown --out FILE
  canword content search WORKSPACE QUERY [--branch NAME | --revision REV | --source UUID] [--limit N]
  canword content reindex WORKSPACE
  canword content track WORKSPACE FILE
  canword content relocate WORKSPACE SOURCE_UUID --path FILE
  canword content sources WORKSPACE
  canword content origin WORKSPACE --from REV
  canword content relate WORKSPACE RELATION_JSON
  canword content relations WORKSPACE [--about ADDRESS]
  canword content backlinks WORKSPACE ADDRESS
  canword content verify WORKSPACE|PACK
  canword content pack WORKSPACE --out FILE
  canword content restore PACK --out NEW_OR_EMPTY_WORKSPACE
  canword content gc WORKSPACE --dry-run

The default branch is main. REV is a revision UUID, checkpoint name, or branch:NAME.
Patches are JSON objects with start, end (exclusive UTF-8 byte offsets) and text.
Selections and edits must start and end on grapheme boundaries.
Commands emit JSON. --json is accepted for compatibility.";

/// The same versioned reply is used by CLI and the native C ABI.
pub fn reply(operation: &str, result: Result<Value>) -> (i32, Value) {
    match result {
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
            if let Error::LayoutConflict { expected, actual } = &error {
                diagnostic["expected"] = json!(expected);
                diagnostic["actual"] = json!(actual);
            }
            (
                error.exit_code(),
                json!({ "schemaVersion": 1, "operation": operation, "status": "error", "error": diagnostic }),
            )
        }
    }
}

fn input(message: impl Into<String>) -> Error {
    Error::Input(message.into())
}

fn utf8(arg: OsString) -> Result<String> {
    arg.into_string()
        .map_err(|_| input("expected a UTF-8 argument"))
}

struct Arguments {
    path: PathBuf,
    operand: Option<OsString>,
    options: BTreeMap<String, OsString>,
}

impl Arguments {
    fn parse(operation: &str, mut args: impl Iterator<Item = OsString>) -> Result<Self> {
        let flags: &[&str] = match operation {
            "init" | "branches" | "catalog" | "verify" | "resolve" | "track" | "sources"
            | "reindex" | "relate" | "backlinks" | "gc" => &[],
            "history" => &["--from", "--limit"],
            "import" => &["--branch"],
            "read" | "compose" => &["--branch", "--revision"],
            "edit" => &["--branch", "--expected", "--patch"],
            "checkpoint" | "branch" => &["--name", "--from"],
            "diff" => &["--from", "--to"],
            "reference" => &[
                "--name",
                "--from",
                "--start",
                "--end",
                "--mode",
                "--branch",
                "--expected",
                "--source",
                "--fingerprint",
            ],
            "copy" => &["--name", "--from", "--start", "--end"],
            "move" => &["--branch", "--expected", "--start", "--end", "--at"],
            "rename-branch" => &["--name"],
            "drop-branch" => &["--expected"],
            "embed" => &["--branch", "--expected", "--at"],
            "unembed" | "refresh" => &["--branch", "--expected"],
            "export" => &["--branch", "--revision", "--format", "--out"],
            "search" => &["--branch", "--revision", "--source", "--limit"],
            "relocate" => &["--path"],
            "origin" => &["--from"],
            "relations" => &["--about"],
            "pack" | "restore" => &["--out"],
            "bind-object" => &["--kind", "--expected"],
            "objects" => &[],
            "form" => &["--branch", "--expected"],
            "share" => &["--branch", "--expected", "--name", "--start", "--end"],
            "save-layout" => &["--branch", "--expected", "--base", "--items"],
            "project" => &["--revision"],
            "edit-object" => &["--expected", "--text", "--start-utf16", "--end-utf16"],
            _ => {
                return Err(input(
                    "unknown or missing command; run canword content --help",
                ))
            }
        };
        let path = PathBuf::from(
            args.next()
                .ok_or_else(|| input("missing workspace or pack path"))?,
        );
        let operand = match operation {
            "bind-object" | "project" | "edit-object" | "import" | "resolve" | "rename-branch"
            | "drop-branch" | "embed" | "unembed" | "search" | "track" | "relocate" | "relate"
            | "backlinks" => Some(
                args.next()
                    .ok_or_else(|| input("missing command operand"))?,
            ),
            _ => None,
        };
        let mut options = BTreeMap::new();
        while let Some(argument) = args.next() {
            let flag = utf8(argument)?;
            let value = if flag == "--json"
                || (operation == "bind-object" && flag == "--write-source")
                || (operation == "gc" && flag == "--dry-run")
            {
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
        Ok(Self {
            path,
            operand,
            options,
        })
    }

    fn optional(&self, name: &str) -> Result<Option<String>> {
        self.options.get(name).cloned().map(utf8).transpose()
    }

    fn required(&self, name: &str) -> Result<String> {
        self.optional(name)?
            .ok_or_else(|| input(format!("{name} is required")))
    }

    fn file(&self, name: &str) -> Result<&Path> {
        self.options
            .get(name)
            .map(Path::new)
            .ok_or_else(|| input(format!("{name} is required")))
    }

    fn operand(&self) -> Result<&OsString> {
        self.operand
            .as_ref()
            .ok_or_else(|| input("missing command operand"))
    }

    fn text(&self) -> Result<String> {
        utf8(self.operand()?.clone())
    }

    fn object_id(&self) -> Result<uuid::Uuid> {
        self.text()?
            .parse()
            .map_err(|_| input("invalid object UUID"))
    }

    fn branch(&self) -> Result<String> {
        Ok(self.optional("--branch")?.unwrap_or_else(|| "main".into()))
    }

    fn expected(&self) -> Result<RevisionId> {
        self.required("--expected")?
            .parse()
            .map_err(|_| input("--expected must be a revision UUID"))
    }

    fn number(&self, name: &str) -> Result<usize> {
        self.required(name)?
            .parse()
            .map_err(|_| input(format!("{name} must be a nonnegative integer")))
    }

    fn limit(&self, default: usize) -> Result<usize> {
        self.optional("--limit")?
            .map_or(Ok(default), |v| v.parse::<usize>())
            .ok()
            .filter(|limit| (1..=1000).contains(limit))
            .ok_or_else(|| input("--limit must be between 1 and 1000"))
    }

    fn range(&self) -> Result<std::ops::Range<usize>> {
        Ok(self.number("--start")?..self.number("--end")?)
    }

    fn revision(&self, store: &Store) -> Result<RevisionId> {
        match self.optional("--revision")? {
            Some(_) if self.options.contains_key("--branch") => {
                Err(input("use either --branch or --revision"))
            }
            Some(selector) => store.revision_id(&selector),
            None => store.head(&self.branch()?),
        }
    }
}

pub fn run(operation: &str, args: impl Iterator<Item = OsString>) -> Result<Value> {
    let arg = Arguments::parse(operation, args)?;
    match operation {
        "init" => return Ok(json!({ "workspace": Store::init(&arg.path)?.workspace_id() })),
        "restore" => return Ok(json!(Store::restore(&arg.path, arg.file("--out")?)?)),
        "verify" if arg.path.is_file() => return Ok(json!(Store::verify_pack(&arg.path)?)),
        _ => {}
    }
    let mut store = Store::open(&arg.path)?;
    run_parsed(&mut store, operation, &arg)
}

pub fn run_in(
    store: &mut Store,
    operation: &str,
    args: impl Iterator<Item = OsString>,
) -> Result<Value> {
    let arg = Arguments::parse(operation, std::iter::once(OsString::new()).chain(args))?;
    if matches!(operation, "init" | "restore") {
        return Err(input("use the path API for init and restore"));
    }
    run_parsed(store, operation, &arg)
}

fn run_parsed(store: &mut Store, operation: &str, arg: &Arguments) -> Result<Value> {
    let result = match operation {
        "import" => {
            let source = Path::new(arg.operand()?);
            let contents = fs::read(source)?;
            let text =
                std::str::from_utf8(&contents).map_err(|_| input("import file must be UTF-8"))?;
            let branch = arg.branch()?;
            let label = source.file_name().map(|name| name.to_string_lossy());
            json!({ "branch": branch, "revision": store.import_text(&branch, text, label.as_deref())? })
        }
        "read" => {
            let snapshot = store.read(arg.revision(store)?)?;
            json!({ "revision": snapshot.revision, "text": snapshot.text() })
        }
        "edit" => {
            let patch: Patch = serde_json::from_slice(&fs::read(arg.file("--patch")?)?)
                .map_err(|error| input(format!("invalid patch: {error}")))?;
            json!({ "revision": store.edit(&arg.branch()?, arg.expected()?, &patch)? })
        }
        "checkpoint" => {
            let name = arg.required("--name")?;
            let from = arg
                .optional("--from")?
                .unwrap_or_else(|| "branch:main".into());
            json!({ "checkpoint": name, "revision": store.checkpoint(&name, &from)? })
        }
        "branch" => {
            let name = arg.required("--name")?;
            json!({ "branch": name, "revision": store.branch(&name, &arg.required("--from")?)? })
        }
        "branches" | "catalog" => {
            let branches = store
                .branches()?
                .into_iter()
                .map(|(name, head)| json!({ "name": name, "head": head }))
                .collect::<Vec<_>>();
            if operation == "branches" {
                json!({ "branches": branches })
            } else {
                let checkpoints = store
                    .checkpoints()?
                    .into_iter()
                    .map(|(name, revision)| json!({ "name": name, "revision": revision }))
                    .collect::<Vec<_>>();
                json!({ "branches": branches, "checkpoints": checkpoints, "references": store.reference_names()? })
            }
        }
        "history" => {
            let from = store.revision_id(&arg.required("--from")?)?;
            json!({ "revisions": store.history(from, arg.limit(48)?)? })
        }
        "diff" => {
            let from = store.read(store.revision_id(&arg.required("--from")?)?)?;
            let to = store.read(store.revision_id(&arg.required("--to")?)?)?;
            json!({ "from": from.revision.id, "to": to.revision.id, "patch": diff(from.text(), to.text()) })
        }
        "reference" => create_reference(store, arg)?,
        "resolve" => json!(store.reference(&arg.text()?)?),
        "bind-object" => {
            let access = if arg.options.contains_key("--write-source") {
                Access::WriteSource {
                    expected: arg.expected()?,
                }
            } else if arg.options.contains_key("--expected") {
                return Err(input("--expected requires --write-source"));
            } else {
                Access::ReadOnly
            };
            json!(store.bind_object(&arg.text()?, arg.required("--kind")?.parse()?, access)?)
        }
        "share" => json!(store.share_selection(
            &arg.branch()?,
            arg.expected()?,
            &arg.required("--name")?,
            arg.range()?
        )?),
        "form" => json!(store.form(&arg.branch()?, arg.expected()?)?),
        "save-layout" => {
            let raw = arg.required("--items")?;
            if raw.len() > 262144 {
                return Err(input("layout exceeds size limit"));
            }
            let items = serde_json::from_str(&raw).map_err(|_| input("invalid layout items"))?;
            let base = arg
                .required("--base")?
                .parse()
                .map_err(|_| input("invalid layout version"))?;
            json!({"version":store.save_layout(&arg.branch()?,arg.expected()?,base,items)?})
        }
        "objects" => json!({"objects":store.objects()?}),
        "project" => {
            let at = arg
                .optional("--revision")?
                .map(|v| store.revision_id(&v))
                .transpose()?;
            json!(store.project_object(arg.object_id()?, at)?)
        }
        "edit-object" => {
            let range = if arg.options.contains_key("--start-utf16")
                || arg.options.contains_key("--end-utf16")
            {
                Some(arg.number("--start-utf16")?..arg.number("--end-utf16")?)
            } else {
                None
            };
            json!(store.edit_object(
                arg.object_id()?,
                arg.expected()?,
                range,
                &arg.required("--text")?
            )?)
        }
        "copy" => {
            json!({ "revision": store.copy_selection(&arg.required("--name")?, &arg.required("--from")?, arg.range()?)? })
        }
        "move" => {
            json!({ "revision": store.move_text(&arg.branch()?, arg.expected()?, arg.range()?, arg.number("--at")?)? })
        }
        "rename-branch" => {
            json!({ "id": store.rename_branch(&arg.text()?, &arg.required("--name")?)? })
        }
        "drop-branch" => {
            store.drop_branch(&arg.text()?, arg.expected()?)?;
            json!({})
        }
        "embed" | "unembed" | "refresh" => {
            let name = if operation == "refresh" {
                String::new()
            } else {
                arg.text()?
            };
            let edit = match operation {
                "embed" => EmbedEdit::Insert {
                    reference: &name,
                    position: arg.number("--at")?,
                },
                "unembed" => {
                    EmbedEdit::Remove(name.parse().map_err(|_| input("invalid slot UUID"))?)
                }
                _ => EmbedEdit::Refresh,
            };
            json!({ "revision": store.edit_embeds(&arg.branch()?, arg.expected()?, edit)? })
        }
        "compose" => json!(store.compose(arg.revision(store)?)?),
        "export" => {
            if !matches!(
                arg.optional("--format")?.as_deref(),
                Some("text" | "markdown")
            ) {
                return Err(Error::Unsupported(
                    "M1 exports composed UTF-8 text and Markdown".into(),
                ));
            }
            let composed = store.compose(arg.revision(store)?)?;
            write_new(arg.file("--out")?, composed.text.as_bytes())?;
            json!({ "revision": composed.revision.id, "bytes": composed.text.len() })
        }
        "search" => {
            let scope = match (
                arg.optional("--branch")?,
                arg.optional("--revision")?,
                arg.optional("--source")?,
            ) {
                (None, None, None) => SearchScope::All,
                (Some(name), None, None) => SearchScope::Branch(name),
                (None, Some(selector), None) => {
                    SearchScope::Revision(store.revision_id(&selector)?)
                }
                (None, None, Some(key)) => {
                    SearchScope::Source(key.parse().map_err(|_| input("invalid source UUID"))?)
                }
                _ => return Err(input("choose at most one search scope")),
            };
            json!(store.search(&arg.text()?, scope, arg.limit(100)?)?)
        }
        "reindex" => json!({ "documents": store.rebuild_index()? }),
        "track" => json!(store.track_file(Path::new(arg.operand()?))?),
        "relocate" => json!(store.relocate_source(
            arg.text()?
                .parse()
                .map_err(|_| input("invalid source UUID"))?,
            arg.file("--path")?
        )?),
        "sources" => json!({ "sources": store.sources()? }),
        "origin" => json!(store.origin(store.revision_id(&arg.required("--from")?)?)?),
        "relate" => {
            let record: RelationDraft = serde_json::from_slice(&fs::read(arg.operand()?)?)
                .map_err(|error| input(format!("invalid relation: {error}")))?;
            json!(store.add_relation(record)?)
        }
        "relations" => {
            json!({ "relations": store.relations(arg.optional("--about")?.as_deref())? })
        }
        "backlinks" => json!(store.backlinks(&arg.text()?)?),
        "pack" => json!(store.pack(arg.file("--out")?)?),
        "gc" if arg.options.contains_key("--dry-run") => json!(store.gc_preview()?),
        "gc" => return Err(input("M1 GC requires --dry-run")),
        "verify" => json!(store.verify()?),
        _ => unreachable!(),
    };
    Ok(result)
}

fn create_reference(store: &mut Store, arg: &Arguments) -> Result<Value> {
    let name = arg.required("--name")?;
    let mode = arg.optional("--mode")?.unwrap_or_else(|| "pinned".into());
    let incompatible = |keys: &[&str]| keys.iter().any(|key| arg.options.contains_key(*key));
    let range = arg.range()?;
    Ok(match mode.as_str() {
        "pinned" if !incompatible(&["--branch", "--expected", "--source", "--fingerprint"]) => {
            store.pin(&name, &arg.required("--from")?, range)?;
            json!(store.reference(&name)?)
        }
        "live" if !incompatible(&["--from", "--source", "--fingerprint"]) => {
            json!(store.follow(&name, &arg.required("--branch")?, arg.expected()?, range)?)
        }
        "external" if !incompatible(&["--from", "--branch", "--expected"]) => json!(store
            .quote_external_checked(
                &name,
                arg.required("--source")?
                    .parse()
                    .map_err(|_| input("invalid source UUID"))?,
                range,
                arg.optional("--fingerprint")?.as_deref(),
            )?),
        _ => {
            return Err(input(
                "use pinned, live or external reference options as listed in --help",
            ))
        }
    })
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut temp = tempfile::NamedTempFile::new_in(parent)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist_noclobber(path).map_err(|error| {
        if error.error.kind() == std::io::ErrorKind::AlreadyExists {
            input("export output already exists")
        } else {
            error.error.into()
        }
    })?;
    Ok(())
}
