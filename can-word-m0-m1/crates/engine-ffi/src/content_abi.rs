use crate::{into_c_string, managed, read_c_str};
use can_content::{command, utf16_to_utf8, Error, Patch, Result, RevisionId, Store};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{ffi::OsString, os::raw::c_char, path::Path, ptr, slice, sync::Mutex};

const REQUEST_LIMIT: usize = 96 * 1024 * 1024;

pub struct CanContentWorkspace(Mutex<Store>);

/// # Safety
/// bytes points to length readable UTF-8 bytes for this call. Free the
/// returned JSON with can_engine_free_string. No workspace is accessed.
#[no_mangle]
pub unsafe extern "C" fn can_content_slide_plan(bytes: *const u8, length: usize) -> *mut c_char {
    if bytes.is_null() || length > can_format::MAX_MARKDOWN {
        return ptr::null_mut();
    }
    let Ok(text) = std::str::from_utf8(slice::from_raw_parts(bytes, length)) else {
        return ptr::null_mut();
    };
    into_c_string(json!(can_conversion::plan(text)))
}

/// Runs (JSON, as in a slide plan) back to Markdown, as a JSON string; null when unreadable.
///
/// # Safety
/// bytes points to length readable UTF-8 bytes for this call. Free the result with
/// can_engine_free_string.
#[no_mangle]
pub unsafe extern "C" fn can_content_markup(bytes: *const u8, length: usize) -> *mut c_char {
    if bytes.is_null() || length > can_format::MAX_MARKDOWN {
        return ptr::null_mut();
    }
    let Ok(text) = std::str::from_utf8(slice::from_raw_parts(bytes, length)) else {
        return ptr::null_mut();
    };
    match serde_json::from_str::<Vec<can_conversion::Span>>(text) {
        Ok(runs) => into_c_string(json!(can_conversion::markup(&runs))),
        Err(_) => ptr::null_mut(),
    }
}

/// # Safety
/// Path is a valid UTF-8 C string. error_out, if non-null, is a writable C string pointer.
/// The caller frees a reported error using can_engine_free_string.
#[no_mangle]
pub unsafe extern "C" fn can_content_workspace_open(
    path: *const c_char,
    error_out: *mut *mut c_char,
) -> *mut CanContentWorkspace {
    if !error_out.is_null() {
        *error_out = ptr::null_mut();
    }
    let result = read_c_str(path)
        .map_err(|e| Error::Input(e.into()))
        .and_then(|value| Store::open(Path::new(value)));
    match result {
        Ok(store) => Box::into_raw(Box::new(CanContentWorkspace(Mutex::new(store)))),
        Err(error) => {
            if !error_out.is_null() {
                *error_out = envelope("open", Err(error));
            }
            ptr::null_mut()
        }
    }
}

/// # Safety
/// Handle is null or an owned pointer from can_content_workspace_open. No requests may
/// be running or start after this call. Each allocated handle must be closed once.
#[no_mangle]
pub unsafe extern "C" fn can_content_workspace_close(handle: *mut CanContentWorkspace) {
    if !handle.is_null() {
        drop(Box::from_raw(handle));
    }
}

/// # Safety
/// The handle is a live pointer from can_content_workspace_open. bytes point to length
/// readable bytes until the call completes. Free the response with can_engine_free_string.
#[no_mangle]
pub unsafe extern "C" fn can_content_workspace_request(
    handle: *const CanContentWorkspace,
    bytes: *const u8,
    length: usize,
) -> *mut c_char {
    let result = (|| {
        let handle = handle
            .as_ref()
            .ok_or_else(|| Error::Input("missing workspace handle".into()))?;
        let request = read_request::<Request>(bytes, length)?;
        let mut store = handle
            .0
            .lock()
            .map_err(|_| Error::Corrupt("workspace handle failed".into()))?;
        run(&mut store, request)
    })();
    envelope("workspace", result)
}

/// Path operations used to initialize a database, validate a pack or restore into a new folder.
///
/// # Safety
/// bytes point to length readable bytes until the call completes. Free the response with
/// can_engine_free_string.
#[no_mangle]
pub unsafe extern "C" fn can_content_path_request(bytes: *const u8, length: usize) -> *mut c_char {
    let result = (|| {
        let PathRequest {
            operation,
            path,
            arguments,
        } = read_request(bytes, length)?;
        if !matches!(operation.as_str(), "init" | "verify" | "restore") {
            return Err(Error::Input("unsupported content path operation".into()));
        }
        command::run(
            &operation,
            std::iter::once(path).chain(arguments).map(OsString::from),
        )
    })();
    envelope("path", result)
}

