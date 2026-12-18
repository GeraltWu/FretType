use frettype_core::mapping::Mapper;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tauri::Manager;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Row {
    midi: i32,
    key: u16,
    hold: bool,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    version: u8,
    name: String,
    rows: Vec<Row>,
    hotkey: u16,
}
impl Profile {
    fn validate(&self) -> Result<(), String> {
        let mut m = Mapper::default();
        if self.version != 1 {
            return Err("暂不支持此配置版本".into());
        }
        if self.name.trim().is_empty()
            || self.name.chars().count() > 40
            || self.name.chars().any(char::is_control)
        {
            return Err("配置名称应为 1 至 40 个字符".into());
        }
        if !(120..=122).contains(&self.hotkey)
            || self.rows.is_empty()
            || !self.rows.iter().all(|r| m.bind(r.midi, r.key, r.hold))
        {
            return Err("配置为空、音高重复或按键不受支持".into());
        }
        Ok(())
    }
}
#[derive(Serialize, Deserialize)]
pub struct Library {
    version: u8,
    profiles: Vec<Profile>,
    selected: Option<String>,
}
impl Library {
    fn validate(&self) -> Result<(), String> {
        let mut names = std::collections::HashSet::new();
        if self.version != 1 || self.profiles.len() > 100 {
            return Err("配置库版本不兼容或超过 100 项".into());
        }
        for p in &self.profiles {
            p.validate()?;
            if !names.insert(&p.name) {
                return Err("配置名称重复".into());
            }
        }
        if self.selected.as_ref().is_some_and(|n| !names.contains(n)) {
            return Err("找不到所选配置".into());
        }
        Ok(())
    }
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(err)?
        .join("profiles-v1.json"))
}
pub(crate) fn write(path: &Path, data: &impl Serialize) -> Result<(), String> {
    let dir = path.parent().ok_or("文件路径无效")?;
    fs::create_dir_all(dir).map_err(err)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    let bytes = serde_json::to_vec_pretty(data).map_err(err)?;
    tmp.write_all(&bytes).map_err(err)?;
    tmp.as_file().sync_all().map_err(err)?;
    tmp.persist(path).map_err(err)?;
    Ok(())
}
pub(crate) fn read<T: serde::de::DeserializeOwned>(path: &Path, limit: u64) -> Result<T, String> {
    let mut buf = Vec::new();
    fs::File::open(path)
        .map_err(err)?
        .take(limit + 1)
        .read_to_end(&mut buf)
        .map_err(err)?;
    if buf.len() as u64 > limit {
        return Err("配置文件过大".into());
    }
    serde_json::from_slice(buf.strip_prefix(&[239, 187, 191]).unwrap_or(&buf))
        .map_err(|_| "文件不是有效的 FretType JSON 配置".into())
}
#[tauri::command]
pub fn load_library(app: tauri::AppHandle) -> Result<Library, String> {
    let path = file(&app)?;
    if !path.try_exists().map_err(err)? {
        return Ok(Library {
            version: 1,
            profiles: vec![],
            selected: None,
        });
    }
    let lib: Library = read(&path, 2_000_000)?;
    lib.validate()?;
    Ok(lib)
}
#[tauri::command]
pub fn save_library(app: tauri::AppHandle, library: Library) -> Result<(), String> {
    library.validate()?;
    write(&file(&app)?, &library)
}
fn dialog() -> rfd::FileDialog {
    rfd::FileDialog::new().add_filter("FretType JSON", &["json"])
}
#[tauri::command]
pub async fn export_profile(app: tauri::AppHandle, profile: Profile) -> Result<bool, String> {
    profile.validate()?;
    let Some(path) = dialog().set_file_name("FretType.json").save_file() else {
        return Ok(false);
    };
    if !path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("json"))
    {
        return Err("请选择 .json 文件".into());
    }
    if path
        .to_string_lossy()
        .eq_ignore_ascii_case(&file(&app)?.to_string_lossy())
    {
        return Err("请选择配置库以外的文件".into());
    }
    write(&path, &profile)?;
    Ok(true)
}
#[tauri::command]
pub async fn import_profile() -> Result<Option<Profile>, String> {
    let Some(path) = dialog().pick_file() else {
        return Ok(None);
    };
    let p: Profile = read(&path, 65536)?;
    p.validate()?;
    Ok(Some(p))
}
#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Profile {
        Profile {
            version: 1,
            name: "练习".into(),
            hotkey: 121,
            rows: vec![Row {
                midi: 40,
                key: 65,
                hold: true,
            }],
        }
    }
    #[test]
    fn roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("p.json");
        let p = sample();
        write(&path, &p).unwrap();
        let back: Profile = read(&path, 65536).unwrap();
        back.validate().unwrap();
        assert!(back.rows[0].hold);
        let lib = Library {
            version: 1,
            selected: Some(p.name.clone()),
            profiles: vec![p],
        };
        write(&path, &lib).unwrap();
        let restored: Library = read(&path, 2_000_000).unwrap();
        restored.validate().unwrap();
        assert_eq!(restored.profiles[0].name, "练习");
        assert!(read::<Profile>(&path, 65536).is_err());
        assert!(read::<Library>(&path, 8).is_err());
    }
    #[test]
    fn rejects_invalid() {
        let mut p = sample();
        p.version = 2;
        assert!(p.validate().is_err());
        p.version = 1;
        p.rows[0].key = 121;
        assert!(p.validate().is_err());
        p.rows[0].key = 65;
        p.rows.push(Row {
            midi: 40,
            key: 66,
            hold: false,
        });
        assert!(p.validate().is_err());
    }
}
