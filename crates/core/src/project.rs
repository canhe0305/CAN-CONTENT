use crate::fsio::{atomic_write, read_opt, remove_opt, sha256, Staged};
use crate::history::{self, DiffLine, State};
use crate::Result;
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// 介面目前已知的磁碟版本。監聽回調只在磁碟哈希與此不同時才通知，
/// 因此自己的寫入天然不會回環，也不需要計時過期的登記表。
#[derive(Default)]
struct Known {
    main: Option<String>,
    slides: Option<String>,
}

pub struct Project {
    root: PathBuf,
    /// 同時充當磁碟鎖：寫入與監聽讀取互斥，監聽不會讀到「已登記、未落盤」的中間態。
    known: Mutex<Known>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub root: String,
    pub name: String,
    pub main: Option<String>,
    pub main_sha: Option<String>,
    pub slides: Option<Value>,
    pub slides_error: Option<String>,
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
    Main { text: Option<String>, sha: Option<String> },
    MainUnreadable { error: String },
    Slides { value: Option<Value> },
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
pub struct HistoryDiff {
    pub main: Vec<DiffLine>,
    pub slides: Vec<DiffLine>,
}

fn lf(text: &str) -> String {
    text.replace("\r\n", "\n")
}

impl Project {
    pub fn open(root: &Path) -> Result<Self> {
        // 正規化路徑，否則 macOS 的 /var 與 /private/var 會讓監聽事件對不上
        let root = std::fs::canonicalize(root).map_err(|e| format!("無法開啟資料夾：{e}"))?;
        if !root.is_dir() {
            return Err("請選擇資料夾".into());
        }
        Ok(Project { root, known: Mutex::default() })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }
    fn main_path(&self) -> PathBuf {
        self.root.join("main.md")
    }
    fn slides_path(&self) -> PathBuf {
        self.root.join("slides.json")
    }
    fn lock(&self) -> MutexGuard<'_, Known> {
        self.known.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn load(&self) -> Result<Snapshot> {
        let mut known = self.lock();
        let main = read_opt(&self.main_path())?;
        let raw = read_opt(&self.slides_path())?;
        known.main = main.as_ref().map(|t| sha256(t.as_bytes()));
        let (mut slides, mut slides_error) = (None, None);
        if let Some(t) = &raw {
            match serde_json::from_str(t) {
                Ok(v) => slides = Some(v),
                Err(e) => slides_error = Some(e.to_string()),
            }
        }
        known.slides = raw.map(|t| sha256(t.as_bytes()));
        Ok(Snapshot {
            root: self.root.to_string_lossy().into(),
            name: self.root.file_name().unwrap_or_default().to_string_lossy().into(),
            main: main.as_deref().map(lf),
            main_sha: known.main.clone(),
            slides,
            slides_error,
        })
    }

    /// base 是編輯器內容所依據的磁碟哈希；磁碟已變則拒絕覆寫。
    pub fn save_main(&self, text: &str, base: Option<&str>) -> Result<SaveResult> {
        let mut known = self.lock();
        let disk = read_opt(&self.main_path())?;
        let mut out = lf(text);
        if let Some(d) = &disk {
            let sha = sha256(d.as_bytes());
            if lf(d) == out {
                known.main = Some(sha.clone());
                return Ok(SaveResult::Saved { sha });
            }
            if base != Some(sha.as_str()) {
                known.main = Some(sha.clone());
                return Ok(SaveResult::Conflict { text: lf(d), sha });
            }
            if d.contains("\r\n") {
                out = out.replace('\n', "\r\n"); // 尊重檔案原有行尾
            }
        }
        let sha = sha256(out.as_bytes());
        atomic_write(&self.main_path(), out.as_bytes())?;
        known.main = Some(sha.clone());
        Ok(SaveResult::Saved { sha })
    }

