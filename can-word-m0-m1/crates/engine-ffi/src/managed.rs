//! Bridges the original Word/Markdown formats to one authoritative content occurrence.
use can_content::{
    validate_path, Artifact, DocumentFormat, Error, Migration, Result, Revision, RevisionId, Store,
    MAX_ATTACHMENT_BYTES, MAX_CAPTURE_BYTES,
};
use can_format::{Document, Inline, Kind, MAX_MARKDOWN};
use can_ooxml::{Package, RichImport, MAX_PACKAGE};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{Read, Write},
    path::Path,
};

pub fn import(store: &mut Store, branch: &str, input: &Path) -> Result<Revision> {
    let metadata = fs::symlink_metadata(input)?;
    if metadata.file_type().is_symlink() {
        return Err(Error::Input(
            "select the original file or directory, not a symbolic link".into(),
        ));
    }
    let original_name = file_name(input)?;
    let migration = if metadata.is_dir() {
        import_legacy(input, original_name)?
    } else if input
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pptx"))
    {
        let bytes = read_bounded(input, MAX_PACKAGE)?;
        let deck = can_ooxml::slides::inspect(&bytes).map_err(format_error)?;
        // v6 stores a Markdown projection with an explicitly tagged source package.
        Migration {
            format: DocumentFormat::Markdown,
            originals: vec![Artifact {
                path: original_name.clone(),
                bytes,
            }],
            original_name,
            text: deck.markdown,
            layout: Some(
                json!({"source":"pptx","slide_count":deck.slides,"warnings":deck.warnings}),
            ),
            assets: deck
                .assets
                .into_iter()
                .map(|(path, bytes)| Artifact { path, bytes })
                .collect(),
        }
    } else if input
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("docx"))
    {
        let bytes = read_bounded(input, MAX_PACKAGE)?;
        let rich = Package::read(&bytes)
            .and_then(|p| p.import_to_can_markdown())
            .map_err(format_error)?;
        let layout = rich_layout(&rich);
        let originals = vec![Artifact {
            path: original_name.clone(),
            bytes,
        }];
        let assets = rich
            .assets
            .into_iter()
            .map(|(path, bytes)| Artifact { path, bytes })
            .collect();
        Migration {
            format: DocumentFormat::Docx,
            original_name,
            text: rich.markdown,
            layout: Some(layout),
            originals,
            assets,
        }
    } else if input
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown" | "txt"))
    {
        let bytes = read_bounded(input, MAX_MARKDOWN)?;
        let text = decode(&bytes)?.to_owned();
        let source = parent(input);
        let mut captured = Capture::default();
        capture_refs(source, &text, &mut captured)?;
        let assets = captured.files();
        let mut originals = vec![Artifact {
            path: original_name.clone(),
            bytes,
        }];
        originals.extend(assets.iter().cloned());
        Migration {
            format: DocumentFormat::Markdown,
            original_name,
            text,
            layout: None,
            originals,
            assets,
        }
    } else {
        return Err(Error::Input(
            "select a PPTX, DOCX, UTF-8 Markdown/text file or CAN WORD project".into(),
        ));
    };
    store.migrate_document(branch, migration)
}

fn import_legacy(input: &Path, original_name: String) -> Result<Migration> {
    let root = fs::canonicalize(input)?;
    let bytes = read_within(&root, "document.md", MAX_MARKDOWN)?;
    let text = decode(&bytes)?.to_owned();
    let mut original = Capture::default();
    original.push("document.md", bytes)?;
    for dir in ["assets", ".can"] {
        if fs::symlink_metadata(root.join(dir)).is_ok() {
            capture_tree(&root, dir, &mut original)?;
        }
    }
    capture_refs(&root, &text, &mut original)?;
    // Do not take a racing working draft as the basis of a migration.
    if decode(&read_within(&root, "document.md", MAX_MARKDOWN)?)? != text {
        return Err(Error::Input(
            "legacy Markdown changed during migration; retry from a stable copy".into(),
        ));
    }
    let originals = original.files();
    let assets = originals
        .iter()
        .filter(|f| !f.path.starts_with(".can/") && f.path != "document.md")
        .cloned()
        .collect();
    let layout = originals
        .iter()
        .find(|file| file.path == ".can/original.docx")
        .map(|artifact| {
            Package::read(&artifact.bytes)
                .and_then(|p| p.import_to_can_markdown())
                .map(|rich| rich_layout(&rich))
                .map_err(format_error)
        })
        .transpose()?;
    Ok(Migration {
        format: DocumentFormat::LegacyProject,
        original_name,
        text,
        layout,
        originals,
        assets,
    })
}

