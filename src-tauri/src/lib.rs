mod catalog;
mod output;
mod profiles;
mod usage;
use tauri::Manager;
#[tauri::command]
fn configure(
    state: tauri::State<State>,
    bindings: Vec<output::Binding>,
    hotkey: u16,
) -> Result<(), String> {
    state
        .lock()
        .unwrap()
        .as_ref()
        .ok_or("请先开始监听")?
        .configure(bindings, hotkey)
}
mod audio;
use audio::{Frame, Input, Session};
use std::sync::Mutex;
type State = Mutex<Option<Session>>;
#[tauri::command]
fn monitor(state: tauri::State<State>, db: Option<i32>) -> Result<(), String> {
    state
        .lock()
        .unwrap()
        .as_ref()
        .ok_or("请先开始监听")?
        .monitor(db)
}
#[tauri::command]
fn asio_devices() -> Vec<Input> {
    audio::asio_devices()
}
#[tauri::command]
async fn asio_channels(name: String) -> Result<u16, String> {
    tauri::async_runtime::spawn_blocking(move || audio::asio_channels(&name))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn devices() -> Result<Vec<Input>, String> {
    tauri::async_runtime::spawn_blocking(audio::devices)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
fn effect(state: tauri::State<State>, bypass: Option<bool>) -> Result<(), String> {
    state
        .lock()
        .unwrap()
        .as_ref()
        .ok_or("请先启动 ASIO")?
        .effect(bypass)
}
#[tauri::command]
async fn start(
    app: tauri::AppHandle,
    name: String,
    channel: usize,
    plugin: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let plugin = plugin
            .map(|path| catalog::resolve(&app.state::<catalog::Index>(), &path))
            .transpose()?;
        let state = app.state::<State>();
        let mut slot = state.lock().unwrap();
        *slot = None;
        *slot = Some(audio::start(
            &name,
            channel,
            plugin,
            app.path()
                .app_data_dir()
                .map_err(|e| e.to_string())?
                .join("tones-v1"),
        )?);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
fn stop(state: tauri::State<State>) -> Result<(), String> {
    let mut guard = state.lock().unwrap();
    if let Some(s) = guard.take() {
        s.finish()?;
    }
    Ok(())
}
#[tauri::command]
fn snapshot(state: tauri::State<State>) -> Result<Frame, String> {
    state
        .lock()
        .unwrap()
        .as_ref()
        .ok_or("监听已停止")?
        .snapshot()
}
pub fn run() {
    tauri::Builder::default()
        .manage(State::default())
        .manage(catalog::Index::default())
        .manage(Mutex::new(usage::Sampler::default()))
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                *window.state::<State>().lock().unwrap() = None;
            }
        })
        .invoke_handler(tauri::generate_handler![
            audio::lab::sample_input,
            audio::lab::threshold,
            audio::lab::replay_wav,
            asio_devices,
            asio_channels,
            usage::usage,
            effect,
            catalog::plugins,
            monitor,
            devices,
            start,
            stop,
            snapshot,
            configure,
            profiles::load_library,
            profiles::save_library,
            profiles::import_profile,
            profiles::export_profile
        ])
        .run(tauri::generate_context!())
        .expect("FretType startup failed");
}