    /// 重新讀取 main.md，僅在與已知版本不同時回傳。
    pub fn poll_main(&self) -> Option<External> {
        let mut known = self.lock();
        match read_opt(&self.main_path()) {
            Err(error) => Some(External::MainUnreadable { error }),
            Ok(text) => {
                let sha = text.as_ref().map(|t| sha256(t.as_bytes()));
                if sha == known.main {
                    return None;
                }
                known.main = sha.clone();
                Some(External::Main { text: text.as_deref().map(lf), sha })
            }
        }
    }

    pub fn poll_slides(&self) -> Option<External> {
        let mut known = self.lock();
        let text = match read_opt(&self.slides_path()) {
            Ok(t) => t,
            Err(error) => return Some(External::SlidesInvalid { error }),
        };
        let sha = text.as_ref().map(|t| sha256(t.as_bytes()));
        if sha == known.slides {
            return None;
        }
        match text.map(|t| serde_json::from_str(&t)).transpose() {
            Ok(value) => {
                known.slides = sha;
                Some(External::Slides { value })
            }
            Err(e) => Some(External::SlidesInvalid { error: e.to_string() }),
        }
    }

    pub fn read_slides(&self) -> Result<Option<Value>> {
        let _guard = self.lock();
        let text = read_opt(&self.slides_path())?;
        text.map(|t| serde_json::from_str(&t)).transpose().map_err(|e| e.to_string())
    }

    /// 內容與上一筆快照相同時不寫入，回傳 false。
    pub fn snapshot(&self, label: &str, trigger: &str) -> Result<bool> {
        let _guard = self.lock();
        let past = history::replay(&self.root)?;
        let now = history::current(&self.root)?;
        self.append_if_changed(&past, &now, label, trigger)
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
            history::append(&self.root, past, now, label, trigger)?;
        }
        Ok(!same)
    }

    /// 由新到舊
    pub fn history(&self) -> Result<Vec<HistoryItem>> {
        let _guard = self.lock();
        let mut prev = (String::new(), String::new());
        let mut items = Vec::new();
        for r in history::replay(&self.root)? {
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
        let r = past.iter().find(|r| r.record.id == id).ok_or("找不到這個版本")?;
        r.state.clone().ok_or_else(|| "這個版本的哈希校驗未通過，已中止".into())
    }

    /// 從目前磁碟內容變成該版本會發生的改動
    pub fn history_diff(&self, id: &str) -> Result<HistoryDiff> {
        let _guard = self.lock();
        let target = Self::state_of(&history::replay(&self.root)?, id)?;
        let now = history::current(&self.root)?;
        let d = |a: &Option<String>, b: &Option<String>| {
            history::diff_lines(a.as_deref().unwrap_or(""), b.as_deref().unwrap_or(""))
        };
        Ok(HistoryDiff { main: d(&now.main, &target.main), slides: d(&now.slides, &target.slides) })
    }

    pub fn rollback(&self, id: &str, main_only: bool) -> Result<()> {
        let _guard = self.lock();
        let past = history::replay(&self.root)?;
        let mut target = Self::state_of(&past, id)?;
        let now = history::current(&self.root)?;
        if main_only {
            target.slides = now.slides.clone();
        }
        // 尚未存成快照的內容先入歷史，回滾本身因此永遠可以反悔
        self.append_if_changed(&past, &now, "", "before_rollback")?;

        let old_main = read_opt(&self.main_path())?;
        let main = stage(&self.main_path(), &target.main)?;
        let slides = if main_only { None } else { Some(stage(&self.slides_path(), &target.slides)?) };
        commit(&self.main_path(), main)?;
        if let Some(s) = slides {
            if let Err(e) = commit(&self.slides_path(), s) {
                let undo = match &old_main {
                    Some(t) => atomic_write(&self.main_path(), t.as_bytes()),
                    None => remove_opt(&self.main_path()),
                };
                return Err(match undo {
                    Ok(()) => format!("回滾失敗，main.md 已復原：{e}"),
                    Err(u) => format!("回滾失敗：{e}；main.md 也未能復原：{u}"),
                });
            }
        }
        let past = history::replay(&self.root)?;
        history::append(&self.root, &past, &target, "", &format!("rollback_to:{id}"))?;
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