pub fn save_projection(
    store: &mut Store,
    branch: &str,
    expected: RevisionId,
    markdown: &str,
    root: &Path,
) -> Result<Revision> {
    let previous = store.read(expected)?;
    let original = Document::parse(previous.text()).map_err(format_error)?;
    let rendered = Document::parse(markdown).map_err(format_error)?;
    let mut new_source = String::new();
    if rendered.metadata_prefix().is_empty() {
        new_source.push_str(original.metadata_prefix());
    }
    new_source.push_str(markdown);
    let projected = Document::parse(&new_source).map_err(format_error)?;
    let opaque = |document: &Document<'_>| {
        document
            .blocks
            .iter()
            .filter_map(|block| match &block.kind {
                Kind::Opaque(_) | Kind::Unsupported(_) => Some(block.source.to_owned()),
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    if opaque(&original) != opaque(&projected) {
        return Err(Error::Unsupported("the paginated edit would alter unsupported source blocks; use the continuous source editor".into()));
    }
    let root = fs::canonicalize(root)?;
    let mut files = Capture::default();
    // Keep existing resources, including names outside assets/, while adding files from the editor.
    for file in store.projection_assets(expected)? {
        files.push(&file.path, file.bytes)?;
    }
    if fs::symlink_metadata(root.join("assets")).is_ok() {
        capture_tree(&root, "assets", &mut files)?;
    }
    capture_refs(&root, &new_source, &mut files)?;
    let assets = files.files();
    store.commit_projection(branch, expected, &new_source, Some(&assets))
}

pub fn checkout(
    store: &Store,
    revision: RevisionId,
    destination: &Path,
) -> Result<can_content::Checkout> {
    let snapshot = store.read(revision)?;
    let projected = store.projection_assets(revision)?;
    // The AppKit projection may only resolve explicitly captured local assets.
    visit_paths(snapshot.text(), |path| {
        validate_path(path)?;
        if !projected.iter().any(|asset| asset.path == path) {
            return Err(Error::Input(format!(
                "image is not stored in this revision: {path}"
            )));
        }
        Ok(())
    })?;
    store.checkout(revision, destination)
}

pub fn dropped_assets(
    store: &Store,
    revision: RevisionId,
    root: &Path,
    images: &[String],
) -> Result<Vec<Artifact>> {
    let mut out = Capture::default();
    for a in store.projection_assets(revision)? {
        out.push(&a.path, a.bytes)?;
    }
    let root = fs::canonicalize(root)?;
    for name in images {
        validate_path(name)?;
        if !name.starts_with("assets/") || !name.ends_with(".png") || out.files.contains_key(name) {
            return Err(Error::Input("invalid or duplicate drop path".into()));
        }
        let data = read_within(&root, name, MAX_ATTACHMENT_BYTES)?;
        if !data.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err(Error::Input("invalid PNG drop".into()));
        }
        out.push(name, data)?;
    }
    Ok(out.files())
}

/// Like CAN WORD's DOCX export: the original when unchanged, a patch of the original when the
/// edit maps onto it, and otherwise a new deck in the basic layout. The original stays stored.
pub fn export_pptx(
    store: &Store,
    revision: RevisionId,
    destination: &Path,
    rebuild: bool,
) -> Result<Value> {
    let info = store.managed_document(revision)?;
    let assets = store.projection_assets(revision)?;
    let snapshot = store.read(revision)?;
    let mut reason = None;
    if let Some(source) = info.filter(|i| {
        !rebuild && i.layout.as_ref().and_then(|v| v["source"].as_str()) == Some("pptx")
    }) {
        let originals = store.original_files(revision)?;
        let original = originals
            .iter()
            .find(|a| a.path == source.original_name)
            .ok_or_else(|| Error::Input("missing original PPTX".into()))?;
        let attempt = if same_assets(&assets, &store.projection_assets(source.initial_revision)?) {
            can_ooxml::slides::patch(&original.bytes, snapshot.text()).map_err(|e| e.to_string())
        } else {
            Err("pictures were added or replaced".into())
        };
        match attempt {
            Ok(bytes) => {
                let mode = if bytes == original.bytes {
                    "original"
                } else {
                    "preserve"
                };
                write_new(destination, &bytes)?;
                return Ok(json!({"mode":mode,"bytes":bytes.len()}));
            }
            Err(why) => reason = Some(why),
        }
    }
    let page = store.compose(revision)?;
    if page
        .embeds
        .iter()
        .any(|e| e.status != can_content::Status::Resolved)
    {
        return Err(Error::Unsupported("請先修正無法解析的引用".into()));
    }
    let raw = can_ooxml::slides::generate(&page.text, |path| {
        assets
            .iter()
            .find(|a| Path::new(&a.path) == path)
            .map(|a| a.bytes.clone())
            .ok_or_else(|| format!("找不到圖片 {}", path.display()).into())
    })
    .map_err(format_error)?;
    write_new(destination, &raw)?;
    let mode = if reason.is_some() { "rebuilt" } else { "new" };
    Ok(json!({"mode":mode,"bytes":raw.len(),"reason":reason}))
}

pub fn export_docx(store: &Store, revision: RevisionId, destination: &Path) -> Result<Value> {
    let info = store.managed_document(revision)?;
    let composed = store.compose(revision)?;
    if composed
        .embeds
        .iter()
        .any(|entry| entry.status != can_content::Status::Resolved)
    {
        return Err(Error::Unsupported(
            "resolve missing or ambiguous embedded content before DOCX export".into(),
        ));
    }
    let assets = store.projection_assets(revision)?;
    let originals = if info.is_some() {
        store.original_files(revision)?
    } else {
        Vec::new()
    };
    let template = match &info {
        Some(info) if info.format == DocumentFormat::Docx => {
            originals.iter().find(|f| f.path == info.original_name)
        }
        Some(info) if info.format == DocumentFormat::LegacyProject => {
            originals.iter().find(|f| f.path == ".can/original.docx")
        }
        _ => None,
    };
    if let (Some(info), Some(original)) = (&info, template) {
        let initial = store.read(info.initial_revision)?;
        let initial_assets = store.projection_assets(info.initial_revision)?;
        let unchanged = composed.text == initial.text() && same_assets(&assets, &initial_assets);
        if info.format == DocumentFormat::Docx && unchanged {
            write_new(destination, &original.bytes)?;
            return Ok(
                json!({"revision": revision, "bytes": original.bytes.len(), "mode":"original"}),
            );
        }
        let package = Package::read(&original.bytes).map_err(format_error)?;
        if info.format == DocumentFormat::LegacyProject {
            if originals
                .iter()
                .any(|file| file.path == ".can/source-map.json")
            {
                let raw = export_legacy(&package, &original.bytes, &composed.text, &assets)?;
                write_new(destination, &raw)?;
                let mode = if raw == original.bytes {
                    "original"
                } else {
                    "patched"
                };
                return Ok(json!({"revision":revision,"bytes":raw.len(),"mode":mode}));
            }
            if unchanged
                && package
                    .import_to_can_markdown()
                    .map_err(format_error)?
                    .markdown
                    == composed.text
            {
                write_new(destination, &original.bytes)?;
                return Ok(
                    json!({"revision": revision, "bytes": original.bytes.len(), "mode":"original"}),
                );
            }
        }
        if package.protected_for_edits().map_err(format_error)? {
            return Err(Error::Unsupported(
                "original DOCX protects edits; restore its exact snapshot instead".into(),
            ));
        }
        if package
            .project()
            .map_err(format_error)?
            .nodes
            .iter()
            .any(|node| node.opaque)
        {
            return Err(Error::Unsupported(
                "edited DOCX contains unsupported original objects; restore the original or export Markdown".into(),
            ));
        }
    }

    let mut document = Document::parse(&composed.text).map_err(format_error)?;
    let mut export_assets = BTreeMap::new();
    visit_images(&mut document, |image| {
        validate_path(&image.path)?;
        let asset = assets
            .iter()
            .find(|file| file.path == image.path)
            .ok_or_else(|| {
                Error::Input(format!(
                    "image is not stored in this revision: {}",
                    image.path
                ))
            })?;
        // The existing generator deliberately only accepts assets/... paths.
        if !image.path.starts_with("assets/") {
            let name = image.path.rsplit('/').next().unwrap_or("image");
            image.path = format!("assets/captured-{}-{name}", export_assets.len());
        }
        export_assets.insert(image.path.clone(), asset.bytes.as_slice());
        Ok(())
    })?;
    let raw = can_ooxml::generate_with_template(
        &document,
        template.map(|f| f.bytes.as_slice()),
        |path| {
            export_assets
                .get(path.to_string_lossy().as_ref())
                .map(|bytes| bytes.to_vec())
                .ok_or_else(|| format!("missing managed asset {}", path.display()).into())
        },
    )
    .map_err(format_error)?;
    write_new(destination, &raw)?;
    Ok(json!({"revision": revision, "bytes": raw.len(), "mode":"generated"}))
}

fn export_legacy(
    package: &Package,
    original: &[u8],
    markdown: &str,
    assets: &[Artifact],
) -> Result<Vec<u8>> {
    let projection = package.project().map_err(format_error)?;
    let unsupported = || {
        Error::Unsupported(
        "legacy DOCX export only supports the original block order, unchanged objects and plain text edits".into(),
    )
    };
    if projection.assets.iter().any(|(path, bytes)| {
        !assets
            .iter()
            .any(|file| file.path == *path && file.bytes == *bytes)
    }) {
        return Err(unsupported());
    }
    if markdown == projection.markdown() {
        return Ok(original.to_vec());
    }
    let document = Document::parse(markdown).map_err(format_error)?;
    if document.blocks.len() != projection.nodes.len() {
        return Err(unsupported());
    }
    let mut changes = Vec::new();
    for (block, node) in document.blocks.iter().zip(&projection.nodes) {
        if block.id.as_deref() != Some(&node.id) {
            return Err(unsupported());
        }
        if block.source == node.source {
            continue;
        }
        let range = node.text_range.clone().ok_or_else(unsupported)?;
        let items = match &block.kind {
            Kind::Paragraph(items) | Kind::Heading(_, items) => items,
            _ => return Err(unsupported()),
        };
        let mut text = String::new();
        for item in items {
            match item {
                Inline::Text(fragment, marks) if *marks == Default::default() => {
                    text.push_str(fragment);
                }
                _ => return Err(unsupported()),
            }
        }
        changes.push((range, text));
    }
    changes.sort_by_key(|(range, _)| range.start);
    let raw = package.patch_text(&changes).map_err(format_error)?;
    let roundtrip = Package::read(&raw)
        .and_then(|edited| edited.project())
        .map_err(format_error)?;
    if roundtrip.markdown() != markdown {
        return Err(unsupported());
    }
    Ok(raw)
}

fn same_assets(a: &[Artifact], b: &[Artifact]) -> bool {
    a.len() == b.len()
        && a.iter()
            .zip(b)
            .all(|(left, right)| left.path == right.path && left.bytes == right.bytes)
}

fn rich_layout(rich: &RichImport) -> Value {
    json!({ "landscape": rich.landscape, "pageWidthPt": rich.page_width_pt, "pageHeightPt": rich.page_height_pt,
        "marginLeftPt": rich.margin_left_pt,"marginRightPt": rich.margin_right_pt,
        "marginTopPt": rich.margin_top_pt,"marginBottomPt": rich.margin_bottom_pt,
        "headerText": rich.header_text,"footerText": rich.footer_text,
        "differentFirstPage": rich.different_first_page,"docGridLinePitchPt": rich.doc_grid_line_pitch_pt })
}

fn file_name(path: &Path) -> Result<String> {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| Error::Input("source name must be UTF-8".into()))?;
    validate_path(name)?;
    Ok(name.into())
}

