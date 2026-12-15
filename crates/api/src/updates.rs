//! Telling the user when a newer Kelume is out (v1.1.4).
//!
//! One anonymous GET to GitHub's public API for the latest full release of
//! this repository: no account, no token, no identifier, no user content.
//! The User-Agent is a bare `Kelume` (GitHub refuses requests without one),
//! so not even the installed version leaves the PC. The check runs only
//! while the `updates.check` setting is on, or when the user presses
//! **Check now**. Kelume never downloads or installs anything itself: the
//! user gets the release page and runs the `.msi` as before.

use std::time::Duration;

use kelume_kernel::{Egress, Url};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{ApiError, ErrorCode};

/// Where Kelume's releases are published.
pub const RELEASES_REPO: &str = "Minifire1/kelume";
/// GitHub's API, the only address the check uses.
pub const GITHUB_API: &str = "https://api.github.com";
/// The setting that turns the automatic check off ("off"); absent means on.
pub(crate) const CHECK_KEY: &str = "updates.check";
/// The version whose "What's new" the user last closed.
pub(crate) const SEEN_KEY: &str = "app.last_seen_version";

/// A check is reused for this long unless the user asks for a new one, so
/// leaving Kelume open for days means a couple of requests a day, not more.
pub const RECHECK_AFTER_MS: i64 = 12 * 60 * 60 * 1000;
const TIMEOUT: Duration = Duration::from_secs(10);

/// What the Settings screen and the status bar show about updates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateStatus {
    /// Whether Kelume checks by itself (the setting).
    pub enabled: bool,
    /// The version running now.
    pub current: String,
    /// When GitHub last answered or failed to, ISO 8601 UTC; `None` before
    /// the first check since Kelume started.
    pub checked_at: Option<String>,
    /// The newest full release, as `1.2.3`; `None` before a check, after a
    /// failed one, or while the repository has no release.
    pub latest: Option<String>,
    /// When `latest` was published, ISO 8601, as GitHub gives it.
    pub published_at: Option<String>,
    /// True when `latest` is newer than `current`.
    pub available: bool,
    /// Why the last check failed, written for the user.
    pub error: Option<String>,
}

/// The outcome of one request, kept in memory until Kelume closes.
#[derive(Debug, Clone)]
pub(crate) struct Checked {
    pub at_ms: i64,
    pub result: Result<Option<Release>, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Release {
    pub version: Version,
    pub published_at: Option<String>,
}

/// A release version: three numbers, nothing else. Pre-release and build
/// suffixes are not versions Kelume offers, so they do not parse.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version(pub u64, pub u64, pub u64);

impl Version {
    /// `1.2.3` or `v1.2.3`.
    pub fn parse(input: &str) -> Option<Self> {
        let text = input.strip_prefix('v').unwrap_or(input);
        let mut parts = text.split('.');
        let mut next = || -> Option<u64> {
            let part = parts.next()?;
            if part.is_empty() || part.len() > 9 || !part.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            part.parse().ok()
        };
        let version = Self(next()?, next()?, next()?);
        if parts.next().is_some() {
            return None;
        }
        Some(version)
    }
}

impl std::fmt::Display for Version {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}", self.0, self.1, self.2)
    }
}

/// The fields Kelume reads from GitHub's release object. Everything else in
/// it, the release notes included, is ignored.
#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    published_at: Option<String>,
}

/// The address of the latest-release endpoint under `base`.
pub(crate) fn latest_url(base: &Url) -> Url {
    let root = base.as_str().trim_end_matches('/');
    Url::parse(&format!("{root}/repos/{RELEASES_REPO}/releases/latest")).expect("a valid base address")
}

/// The release page a user is sent to: built here from a checked version,
/// never taken from the API's answer.
pub fn release_page(version: Option<Version>) -> String {
    match version {
        Some(v) => format!("https://github.com/{RELEASES_REPO}/releases/tag/v{v}"),
        None => format!("https://github.com/{RELEASES_REPO}/releases"),
    }
}

/// Asks GitHub for the latest full release. `Ok(None)` when there is none.
pub(crate) async fn fetch_latest(egress: &Egress, base: &Url) -> Result<Option<Release>, String> {
    let url = latest_url(base);
    let request = egress.get(&url).map_err(|e| e.to_string())?;
    let response = request
        .header("accept", "application/vnd.github+json")
        .header("user-agent", "Kelume")
        .header("x-github-api-version", "2022-11-28")
        .timeout(TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            tracing::info!(error = %e, "update check: GitHub did not answer");
            "GitHub could not be reached. Check the internet connection and try again.".to_owned()
        })?;
    let status = response.status().as_u16();
    match status {
        200 => {}
        // No published release yet.
        404 => return Ok(None),
        403 | 429 => {
            return Err("GitHub is limiting requests from this network for now. Try again in an hour.".to_owned());
        }
        other => return Err(format!("GitHub answered with an error ({other}). Try again later.")),
    }
    let body = response.text().await.map_err(|_| "GitHub's answer was cut off. Try again.".to_owned())?;
    parse_release(&body)
}

/// Reads GitHub's answer. Drafts and pre-releases are not offered (the
/// endpoint already leaves them out; this does not rely on it).
pub(crate) fn parse_release(body: &str) -> Result<Option<Release>, String> {
    let release: GithubRelease =
        serde_json::from_str(body).map_err(|_| "GitHub's answer could not be read.".to_owned())?;
    if release.draft || release.prerelease {
        return Ok(None);
    }
    let version = Version::parse(release.tag_name.trim())
        .ok_or_else(|| format!("The latest release is tagged \"{}\", which is not a version.", release.tag_name))?;
    Ok(Some(Release { version, published_at: release.published_at }))
}

