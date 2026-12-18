use crate::profiles;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;

const OLD: &str =
    r"G:\Guitar effects plugin\Neural DSP\Neural DSP\C\Program Files\Common Files\VST3\Neural DSP";

#[derive(Default)]
pub struct Index(Mutex<Vec<PathBuf>>);
#[derive(Serialize)]
pub struct Library {
    defaults: Vec<PathBuf>,
    custom: Vec<PathBuf>,
    unavailable: Vec<PathBuf>,
    plugins: Vec<PathBuf>,
    legacy: Option<PathBuf>,
}
fn key(p: &Path) -> String {
    p.to_string_lossy().replace('/', "\\").to_lowercase()
}
// Windows junctions can expose the same module under different scan roots.
fn identity(p: &Path) -> String {
    key(&p.canonicalize().unwrap_or_else(|_| p.to_owned()))
}
fn is_vst(p: &Path) -> bool {
    p.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("vst3"))
}
fn scan(roots: &[PathBuf]) -> Result<Vec<PathBuf>, String> {
    let helper = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut seen = std::collections::HashSet::new();
    // Metadata only. Native inspection is deferred until an explicit start.
    let mut files = plughost::Scanner::without_cache(&helper)
        .directories(roots.to_vec())
        .discover()
        .bundles
        .into_iter()
        .map(|b| b.path)
        .filter(|p| {
            is_vst(p)
                && (p.is_file()
                    || p.join("Contents/x86_64-win")
                        .join(p.file_name().unwrap_or_default())
                        .is_file())
        })
        .filter(|p| seen.insert(identity(p)))
        .collect::<Vec<_>>();
    files.sort_by_cached_key(|p| {
        (
            p.file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase(),
            key(p),
        )
    });
    Ok(files)
}
pub fn resolve(index: &Index, selected: &str) -> Result<PathBuf, String> {
    index
        .0
        .lock()
        .unwrap()
        .iter()
        .find(|p| p.to_str() == Some(selected) && p.exists())
        .cloned()
        .ok_or_else(|| "插件未找到，请检查 VST3 目录并重新扫描".into())
}
pub fn tone_path(dir: &Path, plugin: &Path) -> PathBuf {
    if plugin
        .parent()
        .is_some_and(|p| identity(p) == identity(Path::new(OLD)))
    {
        return dir
            .join(plugin.file_name().unwrap())
            .with_extension("state");
    }
    let hash = Sha256::digest(identity(plugin).as_bytes());
    let id: String = hash.iter().map(|b| format!("{b:02x}")).collect();
    dir.join(format!("{id}.state"))
}
#[tauri::command]
pub async fn plugins(
    app: tauri::AppHandle,
    add: bool,
    remove: Option<String>,
) -> Result<Library, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("vst-folders.json");
        let defaults = plughost::default_directories()
            .into_iter()
            .filter(|p| p.ends_with("VST3"))
            .collect::<Vec<_>>();
        let mut custom: Vec<PathBuf> = if file.try_exists().map_err(|e| e.to_string())? {
            profiles::read(&file, 256 * 1024)?
        } else {
            // Migrate the previous release's built-in directory once, if present.
            let old = PathBuf::from(OLD);
            if old.is_dir() {
                vec![old]
            } else {
                vec![]
            }
        };
        if let Some(ref dir) = remove {
            custom.retain(|p| p.to_str() != Some(dir.as_str()));
        }
        if add {
            if let Some(dir) = rfd::FileDialog::new()
                .set_title("添加 VST3 搜索目录")
                .pick_folder()
            {
                if dir.parent().is_none() || is_vst(&dir) {
                    return Err("请选择存放插件的文件夹，不能选择驱动器根目录或插件包本身".into());
                }
                if !defaults.iter().chain(&custom).any(|p| key(p) == key(&dir)) {
                    custom.push(dir);
                }
            }
        }
        if add || remove.is_some() || !file.exists() {
            profiles::write(&file, &custom)?;
        }
        let roots = custom.iter().chain(&defaults).cloned().collect::<Vec<_>>();
        let unavailable = roots
            .iter()
            .filter(|p| p.read_dir().is_err())
            .cloned()
            .collect();
        let plugins = scan(&roots)?;
        *app.state::<Index>().0.lock().unwrap() = plugins.clone();
        let legacy_dir = identity(Path::new(OLD));
        let legacy = plugins
            .iter()
            .filter_map(|p| p.parent())
            .find(|p| identity(p) == legacy_dir)
            .map(Path::to_owned);
        Ok(Library {
            defaults,
            custom,
            unavailable,
            plugins,
            legacy,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn nested_bundles_duplicates_and_allowlist() {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("A");
        let b = tmp.path().join("B");
        let bundle = b.join("Echo.vst3");
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(bundle.join("Contents/x86_64-win")).unwrap();
        let first = a.join("Echo.vst3");
        fs::write(&first, b"test").unwrap();
        fs::write(a.join("skip.dll"), b"test").unwrap();
        fs::write(bundle.join("Contents/x86_64-win/Echo.vst3"), b"test").unwrap();
        let files = scan(&[tmp.path().into(), a]).unwrap();
        assert_eq!(files, vec![first.clone(), bundle.clone()]);
        assert_ne!(
            tone_path(tmp.path(), &first),
            tone_path(tmp.path(), &bundle)
        );
        let index = Index(Mutex::new(files));
        assert!(resolve(&index, first.to_str().unwrap()).is_ok());
        assert!(resolve(&index, "other.vst3").is_err());
        fs::remove_file(first.clone()).unwrap();
        assert!(resolve(&index, first.to_str().unwrap()).is_err());
    }
    #[test]
    fn alias_keeps_same_tone() {
        let tmp = tempfile::tempdir().unwrap();
        let module = tmp.path().join("Amp.vst3");
        fs::create_dir(tmp.path().join("alias")).unwrap();
        fs::write(&module, b"test").unwrap();
        assert_eq!(
            tone_path(tmp.path(), &module),
            tone_path(tmp.path(), &tmp.path().join("alias/../Amp.vst3"))
        );
    }
    #[test]
    fn nolly_keeps_old_tone() {
        assert_eq!(
            tone_path(
                Path::new("tones"),
                &Path::new(OLD).join("Archetype Nolly.vst3")
            ),
            Path::new("tones/Archetype Nolly.state")
        );
    }
}
