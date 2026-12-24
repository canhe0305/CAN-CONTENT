use crate::language::say;
use crate::fsio::{atomic_write, read_opt, remove_opt, sha256, Staged};
use crate::history::{self, State};
use crate::keeping::{blank, gate, Writing};
use crate::merge::{merge, Draft, Plan, Target};
use crate::{assets, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Mutex, MutexGuard};

/// 介面目前已知的磁碟版本。監聽回調只在磁碟哈希與此不同時才通知，
/// 因此自己的寫入天然不會回環，也不需要計時過期的登記表。
#[derive(Default)]
pub(crate) struct Known {
    main: Option<String>,
    slides: Option<String>,
    pub(crate) writing: Writing,
}

impl Known {
    fn of(&mut self, doc: Doc) -> &mut Option<String> {
        match doc {
            Doc::Main => &mut self.main,
            Doc::Slides => &mut self.slides,
        }
    }
}

pub struct Project {
    /// 打開的目標：舊式專案是資料夾，單檔筆記是 .md 路徑
    root: PathBuf,
    main_path: PathBuf,
    /// 存放 .can-history.jsonl 與 slides.json 的位置（單檔模式下在 .can-content/<id>/）
    meta_dir: PathBuf,
    /// 新圖片寫入位置（_assets/ 的上一層）
    assets_dir: PathBuf,
    /// 讀取圖片的安全邊界（Obsidian 庫內允許讀取庫內附件）
    assets_base: PathBuf,
    is_note: bool,
    /// 同時充當磁碟鎖：寫入與監聽讀取互斥，監聽不會讀到「已登記、未落盤」的中間態。
    known: Mutex<Known>,
    /// 不編號，見 `keeping.rs`
    pub(crate) quiet: bool,
    pub(crate) grew: AtomicBool,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Doc {
    Main,
    Slides,
}

/// 介面看到的一份檔案：main.md 統一為 LF，slides.json 統一為規範格式。
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Content {
    pub text: Option<String>,
    /// 磁碟原始位元組的哈希
    pub sha: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub root: String,
    pub name: String,
    pub main: Content,
    pub slides: Content,
    pub slides_error: Option<String>,
    pub is_note: bool,
    pub main_path: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum SaveResult {
    Saved { sha: String },
    /// 磁碟已被外部改動，未寫入任何內容
    Conflict { text: String, sha: String },
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum External {
    Main(Content),
    MainUnreadable { error: String },
    Slides(Content),
    /// 可能是外部工具寫到一半；保留記憶體中的有效版本並稍後重試
    SlidesInvalid { error: String },
    Assets { names: Vec<String> },
}

#[derive(Debug, Clone, Serialize)]
pub struct HistoryItem {
    pub id: String,
    pub timestamp: String,
    pub label: String,
    pub trigger: String,
    pub main_changed: bool,
    pub slides_changed: bool,
    pub restorable: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct VersionCompare {
    /// 該版本的正文
    pub main_then: String,
    pub slides_now: Option<String>,
    pub slides_then: Option<String>,
    pub main_changed: bool,
    pub slides_changed: bool,
}

fn sha_of(text: &str) -> String {
    sha256(text.as_bytes())
}

/// 磁碟原文轉為介面使用的形式
fn view(doc: Doc, raw: &str) -> Result<String> {
    match doc {
        Doc::Main => Ok(raw.replace("\r\n", "\n")),
        Doc::Slides => {
            let v: serde_json::Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
            if v["schema_version"] != 1 || !v["slides"].is_array() {
                return Err(say("不是 schema_version 1 的投影清單", "This isn’t a schema_version 1 slide list").into());
            }
            Ok(history::canonical_json(&v))
        }
    }
}

fn content(doc: Doc, raw: Option<&str>) -> Result<Content> {
    Ok(Content { text: raw.map(|t| view(doc, t)).transpose()?, sha: raw.map(sha_of) })
}

/// 在 vault_root 下計算單檔筆記的隱藏側邊目錄；不碰磁碟
pub fn note_id(vault_root: &Path, note_path: &Path) -> String {
    let rel = note_path.strip_prefix(vault_root).unwrap_or(note_path);
    let posix = rel.to_string_lossy().replace('\\', "/");
    sha256(posix.as_bytes())[..16].to_string()
}

/// 推斷筆記所屬的庫根目錄：優先 .obsidian / .can-content，否則退回檔案所在資料夾
pub fn detect_vault(note_path: &Path) -> PathBuf {
    for dir in note_path.ancestors().skip(1) {
        if dir.join(".obsidian").is_dir() || dir.join(".can-content").is_dir() {
            return dir.to_path_buf();
        }
    }
    note_path.parent().map(Path::to_path_buf).unwrap_or_else(|| note_path.to_path_buf())
}

pub fn note_meta_dir(vault_root: &Path, note_path: &Path) -> PathBuf {
    vault_root.join(".can-content").join(note_id(vault_root, note_path))
}

impl Project {
    pub fn open(path: &Path) -> Result<Self> {
        Self::open_in(path, None)
    }

    pub fn open_in(path: &Path, vault_hint: Option<&Path>) -> Result<Self> {
        // 正規化路徑，否則 macOS 的 /var 與 /private/var 會讓監聽事件對不上
        let root = std::fs::canonicalize(path).map_err(|e| say(format!("無法開啟：{e}"), format!("Couldn’t open it: {e}")))?;
        if root.is_dir() {
            return Ok(Project {
                main_path: root.join("main.md"),
                meta_dir: root.clone(),
                assets_dir: root.clone(),
                assets_base: root.clone(),
                root,
                is_note: false,
                known: Mutex::default(),
                quiet: false,
                grew: AtomicBool::default(),
            });
        }
        if root.is_file() && root.extension().is_some_and(|e| e.eq_ignore_ascii_case("md")) {
            let vault = vault_hint
                .and_then(|v| std::fs::canonicalize(v).ok())
                .filter(|v| root.starts_with(v))
                .unwrap_or_else(|| detect_vault(&root));
            let assets_dir = root.parent().unwrap_or(&vault).to_path_buf();
            // 舊版留在 main.md 旁邊的 .can-history.jsonl / slides.json，從檔案樹直接開 main.md 時也要繼續讀到
            let has_sibling_meta = root.file_name().is_some_and(|n| n.eq_ignore_ascii_case("main.md"))
                && (assets_dir.join(history::FILE).is_file() || assets_dir.join("slides.json").is_file());
            let meta_dir = if has_sibling_meta { assets_dir.clone() } else { note_meta_dir(&vault, &root) };
            return Ok(Project {
                main_path: root.clone(),
                meta_dir,
                assets_dir,
                assets_base: vault,
                root,
                is_note: true,
                known: Mutex::default(),
                quiet: false,
                grew: AtomicBool::default(),
            });
        }
        Err(say("請選擇資料夾或 Markdown 檔案", "Please choose a folder or a Markdown file").into())
    }

    pub fn root(&self) -> &Path {
        &self.root
    }
    pub fn main_path(&self) -> &Path {
        &self.main_path
    }
    pub fn meta_dir(&self) -> &Path {
        &self.meta_dir
    }
    pub fn slides_path(&self) -> PathBuf {
        self.meta_dir.join("slides.json")
    }
    pub fn assets_dir(&self) -> &Path {
        &self.assets_dir
    }
    pub fn assets_base(&self) -> &Path {
        &self.assets_base
    }
    pub fn is_note(&self) -> bool {
        self.is_note
    }
    fn path(&self, doc: Doc) -> PathBuf {
        match doc {
            Doc::Main => self.main_path.clone(),
            Doc::Slides => self.slides_path(),
        }
    }
    pub(crate) fn write_note_meta(&self) {
        if !self.is_note {
            return;
        }
        let rel = self.main_path.strip_prefix(&self.assets_base).unwrap_or(&self.main_path).to_string_lossy().replace('\\', "/");
        let meta = serde_json::json!({ "rel_path": rel });
        if std::fs::create_dir_all(&self.meta_dir).is_ok() {
            let _ = atomic_write(&self.meta_dir.join("meta.json"), serde_json::to_string_pretty(&meta).unwrap_or_default().as_bytes());
        }
    }
    pub(crate) fn lock(&self) -> MutexGuard<'_, Known> {
        self.known.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn load(&self) -> Result<Snapshot> {
        let mut known = self.lock();
        let main = content(Doc::Main, read_opt(&self.path(Doc::Main))?.as_deref())?;
        let raw = read_opt(&self.path(Doc::Slides))?;
        let sha = raw.as_deref().map(sha_of);
        let (slides, slides_error) = match content(Doc::Slides, raw.as_deref()) {
            Ok(c) => (c, None),
            Err(e) => (Content { text: None, sha: sha.clone() }, Some(e)),
        };
        // 壞掉的 slides.json 不登記為已知，修好後（即使哈希相同）監聽仍會通知
        known.slides = if slides_error.is_some() { None } else { sha };
        known.main = main.sha.clone();
        let name = if self.is_note {
            self.root.file_name().unwrap_or_default().to_string_lossy().into()
        } else {
            self.root.file_name().unwrap_or_default().to_string_lossy().into()
        };
        Ok(Snapshot {
            root: self.root.to_string_lossy().into(),
            name,
            main,
            slides,
            slides_error,
            is_note: self.is_note,
            main_path: self.main_path.to_string_lossy().into(),
        })
    }

    /// base 是介面內容所依據的磁碟哈希；磁碟已變則拒絕覆寫。
    pub fn save(&self, doc: Doc, text: &str, base: Option<&str>) -> Result<SaveResult> {
        let mut known = self.lock();
        let path = self.path(doc);
        let mut out = view(doc, text)?;
        let mut old = None;
        if let Some(raw) = read_opt(&path)? {
            let sha = sha_of(&raw);
            let disk = view(doc, &raw)
                .map_err(|e| say(format!("磁碟上的檔案目前無法解析，為避免覆蓋而未寫入（{e}）"), format!("The file on disk can’t be read right now, so it wasn’t overwritten ({e})")))?;
            let same = disk == out;
            if same || base != Some(sha.as_str()) {
                *known.of(doc) = Some(sha.clone());
                return Ok(if same {
                    SaveResult::Saved { sha }
                } else {
                    SaveResult::Conflict { text: disk, sha }
                });
            }
            let crlf = doc == Doc::Main && raw.contains("\r\n");
            old = Some((disk, crlf));
        }
        self.before_write(&mut known.writing, doc, old.as_ref().map(|(disk, _)| (disk.as_str(), out.as_str())));
        if old.is_some_and(|(_, crlf)| crlf) {
            out = out.replace('\n', "\r\n"); // 尊重檔案原有行尾
        }
        if doc == Doc::Slides {
            std::fs::create_dir_all(&self.meta_dir).map_err(|e| say(format!("無法建立資料夾：{e}"), format!("Couldn’t create the folder: {e}")))?;
            self.write_note_meta();
        }
        let sha = sha_of(&out);
        atomic_write(&path, out.as_bytes())?;
        *known.of(doc) = Some(sha.clone());
        Ok(SaveResult::Saved { sha })
    }

    /// 重新讀取磁碟，僅在與已知版本不同時回傳。
    pub fn poll(&self, doc: Doc) -> Option<External> {
        let mut known = self.lock();
        let raw = read_opt(&self.path(doc));
        if let Ok(t) = &raw {
            if t.as_deref().map(sha_of) == *known.of(doc) {
                return None;
            }
        }
        match (doc, raw.and_then(|t| content(doc, t.as_deref()))) {
            (_, Ok(c)) => {
                *known.of(doc) = c.sha.clone();
                Some(match doc {
                    Doc::Main => External::Main(c),
                    Doc::Slides => External::Slides(c),
                })
            }
            (Doc::Main, Err(error)) => Some(External::MainUnreadable { error }),
            (Doc::Slides, Err(error)) => Some(External::SlidesInvalid { error }),
        }
    }

    pub fn read_slides(&self) -> Result<Content> {
        let _guard = self.lock();
        content(Doc::Slides, read_opt(&self.path(Doc::Slides))?.as_deref())
    }

    /// 內容與上一筆快照相同時不寫入，回傳 false。
    pub fn snapshot(&self, label: &str, trigger: &str) -> Result<bool> {
        let _guard = self.lock();
        let _gate = gate();
        let past = history::replay_at(&self.meta_dir)?;
        let now = history::current_at(&self.main_path, &self.slides_path())?;
        self.append_if_changed(&past, &now, label, trigger)
    }

    /// 檔案已經被別的程式改掉，把改動前的內容留成一版；已經有同樣的一版就用那一版。回傳版本的 id。
    pub fn keep(&self, main: Option<String>, slides: Option<String>, label: &str) -> Result<String> {
        let _guard = self.lock();
        let _gate = gate();
        let slides = match slides {
            Some(t) => Some(history::canonical_json(&serde_json::from_str(&t).map_err(|e| e.to_string())?)),
            None => None,
        };
        let state = State { main, slides };
        let past = history::replay_at(&self.meta_dir)?;
        if let Some(r) = past.iter().rev().find(|r| r.state.as_ref() == Some(&state)) {
            return Ok(r.record.id.clone());
        }
        self.write_note_meta();
        Ok(history::append_at(&self.meta_dir, &past, &state, label, "before_outside")?.id)
    }

    fn append_if_changed(
        &self,
        past: &[history::Replayed],
        now: &State,
        label: &str,
        trigger: &str,
    ) -> Result<bool> {
        let same = match past.last() {
            Some(r) => r.state.as_ref() == Some(now),
            None => *now == State::default(),
        };
        if !same {
            self.write_note_meta();
            history::append_at(&self.meta_dir, past, now, label, trigger)?;
        }
        Ok(!same)
    }

    /// 由新到舊
    pub fn history(&self) -> Result<Vec<HistoryItem>> {
        let _guard = self.lock();
        let mut prev = (String::new(), String::new());
        let mut items = Vec::new();
        for r in history::replay_at(&self.meta_dir)? {
            let a = &r.record.artifacts;
            let now = (a.main_md.sha256.clone(), a.slides_json.sha256.clone());
            items.push(HistoryItem {
                main_changed: now.0 != prev.0,
                slides_changed: now.1 != prev.1,
                restorable: r.state.is_some(),
                id: r.record.id,
                timestamp: r.record.timestamp,
                label: r.record.label,
                trigger: r.record.trigger,
            });
            prev = now;
        }
        items.reverse();
        Ok(items)
    }

    fn state_of(past: &[history::Replayed], id: &str) -> Result<State> {
        let r = past.iter().find(|r| r.record.id == id).ok_or(say("找不到這個版本", "Can’t find this version"))?;
        r.state.clone().ok_or_else(|| say("這個版本的哈希校驗未通過，已中止", "This version is damaged, so nothing was changed").into())
    }

    pub fn history_compare(&self, id: &str) -> Result<VersionCompare> {
        let _guard = self.lock();
        let then = Self::state_of(&history::replay_at(&self.meta_dir)?, id)?;
        let now = history::current_at(&self.main_path, &self.slides_path())?;
        Ok(VersionCompare {
            main_changed: now.main != then.main,
            main_then: then.main.unwrap_or_default(),
            slides_changed: now.slides != then.slides,
            slides_now: now.slides,
            slides_then: then.slides,
        })
    }

    /// 兩份檔案一起換；第二份失敗時把第一份復原
    fn write_both(&self, target: &State, main_only: bool) -> Result<()> {
        if !main_only && target.slides.is_some() {
            std::fs::create_dir_all(&self.meta_dir).map_err(|e| say(format!("無法建立資料夾：{e}"), format!("Couldn’t create the folder: {e}")))?;
            self.write_note_meta();
        }
        let old_main = read_opt(&self.path(Doc::Main))?;
        let main = stage(&self.path(Doc::Main), &target.main)?;
        let slides = if main_only { None } else { Some(stage(&self.path(Doc::Slides), &target.slides)?) };
        commit(&self.path(Doc::Main), main)?;
        if let Some(s) = slides {
            if let Err(e) = commit(&self.path(Doc::Slides), s) {
                let undo = match &old_main {
                    Some(t) => atomic_write(&self.path(Doc::Main), t.as_bytes()),
                    None => remove_opt(&self.path(Doc::Main)),
                };
                return Err(match undo {
                    Ok(()) => say(format!("寫入失敗，main.md 已復原：{e}"), format!("Couldn’t save. main.md was put back as it was: {e}")),
                    Err(u) => say(format!("寫入失敗：{e}；main.md 也未能復原：{u}"), format!("Couldn’t save: {e}. main.md couldn’t be put back either: {u}")),
                });
            }
        }
        Ok(())
    }

    pub fn plan_import(&self, draft: &Draft, targets: &[Target], main: &str) -> Result<Plan> {
        let _guard = self.lock();
        let now = history::current_at(&self.main_path, &self.slides_path())?;
        Ok(merge(draft, main, now.slides.as_deref(), targets)?.plan)
    }

    /// 匯入前後各留一筆快照，因此隨時可以整批反悔。原始檔案不動。
    /// base 是用戶對照時看到的正文，main 是確認後的結果。
    pub fn apply_import(&self, draft: &Draft, targets: &[Target], base: &str, main: &str) -> Result<Plan> {
        let _guard = self.lock();
        let _gate = gate();
        let now = history::current_at(&self.main_path, &self.slides_path())?;
        if now.main.as_deref().unwrap_or("") != base {
            return Err(say("正文剛剛被改動，請關閉後重新匯入", "The text was just changed. Close this and import again.").into());
        }
        let m = merge(draft, main, now.slides.as_deref(), targets)?;
        if main == base && m.slides.is_none() {
            return Ok(m.plan);
        }
        let past = history::replay_at(&self.meta_dir)?;
        // 空專案也留一筆，否則沒有可以反悔的起點
        if past.last().is_none_or(|r| r.state.as_ref() != Some(&now)) {
            self.write_note_meta();
            history::append_at(&self.meta_dir, &past, &now, "", "before_import")?;
        }
        for path in &m.images {
            if assets::import(&self.assets_dir, &draft.media.files[path])? != *path {
                return Err(say("_assets 在匯入期間被改動，請重新匯入", "_assets was changed during the import. Please import again.").into());
            }
        }
        let first = blank(&now);
        let target = State { main: if main == base { now.main } else { Some(main.into()) }, slides: m.slides.or(now.slides.clone()) };
        self.write_both(&target, target.slides == now.slides)?;
        let past = history::replay_at(&self.meta_dir)?;
        history::append_at(&self.meta_dir, &past, &target, "", "import_merge")?;
        if first {
            // 剛匯入的樣子就是第一版
            self.number(&history::replay_at(&self.meta_dir)?, &target, std::time::SystemTime::now(), true)?;
        }
        Ok(m.plan)
    }

    pub fn rollback(&self, id: &str, main_only: bool) -> Result<()> {
        let _guard = self.lock();
        let _gate = gate();
        let past = history::replay_at(&self.meta_dir)?;
        let mut target = Self::state_of(&past, id)?;
        let now = history::current_at(&self.main_path, &self.slides_path())?;
        if main_only {
            target.slides = now.slides.clone();
        }
        // 尚未存成快照的內容先入歷史，回滾本身因此永遠可以反悔
        self.append_if_changed(&past, &now, "", "before_rollback")?;

        self.write_both(&target, main_only)?;
        let past = history::replay_at(&self.meta_dir)?;
        self.write_note_meta();
        history::append_at(&self.meta_dir, &past, &target, "", &format!("rollback_to:{id}"))?;
        Ok(())
    }
}

fn stage(path: &Path, text: &Option<String>) -> Result<Option<Staged>> {
    text.as_ref().map(|t| Staged::new(path, t.as_bytes())).transpose()
}

fn commit(path: &Path, staged: Option<Staged>) -> Result<()> {
    match staged {
        Some(s) => s.commit(),
        None => remove_opt(path),
    }
}
