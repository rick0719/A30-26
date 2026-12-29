// A30 Command Desktop (Tauri v2) — Bandeja do Windows + Orb flutuante
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager,
};

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let show_main = MenuItem::with_id(app, "show_main", "Abrir A30 Command", true, None::<&str>)?;
            let toggle_orb = MenuItem::with_id(app, "toggle_orb", "Mostrar/Ocultar Orb", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_main, &toggle_orb, &quit])?;

            TrayIconBuilder::new()
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show_main" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                    "toggle_orb" => {
                        if let Some(orb) = app.get_webview_window("orb") {
                            if orb.is_visible().unwrap_or(false) {
                                let _ = orb.hide();
                            } else {
                                let _ = orb.show();
                            }
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Erro ao iniciar A30 Command Desktop");
}
