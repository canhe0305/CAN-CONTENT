//! 首頁：最近用過的文件。只記路徑，內容永遠現讀，文件本身不受影響。
use crate::language::say;
use crate::fsio::{quick_write, read_opt};
use crate::{project, versions, Result};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const KEEP: usize = 60;
/// 紙面上看得到的份量
const HEAD: u64 = 6000;

#[derive(Debug, Serialize)]
pub struct Paper {
    pub path: String,
    pub name: String,
    /// 正文開頭
    pub text: String,
    /// 第一頁的標題，沒有正文時用
    pub cover: String,
    /// 最後修改時間，毫秒
    pub modified: u64,
}

pub fn list(file: &Path) -> Vec<PathBuf> {
    let raw = read_opt(file).ok().flatten().unwrap_or_default();
    serde_json::from_str(&raw).unwrap_or_default()
}

fn write(file: &Path, all: &[PathBuf]) -> Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    quick_write(file, serde_json::to_string_pretty(all).map_err(|e| e.to_string())?.as_bytes())
}

pub fn remember(file: &Path, path: &Path) -> Result<()> {
    let mut all = list(file);
    if all.first().is_some_and(|p| p == path) {
        return Ok(());
    }
    all.retain(|p| p != path);
    all.insert(0, path.into());
    all.truncate(KEEP);
    write(file, &all)
}

/// 只從清單拿掉
pub fn forget(file: &Path, path: &Path) -> Result<()> {
    let mut all = list(file);
    all.retain(|p| p != path);
    write(file, &all)
}

/// 放文件的資料夾。軟體與內容分開：資料夾可以在任何地方，這裡只記得它們在哪
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Libraries {
    pub current: PathBuf,
    /// 第一個是預設的，不能拿掉
    pub all: Vec<PathBuf>,
    /// 從首頁拿掉的文件
    pub hidden: Vec<PathBuf>,
    /// Daily 放在哪個資料夾裡；沒有選過就是預設的那個
    pub daily: Option<PathBuf>,
}

impl Libraries {
    pub fn load(file: &Path, home: &Path, recent: &Path) -> Self {
        let raw = read_opt(file).ok().flatten().and_then(|t| serde_json::from_str::<Self>(&t).ok());
        let mut l = raw.unwrap_or_else(|| {
            // 第一次有資料夾的概念：以前從首頁拿掉的，不要又冒出來
            let known = list(recent);
            Self { hidden: documents(home).into_iter().filter(|d| !known.contains(d)).collect(), ..Self::default() }
        });
        l.all.retain(|p| p != home);
        l.all.insert(0, home.into());
        if !l.all.contains(&l.current) {
            l.current = home.into();
        }
        l
    }

    pub fn save(&self, file: &Path) -> Result<()> {
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        quick_write(file, serde_json::to_string_pretty(self).map_err(|e| e.to_string())?.as_bytes())
    }

    pub fn enter(&mut self, path: &Path) {
        if !self.all.iter().any(|p| p == path) {
            self.all.push(path.into());
        }
        self.current = path.into();
    }

    /// 只從清單拿掉，資料夾與裡面的文件都不動
    pub fn leave(&mut self, path: &Path) {
        if self.all[0] != path {
            self.all.retain(|p| p != path);
            if self.current == path {
                self.current = self.all[0].clone();
            }
        }
    }

    pub fn daily_home(&self) -> &Path {
        self.daily.as_deref().unwrap_or(&self.all[0])
    }

    pub fn owns(&self, doc: &Path) -> bool {
        doc.parent().is_some_and(|p| self.all.iter().any(|l| l == p))
    }

    /// 目前資料夾裡的文件，最近用過的在前。不屬於任何資料夾、單獨打開的文件，列在預設的那個。
    pub fn papers(&self, recent: &Path) -> Vec<Paper> {
        let known = list(recent);
        let mut docs = documents(&self.current);
        docs.retain(|d| !self.hidden.contains(d));
        if self.current == self.all[0] {
            docs.extend(known.iter().filter(|d| !self.owns(d)).cloned());
        }
        let mut all: Vec<_> = docs.iter().filter_map(|d| Some((known.iter().position(|k| k == d).unwrap_or(usize::MAX), glance(d)?))).collect();
        all.sort_by_key(|(at, p)| (*at, std::cmp::Reverse(p.modified)));
        all.into_iter().map(|(_, p)| p).collect()
    }
}