fn parent(path: &Path) -> &Path {
    path.parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
}

fn decode(bytes: &[u8]) -> Result<&str> {
    std::str::from_utf8(bytes).map_err(|_| Error::Input("select UTF-8 text".into()))
}

fn format_error(e: impl std::fmt::Display) -> Error {
    Error::Input(e.to_string())
}

fn read_bounded(path: &Path, maximum: usize) -> Result<Vec<u8>> {
    let first = fs::symlink_metadata(path)?;
    if !first.is_file() || first.len() > maximum as u64 {
        return Err(Error::Input(format!(
            "not a regular file or exceeds size limit: {}",
            path.display()
        )));
    }
    let file = fs::File::open(path)?;
    let opened = file.metadata()?;
    if !opened.is_file() || opened.len() != first.len() || opened.modified()? != first.modified()? {
        return Err(Error::Input("input changed while opening".into()));
    }
    let mut bytes = Vec::new();
    (&file).take(maximum as u64 + 1).read_to_end(&mut bytes)?;
    let after = file.metadata()?;
    if bytes.len() as u64 != opened.len() || after.modified()? != opened.modified()? {
        return Err(Error::Input("input changed while reading".into()));
    }
    Ok(bytes)
}

fn read_within(root: &Path, name: &str, maximum: usize) -> Result<Vec<u8>> {
    validate_path(name)?;
    let canonical = fs::canonicalize(root)?;
    let path = canonical.join(name);
    if fs::canonicalize(&path)? != path {
        return Err(Error::Input(format!(
            "unsafe symbolic link in document resource: {name}"
        )));
    }
    read_bounded(&path, maximum)
}

