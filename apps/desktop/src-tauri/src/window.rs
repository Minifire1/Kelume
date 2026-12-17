//! Window memory (v1.2.1): the main window opens where it was left, at the
//! size it had, maximized if it was, and at the saved zoom.
//!
//! The window starts hidden (`visible: false` in tauri.conf.json) so it
//! doesn't flash at the default place first; `restore_main` always shows it,
//! whatever fails.

use kelume_api::{Api, WindowPlace, ZOOM_DEFAULT};
use tauri::{Manager, PhysicalPosition, PhysicalSize, Runtime, WindowEvent};

use crate::Core;

const MAIN: &str = "main";

/// How much of the window's top edge (where the title bar is) must be on a
/// screen for the saved place to be used: enough to grab and drag it.
const GRAB_WIDTH: i64 = 120;
const GRAB_HEIGHT: i64 = 24;

/// A screen's rectangle in physical pixels: x, y, width, height.
pub type Screen = (i32, i32, u32, u32);

/// True when enough of the window's title bar would be on one of `screens`
/// to grab it. False for a place on a monitor that has since been unplugged.
pub fn fits_a_screen(place: &WindowPlace, screens: &[Screen]) -> bool {
    let (left, top) = (i64::from(place.x), i64::from(place.y));
    let right = left + i64::from(place.width);
    let bar_bottom = top + GRAB_HEIGHT;
    screens.iter().any(|&(sx, sy, sw, sh)| {
        let (sx, sy) = (i64::from(sx), i64::from(sy));
        let (sr, sb) = (sx + i64::from(sw), sy + i64::from(sh));
        let overlap_w = right.min(sr) - left.max(sx);
        let overlap_h = bar_bottom.min(sb) - top.max(sy);
        overlap_w >= GRAB_WIDTH.min(i64::from(place.width)) && overlap_h >= GRAB_HEIGHT && top >= sy
    })
}

/// Applies a zoom in percent to a webview. A failure only costs the zoom.
pub fn apply_zoom<R: Runtime>(webview: &tauri::Webview<R>, percent: u16) {
    if let Err(err) = webview.set_zoom(f64::from(percent) / 100.0) {
        tracing::warn!(error = %err, percent, "could not apply the zoom");
    }
}

/// Puts the main window back where it was and shows it.
pub fn restore_main<R: Runtime>(app: &tauri::AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    if let Ok(api) = app.state::<Core>().api() {
        restore(&window, api);
    }
    if let Err(err) = window.show() {
        tracing::error!(error = %err, "could not show the main window");
    }
    let _ = window.set_focus();
}

fn restore<R: Runtime>(window: &tauri::WebviewWindow<R>, api: &Api) {
    match api.zoom() {
        Ok(ZOOM_DEFAULT) | Err(_) => {}
        Ok(zoom) => {
            if let Err(err) = window.set_zoom(f64::from(zoom) / 100.0) {
                tracing::warn!(error = %err, zoom, "could not apply the saved zoom");
            }
        }
    }
    let place = match api.window_place() {
        Ok(Some(place)) => place,
        Ok(None) => return,
        Err(err) => {
            tracing::warn!(error = %err, "could not read the saved window place");
            return;
        }
    };
    let screens: Vec<Screen> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| (m.position().x, m.position().y, m.size().width, m.size().height))
        .collect();
    if fits_a_screen(&place, &screens) {
        // Position first: moving onto a screen with another scale factor can
        // resize the window, and the saved size must win.
        let _ = window.set_position(PhysicalPosition::new(place.x, place.y));
        let _ = window.set_size(PhysicalSize::new(place.width, place.height));
    } else {
        // The screen it was on is gone: keep the default size and place.
        tracing::info!(?place, "the saved window place is off every screen; opening centred");
    }
    if place.maximized {
        let _ = window.maximize();
    }
}

/// Remembers the main window's place when it is closed.
pub fn on_event<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    if window.label() != MAIN || !matches!(event, WindowEvent::CloseRequested { .. }) {
        return;
    }
    // Hidden in the tray (v1.2.5 close to tray): the place was saved when
    // it was hidden, and a hidden window's place is not one to come back to.
    if !window.is_visible().unwrap_or(true) {
        return;
    }
    let Ok(api) = window.state::<Core>().inner().api() else {
        return;
    };
    let previous = api.window_place().ok().flatten();
    let maximized = window.is_maximized().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    // Minimized or maximized, Windows reports a place that isn't the one to
    // come back to: keep the last normal one and only note the maximize.
    let place = if minimized || maximized {
        match previous {
            Some(p) => WindowPlace { maximized: maximized || (minimized && p.maximized), ..p },
            // Maximized all along: un-maximizing next time gives the default
            // size, centred on the screen it is on now.
            None if maximized => match default_place(window) {
                Some(p) => WindowPlace { maximized: true, ..p },
                None => return,
            },
            None => return,
        }
    } else {
        match normal_place(window) {
            Some(p) => p,
            None => return,
        }
    };
    if let Err(err) = api.save_window_place(place) {
        tracing::warn!(error = %err, "could not save the window place");
    }
}

/// The size Kelume first opens at (tauri.conf.json), in physical pixels.
const DEFAULT_SIZE: (f64, f64) = (1200.0, 780.0);

fn default_place<R: Runtime>(window: &tauri::Window<R>) -> Option<WindowPlace> {
    let monitor = window.current_monitor().ok().flatten()?;
    let scale = monitor.scale_factor();
    let (mx, my) = (monitor.position().x, monitor.position().y);
    let (mw, mh) = (monitor.size().width, monitor.size().height);
    let width = ((DEFAULT_SIZE.0 * scale) as u32).min(mw);
    let height = ((DEFAULT_SIZE.1 * scale) as u32).min(mh);
    let x = mx + i32::try_from((mw - width) / 2).ok()?;
    let y = my + i32::try_from((mh - height) / 2).ok()?;
    Some(WindowPlace { x, y, width, height, maximized: false })
}

fn normal_place<R: Runtime>(window: &tauri::Window<R>) -> Option<WindowPlace> {
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    Some(WindowPlace { x: position.x, y: position.y, width: size.width, height: size.height, maximized: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAPTOP: Screen = (0, 0, 1920, 1080);
    const LEFT_MONITOR: Screen = (-2560, -200, 2560, 1440);

    fn at(x: i32, y: i32) -> WindowPlace {
        WindowPlace { x, y, width: 1200, height: 780, maximized: false }
    }

    #[test]
    fn a_window_on_a_screen_fits() {
        assert!(fits_a_screen(&at(100, 100), &[LAPTOP]));
        assert!(fits_a_screen(&at(-2000, 0), &[LAPTOP, LEFT_MONITOR]));
        // Mostly off the right edge, but the title bar can still be grabbed.
        assert!(fits_a_screen(&at(1700, 100), &[LAPTOP]));
    }

    #[test]
    fn a_window_left_on_an_unplugged_monitor_does_not_fit() {
        assert!(!fits_a_screen(&at(-2000, 0), &[LAPTOP]));
        assert!(!fits_a_screen(&at(100, 100), &[]));
    }

    #[test]
    fn a_title_bar_above_or_below_every_screen_does_not_fit() {
        assert!(!fits_a_screen(&at(100, -300), &[LAPTOP]));
        assert!(!fits_a_screen(&at(100, 1070), &[LAPTOP]));
        assert!(!fits_a_screen(&at(1850, 100), &[LAPTOP]));
    }
}
