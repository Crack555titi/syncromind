// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `syncromind --mcp`: servidor MCP por stdio para IAs externas (sin ventana).
    if std::env::args().any(|a| a == syncromind_lib::mcp::BANDERA) {
        if let Err(e) = syncromind_lib::mcp::servir() {
            eprintln!("SyncroMind MCP: {e}");
            std::process::exit(1);
        }
        return;
    }
    syncromind_lib::run()
}
