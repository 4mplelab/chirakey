//! Native overlay behavior: full-screen Spaces and attached control-window movement.
#[cfg(target_os = "macos")]
use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior as Behavior, NSWindowOrderingMode};
#[cfg(target_os = "macos")]
use tauri::Manager;

/// AppKit uses one point-based desktop across mixed-DPI screens. Converting a
/// destination physical position with the old screen's scale can place it on
/// another display, so keep the entire macOS placement operation in AppKit.
#[cfg(target_os = "macos")]
pub fn show_settings(
    app: &tauri::AppHandle,
    origin: crate::window::SettingsOrigin,
    anchor: Option<(tauri::WebviewWindow, crate::window::SettingsAnchor)>,
) -> Result<(), String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSScreen};
    let settings = app
        .get_webview_window("main")
        .ok_or("Settings window unavailable")?;
    let display = settings.clone();
    let keymap = app.get_webview_window("overlay");
    let app = app.clone();
    settings.run_on_main_thread(move || {
        let placement = (|| -> Result<String, String> {
            let marker = MainThreadMarker::new().ok_or("Main thread unavailable")?;
            let pointer = display.ns_window().map_err(|e| e.to_string())?;
            // The captured WebviewWindows own both native windows throughout this callback.
            let native = unsafe { &*(pointer as *const NSWindow) };
            let screens = NSScreen::screens(marker);
            let point = anchor.as_ref().and_then(|(window, anchor)| {
                let pointer = window.ns_window().ok()?;
                // The captured source window keeps the native content rect alive.
                let source = unsafe { &*(pointer as *const NSWindow) };
                let content = source.contentRectForFrameRect(source.frame());
                let mut point = content.origin;
                point.x += content.size.width * anchor.x;
                point.y += content.size.height * (1. - anchor.y);
                Some(point)
            }).unwrap_or_else(NSEvent::mouseLocation);
            let target = match origin {
                crate::window::SettingsOrigin::Keymap => keymap.as_ref().and_then(|w| w.ns_window().ok()).and_then(|p| unsafe { &*(p as *const NSWindow) }.screen()),
                crate::window::SettingsOrigin::Menu => {
                    screens.iter().find(|s| {
                        let f = s.frame();
                        point.x >= f.origin.x && point.x < f.origin.x + f.size.width
                            && point.y >= f.origin.y && point.y < f.origin.y + f.size.height
                    })
                }
            }.or_else(|| native.screen()).or_else(|| screens.firstObject()).ok_or("Display unavailable")?;
            let frame = native.frame();
            let area = target.visibleFrame();
            // Convert AppKit's bottom-left coordinates to the shared top-left
            // placement calculation, using points throughout (including on Retina).
            let (x, y) = crate::window::settings_near_point(
                (area.origin.x, -area.origin.y - area.size.height, area.size.width, area.size.height),
                (frame.size.width, frame.size.height),
                (point.x, -point.y),
                12.,
            );
            let mut position = frame.origin;
            position.x = x;
            position.y = -y - frame.size.height;
            native.setFrameOrigin(position);
            let result = native.frame();
            Ok(format!("設定画面を表示: {}, anchor=({:.1},{:.1}), frame=({:.1},{:.1}), size=({:.1},{:.1})", target.localizedName(), point.x, point.y, result.origin.x, result.origin.y, result.size.width, result.size.height))
        })();
        let shown = display.show().and_then(|_| display.unminimize()).and_then(|_| display.set_focus());
        let (level, message) = match (placement, shown) {
            (_, Err(error)) => ("error", error.to_string()),
            (Err(error), _) => ("warn", error),
            (Ok(message), _) => ("info", message),
        };
        crate::diagnostics::record(&app, serde_json::json!({"phase":"window","action":"settings-shown","state":format!("{origin:?}"),"level":level,"message":message}));
    }).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn collection_behavior(mut current: Behavior, modern: bool) -> Behavior {
    // These groups are mutually exclusive. Retain unrelated window behavior.
    current.remove(
        Behavior::MoveToActiveSpace | Behavior::FullScreenPrimary | Behavior::FullScreenNone,
    );
    current.insert(Behavior::CanJoinAllSpaces | Behavior::FullScreenAuxiliary);
    if modern {
        current.remove(Behavior::Primary | Behavior::Auxiliary);
        current.insert(Behavior::CanJoinAllApplications);
    }
    current
}

