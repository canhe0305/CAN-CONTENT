//! 手感測試用：讓瀏覽器裡的介面接上真的檔案邏輯。一行一個命令，讀 stdin、寫 stdout。
use can_content_core::{align::align, blocks, drift::{resolve, Card}, project::{Doc, Project}};
use serde_json::{json, Value};
use std::{io::BufRead, path::Path};
fn run(p: &Project, v: &Value) -> Result<Value, String> {
    let a = &v["args"];
    let s = |k: &str| a[k].as_str().unwrap_or("").to_string();
    let j = |x: Result<Value, serde_json::Error>| x.map_err(|e| e.to_string());
    match v["cmd"].as_str().unwrap() {
        "open_project" => j(serde_json::to_value(p.load()?)),
        "save" => j(serde_json::to_value(p.save(if s("doc") == "main" { Doc::Main } else { Doc::Slides }, &s("text"), a["base"].as_str())?)),
        "analyze" => {
            let t = s("text");
            let an = blocks::analyze(&t);
            let cards: Vec<Card> = serde_json::from_value(a["cards"].clone()).map_err(|e| e.to_string())?;
            let links = resolve(&an.blocks, &cards);
            let mut o = serde_json::to_value(an).unwrap();
            o["links"] = serde_json::to_value(links).unwrap();
            Ok(o)
        }
        "compare" => j(serde_json::to_value(align(&s("left"), &s("right")))),
        "history" => j(serde_json::to_value(p.history()?)),
        "history_compare" => j(serde_json::to_value(p.history_compare(&s("id"))?)),
        "snapshot" => Ok(json!(p.snapshot("", "auto")?)),
        "keep_version" => Ok(json!(p.keep_version()?)),
        "version_at" => { let (id, text) = p.version_at(Path::new(&s("path")))?; Ok(json!({ "id": id, "text": text })) }
        "tree" | "list_dir" => j(serde_json::to_value(can_content_core::shelf::list_dir(&if a["path"].is_string() { s("path").into() } else { p.root().parent().unwrap().to_path_buf() })?)),
        "keep" => Ok(json!(p.keep(a["main"].as_str().map(String::from), a["slides"].as_str().map(String::from), "")?)),
        "rollback" => { p.rollback(&s("id"), a["mainOnly"] == true)?; j(serde_json::to_value(p.load()?)) }
        c => Err(format!("no {c}")),
    }
}
fn main() {
    let p = Project::open(Path::new(&std::env::args().nth(1).unwrap())).unwrap();
    for l in std::io::stdin().lock().lines() {
        let v: Value = serde_json::from_str(&l.unwrap()).unwrap();
        let r = match run(&p, &v) { Ok(x) => json!({"id": v["id"], "ok": x}), Err(e) => json!({"id": v["id"], "err": e}) };
        println!("{r}");
    }
}
