//! 介面交過來的一整個檔案。平常直接送內容；連線逾時過一次（例如系統在問能不能讀文件資料夾），
//! Tauri 就會改用另一條路，直到關掉 App 為止，內容會變成一串數字。兩種都要收。

use std::borrow::Cow;
use tauri::ipc::{InvokeBody, Request};

pub fn of<'a>(request: &'a Request) -> Option<Cow<'a, [u8]>> {
    match request.body() {
        InvokeBody::Raw(b) => Some(Cow::Borrowed(b)),
        InvokeBody::Json(v) => v.as_array()?.iter().map(|n| n.as_u64().and_then(|n| u8::try_from(n).ok())).collect::<Option<Vec<u8>>>().map(Cow::Owned),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};

    /// 真的走一次命令：拖進來的檔案，兩條路存下來的都一樣
    #[test]
    fn a_dropped_file_arrives_whole_by_either_road() {
        let app = mock_builder().invoke_handler(tauri::generate_handler![crate::transfer::stash]).build(mock_context(noop_assets())).unwrap();
        let page = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let send = |body: InvokeBody| {
            let mut headers = tauri::http::HeaderMap::new();
            headers.insert("name", "%E7%94%B2.docx".parse().unwrap());
            headers.insert("slot", "987".parse().unwrap());
            let url = if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" };
            let request = tauri::webview::InvokeRequest { cmd: "stash".into(), callback: tauri::ipc::CallbackFn(0), error: tauri::ipc::CallbackFn(1), url: url.parse().unwrap(), body, headers, invoke_key: INVOKE_KEY.into() };
            get_ipc_response(&page, request).map(|r| std::fs::read(r.deserialize::<String>().unwrap()).unwrap())
        };
        let whole: Vec<u8> = (0..=255).collect();
        assert_eq!(send(InvokeBody::Raw(whole.clone())).unwrap(), whole);
        assert_eq!(send(InvokeBody::Json(json!(whole))).unwrap(), whole);
        for wrong in [json!(null), json!({ "a": 1 }), json!([1, 256]), json!([1, "2"])] {
            assert!(send(InvokeBody::Json(wrong)).is_err());
        }
        let _ = std::fs::remove_dir_all(crate::transfer::stash_dir());
    }
}
