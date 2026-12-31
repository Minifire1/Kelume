//! Pictures in a note's Markdown (v1.4.1): `![alt](kelume-image:<id>)`.

use std::ops::Range;

use kelume_store::{IMAGE_ID_CHARS, IMAGE_SCHEME, ImageRow, image_ids};

/// Largest image kept, in bytes. A full-screen 4K screenshot is well below.
pub const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;

/// The type of an image from its first bytes, never from a name or from what
/// the sender claims. Only formats that cannot hold scripts.
pub fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// The file name an image gets in an export.
pub fn image_file_name(image: &ImageRow) -> String {
    let ext = match image.mime.as_str() {
        "image/jpeg" => "jpg",
        other => other.strip_prefix("image/").unwrap_or("png"),
    };
    format!("{}.{ext}", image.id)
}

/// One kept image shown in a text.
struct Shown<'a> {
    /// The whole `![alt](address)`.
    range: Range<usize>,
    alt: &'a str,
    address: Range<usize>,
    id: &'a str,
}

fn shown_images(text: &str) -> Vec<Shown<'_>> {
    let opening = format!("]({IMAGE_SCHEME}");
    let mut found = Vec::new();
    for (at, _) in text.match_indices(&opening) {
        let address = at + 2..at + opening.len() + IMAGE_ID_CHARS;
        let Some(id) = text.get(address.clone()).and_then(|a| image_ids(a).next()) else { continue };
        let line = text[..at].rfind('\n').map_or(0, |i| i + 1);
        let Some(start) = text[line..at].rfind("![").map(|i| line + i) else { continue };
        // Up to the bracket, past a title if there is one.
        let rest = text[address.end..].split('\n').next().unwrap_or("");
        let Some(close) = rest.find(')') else { continue };
        found.push(Shown { range: start..address.end + close + 1, alt: &text[start + 2..at], address, id });
    }
    found
}

/// Gives each kept image the address `file` returns for its id, or leaves it
/// when that is `None`.
pub fn with_image_files<E>(text: &str, mut file: impl FnMut(&str) -> Result<Option<String>, E>) -> Result<String, E> {
    let mut out = String::with_capacity(text.len());
    let mut from = 0;
    for image in shown_images(text) {
        if let Some(name) = file(image.id)? {
            out.push_str(&text[from..image.address.start]);
            out.push_str(&name);
            from = image.address.end;
        }
    }
    out.push_str(&text[from..]);
    Ok(out)
}

/// The text with each kept image as `[image: alt]`, for a reader that sees
/// only words: a model, a search snippet.
pub fn images_as_words(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut from = 0;
    for image in shown_images(text) {
        if image.range.start < from {
            continue;
        }
        out.push_str(&text[from..image.range.start]);
        let alt = image.alt.trim();
        out.push_str(&if alt.is_empty() { "[image]".to_owned() } else { format!("[image: {alt}]") });
        from = image.range.end;
    }
    out.push_str(&text[from..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn types_come_from_the_bytes() {
        assert_eq!(image_mime(b"\x89PNG\r\n\x1a\n...."), Some("image/png"));
        assert_eq!(image_mime(b"\xff\xd8\xff\xe0"), Some("image/jpeg"));
        assert_eq!(image_mime(b"GIF89a.."), Some("image/gif"));
        assert_eq!(image_mime(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(image_mime(b"RIFF\0\0\0\0WAVEfmt "), None);
        assert_eq!(image_mime(b"<svg onload=alert(1)>"), None);
        assert_eq!(image_mime(b""), None);
    }

    #[test]
    fn images_become_files_or_words() {
        let text = format!(
            "Look: ![a plan](kelume-image:{ID}) and ![](kelume-image:{ID} \"t\").\n[no](kelume-image:{ID})\n![web](https://x.y/z.png)"
        );
        let files = with_image_files(&text, |id| Ok::<_, ()>(Some(format!("images/{id}.png")))).unwrap();
        assert_eq!(
            files,
            format!(
                "Look: ![a plan](images/{ID}.png) and ![](images/{ID}.png \"t\").\n[no](kelume-image:{ID})\n![web](https://x.y/z.png)"
            )
        );
        assert_eq!(with_image_files(&text, |_| Ok::<_, ()>(None)).unwrap(), text);
        assert_eq!(
            images_as_words(&text),
            format!("Look: [image: a plan] and [image].\n[no](kelume-image:{ID})\n![web](https://x.y/z.png)")
        );
        assert_eq!(images_as_words("![é](kelume-image:é"), "![é](kelume-image:é");
    }
}