#[derive(Default)]
struct Capture {
    files: BTreeMap<String, Vec<u8>>,
    bytes: usize,
}

impl Capture {
    fn push(&mut self, name: &str, data: Vec<u8>) -> Result<()> {
        validate_path(name)?;
        let previous = self.files.get(name).map_or(0, Vec::len);
        let total = self.bytes - previous + data.len();
        if data.len() > MAX_ATTACHMENT_BYTES
            || total > MAX_CAPTURE_BYTES
            || self.files.len() >= 8192 && previous == 0
        {
            return Err(Error::Input(
                "too many or oversized document resources".into(),
            ));
        }
        self.bytes = total;
        self.files.insert(name.into(), data);
        Ok(())
    }

    fn files(self) -> Vec<Artifact> {
        self.files
            .into_iter()
            .map(|(path, bytes)| Artifact { path, bytes })
            .collect()
    }
}

fn capture_tree(root: &Path, relative: &str, captured: &mut Capture) -> Result<()> {
    validate_path(relative)?;
    let canonical = fs::canonicalize(root)?;
    let mut queue = vec![(canonical.join(relative), relative.to_owned())];
    let mut seen = 0;
    while let Some((path, name)) = queue.pop() {
        validate_path(&name)?;
        let meta = fs::symlink_metadata(&path)?;
        seen += 1;
        if seen > 8192 {
            return Err(Error::Input("too many document resources".into()));
        }
        if meta.is_dir() {
            for item in fs::read_dir(&path)? {
                let item = item?;
                queue.push((item.path(), format!("{name}/{}", file_name(&item.path())?)));
            }
        } else {
            captured.push(&name, read_within(&canonical, &name, MAX_ATTACHMENT_BYTES)?)?;
        }
    }
    Ok(())
}

