#[cfg(desktop)]
use std::process::Child;
#[cfg(desktop)]
use std::process::Command;
#[cfg(desktop)]
use std::sync::Mutex;
#[cfg(desktop)]
use tauri::Manager;
#[cfg(desktop)]
use tauri::Emitter;
#[cfg(desktop)]
use tauri_plugin_global_shortcut::GlobalShortcutExt;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 本地服务子进程句柄，退出时清理（仅桌面）
#[cfg(desktop)]
struct Sidecar(Mutex<Option<Child>>);

/// 启动本地音源服务。
///
/// 桌面端存在理由：
///  1. Apple Music 榜单域名直连 SSL 失败，服务端用 curl 走代理
///  2. 部分接口无 CORS，桌面浏览器环境需要转发
///
/// 安卓端不启动 sidecar：服务端逻辑已迁移到前端（src/lib/direct.ts），
/// 通过 plugin-http 直连各平台，绕过 CORS。
#[cfg(desktop)]
fn spawn_server(app: &tauri::AppHandle) -> Option<Child> {
    // 候选顺序：优先独立 exe（不依赖系统 Node），再退到需要 Node 的 cjs
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("_up_").join("dist-server").join("trace-server.exe"));
        candidates.push(dir.join("trace-server.exe"));
        candidates.push(dir.join("_up_").join("dist-server").join("trace-server.cjs"));
        candidates.push(dir.join("trace-server.cjs"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("trace-server.exe"));
        candidates.push(cwd.join("dist-server").join("trace-server.cjs"));
    }

    for path in candidates {
        if !path.exists() {
            continue;
        }
        let mut cmd = if path.extension().and_then(|e| e.to_str()) == Some("cjs") {
            let mut c = Command::new("node");
            c.arg(&path);
            c
        } else {
            Command::new(&path)
        };
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        match cmd.spawn() {
            Ok(child) => {
                eprintln!("[server] 已启动：{}", path.display());
                return Some(child);
            }
            Err(e) => {
                // node 不在 PATH、或 exe 被杀软拦下，都会走到这里
                eprintln!("[server] 启动失败 {}：{}", path.display(), e);
            }
        }
    }
    eprintln!("[server] 未找到可用的音源服务，桌面端搜索将不可用");
    None
}

/// 构建系统托盘。
///
/// 关窗后隐藏到托盘（而不是退出），左键点击恢复窗口，右键菜单可播放控制或退出。
#[cfg(desktop)]
fn setup_tray(app: &tauri::App, win: &tauri::WebviewWindow) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "播放 / 暂停", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "下一首", true, None::<&str>)?;
    let prev = MenuItem::with_id(app, "prev", "上一首", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 Trace 悦听", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &toggle, &next, &prev, &quit])?;

    let mut builder = TrayIconBuilder::with_id("trace-tray")
        .tooltip("Trace 悦听")
        .menu(&menu)
        // 左键由下面的事件处理，不弹菜单
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "show" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            "toggle" => {
                let _ = app.emit("media-key", "toggle");
            }
            "next" => {
                let _ = app.emit("media-key", "next");
            }
            "prev" => {
                let _ = app.emit("media-key", "prev");
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(move |tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(w) = app.get_webview_window("main") {
                    let visible = w.is_visible().unwrap_or(false);
                    if visible {
                        let _ = w.hide();
                    } else {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
            }
        });

    // 用应用图标作为托盘图标
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let _ = win;
    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:trace.db", vec![])
                .build(),
        )
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init());

    #[cfg(desktop)]
    let builder = builder
        .manage(Sidecar(Mutex::new(None)))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![set_global_shortcuts])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            let child = spawn_server(app.handle());
            if let Some(state) = app.try_state::<Sidecar>() {
                *state.0.lock().unwrap() = child;
            }

            // ---- 系统托盘：关窗不退出，从托盘恢复 ----
            if let Some(win) = app.get_webview_window("main") {
                setup_tray(app, &win)?;
                // 拦截关闭：改为隐藏到托盘
                let w = win.clone();
                win.on_window_event(move |e| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                        api.prevent_close();
                        let _ = w.hide();
                    }
                });
            }

            // ---- 全局媒体快捷键 ----
            // 即使窗口最小化或不在前台也能控制播放。
            //
            // 这里注册的是「默认键位」。用户改键后由前端调用
            // set_global_shortcuts 命令重新注册（见下方 command）。
            // 媒体键（MediaPlayPause 等）永远保留，不受用户配置影响 ——
            // 那是键盘上的专用键，不存在冲突问题。
            {
                use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};

                let gs = app.global_shortcut();
                let bind = |mods: Option<Modifiers>, code: Code, action: &'static str| {
                    let sc = Shortcut::new(mods, code);
                    let _ = gs.on_shortcut(sc, move |app, _sc, event| {
                        if event.state() == ShortcutState::Pressed {
                            // 把动作名交给前端处理，播放状态由前端 store 管
                            let _ = app.emit("media-key", action);
                        }
                    });
                };

                bind(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space, "toggle");
                bind(None, Code::MediaPlayPause, "toggle");
                bind(None, Code::MediaTrackNext, "next");
                bind(None, Code::MediaTrackPrevious, "prev");
                bind(Some(Modifiers::CONTROL | Modifiers::ALT), Code::ArrowRight, "next");
                bind(Some(Modifiers::CONTROL | Modifiers::ALT), Code::ArrowLeft, "prev");
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(state) = window.try_state::<Sidecar>() {
                    if let Some(mut child) = state.0.lock().unwrap().take() {
                        let _ = child.kill();
                    }
                }
            }
        });

    builder
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}

/// 重新注册全局快捷键。
///
/// 前端在设置页改完键位后调用。先把用户配的那几个组合键解绑再按新值绑定，
/// 媒体键（MediaPlayPause 等）保持不动。
///
/// 参数格式：accelerator 字符串数组，形如
///   [["toggle", "Control+Alt+Space"], ["next", "Control+Alt+ArrowRight"], ...]
/// 空字符串表示该动作不设全局快捷键。
///
/// 返回每个动作的注册结果，前端可据此提示哪个键被系统占用。
#[cfg(desktop)]
#[tauri::command]
fn set_global_shortcuts(
    app: tauri::AppHandle,
    bindings: Vec<(String, String)>,
) -> Vec<(String, bool)> {
    use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};

    let gs = app.global_shortcut();
    let mut result = Vec::new();

    // 先清掉所有非媒体键的注册，避免旧键位残留
    let _ = gs.unregister_all();

    // 媒体键始终恢复
    let media: [(&str, &str); 3] = [
        ("MediaPlayPause", "toggle"),
        ("MediaTrackNext", "next"),
        ("MediaTrackPrevious", "prev"),
    ];
    for (key, action) in media {
        if let Ok(sc) = key.parse::<Shortcut>() {
            let act = action.to_string();
            let _ = gs.on_shortcut(sc, move |app, _sc, event| {
                if event.state() == ShortcutState::Pressed {
                    let _ = app.emit("media-key", act.clone());
                }
            });
        }
    }

    for (action, accel) in bindings {
        if accel.trim().is_empty() {
            continue;
        }
        match accel.parse::<Shortcut>() {
            Ok(sc) => {
                let act = action.clone();
                let ok = gs
                    .on_shortcut(sc, move |app, _sc, event| {
                        if event.state() == ShortcutState::Pressed {
                            let _ = app.emit("media-key", act.clone());
                        }
                    })
                    .is_ok();
                result.push((action, ok));
            }
            Err(_) => result.push((action, false)),
        }
    }

    result
}
