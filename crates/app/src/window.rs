//! The main window, made here from its tauri.conf.json entry (which has
//! `"create": false`), so that on macOS its traffic lights can be placed for
//! the macOS it runs on. Tauri places them only when a window is made.
//!
//! The title bar is an overlay and the traffic lights sit in the toolbar's
//! row, centred in its 44px (styles.css). macOS 26 draws an app built with its
//! SDK (Xcode 26, as the releases are) in its new style, and macOS 15 and
//! older draw the classic one, whatever the SDK. The two need different
//! offsets, so the version is read at startup.
//!
//! `XCVR_TRAFFIC_LIGHTS=x,y` overrides the offset, for lining them up on a
//! macOS these values don't suit yet.

use tauri::{AppHandle, WebviewWindowBuilder};

/// The app's one window (tauri.conf.json).
pub const MAIN: &str = "main";

/// macOS 26 and later (built with the macOS 26 SDK).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const NEW_STYLE: (f64, f64) = (16.0, 24.0);

/// macOS 15 and earlier. Its lights (16pt frames, about 6pt up from the foot
/// of the strip Tauri sizes to a light plus `y`) sat about 4pt low with the
/// new style's 24.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const CLASSIC: (f64, f64) = (16.0, 20.0);

/// The first macOS drawn in the new style.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const NEW_STYLE_FROM: u32 = 26;

/// Where the traffic lights go, by macOS's major version (None when it can't
/// be read), unless `overridden` ("x,y") says.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn traffic_lights(major: Option<u32>, overridden: Option<&str>) -> (f64, f64) {
    if let Some(position) = overridden.and_then(parse_position) {
        return position;
    }
    match major {
        Some(v) if v < NEW_STYLE_FROM => CLASSIC,
        _ => NEW_STYLE,
    }
}

/// "15.7.2" → 15.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_major(version: &str) -> Option<u32> {
    version.trim().trim_end_matches('\0').split('.').next()?.parse().ok()
}

/// "16,20" → (16, 20).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_position(text: &str) -> Option<(f64, f64)> {
    let (x, y) = text.split_once(',')?;
    let (x, y) = (x.trim().parse::<f64>().ok()?, y.trim().parse::<f64>().ok()?);
    (x.is_finite() && y.is_finite() && x >= 0.0 && y >= 0.0).then_some((x, y))
}

/// macOS's version ("15.7.2"), as the kernel reports it.
#[cfg(target_os = "macos")]
fn macos_version() -> Option<String> {
    let mut buf = [0u8; 64];
    let mut len = buf.len();
    // SAFETY: the name is NUL-terminated, `buf` is valid for `len` bytes, and
    // sysctlbyname writes at most `len` of them, setting `len` to how many.
    let rc = unsafe {
        libc::sysctlbyname(
            c"kern.osproductversion".as_ptr(),
            buf.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    if rc != 0 {
        return None;
    }
    std::str::from_utf8(&buf[..len.min(buf.len())]).ok().map(str::to_owned)
}

/// Make the main window, hidden (setup in main.rs shows it, unless launched
/// at login).
pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let config =
        app.config().app.windows.iter().find(|w| w.label == MAIN).cloned().ok_or(tauri::Error::WindowNotFound)?;
    let builder = WebviewWindowBuilder::from_config(app, &config)?;
    #[cfg(target_os = "macos")]
    let builder = {
        let overridden = std::env::var("XCVR_TRAFFIC_LIGHTS").ok();
        let (x, y) = traffic_lights(macos_version().as_deref().and_then(parse_major), overridden.as_deref());
        builder.traffic_light_position(tauri::LogicalPosition::new(x, y))
    };
    builder.build()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_major_version() {
        assert_eq!(parse_major("15.7.2"), Some(15));
        assert_eq!(parse_major("26.1\0"), Some(26));
        assert_eq!(parse_major("26"), Some(26));
        assert_eq!(parse_major(""), None);
        assert_eq!(parse_major("Tahoe"), None);
    }

    #[test]
    fn picks_the_offset_by_version() {
        assert_eq!(traffic_lights(Some(13), None), CLASSIC);
        assert_eq!(traffic_lights(Some(15), None), CLASSIC);
        assert_eq!(traffic_lights(Some(26), None), NEW_STYLE);
        assert_eq!(traffic_lights(Some(27), None), NEW_STYLE);
        // Unreadable: the style current macOS draws.
        assert_eq!(traffic_lights(None, None), NEW_STYLE);
    }

    #[test]
    fn an_override_wins_when_it_parses() {
        assert_eq!(traffic_lights(Some(15), Some("18, 20.5")), (18.0, 20.5));
        assert_eq!(traffic_lights(Some(15), Some("nonsense")), CLASSIC);
        assert_eq!(traffic_lights(Some(26), Some("-1,4")), NEW_STYLE);
        assert_eq!(parse_position("16,"), None);
    }
}
