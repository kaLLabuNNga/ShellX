#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod desktop;
mod local;
mod session;
mod sftp;
mod ssh;
mod wire;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(session::Sessions::default())
        .manage(desktop::Desktop::default())
        .manage(backup::Backups::default())
        .invoke_handler(tauri::generate_handler![
            sftp::sftp,
            sftp::sftp_chunk,
            backup::backup_export,
            backup::backup_open,
            backup::backup_preview,
            backup::backup_apply,
            backup::backup_finish,
            session::connect,
            session::write,
            session::resize,
            session::answer,
            session::disconnect,
            session::logging,
            session::pick_log_folder,
            wire::list_serial,
            desktop::clipboard_read,
            desktop::clipboard_write,
            desktop::secret,
            desktop::pick_key,
            desktop::release_key,
            desktop::save_terminal_output,
            desktop::open_downloads,
            desktop::open_log_folder
        ])
        .run(tauri::generate_context!())
        .expect("Could not start ShellX");
}
