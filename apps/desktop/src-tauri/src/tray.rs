//! The notification-area icon (v1.2.4): New chat, New note, Show or hide
//! Kelume, Quit. A left click on the icon brings the window back.
//!
//! The menu only mirrors commands the app already has. New chat and New
//! note reach the webview over a channel the UI opens with `watch_tray`, so
//! the webview needs no event permission; an action picked while the UI is
//! still loading waits and is delivered when it subscribes.
//!
//! Close to tray (v1.2.5, Settings › Window, off by default): the close
//! button hides Kelume here instead of quitting. Quit in this menu still
//! quits. Without an icon (no notification area) the close button always
//! quits, so Kelume can never be hidden with no way back.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};

const MAIN: &str = "main";
const TOGGLE: &str = "toggle";
const NEW_CHAT: &str = "new-chat";
const NEW_NOTE: &str = "new-note";
const QUIT: &str = "quit";

/// What the tray asks the UI to do. Serialized as `"newChat"` / `"newNote"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TrayAction {
    NewChat,
    NewNote,
}

/// Where tray actions go: the UI's channel once it has subscribed, or a
/// single waiting action until then.
#[derive(Default)]
pub struct TrayInbox {
    inner: Mutex<Inbox>,
}

#[derive(Default)]
struct Inbox {
    channel: Option<Channel<TrayAction>>,
    waiting: Option<TrayAction>,
}

impl TrayInbox {
    /// Sets the UI's channel (a reload replaces the old one) and hands over
    /// an action that was picked before the UI was ready.
    pub fn subscribe(&self, channel: Channel<TrayAction>) {
        let mut inbox = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(action) = inbox.waiting.take() {
            let _ = channel.send(action);
        }
        inbox.channel = Some(channel);
    }

    fn deliver(&self, action: TrayAction) {
        let mut inbox = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let sent = inbox.channel.as_ref().is_some_and(|ch| ch.send(action).is_ok());
        if !sent {
            inbox.channel = None;
            inbox.waiting = Some(action);
        }
    }
}

/// The Show/Hide item, kept so its label can follow the window. Only
/// managed once the icon is in the notification area.
struct ToggleItem<R: Runtime>(MenuItem<R>);

/// Set by Quit, so the close it starts is never turned into a hide.
#[derive(Default)]
struct Quitting(AtomicBool);

/// Adds the icon. A failure (for example no notification area) only costs
/// the icon; Kelume still runs.
pub fn install<R: Runtime>(app: &AppHandle<R>) {
    app.manage(Quitting::default());
    if let Err(err) = build(app) {
        tracing::warn!(error = %err, "could not add the notification-area icon");
    }
}

fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<TrayIcon<R>> {
    let toggle = MenuItem::with_id(app, TOGGLE, toggle_label(true), true, None::<&str>)?;
    let new_chat = MenuItem::with_id(app, NEW_CHAT, "New chat", true, None::<&str>)?;
    let new_note = MenuItem::with_id(app, NEW_NOTE, "New note", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT, "Quit Kelume", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&new_chat, &new_note, &separator, &toggle, &quit])?;

    let mut builder = TrayIconBuilder::with_id("kelume")
        .tooltip("Kelume")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(on_menu)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let tray = builder.build(app)?;
    // Managed only now: its presence tells close-to-tray the icon is there.
    app.manage(ToggleItem(toggle));
    Ok(tray)
}

fn on_menu<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id.as_ref() {
        TOGGLE => toggle(app),
        NEW_CHAT => act(app, TrayAction::NewChat),
        NEW_NOTE => act(app, TrayAction::NewNote),
        QUIT => quit(app),
        _ => {}
    }
}

fn act<R: Runtime>(app: &AppHandle<R>, action: TrayAction) {
    show(app);
    app.state::<TrayInbox>().deliver(action);
}

/// Hidden or minimized: bring it back. Otherwise hide it to the tray.
fn toggle<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let visible = window.is_visible().unwrap_or(true);
    let minimized = window.is_minimized().unwrap_or(false);
    if visible && !minimized {
        hide(&window);
    } else {
        show(app);
    }
}

