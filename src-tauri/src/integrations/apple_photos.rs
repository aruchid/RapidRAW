use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, RwLock};

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

use crate::decode::formats::is_supported_image_file;
use crate::library::listing::{ImageFile, album_images};

static ASSETS: LazyLock<RwLock<HashMap<PathBuf, String>>> = LazyLock::new(Default::default);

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
    Delete { paths: Vec<PathBuf> },
    Page { id: String, offset: u32, limit: u32 },
}

#[derive(Deserialize)]
struct Photo {
    id: String,
    name: String,
    date: f64,
}

#[derive(Deserialize)]
struct Page {
    photos: Vec<Photo>,
    next: u32,
    total: u32,
}

fn page(app: &AppHandle, id: &str, offset: u32, limit: u32) -> Result<Value, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("Apple Photos");
    let result: Page =
        serde_json::from_value(query(c"page", id, "", offset, limit.clamp(1, 1024))?)
            .map_err(|e| e.to_string())?;
    let mut local = Vec::new();
    let mut files = Vec::with_capacity(result.photos.len());
    let mut entries = Vec::with_capacity(result.photos.len());
    let mut dates = HashMap::new();
    for photo in result.photos {
        if !is_supported_image_file(&photo.name) {
            continue;
        }
        let path = directory
            .join(blake3::hash(photo.id.as_bytes()).to_hex().as_str())
            .join(photo.name);
        let name = path.to_string_lossy().into_owned();
        if path.is_file() {
            dates.insert(name.clone(), photo.date as u64);
            local.push(name);
        } else {
            files.push(ImageFile::placeholder(name, photo.date as u64));
        }
        entries.push((path, photo.id));
    }
    ASSETS.write().unwrap().extend(entries);
    if !local.is_empty() {
        for mut image in album_images(local) {
            if let Some(date) = dates.get(&image.path) {
                image.modified = *date;
            }
            files.push(image);
        }
    }
    Ok(json!({"images":files, "next":result.next, "total":result.total}))
}

#[tauri::command]
pub async fn apple_photos(request: PhotosRequest, app_handle: AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || match request {
        PhotosRequest::Delete { paths } => delete_photos(&app_handle, paths),
        PhotosRequest::Albums => query(c"albums", "", "", 0, 0),
        PhotosRequest::Page { id, offset, limit } => page(&app_handle, &id, offset, limit),
    })
    .await
    .map_err(|e| e.to_string())?
}

fn delete_photos(app: &AppHandle, paths: Vec<PathBuf>) -> Result<Value, String> {
    let ids = {
        let assets = ASSETS.read().unwrap();
        paths
            .iter()
            .map(|path| assets.get(path).cloned())
            .collect::<Option<Vec<_>>>()
            .ok_or("unavailable")?
    };
    let encoded = serde_json::to_string(&ids).map_err(|e| e.to_string())?;
    query(c"delete", &encoded, "", 0, 0)?;
    let cache = crate::library::thumbnails::resolve_thumbnail_cache_dir(app).ok();
    for (path, id) in paths.iter().zip(&ids) {
        ASSETS.write().unwrap().remove(path);
        if let Some(cache) = &cache {
            let _ = std::fs::remove_file(placeholder_file(cache, id));
        }
    }
    let copies: Vec<_> = paths.iter().filter(|path| path.is_file()).collect();
    if !copies.is_empty()
        && let Err(err) = trash::delete_all(copies)
    {
        log::warn!("Could not trash Apple Photos working copies: {err}");
    }
    Ok(Value::Null)
}

fn placeholder_file(cache_dir: &Path, id: &str) -> PathBuf {
    cache_dir.join(format!("apple_{}_small.jpg", blake3::hash(id.as_bytes())))
}

fn pending_asset(path: &Path) -> Option<String> {
    let id = ASSETS.read().unwrap().get(path).cloned()?;
    (!path.is_file()).then_some(id)
}

pub fn placeholder_thumbnail(path: &Path, cache_dir: &Path) -> Option<Result<String, String>> {
    let id = pending_asset(path)?;
    let file = placeholder_file(cache_dir, &id);
    let target = file.to_string_lossy().into_owned();
    if file.is_file() {
        crate::app::storage::mark_used(&file);
        return Some(Ok(target));
    }
    Some(query(c"thumbnail", &id, &target, 0, 0).map(|size| {
        crate::app::storage::record_thumbnail_write(size.as_u64().unwrap_or_default());
        target
    }))
}

pub fn ensure_local(path: &Path) -> Result<(), String> {
    if let Some(id) = pending_asset(path) {
        query(c"open", &id, &path.to_string_lossy(), 0, 0)?;
    }
    Ok(())
}

pub fn save_copy(path: &Path, album: &str) -> Result<(), String> {
    query(c"save", album, &path.to_string_lossy(), 0, 0).map(|_| ())
}
