#![windows_subsystem = "windows"]

fn main() -> std::process::ExitCode {
    if plughost_helper::started_as_helper() {
        return plughost_helper::run();
    }
    frettype::run();
    std::process::ExitCode::SUCCESS
}
