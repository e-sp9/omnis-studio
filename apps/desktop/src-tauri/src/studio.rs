//! Where "Web Studio を開く" goes.
//!
//! Every build opens the production site. `OMNIS_STUDIO_URL`, read once at
//! start-up, points it at another Web Studio (a local `pnpm web`, a preview
//! deployment). That value is checked here before anything is opened:
//!
//! - `https://` with a host name (labels of letters, digits and inner
//!   hyphens, after IDNA) or an IP address, or `http://` on `localhost` /
//!   `127.0.0.1` (any port) is used as given, after URL normalisation.
//! - Anything else is refused: other schemes (`javascript:`, `file:`,
//!   `data:`, `tauri:`, custom schemes), plain `http://` to another host,
//!   hosts such as `.` or `-`, user names or passwords, spaces, control
//!   characters and invisible ones (soft hyphen, zero-width space, BOM).
//!   The production site is opened instead and the tray shows why.
//!
//! The opener always receives the normalised `Url`, never the raw text, and
//! no command takes a URL from the web view.
use std::net::Ipv4Addr;
use url::{Host, Url};

pub const PRODUCTION: &str = "https://omnis-studio.e-sp9.dev/";
pub const ENV: &str = "OMNIS_STUDIO_URL";
const MAX_LEN: usize = 2048;
const SPACES: &str = "空白、制御文字、見えない文字を含む URL は使えません。";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub url: Url,
    // Why OMNIS_STUDIO_URL was not used, if it was set and refused
    pub note: Option<String>,
}

fn production() -> Url {
    Url::parse(PRODUCTION).expect("the production URL parses")
}

// The authority of `raw` as written, before any normalisation. Url drops an
// empty user name, so "https://@example.com" would look clean afterwards.
fn raw_authority(raw: &str) -> &str {
    let rest = raw.split_once(':').map_or("", |(_, r)| r);
    let rest = rest.trim_start_matches(['/', '\\']);
    let end = rest.find(['/', '\\', '?', '#']).unwrap_or(rest.len());
    &rest[..end]
}

// Characters that print as nothing. The URL parser drops some of them (a
// soft hyphen in a host), so a value could open somewhere other than it reads.
fn invisible(c: char) -> bool {
    matches!(c,
        '\u{AD}' | '\u{34F}' | '\u{61C}' | '\u{115F}' | '\u{1160}' | '\u{17B4}' | '\u{17B5}' | '\u{180B}'..='\u{180F}'
        | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{3164}' | '\u{FE00}'..='\u{FE0F}'
        | '\u{FEFF}' | '\u{FFA0}' | '\u{FFF0}'..='\u{FFFB}' | '\u{1BCA0}'..='\u{1BCA3}' | '\u{1D173}'..='\u{1D17A}' | '\u{E0000}'..='\u{E0FFF}')
}