pub fn prepare(window: &tauri::WebviewWindow, overlay: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let display = window.clone();
        // Call after Tauri's style updates, on AppKit's main thread. A floating
        // level or CanJoinAllSpaces alone doesn't opt into other apps' full screen.
        window
            .run_on_main_thread(move || {
                if let Ok(pointer) = display.ns_window() {
                    // The captured WebviewWindow owns this NSWindow for the callback.
                    let native = unsafe { &*(pointer as *const NSWindow) };
                    native.setCollectionBehavior(if overlay {
                        collection_behavior(
                            native.collectionBehavior(),
                            objc2::available!(macos = 13.0),
                        )
                    } else {
                        Behavior::Default
                    });
                    native.setHidesOnDeactivate(false);
                }
            })
            .map_err(|error| error.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, overlay);
    Ok(())
}

/// AppKit keeps an attached control window in lockstep with its parent during
/// native dragging. Reposition only to establish the anchor or after resizing;
/// replaying delayed move events would undo AppKit's already-correct position.
#[cfg(target_os = "macos")]
pub fn position_controls(
    overlay: &tauri::WebviewWindow,
    controls: &tauri::WebviewWindow,
) -> Result<(), String> {
    let parent = overlay.clone();
    let child = controls.clone();
    overlay
        .run_on_main_thread(move || {
            let (Ok(parent), Ok(child)) = (parent.ns_window(), child.ns_window()) else {
                return;
            };
            // Both captured WebviewWindows own the native windows, and this
            // callback runs on AppKit's main thread. These are distinct windows.
            let (parent, child) =
                unsafe { (&*(parent as *const NSWindow), &*(child as *const NSWindow)) };
            let attached = child.parentWindow();
            if !attached.as_deref().is_some_and(|p| std::ptr::eq(p, parent)) {
                if let Some(previous) = attached {
                    previous.removeChildWindow(child);
                }
                // No cycle: the controls are never used as a parent window.
                unsafe { parent.addChildWindow_ordered(child, NSWindowOrderingMode::Above) };
            }
            let parent_frame = parent.contentRectForFrameRect(parent.frame());
            let mut origin = child.frame().origin;
            origin.x = parent_frame.origin.x
                + (parent_frame.size.width - child.frame().size.width - 8.).max(0.);
            origin.y =
                parent_frame.origin.y + parent_frame.size.height - child.frame().size.height - 6.;
            child.setFrameOrigin(origin);
        })
        .map_err(|error| error.to_string())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn modern_overlay_can_join_other_apps_without_conflicting_roles() {
        let conflicting = Behavior::Primary
            | Behavior::Auxiliary
            | Behavior::FullScreenPrimary
            | Behavior::FullScreenNone
            | Behavior::MoveToActiveSpace
            | Behavior::IgnoresCycle;
        let result = collection_behavior(conflicting, true);
        assert!(result.contains(
            Behavior::CanJoinAllApplications
                | Behavior::CanJoinAllSpaces
                | Behavior::FullScreenAuxiliary
                | Behavior::IgnoresCycle
        ));
        assert!(!result.intersects(
            Behavior::Primary
                | Behavior::Auxiliary
                | Behavior::FullScreenPrimary
                | Behavior::FullScreenNone
                | Behavior::MoveToActiveSpace
        ));
        assert_eq!(collection_behavior(result, true), result);
    }

    #[test]
    fn older_macos_uses_legacy_fullscreen_behavior() {
        let result = collection_behavior(Behavior::Default, false);
        assert!(result.contains(Behavior::CanJoinAllSpaces | Behavior::FullScreenAuxiliary));
        assert!(!result.contains(Behavior::CanJoinAllApplications));
    }
}

/// A hidden attached AppKit child can reappear when its parent is shown/resized.
/// Detach the overlay controls before returning to a normal window.
pub fn hide_controls(window: &tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let controls = window.clone();
        window
            .run_on_main_thread(move || {
                if let Ok(pointer) = controls.ns_window() {
                    let child = unsafe { &*(pointer as *const NSWindow) };
                    if let Some(parent) = child.parentWindow() {
                        parent.removeChildWindow(child);
                    }
                    child.orderOut(None);
                }
            })
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window;
    Ok(())
}