fn is_document(dir: &Path) -> bool {
    dir.join("main.md").is_file() || dir.join("slides.json").is_file()
}

/// 只有在資料夾裡沒有其他子資料夾也沒有其他 .md 時，才把它視為封閉的舊式文件包；
/// 像 Obsidian 子資料夾不小心混入 main.md 時，仍當成真實資料夾展開，絕不隱藏裡面的內容。
fn is_bundle_only(dir: &Path) -> bool {
    if !is_document(dir) {
        return false;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return true };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(['.', '~']) {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        let path = entry.path();
        let Ok(ft) = entry.file_type() else { continue };
        let is_dir = ft.is_dir() || (ft.is_symlink() && path.is_dir());
        if is_dir {
            if !SKIP_DIRS.contains(&lower.as_str()) {
                return false;
            }
        } else if lower != "main.md" && lower != "agents.md" && lower != "gemini.md" && lower.ends_with(".md") && !versions::is_version(&name) {
            return false;
        }
    }
    true
}

/// 只看下一層
fn documents(dir: &Path) -> Vec<PathBuf> {
    let Ok(all) = std::fs::read_dir(dir) else { return vec![] };
    all.flatten().map(|e| e.path()).filter(|p| is_document(p)).collect()
}

/// 這個資料夾是用來裝文件的。本身就是純文件包，或只放著待整理的 Office 檔案時不算；Obsidian 庫與混有其他筆記的資料夾永遠算
pub fn is_library(dir: &Path) -> bool {
    !is_bundle_only(dir)
        && (dir.join(".obsidian").is_dir()
            || dir.join(".can-content").is_dir()
            || !documents(dir).is_empty()
            || crate::merge::scan(dir).is_ok_and(|files| files.is_empty()))
}

#[derive(Debug, Serialize)]
pub struct Entry {
    pub name: String,
    pub path: PathBuf,
    /// 本身就是一份文件
    pub document: bool,
}

/// 選資料夾時看到的一層
#[derive(Debug, Serialize)]
pub struct Listing {
    pub path: PathBuf,
    /// 由最上層到這裡
    pub trail: Vec<Entry>,
    pub folders: Vec<Entry>,
    /// 可以匯入的檔案
    pub files: Vec<Entry>,
}

pub fn browse(dir: &Path) -> Result<Listing> {
    let entry = |p: PathBuf, document| Entry { name: p.file_name().unwrap_or(p.as_os_str()).to_string_lossy().into(), path: p, document };
    let (mut folders, mut files) = (vec![], vec![]);
    for e in std::fs::read_dir(dir).map_err(|e| say(format!("無法讀取這個資料夾：{e}"), format!("Can’t read this folder: {e}")))?.flatten() {
        let (path, name) = (e.path(), e.file_name());
        let name = name.to_string_lossy();
        if name.starts_with(['.', '~']) {
            continue;
        }
        // 目錄項目自帶類型，只有連結才需要再查
        let is_dir = e.file_type().is_ok_and(|t| t.is_dir() || (t.is_symlink() && path.is_dir()));
        if !is_dir {
            if crate::merge::kind_of(&path).is_some() {
                files.push(entry(path, false));
            }
        } else if ![".app", ".photoslibrary", ".bundle", ".framework"].iter().any(|x| name.ends_with(x)) {
            let document = is_document(&path);
            folders.push(entry(path, document));
        }
    }
    let mut trail: Vec<_> = dir.ancestors().map(|p| entry(p.into(), false)).collect();
    trail.reverse();
    Ok(Listing { path: dir.into(), trail, folders, files })
}

fn cover(slides: &Path) -> Option<String> {
    #[derive(Deserialize)]
    struct Page {
        #[serde(default)]
        title: serde_json::Value,
    }
    #[derive(Deserialize)]
    struct Deck {
        slides: Vec<Page>,
    }
    let deck: Deck = serde_json::from_str(&read_opt(slides).ok()??).ok()?;
    Some(deck.slides.first()?.title.as_str()?.into())
}

