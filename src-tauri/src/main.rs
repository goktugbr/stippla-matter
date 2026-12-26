// Stippla Matter. SPDX-License-Identifier: GPL-3.0-or-later
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{fs, io::Write, path::{Path, PathBuf}, sync::{Mutex, OnceLock}};
use serde::{Deserialize, Serialize};
use tauri::{window::Color, ipc::{InvokeBody, Request, Response}, AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const READ: &[&str] = &["stpmatter", "stpsub", "stpmat", "png", "jpg", "jpeg", "webp", "bmp", "hdr", "glb", "gltf", "obj", "fbx", "stl", "ply"];
const WRITE: &[&str] = &["stpmatter", "stpsub", "stpmat", "zip", "png", "glb"];

struct App {
    /// Stippla Studio klasörü (theme.json burada); yoksa kendi başına çalışır.
    root: Option<PathBuf>,
    data: PathBuf,
    file: Mutex<Option<String>>,
    seen: Mutex<(Option<String>, Option<String>)>,
    test: bool,
    /// Açılışta istenen yer ve boyut; pencere ancak bu boyut oturunca görünür.
    place: Mutex<Option<Place>>,
}
#[derive(Serialize)]
struct Startup { theme: Option<String>, language: Option<String>, file: Option<String>, recovery: bool, version: String }
#[derive(Serialize, Deserialize)]
struct Place { x: i32, y: i32, w: u32, h: u32, max: bool }

fn ext_ok(p: &Path, list: &[&str]) -> bool {
    p.is_absolute() && p.extension().and_then(|e| e.to_str()).is_some_and(|e| list.contains(&e.to_ascii_lowercase().as_str()))
}
fn arg_file(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter().skip(1).find(|a| ext_ok(Path::new(a), READ) && Path::new(a).is_file())
}
fn studio_root() -> Option<PathBuf> {
    std::env::current_exe().ok()?.ancestors().skip(1).take(6).find(|p| p.join("theme.json").is_file() || p.join("_toolchain").is_dir()).map(Path::to_path_buf)
}
fn field(root: &Option<PathBuf>, file: &str, key: &str, allowed: &[&str]) -> Option<String> {
    let s = fs::read_to_string(root.as_ref()?.join(file)).ok()?;
    let v: serde_json::Value = serde_json::from_str(s.trim_start_matches('\u{feff}')).ok()?;
    v.get(key)?.as_str().filter(|x| allowed.contains(x)).map(String::from)
}
fn studio(root: &Option<PathBuf>) -> (Option<String>, Option<String>) {
    (field(root, "theme.json", "mode", &["system", "light", "dark"]), field(root, "language.json", "language", &["en", "tr", "de"]))
}
/// Yarım dosya kalmasın: önce yanına yaz, sonra yerine koy.
fn put(path: &Path, data: &[u8]) -> Result<(), String> {
    let mut name = path.file_name().ok_or("path")?.to_os_string();
    name.push(".tmp");
    let tmp = path.with_file_name(name);
    let r = (|| { let mut f = fs::File::create(&tmp)?; f.write_all(data)?; f.sync_all()?; drop(f); fs::rename(&tmp, path) })();
    if r.is_err() { let _ = fs::remove_file(&tmp); }
    r.map_err(|e| e.to_string())
}
fn raw<'a>(r: &'a Request<'_>) -> Result<&'a [u8], String> {
    match r.body() { InvokeBody::Raw(b) => Ok(b), _ => Err("body".into()) }
}

/// error.log bu klasöre yazılır; pencere açılamadan biten bir açılış başka iz bırakmaz.
static LOG_DIR: OnceLock<PathBuf> = OnceLock::new();
#[cfg(windows)]
fn now() -> String {
    #[link(name = "kernel32")]
    extern "system" { fn GetLocalTime(time: *mut [u16; 8]); }
    let mut t = [0u16; 8];
    // SAFETY: SYSTEMTIME sekiz adet u16 değerdir.
    unsafe { GetLocalTime(&mut t) };
    format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}.{:03}", t[0], t[1], t[3], t[4], t[5], t[6], t[7])
}
#[cfg(not(windows))]
fn now() -> String { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs().to_string()).unwrap_or_default() }
/// Tek satır ekler; dosya 64 KB üstündeyse baştan başlar. Kayıt yazılamazsa uygulama etkilenmez.
fn log_error(message: &str) {
    let Some(dir) = LOG_DIR.get() else { return };
    let file = dir.join("error.log");
    let full = fs::metadata(&file).is_ok_and(|m| m.len() > 64 * 1024);
    let _ = fs::create_dir_all(dir);
    if let Ok(mut f) = fs::OpenOptions::new().create(true).write(true).append(!full).truncate(full).open(&file) {
        let _ = writeln!(f, "{} {} {}", now(), env!("CARGO_PKG_VERSION"), message.replace(['\r', '\n'], " "));
    }
}