// A DNS name as the parser leaves it (lower case, IDNA applied): labels of
// a-z, 0-9 and hyphens, none empty, none starting or ending with a hyphen
fn host_name(d: &str) -> bool {
    d.len() <= 253
        && d.split('.').all(|l| {
            !l.is_empty() && l.len() <= 63 && !l.starts_with('-') && !l.ends_with('-') && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

pub fn check(raw: &str) -> Result<Url, String> {
    if raw.len() > MAX_LEN {
        return Err(format!("URL が長すぎます（{MAX_LEN} 文字まで）。"));
    }
    // The URL parser would quietly drop tabs, line breaks and leading or
    // trailing spaces; refuse them instead of guessing what was meant
    if raw.chars().any(|c| c.is_whitespace() || c.is_control() || invisible(c)) {
        return Err(SPACES.into());
    }
    let url = Url::parse(raw).map_err(|e| format!("URL として読み取れません（{e}）。"))?;
    if !url.username().is_empty() || url.password().is_some() || raw_authority(raw).contains('@') {
        return Err("ユーザー名やパスワードを含む URL は使えません。".into());
    }
    match url.scheme() {
        "https" => match url.host() {
            Some(Host::Domain(d)) if host_name(d) => Ok(url),
            Some(Host::Ipv4(_) | Host::Ipv6(_)) => Ok(url),
            _ => Err("https の URL には正しいホスト名が要ります（例: https://example.com）。".into()),
        },
        "http" => match url.host() {
            Some(Host::Domain("localhost")) => Ok(url),
            Some(Host::Ipv4(ip)) if ip == Ipv4Addr::LOCALHOST => Ok(url),
            _ => Err("http が使えるのは localhost と 127.0.0.1 だけです。ほかは https にしてください。".into()),
        },
        other => Err(format!(
            "{other}: の URL は開けません。https か、開発用の http://localhost を指定してください。"
        )),
    }
}

// `env`: the value of OMNIS_STUDIO_URL. Unset or empty opens production.
pub fn resolve(env: Option<&str>) -> Target {
    match env {
        None | Some("") => Target { url: production(), note: None },
        Some(raw) => match check(raw) {
            Ok(url) => Target { url, note: None },
            Err(why) => Target {
                url: production(),
                note: Some(format!("{ENV} を使わず、本番の Web Studio を開きます。{why}")),
            },
        },
    }
}

pub fn from_env() -> Target {
    match std::env::var(ENV) {
        Ok(v) => resolve(Some(&v)),
        Err(std::env::VarError::NotPresent) => resolve(None),
        Err(std::env::VarError::NotUnicode(_)) => Target {
            url: production(),
            note: Some(format!("{ENV} を使わず、本番の Web Studio を開きます。UTF-8 の文字列ではありません。")),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn production_is_https_and_passes_its_own_check() {
        let t = resolve(None);
        assert_eq!(t.url.as_str(), PRODUCTION);
        assert_eq!(t.note, None);
        assert_eq!(check(PRODUCTION).unwrap().as_str(), PRODUCTION);
        assert_eq!(resolve(Some("")), t);
    }

    #[test]
    fn accepts_https_hosts_and_local_http() {
        for (raw, opened) in [
            ("https://example.com", "https://example.com/"),
            ("https://preview.omnis-studio.e-sp9.dev/?demo=connected#x", "https://preview.omnis-studio.e-sp9.dev/?demo=connected#x"),
            ("https://example.com:8443/studio", "https://example.com:8443/studio"),
            ("https://192.0.2.10/", "https://192.0.2.10/"),
            ("http://localhost:5173", "http://localhost:5173/"),
            ("http://localhost:5173/?demo=connected", "http://localhost:5173/?demo=connected"),
            ("http://localhost", "http://localhost/"),
            ("http://127.0.0.1:5173", "http://127.0.0.1:5173/"),
            // Normalised by the URL parser to the same loopback host
            ("HTTP://LOCALHOST:5173", "http://localhost:5173/"),
            ("http://127.1:5173", "http://127.0.0.1:5173/"),
            // Extra slashes are dropped; what opens is the host after them
            ("https:///example.com", "https://example.com/"),
        ] {
            let t = resolve(Some(raw));
            assert_eq!(t.url.as_str(), opened, "{raw}");
            assert_eq!(t.note, None, "{raw}");
        }
    }

    #[test]
    fn refuses_other_schemes() {
        for raw in [
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            "javascript://localhost/%0Aalert(1)",
            "file:///etc/passwd",
            "file://localhost/Users",
            "data:text/html,<script>alert(1)</script>",
            "tauri://localhost",
            "ipc://localhost",
            "asset://localhost/x",
            "omnis://open",
            "vscode://file/x",
            "x-apple.systempreferences:com.apple.preference",
            "ftp://example.com",
            "ws://localhost:5173",
            "wss://example.com",
            "blob:https://example.com/1",
            "about:blank",
            "mailto:someone@example.com",
        ] {
            let e = check(raw).unwrap_err();
            assert!(e.contains("開けません") || e.contains("ユーザー名"), "{raw}: {e}");
            let t = resolve(Some(raw));
            assert_eq!(t.url.as_str(), PRODUCTION, "{raw}");
            assert!(t.note.unwrap().starts_with("OMNIS_STUDIO_URL を使わず"), "{raw}");
        }
    }

    #[test]
    fn refuses_plain_http_to_other_hosts() {
        for raw in [
            "http://example.com",
            "http://omnis-studio.e-sp9.dev",
            "http://192.168.0.10:5173",
            "http://0.0.0.0:5173",
            "http://[::1]:5173",
            "http://localhost.:5173",
            "http://localhost.example.com",
            "http://127.0.0.1.nip.io:5173",
        ] {
            assert!(check(raw).unwrap_err().starts_with("http が使えるのは"), "{raw}");
        }
    }

    #[test]
    fn refuses_user_names_and_passwords() {
        for raw in [
            "https://user:pass@example.com",
            "https://user@example.com",
            "https://@example.com",
            "https://:@example.com",
            "https:@example.com",
            "https://omnis-studio.e-sp9.dev@example.com",
            "http://user@localhost:5173",
            "http://localhost:5173@example.com",
        ] {
            assert_eq!(check(raw).unwrap_err(), "ユーザー名やパスワードを含む URL は使えません。", "{raw}");
        }
        // An @ after the host is part of the path, not a user name
        assert!(check("https://example.com/@team").is_ok());
    }

    #[test]
    fn refuses_spaces_control_characters_and_non_urls() {
        for raw in [
            " https://example.com",
            "https://example.com ",
            "https://exa mple.com",
            "https://example.com/\n",
            "https://example.com/\r\njavascript:alert(1)",
            "https://example.com/\t",
            "\u{0}https://example.com",
            "https://example.com/\u{7f}",
            "https://example.com/\u{85}",
            "https://example.com/\u{2028}",
            "https://example.com/\u{3000}",
        ] {
            assert_eq!(check(raw).unwrap_err(), SPACES, "{raw:?}");
        }
        for raw in ["", "example.com", "//example.com", "https://", "http://", "localhost:5173"] {
            assert!(check(raw).is_err(), "{raw}");
            assert_eq!(resolve(Some(raw)).url.as_str(), PRODUCTION, "{raw}");
        }
        let long = format!("https://example.com/{}", "a".repeat(MAX_LEN));
        assert!(check(&long).unwrap_err().contains("長すぎます"));
    }

    #[test]
    fn refuses_hosts_that_are_not_names() {
        for raw in [
            "https://.",
            "https://-",
            "https://..",
            "https://./x",
            "https://-example.com",
            "https://example-.com",
            "https://exa..mple.com",
            "https://.example.com",
            "https://example.com.",
            "https://exa_mple.com",
            "https://exa*mple.com",
            &format!("https://{}.com", "a".repeat(64)),
        ] {
            let e = check(raw).map(|u| u.to_string()).unwrap_err();
            assert!(e.starts_with("https の URL には正しいホスト名が要ります") || e.starts_with("URL として読み取れません"), "{raw}: {e}");
            assert_eq!(resolve(Some(raw)).url.as_str(), PRODUCTION, "{raw}");
        }
        // Names that are fine, including international ones after IDNA
        for (raw, opened) in [
            ("https://a-b.example.com", "https://a-b.example.com/"),
            ("https://xn--r8jz45g.jp", "https://xn--r8jz45g.jp/"),
            ("https://例え.jp", "https://xn--r8jz45g.jp/"),
            ("https://localhost:8443", "https://localhost:8443/"),
            ("https://[2001:db8::1]/", "https://[2001:db8::1]/"),
        ] {
            assert_eq!(check(raw).unwrap().as_str(), opened, "{raw}");
        }
    }

    #[test]
    fn refuses_invisible_characters() {
        for c in ['\u{AD}', '\u{FEFF}', '\u{200B}', '\u{200C}', '\u{200D}', '\u{2060}', '\u{202E}', '\u{180E}', '\u{FE0F}', '\u{E0001}'] {
            for raw in [format!("https://exa{c}mple.com"), format!("{c}https://example.com"), format!("https://example.com/{c}"), format!("http://local{c}host:5173")] {
                assert_eq!(check(&raw).unwrap_err(), SPACES, "{raw:?}");
                assert_eq!(resolve(Some(&raw)).url.as_str(), PRODUCTION);
            }
        }
    }

    #[test]
    fn localhost_detection_reads_the_authority_as_written() {
        assert_eq!(raw_authority("https://user@example.com/x?y#z"), "user@example.com");
        assert_eq!(raw_authority("https:\\\\example.com\\x"), "example.com");
        assert_eq!(raw_authority("https:@example.com"), "@example.com");
        assert_eq!(raw_authority("https://example.com"), "example.com");
    }
}