fn glance(root: &Path) -> Option<Paper> {
    if !root.is_dir() {
        return None;
    }
    let (main, slides) = (root.join("main.md"), root.join("slides.json"));
    let mut head = vec![];
    if let Ok(f) = std::fs::File::open(&main) {
        let _ = f.take(HEAD).read_to_end(&mut head);
    }
    let text = String::from_utf8_lossy(&head).trim_end_matches('\u{fffd}').replace("\r\n", "\n");
    // 正文有字就用不到第一頁的標題，不必讀整份投影片
    let cover = if text.lines().any(|l| !l.trim().is_empty() && !l.trim_start().starts_with("![")) { None } else { cover(&slides) };
    let time = |p: &Path| Some(p.metadata().ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64);
    // 資料夾自己的時間只在還沒有任何檔案時才算數
    let modified = time(&main).max(time(&slides)).or_else(|| time(root));
    Some(Paper {
        path: root.to_string_lossy().into(),
        name: root.file_name().unwrap_or_default().to_string_lossy().into(),
        text,
        cover: cover.unwrap_or_default(),
        modified: modified.unwrap_or(0),
    })
}

/// 給 AI 工具看的說明，放在所有文件的上一層；已經有了就不動。Gemini 只認自己的檔名，所以留一行指過去
pub fn guide(parent: &Path) {
    use std::io::Write;
    for (name, text) in [("AGENTS.md", include_str!("AGENTS.md")), ("GEMINI.md", "@./AGENTS.md\n")] {
        if let Ok(mut f) = std::fs::OpenOptions::new().write(true).create_new(true).open(parent.join(name)) {
            let _ = f.write_all(text.as_bytes());
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TreeKind {
    Folder,
    Note,
    Bundle,
    /// 文件底下看得見的一版
    Version,
    /// 匯入時的原版
    Original,
}

#[derive(Debug, Clone, Serialize)]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub kind: TreeKind,
    /// 文件底下是它的版本與原版
    pub children: Vec<TreeNode>,
    /// 版本是什麼時候寫下的，毫秒
    pub time: Option<u64>,
}

fn kept(dir: &Path) -> Vec<TreeNode> {
    let leaf = |path: PathBuf, kind| TreeNode {
        name: if kind == TreeKind::Version { path.file_stem() } else { path.file_name() }.unwrap_or_default().to_string_lossy().into(),
        time: versions::millis(&path),
        path: path.to_string_lossy().into(),
        kind,
        children: vec![],
    };
    let made = versions::list(dir).into_iter().map(|(_, p)| leaf(p, TreeKind::Version));
    made.chain(versions::originals(dir).into_iter().map(|p| leaf(p, TreeKind::Original))).collect()
}

const SKIP_DIRS: [&str; 7] = ["_assets", "_word", "node_modules", "target", "dist", "build", "library"];
const MAX_DEPTH: usize = 12;

/// 只讀一層，大庫（上萬個檔案）也瞬間回傳
pub fn list_dir(dir: &Path) -> Result<Vec<TreeNode>> {
    list_in(dir, None)
}

/// vault 是目前的資料夾：單檔筆記的隱藏紀錄放在它底下，要和 `Project::open_in` 找的是同一個
pub fn list_in(dir: &Path, vault: Option<&Path>) -> Result<Vec<TreeNode>> {
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let read = |d: &Path| std::fs::read_dir(d).map(|all| all.flatten().collect::<Vec<_>>());
    let entries = read(dir).map_err(|e| say(format!("無法讀取資料夾：{e}"), format!("Can’t read the folder: {e}")))?;
    let vault = vault.filter(|v| dir.starts_with(v)).map(Path::to_path_buf).unwrap_or_else(|| project::detect_vault(&dir.join("x.md")));
    // 有紀錄的筆記才要多看一眼
    let noted: std::collections::HashSet<_> = read(&vault.join(".can-content")).unwrap_or_default().into_iter().map(|e| e.file_name()).collect();
    let beside_main = dir.join("main.md").is_file();
    let mut nodes = Vec::new();
    let mut taken = Vec::new();
    for entry in entries {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(['.', '~']) {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        let is_dir = ft.is_dir() || (ft.is_symlink() && path.is_dir());
        let (kind, children) = if is_dir {
            let lower = name.to_ascii_lowercase();
            if SKIP_DIRS.contains(&lower.as_str()) || [".app", ".photoslibrary", ".bundle", ".framework"].iter().any(|x| lower.ends_with(x)) {
                continue;
            }
            if is_bundle_only(&path) { (TreeKind::Bundle, kept(&path)) } else { (TreeKind::Folder, vec![]) }
        } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("md")) {
            if beside_main && versions::is_version(&name) {
                continue;
            }
            let children = if beside_main && name.eq_ignore_ascii_case("main.md") {
                kept(dir)
            } else {
                let own = versions::folder_of(&path);
                let mut all = kept(&own);
                if !all.is_empty() {
                    taken.push(own);
                }
                let id = project::note_id(&vault, &path);
                if !noted.is_empty() && noted.contains(std::ffi::OsStr::new(&id)) {
                    all.extend(kept(&vault.join(".can-content").join(id)));
                }
                all
            };
            (TreeKind::Note, children)
        } else {
            continue;
        };
        nodes.push(TreeNode { name, path: path.to_string_lossy().into_owned(), kind, children, time: None });
    }
    // 已經接在文件底下的，不再另外列成一個資料夾
    nodes.retain(|n| n.kind != TreeKind::Folder || !taken.iter().any(|t| t == Path::new(&n.path)));
    nodes.sort_by(|a, b| {
        let rank = |k: TreeKind| match k {
            TreeKind::Folder => 0,
            TreeKind::Bundle => 1,
            _ => 2,
        };
        rank(a.kind).cmp(&rank(b.kind)).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(nodes)
}

fn build_tree(dir: &Path, depth: usize) -> Vec<TreeNode> {
    if depth >= MAX_DEPTH {
        return vec![];
    }
    let Ok(mut nodes) = list_dir(dir) else { return vec![] };
    for node in &mut nodes {
        if node.kind == TreeKind::Folder {
            node.children = build_tree(Path::new(&node.path), depth + 1);
        }
    }
    nodes
}

/// 遞迴讀取資料夾的真實結構：一般資料夾、舊式 main.md 文件資料夾與純 .md 單檔
pub fn tree(root: &Path) -> Result<Vec<TreeNode>> {
    if !root.is_dir() {
        return Ok(vec![]);
    }
    Ok(build_tree(root, 0))
}

fn clean_name(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { ' ' } else { c }).collect();
    let clean: String = clean.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect();
    match clean.trim_matches(['.', ' ']) {
        "" => say("未命名", "Untitled").into(),
        s => s.into(),
    }
}

/// 在 dir 建立純單檔 `<name>.md`；同名時自動加上編號，絕不覆蓋既有的
pub fn create_note(dir: &Path, name: &str) -> Result<PathBuf> {
    std::fs::create_dir_all(dir).map_err(|e| say(format!("無法建立 {}：{e}", dir.display()), format!("Couldn’t create {}: {e}", dir.display())))?;
    let base = clean_name(name);
    let stem = base.strip_suffix(".md").or_else(|| base.strip_suffix(".MD")).unwrap_or(&base).trim();
    let stem = if stem.is_empty() { say("未命名", "Untitled") } else { stem };
    for n in 1..10_000 {
        let fname = if n == 1 { format!("{stem}.md") } else { format!("{stem} {n}.md") };
        let path = dir.join(&fname);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(_) => return Ok(path),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(say(format!("無法建立檔案：{e}"), format!("Couldn’t create the file: {e}"))),
        }
    }
    Err(say("同名的檔案太多了", "Too many files have this name").into())
}

/// 重新命名單檔 .md 或資料夾；單檔位於 vault_root 下時一併搬移 .can-content/<id>/ 側邊紀錄
pub fn rename_entry(path: &Path, new_name: &str, vault_root: Option<&Path>) -> Result<PathBuf> {
    let parent = path.parent().ok_or(say("無法判斷上層資料夾", "Can’t find the parent folder"))?;
    let is_note = path.is_file() && path.extension().is_some_and(|e| e.eq_ignore_ascii_case("md"));
    let clean = clean_name(new_name);
    let target_name = if is_note {
        let stem = clean.strip_suffix(".md").or_else(|| clean.strip_suffix(".MD")).unwrap_or(&clean).trim();
        let stem = if stem.is_empty() { say("未命名", "Untitled") } else { stem };
        format!("{stem}.md")
    } else {
        clean
    };
    let target = parent.join(&target_name);
    if target == path {
        return Ok(path.to_path_buf());
    }
    if target.exists() {
        return Err(say("已經有同名的檔案或資料夾了", "A file or folder with that name already exists").into());
    }
    let old_meta = if is_note {
        vault_root.map(|v| crate::project::note_meta_dir(v, path)).filter(|m| m.is_dir())
    } else {
        None
    };
    let old_versions = is_note.then(|| versions::folder_of(path)).filter(|d| !versions::list(d).is_empty());
    std::fs::rename(path, &target).map_err(|e| say(format!("重新命名失敗：{e}"), format!("Couldn’t rename it: {e}")))?;
    if let Some(old) = old_versions {
        let new = versions::folder_of(&target);
        if !new.exists() {
            let _ = std::fs::rename(&old, &new);
        }
    }
    if let (Some(old_dir), Some(vault)) = (old_meta, vault_root) {
        let new_dir = crate::project::note_meta_dir(vault, &target);
        if old_dir != new_dir && !new_dir.exists() {
            let _ = std::fs::rename(&old_dir, &new_dir);
            let rel = target.strip_prefix(vault).unwrap_or(&target).to_string_lossy().replace('\\', "/");
            let meta = serde_json::json!({ "rel_path": rel });
            let _ = crate::fsio::atomic_write(&new_dir.join("meta.json"), serde_json::to_string_pretty(&meta).unwrap_or_default().as_bytes());
        }
    }
    Ok(target)
}

/// 在 parent 裡開一個新資料夾；同名時加上編號，不碰既有的
pub fn create(parent: &Path, name: &str) -> Result<PathBuf> {
    std::fs::create_dir_all(parent).map_err(|e| say(format!("無法建立 {}：{e}", parent.display()), format!("Couldn’t create {}: {e}", parent.display())))?;
    let clean = clean_name(name);
    for n in 1..10_000 {
        let path = parent.join(if n == 1 { clean.clone() } else { format!("{clean} {n}") });
        match std::fs::create_dir(&path) {
            Ok(()) => return Ok(path),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(say(format!("無法建立資料夾：{e}"), format!("Couldn’t create the folder: {e}"))),
        }
    }
    Err(say("同名的文件太多了", "Too many documents have this name").into())
}

/// 複製成另一份文件：正文、投影片與圖片一起，版本與原版不帶
pub fn duplicate(path: &Path, vault: Option<&Path>) -> Result<PathBuf> {
    let parent = path.parent().ok_or(say("無法判斷上層資料夾", "Can’t find the parent folder"))?;
    let from = project::Project::open_in(path, vault)?;
    let failed = |e: std::io::Error| say(format!("無法複製：{e}"), format!("Couldn’t duplicate it: {e}"));
    let text = read_opt(from.main_path())?;
    let slides = read_opt(&from.slides_path())?;
    let stem = if from.is_note() { path.file_stem() } else { path.file_name() }.unwrap_or_default().to_string_lossy().into_owned();
    let to = if from.is_note() { create_note(parent, &stem)? } else { create(parent, &stem)? };
    let copy = project::Project::open_in(&to, vault)?;
    if let Some(t) = text {
        crate::fsio::atomic_write(copy.main_path(), t.as_bytes())?;
    }
    if let Some(t) = slides {
        copy.save(project::Doc::Slides, &t, None)?;
    }
    // 單檔筆記和原來的共用同一個 _assets
    let images = from.assets_dir().join("_assets");
    if !from.is_note() && images.is_dir() {
        let into = to.join("_assets");
        std::fs::create_dir_all(&into).map_err(failed)?;
        for e in std::fs::read_dir(&images).map_err(failed)?.flatten().filter(|e| e.path().is_file()) {
            std::fs::copy(e.path(), into.join(e.file_name())).map_err(failed)?;
        }
    }
    Ok(to)
}