#[tauri::command]
fn startup(app: State<App>) -> Startup {
    let (theme, language) = studio(&app.root);
    Startup { theme, language, file: app.file.lock().unwrap().take(), recovery: app.data.join("recovery.stpmatter").is_file(), version: env!("CARGO_PKG_VERSION").into() }
}
#[tauri::command(async)]
fn read_file(path: String) -> Result<Response, String> {
    let p = Path::new(&path);
    if !ext_ok(p, READ) { return Err("type".into()); }
    fs::read(p).map(Response::new).map_err(|e| e.to_string())
}
#[tauri::command(async)]
fn write_file(request: Request<'_>) -> Result<(), String> {
    let h = request.headers().get("path").and_then(|v| v.to_str().ok()).ok_or("path")?;
    let p = PathBuf::from(percent_encoding::percent_decode_str(h).decode_utf8().map_err(|e| e.to_string())?.into_owned());
    if !ext_ok(&p, WRITE) { return Err("type".into()); }
    put(&p, raw(&request)?)
}
#[tauri::command(async)]
fn write_recovery(app: State<App>, request: Request<'_>) -> Result<(), String> { put(&app.data.join("recovery.stpmatter"), raw(&request)?) }
#[tauri::command(async)]
fn read_recovery(app: State<App>) -> Result<Response, String> { fs::read(app.data.join("recovery.stpmatter")).map(Response::new).map_err(|e| e.to_string()) }
#[tauri::command(async)]
fn clear_recovery(app: State<App>) { let _ = fs::remove_file(app.data.join("recovery.stpmatter")); }

fn background(dark: bool) -> Color { if dark { Color(28, 28, 30, 255) } else { Color(255, 255, 255, 255) } }
#[cfg(windows)]
fn prefers_dark() -> bool {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
        .and_then(|k| k.get_value::<u32, _>("AppsUseLightTheme"))
        .is_ok_and(|light| light == 0)
}
#[cfg(not(windows))]
fn prefers_dark() -> bool { false }

/// Pencereyi "açık ama görünmez" yapar; sayfa perdenin arkasında hazırlanır.
#[cfg(windows)]
fn cloak(w: &tauri::WebviewWindow, on: bool) {
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(hwnd: *mut std::ffi::c_void, attribute: u32, value: *const i32, size: u32) -> i32;
    }
    const DWMWA_CLOAK: u32 = 13;
    let value = i32::from(on);
    // SAFETY: değer çağrı boyunca yaşar; geçersiz bir pencere yalnızca hata kodu döndürür.
    if let Ok(h) = w.hwnd() { unsafe { DwmSetWindowAttribute(h.0, DWMWA_CLOAK, &value, 4) }; }
}
#[cfg(not(windows))]
fn cloak(_: &tauri::WebviewWindow, _: bool) {}