fn envelope(operation: &str, result: Result<Value>) -> *mut c_char {
    into_c_string(command::reply(operation, result).1)
}

unsafe fn read_request<T: serde::de::DeserializeOwned>(
    bytes: *const u8,
    length: usize,
) -> Result<T> {
    if bytes.is_null() || length == 0 || length > REQUEST_LIMIT {
        return Err(Error::Input("invalid request buffer size".into()));
    }
    serde_json::from_slice(slice::from_raw_parts(bytes, length))
        .map_err(|error| Error::Input(format!("invalid content request: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PathRequest {
    operation: String,
    path: String,
    #[serde(default)]
    arguments: Vec<String>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    Command {
        operation: String,
        #[serde(default)]
        arguments: Vec<String>,
    },
    Selection {
        revision: RevisionId,
        start: usize,
        end: usize,
    },
    SheetLayout {
        branch: String,
        expected: RevisionId,
    },
    SaveSheet {
        branch: String,
        expected: RevisionId,
        base: u32,
        items: Vec<can_content::sheet::Position>,
        patch: Option<Patch>,
        image_root: Option<String>,
        #[serde(default)]
        images: Vec<String>,
    },
    EditUtf16 {
        branch: String,
        expected: RevisionId,
        start: usize,
        end: usize,
        text: String,
    },
    Migrate {
        branch: String,
        source: String,
    },
    Checkout {
        revision: RevisionId,
        destination: String,
    },
    Rollback {
        revision: RevisionId,
        destination: String,
    },
    CommitProjection {
        branch: String,
        expected: RevisionId,
        markdown: String,
        assets_root: String,
    },
    ExportPptx {
        revision: RevisionId,
        destination: String,
        #[serde(default)]
        rebuild: bool,
    },
    ExportDocx {
        revision: RevisionId,
        destination: String,
    },
}

fn run(store: &mut Store, request: Request) -> Result<Value> {
    Ok(match request {
        Request::Command {
            operation,
            arguments,
        } => command::run_in(store, &operation, arguments.into_iter().map(OsString::from))?,
        Request::Selection {
            revision,
            start,
            end,
        } => {
            let current = store.read(revision)?;
            let bytes = utf16_to_utf8(current.text(), start..end)?;
            json!({"start":bytes.start,"end":bytes.end})
        }
        Request::SheetLayout { branch, expected } => json!(store.sheet_layout(&branch, expected)?),
        Request::SaveSheet {
            branch,
            expected,
            base,
            items,
            mut patch,
            image_root,
            images,
        } => {
            if let Some(change) = patch.as_mut() {
                let current = store.read(expected)?;
                let bytes = utf16_to_utf8(current.text(), change.start..change.end)?;
                change.start = bytes.start;
                change.end = bytes.end;
            }
            let assets = if images.is_empty() {
                None
            } else {
                let root = image_root
                    .as_deref()
                    .ok_or_else(|| Error::Input("missing image staging root".into()))?;
                Some(managed::dropped_assets(
                    store,
                    expected,
                    Path::new(root),
                    &images,
                )?)
            };
            let (revision, version) = store.save_sheet_assets(
                &branch,
                expected,
                base,
                patch.as_ref(),
                items,
                assets.as_deref(),
            )?;
            json!({"revision":revision, "version":version})
        }
        Request::EditUtf16 {
            branch,
            expected,
            start,
            end,
            text,
        } => {
            // Compare the head again inside the SQLite transaction. The base snapshot is immutable.
            let current = store.read(expected)?;
            let bytes = utf16_to_utf8(current.text(), start..end)?;
            let patch = Patch {
                start: bytes.start,
                end: bytes.end,
                text,
            };
            json!({"revision":store.edit(&branch, expected, &patch)?})
        }
        Request::Migrate { branch, source } => {
            json!({"revision":managed::import(store, &branch, Path::new(&source))?})
        }
        Request::Checkout {
            revision,
            destination,
        } => json!(managed::checkout(store, revision, Path::new(&destination))?),
        Request::Rollback {
            revision,
            destination,
        } => json!({"files":store.rollback(revision, Path::new(&destination))?}),
        Request::CommitProjection {
            branch,
            expected,
            markdown,
            assets_root,
        } => {
            json!({"revision":managed::save_projection(store, &branch, expected, &markdown, Path::new(&assets_root))?})
        }
        Request::ExportPptx {
            revision,
            destination,
            rebuild,
        } => managed::export_pptx(store, revision, Path::new(&destination), rebuild)?,
        Request::ExportDocx {
            revision,
            destination,
        } => managed::export_docx(store, revision, Path::new(&destination))?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        ffi::{CStr, CString},
        fs,
    };

    unsafe fn response(pointer: *mut c_char) -> Value {
        assert!(!pointer.is_null());
        let data = serde_json::from_slice(CStr::from_ptr(pointer).to_bytes()).unwrap();
        crate::can_engine_free_string(pointer);
        data
    }

    #[test]
    fn c_abi_checks_unicode_coordinates_and_preserves_conflicting_drafts() {
        let sandbox = tempfile::tempdir().unwrap();
        let path = sandbox.path().join("workspace");
        let markdown = sandbox.path().join("draft.md");
        fs::write(&markdown, "甲👩🏽‍💻e\u{301}\r\n").unwrap();
        let init = serde_json::to_vec(&json!({"operation":"init","path":path})).unwrap();
        assert_eq!(
            unsafe { response(can_content_path_request(init.as_ptr(), init.len())) }["status"],
            "ok"
        );
        let path = CString::new(path.to_str().unwrap()).unwrap();
        let mut error = ptr::null_mut();
        let handle = unsafe { can_content_workspace_open(path.as_ptr(), &mut error) };
        assert!(!handle.is_null() && error.is_null());
        let call = |request: Value| {
            let data = serde_json::to_vec(&request).unwrap();
            unsafe {
                response(can_content_workspace_request(
                    handle,
                    data.as_ptr(),
                    data.len(),
                ))
            }
        };
        let imported = call(json!({"action":"migrate","branch":"main","source":markdown}));
        let before = imported["data"]["revision"]["id"].as_str().unwrap();
        let selection = call(json!({"action":"selection","revision":before,"start":1,"end":8}));
        assert_eq!(selection["data"], json!({"start":3,"end":18}));
        let split = call(
            json!({"action":"edit_utf16","branch":"main","expected":before,"start":2,"end":8,"text":"bad"}),
        );
        assert_eq!(split["error"]["code"], "invalid_input");
        let edit = call(
            json!({"action":"edit_utf16","branch":"main","expected":before,"start":1,"end":8,"text":"🌲"}),
        );
        let next = edit["data"]["revision"]["id"].as_str().unwrap();
        let stale = call(
            json!({"action":"edit_utf16","branch":"main","expected":before,"start":0,"end":1,"text":"stale"}),
        );
        assert_eq!(stale["error"]["code"], "revision_conflict");
        assert_eq!(stale["error"]["actual"], next);
        let after = call(json!({"action":"command","operation":"read"}));
        assert_eq!(after["data"]["text"], "甲🌲e\u{301}\r\n");
        assert_eq!(fs::read_to_string(markdown).unwrap(), "甲👩🏽‍💻e\u{301}\r\n");
        unsafe { can_content_workspace_close(handle) }
    }

    #[test]
    fn mapped_cell_updates_the_native_workspace_through_the_c_abi() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("db");
        let mut store = Store::init(&path).unwrap();
        let v = store.import("main", "前🌳後").unwrap();
        store.follow("tree", "main", v.id, 3..7).unwrap();
        let path = CString::new(path.to_str().unwrap()).unwrap();
        let handle = unsafe { can_content_workspace_open(path.as_ptr(), ptr::null_mut()) };
        assert!(!handle.is_null());
        let command = |operation: &str, args: Value| {
            let bytes = serde_json::to_vec(
                &json!({"action":"command","operation":operation,"arguments":args}),
            )
            .unwrap();
            unsafe {
                response(can_content_workspace_request(
                    handle,
                    bytes.as_ptr(),
                    bytes.len(),
                ))
            }
        };
        let bind = command(
            "bind-object",
            json!([
                "tree",
                "--kind",
                "cell",
                "--write-source",
                "--expected",
                v.id
            ]),
        );
        let id = &bind["data"]["object"]["id"];
        let bad = command(
            "edit-object",
            json!([
                id,
                "--expected",
                v.id,
                "--text",
                "x",
                "--start-utf16",
                "1",
                "--end-utf16",
                "2"
            ]),
        );
        assert_eq!(bad["error"]["code"], "invalid_input");
        let edit = command(
            "edit-object",
            json!([
                id,
                "--expected",
                v.id,
                "--text",
                "林",
                "--start-utf16",
                "0",
                "--end-utf16",
                "2"
            ]),
        );
        assert_eq!(edit["status"], "ok");
        assert_eq!(
            command("project", json!([id]))["data"]["source"]["text"],
            "林"
        );
        unsafe { can_content_workspace_close(handle) };
        assert_eq!(
            store.read(store.head("main").unwrap()).unwrap().text(),
            "前林後"
        );
    }
}