/// Builds what the UI shows from the setting and the last check.
pub(crate) fn status(enabled: bool, current: &str, last: Option<&Checked>) -> UpdateStatus {
    let mut status = UpdateStatus {
        enabled,
        current: current.to_owned(),
        checked_at: None,
        latest: None,
        published_at: None,
        available: false,
        error: None,
    };
    let Some(checked) = last else { return status };
    status.checked_at = Some(kelume_security::iso_utc(checked.at_ms));
    match &checked.result {
        Ok(Some(release)) => {
            status.latest = Some(release.version.to_string());
            status.published_at = release.published_at.clone();
            status.available = Version::parse(current).is_some_and(|now| release.version > now);
        }
        Ok(None) => {}
        Err(message) => status.error = Some(message.clone()),
    }
    status
}

/// True when the "What's new" panel should open: the welcome screen is
/// done (a fresh install has nothing new to show) and this version's notes
/// have not been closed yet. Going back to an older version shows nothing.
pub(crate) fn show_whats_new(welcome_done: bool, current: &str, seen: Option<&str>) -> bool {
    if !welcome_done {
        return false;
    }
    match (Version::parse(current), seen.and_then(Version::parse)) {
        (Some(now), Some(seen)) => now > seen,
        // Upgraded from a version before 1.1.4, which did not record it.
        (Some(_), None) => true,
        (None, _) => false,
    }
}

/// Opens `url` in the default browser. `url` is always one built by
/// [`release_page`].
pub(crate) fn open_in_browser(url: &str) -> Result<(), ApiError> {
    #[cfg(windows)]
    let mut command = std::process::Command::new("explorer");
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");
    command.arg(url).spawn().map(drop).map_err(|e| {
        tracing::warn!(error = %e, "could not open the browser");
        ApiError::new(ErrorCode::InvalidInput, format!("The browser could not be opened. The page is {url}"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_parse_and_compare_as_numbers() {
        assert_eq!(Version::parse("v1.1.4"), Some(Version(1, 1, 4)));
        assert_eq!(Version::parse("1.10.0"), Some(Version(1, 10, 0)));
        assert!(Version(1, 10, 0) > Version(1, 9, 9));
        assert!(Version(2, 0, 0) > Version(1, 99, 99));
        for bad in ["", "v", "1.1", "1.1.4.1", "1.1.4-beta", "v1.1.x", "1..4", " 1.1.4", "+1.1.4", "1.1.4 "] {
            assert_eq!(Version::parse(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn reads_only_what_it_needs_from_github() {
        let body = r#"{"tag_name":"v1.2.0","draft":false,"prerelease":false,"published_at":"2026-12-20T09:00:00Z","body":"notes","html_url":"https://evil.example"}"#;
        let release = parse_release(body).unwrap().unwrap();
        assert_eq!(release.version, Version(1, 2, 0));
        assert_eq!(release.published_at.as_deref(), Some("2026-12-20T09:00:00Z"));
        let pre = r#"{"tag_name":"v1.3.0","prerelease":true,"published_at":null}"#;
        assert_eq!(parse_release(pre).unwrap(), None);
        assert!(parse_release(r#"{"tag_name":"nightly"}"#).unwrap_err().contains("nightly"));
        assert!(parse_release("<html>").is_err());
    }

    #[test]
    fn available_only_when_newer() {
        let checked = |v: Version| Checked { at_ms: 0, result: Ok(Some(Release { version: v, published_at: None })) };
        assert!(status(true, "1.1.4", Some(&checked(Version(1, 1, 5)))).available);
        assert!(!status(true, "1.1.4", Some(&checked(Version(1, 1, 4)))).available);
        assert!(!status(true, "1.1.4", Some(&checked(Version(1, 1, 3)))).available);
        let failed = Checked { at_ms: 0, result: Err("offline".into()) };
        let shown = status(true, "1.1.4", Some(&failed));
        assert_eq!((shown.available, shown.error.as_deref(), shown.latest), (false, Some("offline"), None));
        assert_eq!(status(false, "1.1.4", None).checked_at, None);
    }

    #[test]
    fn whats_new_after_an_upgrade_only() {
        assert!(!show_whats_new(false, "1.1.4", None), "fresh install: the welcome screen instead");
        assert!(show_whats_new(true, "1.1.4", None), "upgraded from 1.1.3 or earlier");
        assert!(show_whats_new(true, "1.1.5", Some("1.1.4")));
        assert!(!show_whats_new(true, "1.1.4", Some("1.1.4")));
        assert!(!show_whats_new(true, "1.1.3", Some("1.1.4")), "downgrade");
    }

    #[test]
    fn release_pages_are_built_not_taken() {
        assert_eq!(release_page(Some(Version(1, 2, 0))), "https://github.com/Minifire1/kelume/releases/tag/v1.2.0");
        assert_eq!(release_page(None), "https://github.com/Minifire1/kelume/releases");
        assert_eq!(
            latest_url(&Url::parse("https://api.github.com").unwrap()).as_str(),
            "https://api.github.com/repos/Minifire1/kelume/releases/latest"
        );
    }
}