/// İlk sayfa çizilince çağrılır. Ekranlar farklı ölçekteyse Windows boyutu sonradan bozar:
/// istenen boyut birkaç ölçüm yerinde kalana kadar yeniden verilir. Son genişliği döndürür; sayfa bu boyutta
/// yeniden çizilince show_window perdeyi kaldırır.
#[tauri::command(async)]
fn settle_window(w: tauri::WebviewWindow, app: State<App>, dark: bool) -> u32 {
    let _ = w.set_background_color(Some(background(dark)));
    if let Some(p) = app.place.lock().unwrap().take() {
        let want = tauri::PhysicalSize::new(p.w, p.h);
        let mut steady = 0;
        for _ in 0..25 {
            if w.inner_size().is_ok_and(|s| s == want) { steady += 1; } else { steady = 0; let _ = w.set_size(want); }
            if steady == 4 { break; }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        if p.max { let _ = w.maximize(); std::thread::sleep(std::time::Duration::from_millis(120)); }
    }
    w.inner_size().map_or(0, |s| s.width)
}
#[tauri::command(async)]
fn show_window(w: tauri::WebviewWindow) {
    cloak(&w, false);
    let _ = w.set_focus();
}

fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let st = app.state::<App>();
    let dark = match studio(&st.root).0.as_deref() { Some("dark") => true, Some("light") => false, _ => prefers_dark() };
    let build = || WebviewWindowBuilder::new(app, "main", WebviewUrl::default()).title("Stippla Matter").decorations(false).visible(false)
        .inner_size(1440.0, 900.0).min_inner_size(960.0, 620.0).center().enable_clipboard_access().data_directory(st.data.join("WebView"))
        .background_color(background(dark)).build();
    // Yeni kapanan uygulamanın WebView2 süreçleri klasörü kısa süre tutabilir (0x800700AA, "in use"): boşalana kadar dene, en çok 15 sn.
    let (start, mut tries) = (std::time::Instant::now(), 0);
    let w = loop {
        match build() {
            Err(e) if e.to_string().contains("0x800700AA") && start.elapsed().as_secs() < 15 => { tries += 1; std::thread::sleep(std::time::Duration::from_millis(200)); }
            r => break r?,
        }
    };
    if tries > 0 { log_error(&format!("webview busy, opened after {tries} retries, {} ms", start.elapsed().as_millis())); }
    cloak(&w, true);
    // Deneme için konum: STIPPLA_WINDOW="x,y,genişlik,yükseklik" (kaydedilmez).
    let place = std::env::var("STIPPLA_WINDOW").ok().and_then(|s| {
        let n: Vec<i32> = s.split(',').filter_map(|v| v.trim().parse().ok()).collect();
        (n.len() == 4).then(|| Place { x: n[0], y: n[1], w: n[2] as u32, h: n[3] as u32, max: false })
    }).or_else(|| serde_json::from_slice(&fs::read(st.data.join("window.json")).ok()?).ok());
    let monitors = w.available_monitors()?;
    let place = place.filter(|p| {
        monitors.iter().any(|m| {
            let (o, s) = (m.position(), m.size());
            p.x + (p.w as i32) / 2 >= o.x && p.x + (p.w as i32) / 2 < o.x + s.width as i32 && p.y >= o.y - 20 && p.y < o.y + s.height as i32 - 60
        })
    // İlk açılışta (ya da eski ekran artık yoksa) en soldaki ekranın ortası.
    }).or_else(|| monitors.iter().min_by_key(|m| m.position().x).map(|m| {
        let (o, s, k) = (m.position(), m.size(), m.scale_factor());
        let fit = |want: f64, room: u32, gap: f64| ((want * k) as u32).min(room.saturating_sub((gap * k) as u32));
        let (dw, dh) = (fit(1440.0, s.width, 60.0), fit(900.0, s.height, 120.0));
        Place { x: o.x + (s.width as i32 - dw as i32) / 2, y: o.y + (s.height as i32 - dh as i32) / 2, w: dw, h: dh, max: false }
    }));
    if let Some(p) = place {
        w.set_position(tauri::PhysicalPosition::new(p.x, p.y))?;
        w.set_size(tauri::PhysicalSize::new(p.w, p.h))?;
        *st.place.lock().unwrap() = Some(p);
    }
    // Gizli pencerede WebView2 çizim yapmaz: pencere perdeli açılır, perdeyi show_window kaldırır.
    w.show()?;
    // Sayfa hiç yüklenmezse pencere görünmez kalmasın.
    std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_secs(8)); cloak(&w, false); });
    Ok(())
}
fn save_place(w: &tauri::Window) {
    let st = w.state::<App>();
    if st.test || w.is_minimized().unwrap_or(true) { return; }
    let max = w.is_maximized().unwrap_or(false);
    let file = st.data.join("window.json");
    if let (Ok(p), Ok(s)) = (w.outer_position(), w.inner_size()) {
        let mut n = Place { x: p.x, y: p.y, w: s.width, h: s.height, max };
        if max {
            // Büyütülmüşken eski boyutu koru; ekran bilgisi için konum yeterli.
            if let Some(o) = fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Place>(&b).ok()) { n.w = o.w; n.h = o.h; } else { n.w = 1360; n.h = 860; }
            n.x += 40; n.y += 40;
        }
        if let Ok(b) = serde_json::to_vec(&n) { let _ = put(&file, &b); }
    }
}

fn main() {
    let test = std::env::var_os("STIPPLA_WINDOW").is_some();
    std::panic::set_hook(Box::new(|p| log_error(&format!("panic: {p}"))));
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.set_focus(); }
            if let Some(f) = arg_file(args) { let _ = app.emit("open-file", f); }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![startup, settle_window, show_window, read_file, write_file, write_recovery, read_recovery, clear_recovery])
        .setup(move |app| {
            let root = studio_root();
            let data = match &root { Some(r) => r.join("Apps").join("Matter-data"), None => app.path().app_local_data_dir()? };
            // Deneme verisi ayrı klasörde durur; asıl veri klasörüne dokunmaz.
            let data = if test { data.with_file_name("Matter-test-data") } else { data };
            let _ = LOG_DIR.set(data.clone());
            fs::create_dir_all(&data)?;
            let seen = Mutex::new(studio(&root));
            app.manage(App { root, data, file: Mutex::new(arg_file(std::env::args())), seen, test, place: Mutex::new(None) });
            open_window(app.handle()).inspect_err(|e| log_error(&format!("open_window: {e}")))?;
            Ok(())
        })
        .on_window_event(|w, e| match e {
            WindowEvent::CloseRequested { .. } => save_place(w),
            // Studio'da tema ya da dil değiştiyse, pencereye dönünce uygula.
            WindowEvent::Focused(true) => {
                let st = w.state::<App>();
                let now = studio(&st.root);
                let mut old = st.seen.lock().unwrap();
                if *old != now { *old = now; let _ = w.emit("studio-settings", ()); }
            }
            _ => {}
        })
        .run(tauri::generate_context!());
    if let Err(e) = result { log_error(&format!("run: {e}")); std::process::exit(1); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn opens_both_project_names() {
        let abs = std::env::temp_dir();
        for n in ["a.stpmatter", "a.STPSUB", "a.stpmat"] { assert!(ext_ok(&abs.join(n), READ) && ext_ok(&abs.join(n), WRITE)); }
    }
}
