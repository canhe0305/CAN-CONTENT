use crate::project::{Doc, External, Project};
use crate::Result;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::Arc;
use std::time::{Duration, Instant};

const DEBOUNCE: Duration = Duration::from_millis(180);
const RETRY: Duration = Duration::from_millis(250);

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Target {
    Main,
    Slides,
    Assets,
}

fn classify(root: &Path, path: &Path) -> Option<(Target, String)> {
    let rel = path.strip_prefix(root).ok()?;
    let name = rel.file_name()?.to_str()?;
    if rel == Path::new("main.md") {
        return Some((Target::Main, name.into()));
    }
    if rel == Path::new("slides.json") {
        return Some((Target::Slides, name.into()));
    }
    let noise = name.starts_with('.')
        || name.ends_with('~')
        || [".tmp", ".swp", ".part"].iter().any(|e| name.ends_with(e));
    (rel.parent() == Some(Path::new("_assets")) && !noise).then(|| (Target::Assets, name.into()))
}

/// 丟棄回傳值即停止監聽。
pub struct Watch(#[allow(dead_code)] RecommendedWatcher);

pub fn watch(project: Arc<Project>, emit: impl Fn(External) + Send + 'static) -> Result<Watch> {
    let (tx, rx) = channel();
    let root = project.root().to_path_buf();
    let filter_root = root.clone();
    let mut watcher = notify::recommended_watcher(move |ev: notify::Result<notify::Event>| {
        let Ok(ev) = ev else { return };
        if matches!(ev.kind, notify::EventKind::Access(_)) {
            return;
        }
        for hit in ev.paths.iter().filter_map(|p| classify(&filter_root, p)) {
            let _ = tx.send(hit);
        }
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(&root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;

    std::thread::spawn(move || {
        let mut due: HashMap<Target, Instant> = HashMap::new();
        let mut assets = BTreeSet::new();
        let mut reported_invalid = false;
        loop {
            let wait = due
                .values()
                .min()
                .map_or(Duration::from_secs(3600), |t| t.saturating_duration_since(Instant::now()));
            match rx.recv_timeout(wait) {
                Ok((target, name)) => {
                    due.insert(target, Instant::now() + DEBOUNCE); // 尾部防抖
                    if target == Target::Assets {
                        assets.insert(name);
                    }
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) => {}
            }
            let now = Instant::now();
            let ready: Vec<_> = due.iter().filter(|(_, t)| **t <= now).map(|(k, _)| *k).collect();
            for target in ready {
                due.remove(&target);
                match target {
                    Target::Main => project.poll(Doc::Main).into_iter().for_each(&emit),
                    Target::Assets => emit(External::Assets {
                        names: std::mem::take(&mut assets).into_iter().collect(),
                    }),
                    Target::Slides => {
                        let ev = project.poll(Doc::Slides);
                        let invalid = matches!(ev, Some(External::SlidesInvalid { .. }));
                        if invalid {
                            due.insert(Target::Slides, now + RETRY);
                        }
                        // 同一段壞掉期間只提示一次；恢復時即使內容沒變也要解除提示
                        if invalid && reported_invalid {
                            continue;
                        }
                        let recovered = reported_invalid && !invalid;
                        reported_invalid = invalid;
                        match ev {
                            Some(ev) => emit(ev),
                            None if recovered => {
                                if let Ok(c) = project.read_slides() {
                                    emit(External::Slides(c))
                                }
                            }
                            None => {}
                        }
                    }
                }
            }
        }
    });
    Ok(Watch(watcher))
}