/// Hides the main window to the tray.
fn hide<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    // The webview too: hiding only the window leaves WebView2 thinking it
    // is on screen, so the page would keep drawing in the tray.
    let _ = AsRef::<tauri::Webview<R>>::as_ref(window).hide();
    if let Err(err) = window.hide() {
        tracing::warn!(error = %err, "could not hide the main window");
    }
    set_toggle_label(window.app_handle(), false);
}

/// Shows, restores and focuses the main window.
pub fn show<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let _ = window.unminimize();
    if let Err(err) = window.show() {
        tracing::warn!(error = %err, "could not show the main window");
    }
    let _ = AsRef::<tauri::Webview<R>>::as_ref(&window).show();
    let _ = window.set_focus();
    set_toggle_label(app, true);
}

/// Closes the main window the normal way, so its place is saved
/// (`window::on_event`) before Kelume exits.
fn quit<R: Runtime>(app: &AppHandle<R>) {
    if let Some(quitting) = app.try_state::<Quitting>() {
        quitting.0.store(true, Ordering::SeqCst);
    }
    match app.get_webview_window(MAIN) {
        Some(window) => {
            if window.close().is_err() {
                app.exit(0);
            }
        }
        None => app.exit(0),
    }
}

fn set_toggle_label<R: Runtime>(app: &AppHandle<R>, visible: bool) {
    if let Some(item) = app.try_state::<ToggleItem<R>>() {
        let _ = item.0.set_text(toggle_label(visible));
    }
}

/// Keeps the Show/Hide label right when the window is minimized or
/// restored with the title bar buttons or the taskbar.
pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    if window.label() != MAIN {
        return;
    }
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        let app = window.app_handle();
        let quitting = app.try_state::<Quitting>().is_some_and(|q| q.0.load(Ordering::SeqCst));
        let icon_there = app.try_state::<ToggleItem<R>>().is_some();
        let wanted = app.state::<crate::Core>().api().is_ok_and(|core| core.close_to_tray().unwrap_or(false));
        if should_hide_on_close(wanted, icon_there, quitting) {
            api.prevent_close();
            if let Some(main) = app.get_webview_window(MAIN) {
                hide(&main);
            }
        }
        return;
    }
    if !matches!(event, tauri::WindowEvent::Resized(_)) {
        return;
    }
    let on_screen = window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false);
    set_toggle_label(window.app_handle(), on_screen);
}

/// The close button hides to the tray only when the user asked for it, the
/// icon is there to bring Kelume back, and the close was not started by Quit.
pub fn should_hide_on_close(close_to_tray: bool, icon_there: bool, quitting: bool) -> bool {
    close_to_tray && icon_there && !quitting
}

/// The Show/Hide item's text for a window that is (or isn't) on screen.
pub fn toggle_label(visible: bool) -> &'static str {
    if visible { "Hide Kelume" } else { "Show Kelume" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn actions_are_sent_as_camel_case_names() {
        assert_eq!(serde_json::to_value(TrayAction::NewChat).unwrap(), "newChat");
        assert_eq!(serde_json::to_value(TrayAction::NewNote).unwrap(), "newNote");
    }

    #[test]
    fn close_hides_only_when_asked_with_an_icon_and_not_quitting() {
        assert!(should_hide_on_close(true, true, false));
        assert!(!should_hide_on_close(false, true, false), "off by default: close quits");
        assert!(!should_hide_on_close(true, false, false), "no icon: never hidden with no way back");
        assert!(!should_hide_on_close(true, true, true), "Quit in the tray menu still quits");
    }

    #[test]
    fn the_toggle_names_what_it_will_do() {
        assert_eq!(toggle_label(true), "Hide Kelume");
        assert_eq!(toggle_label(false), "Show Kelume");
    }

    #[test]
    fn an_action_before_the_ui_subscribes_waits_and_only_the_last_one_counts() {
        let inbox = TrayInbox::default();
        inbox.deliver(TrayAction::NewChat);
        inbox.deliver(TrayAction::NewNote);
        assert_eq!(inbox.inner.lock().unwrap().waiting, Some(TrayAction::NewNote));
    }
}
