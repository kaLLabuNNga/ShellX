#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod desktop;
mod migration;
mod session;
mod ssh;
mod wire;

fn main() {
    tauri::Builder::default()
        .manage(session::Sessions::default())
        .manage(desktop::Desktop::default())
        .invoke_handler(tauri::generate_handler![
            session::connect,
            session::write,
            session::resize,
            session::answer,
            session::disconnect,
            session::logging,
            wire::list_serial,
            desktop::clipboard_read,
            desktop::clipboard_write,
            desktop::secret,
            desktop::pick_key,
            migration::import_electron,
            desktop::open_log_folder
        ])
        .run(tauri::generate_context!())
        .expect("Could not start Nodebox");
}
