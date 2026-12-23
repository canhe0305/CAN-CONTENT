//! 原檔這個套件：安全地打開，只換主文件這一個部件，其餘部件連壓縮後的位元組都照搬。
use crate::why::Why;
use can_content_core::language::say;
use can_content_core::Result;
use roxmltree::{Document, Node};
use std::io::{Cursor, Read, Write};
use zip::{ZipArchive, ZipWriter};

/// 與匯入時相同的單一部件上限
const PART: u64 = 256 << 20;
const TOTAL: u64 = 1 << 30;
const PARTS: usize = 4096;

type Zip<'a> = ZipArchive<Cursor<&'a [u8]>>;

pub(crate) struct Package<'a> {
    raw: &'a [u8],
    main: String,
    pub(crate) xml: String,
    pub(crate) lock: Option<Why>,
}

fn broken() -> String {
    say("檔案損壞，無法解開", "This file is damaged and can’t be opened").into()
}

fn open(raw: &[u8]) -> Result<Zip<'_>> {
    ZipArchive::new(Cursor::new(raw)).map_err(|_| broken())
}

fn text(zip: &mut Zip, name: &str) -> Option<String> {
    let mut out = vec![];
    let n = zip.by_name(name).ok()?.take(PART + 1).read_to_end(&mut out).ok()?;
    (n as u64 <= PART).then(|| String::from_utf8(out).ok())?
}

/// 關係表裡第一個這種類型的內部目標
fn target(zip: &mut Zip, dir: &str, rels: &str, kind: &str) -> Option<String> {
    let xml = text(zip, rels)?;
    let doc = Document::parse(&xml).ok()?;
    let hit = doc.descendants().find(|n| {
        n.attribute("Type").is_some_and(|t| t.rsplit('/').next() == Some(kind)) && n.attribute("TargetMode") != Some("External")
    })?;
    let to = hit.attribute("Target")?;
    let mut path: Vec<&str> = if to.starts_with('/') { vec![] } else { dir.split('/').collect() };
    for p in to.split('/') {
        match p {
            "" | "." => {}
            ".." => drop(path.pop()),
            p => path.push(p),
        }
    }
    path.retain(|p| !p.is_empty());
    Some(path.join("/"))
}

fn val<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attributes().find(|a| a.name() == name).map(|a| a.value())
}

fn off(v: Option<&str>) -> bool {
    matches!(v, Some("0" | "false" | "off" | "none"))
}

fn locked(settings: &str) -> Option<Why> {
    // 設定讀不懂就當作有限制，不冒險
    let Ok(doc) = Document::parse(settings) else { return Some(Why::Protected) };
    doc.descendants().find_map(|n| match n.tag_name().name() {
        "writeProtection" => Some(Why::Protected),
        "documentProtection" if !off(val(n, "enforcement")) => Some(Why::Protected),
        "trackRevisions" if !off(val(n, "val")) => Some(Why::Tracked),
        _ => None,
    })
}

impl<'a> Package<'a> {
    pub(crate) fn open(raw: &'a [u8]) -> Result<Self> {
        if raw.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
            return Err(say("檔案有密碼保護，或是舊版 Office 格式，請先另存為新格式", "This file is password-protected or in an old Office format. Save it in the current format first.").into());
        }
        let mut zip = open(raw)?;
        let big = || say("這個檔案解開後太大，不處理", "This file is too large once unpacked").to_string();
        if zip.len() > PARTS {
            return Err(big());
        }
        let (mut total, mut lock) = (0u64, None);
        for i in 0..zip.len() {
            let f = zip.by_index_raw(i).map_err(|_| broken())?;
            total = total.saturating_add(f.size());
            if f.size() > PART || total > TOTAL {
                return Err(big());
            }
            if f.encrypted() {
                return Err(say("檔案有密碼保護", "This file is password-protected").into());
            }
            let name = String::from_utf8_lossy(f.name_raw()).to_lowercase();
            if name.contains("vbaproject") {
                lock = Some(Why::Macros);
            } else if name.starts_with("_xmlsignatures/") {
                lock = lock.or(Some(Why::Signed));
            }
        }
        if text(&mut zip, "[Content_Types].xml").is_some_and(|t| t.to_lowercase().contains("macroenabled")) {
            lock = Some(Why::Macros);
        }
        let main = target(&mut zip, "", "_rels/.rels", "officeDocument").unwrap_or("word/document.xml".into());
        let xml = text(&mut zip, &main).ok_or(say("找不到 Word 正文", "This Word file has no text"))?;
        let (dir, file) = main.rsplit_once('/').unwrap_or(("", &main));
        let rels = format!("{dir}/_rels/{file}.rels");
        let settings = target(&mut zip, dir, rels.trim_start_matches('/'), "settings").unwrap_or(format!("{dir}/settings.xml"));
        let lock = lock.or_else(|| locked(&text(&mut zip, settings.trim_start_matches('/'))?));
        Ok(Package { raw, main, xml, lock })
    }

    /// 換掉主文件，其餘照搬；順序、時間與註解也不變
    pub(crate) fn with(&self, xml: &str) -> Result<Vec<u8>> {
        let fail = |e: zip::result::ZipError| say(format!("無法寫出 Word 檔：{e}"), format!("Couldn’t write the Word file: {e}"));
        let mut zip = open(self.raw)?;
        let mut out = ZipWriter::new(Cursor::new(Vec::with_capacity(self.raw.len())));
        out.set_raw_comment(zip.comment().into()).map_err(fail)?;
        for i in 0..zip.len() {
            let f = zip.by_index_raw(i).map_err(fail)?;
            if f.name_raw() == self.main.as_bytes() {
                out.start_file(&self.main, f.options()).map_err(fail)?;
                out.write_all(xml.as_bytes()).map_err(|e| fail(e.into()))?;
            } else {
                out.raw_copy_file(f).map_err(fail)?;
            }
        }
        Ok(out.finish().map_err(fail)?.into_inner())
    }

    /// 寫出來的檔案，主文件正是這份 XML，其餘部件和原檔一個位元組都不差
    pub(crate) fn holds(&self, out: &[u8], xml: &str) -> bool {
        let check = || -> Option<bool> {
            let (mut a, mut b) = (open(self.raw).ok()?, open(out).ok()?);
            if a.len() != b.len() || text(&mut b, &self.main)? != xml {
                return None;
            }
            for i in 0..a.len() {
                let (mut x, mut y) = (a.by_index_raw(i).ok()?, b.by_index_raw(i).ok()?);
                if x.name_raw() != y.name_raw() {
                    return None;
                }
                if x.name_raw() == self.main.as_bytes() {
                    continue;
                }
                let (mut p, mut q) = (vec![], vec![]);
                x.read_to_end(&mut p).ok()?;
                y.read_to_end(&mut q).ok()?;
                if p != q || x.crc32() != y.crc32() || x.size() != y.size() || x.compression() != y.compression() {
                    return None;
                }
            }
            Some(true)
        };
        check().is_some()
    }
}
