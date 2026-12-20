use std::ffi::{CStr, CString, c_char};
use std::path::Path;

use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::decode::formats::is_supported_image_file;

unsafe extern "C" {
    fn rapidraw_photos(
        operation: *const c_char,
        identifier: *const c_char,
        path: *const c_char,
        offset: u32,
        limit: u32,
    ) -> *mut c_char;
}

fn query(action: &CStr, id: &str, path: &str, offset: u32, limit: u32) -> Result<Value, String> {
    let id = CString::new(id).map_err(|e| e.to_string())?;
    let path = CString::new(path).map_err(|e| e.to_string())?;
    let response =
        unsafe { rapidraw_photos(action.as_ptr(), id.as_ptr(), path.as_ptr(), offset, limit) };
    if response.is_null() {
        return Err("unavailable".into());
    }
    let json = unsafe {
        let result = serde_json::from_slice::<Value>(CStr::from_ptr(response).to_bytes());
        libc::free(response.cast());
        result
    };
    let mut json = json.map_err(|e| e.to_string())?;
    if let Some(message) = json["error"].as_str() {
        return Err(message.to_owned());
    }
    Ok(json["value"].take())
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum PhotosRequest {
    Albums,
    Page { id: String, offset: u32, limit: u32 },
    Thumbnail { id: String },
    Open { id: String },
}

#[tauri::command]
pub async fn apple_photos(request: PhotosRequest, app_handle: AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || match request {
        PhotosRequest::Albums => query(c"albums", "", "", 0, 0),
        PhotosRequest::Page { id, offset, limit } => {
            query(c"page", &id, "", offset, limit.min(100))
        }
        PhotosRequest::Thumbnail { id } => query(c"thumbnail", &id, "", 0, 0),
        PhotosRequest::Open { id } => {
            let directory = app_handle
                .path()
                .app_data_dir()
                .map_err(|e| e.to_string())?
                .join("Apple Photos")
                .join(blake3::hash(id.as_bytes()).to_hex().as_str());
            let image = query(c"open", &id, &directory.to_string_lossy(), 0, 0)?;
            if !image.as_str().is_some_and(is_supported_image_file) {
                return Err("unsupported".into());
            }
            Ok(image)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn save_copy(path: &Path, album: &str) -> Result<(), String> {
    query(c"save", album, &path.to_string_lossy(), 0, 0).map(|_| ())
}