fn capture_refs(root: &Path, markdown: &str, captured: &mut Capture) -> Result<()> {
    let mut paths = BTreeSet::new();
    visit_paths(markdown, |name| {
        validate_path(name)?;
        paths.insert(name.to_string());
        Ok(())
    })?;
    for path in paths {
        if !captured.files.contains_key(&path) {
            captured.push(&path, read_within(root, &path, MAX_ATTACHMENT_BYTES)?)?;
        }
    }
    Ok(())
}

fn visit_paths(markdown: &str, mut visit: impl FnMut(&str) -> Result<()>) -> Result<()> {
    let mut document = Document::parse(markdown).map_err(format_error)?;
    visit_images(&mut document, |image| visit(&image.path))
}

fn visit_images(
    document: &mut Document<'_>,
    mut visit: impl FnMut(&mut can_format::Image) -> Result<()>,
) -> Result<()> {
    fn inlines(
        items: &mut [Inline],
        visit: &mut impl FnMut(&mut can_format::Image) -> Result<()>,
    ) -> Result<()> {
        for item in items {
            match item {
                Inline::Image(image) => visit(image)?,
                Inline::Link { content, .. } => inlines(content, visit)?,
                _ => {}
            }
        }
        Ok(())
    }
    for block in &mut document.blocks {
        match &mut block.kind {
            Kind::Paragraph(items) | Kind::Heading(_, items) => inlines(items, &mut visit)?,
            Kind::Float(image) => visit(image)?,
            Kind::Table(table) => {
                for cell in table.rows.iter_mut().flatten() {
                    inlines(&mut cell.content, &mut visit)?;
                }
            }
            Kind::List { items, .. } => {
                for item in items {
                    inlines(item, &mut visit)?;
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(parent(path))?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist_noclobber(path).map_err(|error| {
        if error.error.kind() == std::io::ErrorKind::AlreadyExists {
            Error::Input("export destination already exists".into())
        } else {
            error.error.into()
        }
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_docx_exports_original_and_patches_only_supported_plain_text() {
        let temp = tempfile::tempdir().unwrap();
        let original = temp.path().join("legacy.canword");
        fs::create_dir_all(original.join(".can")).unwrap();
        let template = can_ooxml::generate(&Document::parse("舊文件\n").unwrap(), |_| {
            unreachable!("no images expected")
        })
        .unwrap();
        fs::write(original.join(".can/original.docx"), &template).unwrap();
        fs::write(original.join(".can/source-map.json"), b"{}").unwrap();
        let canonical = Package::read(&template)
            .unwrap()
            .project()
            .unwrap()
            .markdown();
        fs::write(original.join("document.md"), &canonical).unwrap();
        let mut store = Store::init(&temp.path().join("managed")).unwrap();
        let revision = import(&mut store, "old", &original).unwrap();
        let exact = temp.path().join("same.docx");
        assert_eq!(
            export_docx(&store, revision.id, &exact).unwrap()["mode"],
            "original"
        );
        assert_eq!(fs::read(exact).unwrap(), template);
        let edited = canonical.replace("舊文件", "新版");
        let revision = store
            .commit_projection("old", revision.id, &edited, None)
            .unwrap();
        let patched = temp.path().join("patched.docx");
        assert_eq!(
            export_docx(&store, revision.id, &patched).unwrap()["mode"],
            "patched"
        );
        let written = Package::read(&fs::read(patched).unwrap()).unwrap();
        assert_eq!(written.project().unwrap().markdown(), edited);

        let revision = store
            .commit_projection("old", revision.id, &(edited + "\n新段落\n"), None)
            .unwrap();
        let unsupported = temp.path().join("denied.docx");
        assert!(export_docx(&store, revision.id, &unsupported).is_err());
        assert!(!unsupported.exists());
    }

    #[test]
    fn imports_and_restores_a_legacy_tree_without_overwriting_its_files() {
        let temp = tempfile::tempdir().unwrap();
        let original = temp.path().join("legacy.canword");
        let files: [(&str, &[u8]); 4] = [
            (
                "document.md",
                "# 舊文件\r\n\r\n![圖](assets/test.png)\r\n".as_bytes(),
            ),
            (".can/revisions/0001.md", b"prior revision"),
            ("assets/test.png", b"payload"),
            ("unrelated.txt", b"outside the project payload"),
        ];
        for (path, bytes) in files {
            let destination = original.join(path);
            fs::create_dir_all(parent(&destination)).unwrap();
            fs::write(destination, bytes).unwrap();
        }
        let mut store = Store::init(&temp.path().join("managed")).unwrap();
        let initial = import(&mut store, "old", &original).unwrap();
        let projected = temp.path().join("projection");
        checkout(&store, initial.id, &projected).unwrap();
        assert_eq!(fs::read(projected.join(files[0].0)).unwrap(), files[0].1);
        assert_eq!(fs::read(projected.join(files[2].0)).unwrap(), files[2].1);
        assert!(!projected.join(".can/revisions").exists());

        let edited = save_projection(&mut store, "old", initial.id, "新版", &projected).unwrap();
        let recovered = temp.path().join("recovered");
        assert_eq!(store.rollback(edited.id, &recovered).unwrap(), 3);
        for (path, bytes) in &files[..3] {
            assert_eq!(fs::read(recovered.join(path)).unwrap(), *bytes);
        }
        for (path, bytes) in files {
            assert_eq!(fs::read(original.join(path)).unwrap(), bytes);
        }
        assert!(!recovered.join("unrelated.txt").exists());
        assert!(store.rollback(edited.id, &original).is_err());
    }
}
