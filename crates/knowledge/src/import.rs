//! Reading a Markdown file written elsewhere, such as in Obsidian (v1.4.3).
//!
//! Only text is worked on here; finding files and images is the caller's
//! job. What Kelume writes the same way is left exactly as it is. Changed
//! are: front matter (its tags are taken out, the rest is kept as a YAML
//! block), images, and links that name a file by its path.

use crate::links::outside_code;
use crate::{MAX_TITLE_CHARS, file_stem};

/// Image files that can be kept with a note.
pub const IMAGE_EXTENSIONS: [&str; 5] = ["png", "jpg", "jpeg", "gif", "webp"];
/// Other files Obsidian can show inside a note. Kelume cannot keep these.
const OTHER_EXTENSIONS: [&str; 20] = [
    "svg", "bmp", "avif", "pdf", "mp3", "wav", "m4a", "ogg", "flac", "3gp", "mp4", "webm", "ogv", "mov", "mkv",
    "canvas", "base", "zip", "docx", "xlsx",
];

/// A file read as a note.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct ImportedText {
    pub title: String,
    pub body: String,
    /// From the front matter, as written there.
    pub tags: Vec<String>,
    /// Files the text shows that were not found or cannot be kept. The text
    /// still names them.
    pub missing: Vec<String>,
}

/// Reads the file named `stem` (without `.md`). `image` keeps the image a
/// reference names and returns its address in Kelume, or `None`.
pub fn read_markdown(stem: &str, text: &str, mut image: impl FnMut(&str) -> Option<String>) -> ImportedText {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text).replace("\r\n", "\n");
    let (properties, rest) = front_matter(&text);
    let (tags, others) = take_tags(properties);

    let mut title: String = stem.trim().chars().take(MAX_TITLE_CHARS).collect();
    let mut rest = rest.trim_start_matches('\n');
    // Kelume's own export (and many tools) repeat the title as a heading. The
    // heading can hold signs a file name cannot.
    let (first, after) = rest.split_once('\n').unwrap_or((rest, ""));
    if let Some(heading) = first.strip_prefix("# ").map(str::trim)
        && heading.chars().count() <= MAX_TITLE_CHARS
        && file_stem(heading).to_lowercase() == stem.trim().to_lowercase()
    {
        title = heading.to_owned();
        rest = after.trim_start_matches('\n');
    }

    let mut missing = Vec::new();
    let mut body = String::with_capacity(rest.len());
    if !others.trim().is_empty() {
        body.push_str(&format!("```yaml\n{}\n```\n\n", others.trim_end()));
    }
    let mut from = 0;
    outside_code(rest, |at| {
        let part = &rest[at..];
        let (length, new) = if part.starts_with("![[") {
            embed(part, &mut image, &mut missing)?
        } else if part.starts_with("![") {
            shown_image(part, &mut image, &mut missing)?
        } else if part.starts_with("[[") {
            wiki_link(part)?
        } else {
            markdown_link(part)?
        };
        if let Some(new) = new {
            body.push_str(&rest[from..at]);
            body.push_str(&new);
            from = at + length;
        }
        Some(at + length)
    });
    body.push_str(&rest[from..]);
    ImportedText { title, body: body.trim_end().to_owned(), tags, missing }
}

/// What a piece of text becomes: its length, and the new text if it changes.
type Change = Option<(usize, Option<String>)>;

/// The YAML between `---` lines at the very top, and the text after it. A
/// `---` that only draws a line is not front matter.
fn front_matter(text: &str) -> (&str, &str) {
    let Some(inner) = text.strip_prefix("---\n") else { return ("", text) };
    let mut end = 0;
    for line in inner.split_inclusive('\n') {
        let bare = line.trim_end();
        if bare == "---" || bare == "..." {
            return (&inner[..end], &inner[end + line.len()..]);
        }
        let yaml = bare.is_empty() || bare.contains(':') || bare.starts_with([' ', '\t', '-', '#', ']', '}']);
        if !yaml {
            break;
        }
        end += line.len();
    }
    ("", text)
}

/// The tags, and the other properties as they were written.
fn take_tags(properties: &str) -> (Vec<String>, String) {
    let mut tags = Vec::new();
    let mut others = String::new();
    let mut in_tags = false;
    let mut add = |value: &str| {
        let value = value.trim().trim_matches(['"', '\'']).trim_start_matches('#').trim();
        if !value.is_empty() {
            tags.push(value.to_owned());
        }
    };
    for line in properties.lines() {
        let trimmed = line.trim();
        if in_tags && let Some(item) = trimmed.strip_prefix('-') {
            add(item);
            continue;
        }
        in_tags = false;
        let value = line.split_once(':').filter(|(key, _)| matches!(key.to_lowercase().as_str(), "tags" | "tag"));
        if let Some((_, value)) = value {
            let value = value.trim();
            in_tags = value.is_empty();
            match value.strip_prefix('[').and_then(|v| v.strip_suffix(']')) {
                Some(list) => list.split(',').for_each(&mut add),
                None => value.split([',', ' ']).for_each(&mut add),
            }
        } else {
            others.push_str(line);
            others.push('\n');
        }
    }
    (tags, others)
}

fn extension(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default()
}

/// `![[picture.png|caption]]`, or `![[Note]]`, which shows another note.
fn embed(part: &str, image: &mut impl FnMut(&str) -> Option<String>, missing: &mut Vec<String>) -> Change {
    let content = part[3..].split('\n').next()?;
    let content = &content[..content.find("]]")?];
    let length = content.len() + 5;
    let (target, label) = content.split_once('|').unwrap_or((content, ""));
    let target = target.trim_end_matches('\\').trim();
    let file = target.split('#').next().unwrap_or(target);
    let ext = extension(file);
    if IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        let Some(address) = image(file) else {
            missing.push(file.to_owned());
            return Some((length, None));
        };
        return Some((length, Some(format!("![{}]({address})", caption(label)))));
    }
    if OTHER_EXTENSIONS.contains(&ext.as_str()) {
        missing.push(file.to_owned());
        return Some((length, None));
    }
    // Kelume does not show a note inside another: a link takes its place.
    let link = &part[1..length];
    let (_, changed) = wiki_link(link)?;
    Some((length, Some(changed.unwrap_or_else(|| link.to_owned()))))
}

/// The text of an Obsidian caption, without a size such as `300` or `300x200`.
fn caption(label: &str) -> String {
    label
        .split('|')
        .map(str::trim)
        .filter(|l| l.is_empty() || !l.chars().all(|c| c.is_ascii_digit() || c == 'x'))
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .replace('[', "\\[")
        .replace(']', "\\]")
}

/// `![caption](images/picture.png)` with the address of a file.
fn shown_image(part: &str, image: &mut impl FnMut(&str) -> Option<String>, missing: &mut Vec<String>) -> Change {
    let (label, target, length) = inline(&part[1..])?;
    let length = length + 1;
    let Some(file) = file_path(target) else { return Some((length, None)) };
    let Some(address) = image(&file) else {
        missing.push(file);
        return Some((length, None));
    };
    // The caption is already Markdown; only a size after `|` goes.
    let label = match label.rsplit_once('|') {
        Some((text, size)) if !size.is_empty() && size.chars().all(|c| c.is_ascii_digit() || c == 'x') => text,
        _ => label,
    };
    Some((length, Some(format!("![{label}]({address})"))))
}

/// `[[folder/Note#Heading|text]]`: Kelume names a note by its title only.
fn wiki_link(part: &str) -> Change {
    let content = part[2..].split('\n').next()?;
    let content = &content[..content.find("]]")?];
    let length = content.len() + 4;
    let (target, label) = match content.find('|') {
        Some(bar) => content.split_at(bar),
        None => (content, ""),
    };
    let (path, heading) = match target.find('#') {
        Some(hash) => target.split_at(hash),
        None => (target, ""),
    };
    let name = path.rsplit('/').next().unwrap_or(path);
    let name = name.strip_suffix(".md").unwrap_or(name);
    if name == path || name.trim().is_empty() {
        return Some((length, None));
    }
    Some((length, Some(format!("[[{name}{heading}{label}]]"))))
}

/// `[text](Other%20note.md)`: a link to another file becomes a note link.
fn markdown_link(part: &str) -> Change {
    let (label, target, length) = inline(part)?;
    let (path, heading) = match target.find('#') {
        Some(hash) => target.split_at(hash),
        None => (target, ""),
    };
    let Some(file) = file_path(path).filter(|f| extension(f) == "md") else {
        // Past the opening bracket only: the text can hold an image.
        return None;
    };
    let name = file.rsplit('/').next().unwrap_or(&file);
    let name = &name[..name.len() - 3];
    let heading = decode(heading);
    if name.trim().is_empty() || format!("{name}{heading}{label}").contains(['[', ']', '|']) {
        return None;
    }
    let shown = if label == name && heading.is_empty() { String::new() } else { format!("|{label}") };
    Some((length, Some(format!("[[{name}{heading}{shown}]]"))))
}

/// `[label](target "title")` at the start of `part`: the label, the target
/// and the length of it all.
fn inline(part: &str) -> Option<(&str, &str, usize)> {
    let line = part.split('\n').next()?;
    let close = closing(line, '[', ']')?;
    let rest = &line[close + 1..];
    let end = closing(rest, '(', ')')?;
    let inner = rest[1..end].trim();
    let target = match inner.strip_prefix('<') {
        Some(quoted) => quoted.split('>').next()?,
        // Past a title: `picture.png "My title"`. Spaces in the address itself
        // are not Markdown, but common in files written by hand.
        None => inner.split(" \"").next()?.trim_end(),
    };
    Some((&line[1..close], target, close + 1 + end + 1))
}

/// Where the bracket that opens `text` is closed.
fn closing(text: &str, open: char, close: char) -> Option<usize> {
    if !text.starts_with(open) {
        return None;
    }
    let mut depth = 0;
    let mut escaped = false;
    for (at, c) in text.char_indices() {
        if escaped {
            escaped = false;
        } else if c == '\\' {
            escaped = true;
        } else if c == open {
            depth += 1;
        } else if c == close {
            depth -= 1;
            if depth == 0 {
                return Some(at);
            }
        }
    }
    None
}

/// The file a Markdown address names, or `None` for a web address.
fn file_path(target: &str) -> Option<String> {
    let scheme = target.find(':').is_some_and(|i| i > 1 && target[..i].chars().all(|c| c.is_ascii_alphanumeric()));
    let path = decode(target.split(['?', '#']).next()?).replace('\\', "/");
    (!scheme && !path.is_empty() && !path.starts_with("//")).then_some(path)
}

/// `%20` and the like as the characters they stand for.
fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let hex = (bytes[at] == b'%').then(|| text.get(at + 1..at + 3)).flatten();
        match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
            Some(byte) => {
                out.push(byte);
                at += 3;
            }
            None => {
                out.push(bytes[at]);
                at += 1;
            }
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(stem: &str, text: &str) -> ImportedText {
        read_markdown(stem, text, |file| file.ends_with("map.png").then(|| "kelume-image:ID".to_owned()))
    }

    #[test]
    fn plain_markdown_stays_as_it_is() {
        let text =
            "Some **bold** text, [web](https://x.y/a.md) and [[Ada|her]].\n\n![web](https://x.y/z.png)\n\n---\n\né";
        let note = read("Plan", text);
        assert_eq!((note.title.as_str(), note.body.as_str()), ("Plan", text));
        assert!(note.tags.is_empty() && note.missing.is_empty());
        assert_eq!(read("Empty", "").body, "");
        assert_eq!(read("Line", "---\nnot properties\n---\ntext").body, "---\nnot properties\n---\ntext");
    }

    #[test]
    fn front_matter_gives_tags_and_keeps_the_rest() {
        let note = read("A", "\u{feff}---\r\ntags: [work, \"road trip\", '#x/y']\r\n---\r\nText");
        assert_eq!(note.tags, ["work", "road trip", "x/y"]);
        assert_eq!(note.body, "Text");
        let note = read("A", "---\ntags:\n  - one\n  - two\ndate: 2026-01-02\naliases:\n  - Alpha\n---\n\nText\n");
        assert_eq!(note.tags, ["one", "two"]);
        assert_eq!(note.body, "```yaml\ndate: 2026-01-02\naliases:\n  - Alpha\n```\n\nText");
        assert_eq!(read("A", "---\ntag: one, two\n---").tags, ["one", "two"]);
    }

    #[test]
    fn a_heading_that_repeats_the_title_goes() {
        assert_eq!(read("Plans 2027 Q1", "# Plans: 2027/Q1?\n\nText").title, "Plans: 2027/Q1?");
        assert_eq!(read("Plans 2027 Q1", "# Plans: 2027/Q1?\n\nText").body, "Text");
        assert_eq!(read("Plan", "# Something else\n\nText").body, "# Something else\n\nText");
        assert_eq!(read(&"x".repeat(240), "").title.len(), MAX_TITLE_CHARS);
    }

    #[test]
    fn images_get_their_new_address() {
        let note = read(
            "A",
            "![[map.png]] ![[files/map.png|300]] ![[map.png|The map|300x200]] ![Old [map]](files/my%20map.png \"t\") \
             ![m|200](<my map.png>)",
        );
        assert_eq!(
            note.body,
            "![](kelume-image:ID) ![](kelume-image:ID) ![The map](kelume-image:ID) ![Old [map]](kelume-image:ID) \
             ![m](kelume-image:ID)"
        );
        let text = "![[gone.png]] ![[doc.pdf]] ![x](../gone.jpg)";
        let note = read("A", text);
        assert_eq!(note.body, text, "what is missing is still named");
        assert_eq!(note.missing, ["gone.png", "doc.pdf", "../gone.jpg"]);
    }

    #[test]
    fn links_name_notes_by_title() {
        for (written, imported) in [
            ("[[people/Ada]]", "[[Ada]]"),
            ("[[people/Ada#Life|her]]", "[[Ada#Life|her]]"),
            ("[[#Here]] and [[Ada]]", "[[#Here]] and [[Ada]]"),
            ("![[people/Ada]]", "[[Ada]]"),
            ("![[Version 1.2]]", "[[Version 1.2]]"),
            ("[her](people/Ada%20L.md)", "[[Ada L|her]]"),
            ("[Ada](Ada.md) [x](Ada.md#Her%20life)", "[[Ada]] [[Ada#Her life|x]]"),
            ("[![m](map.png)](Ada.md)", "[![m](kelume-image:ID)](Ada.md)"),
            ("- [ ] task [not a link] (a.md)", "- [ ] task [not a link] (a.md)"),
        ] {
            assert_eq!(read("A", written).body, imported, "{written}");
        }
    }

    #[test]
    fn code_is_left_alone() {
        let text = "`![[map.png]]` and\n\n```\n[[a/b]] ![x](map.png)\n```\n\n\\![[a/b]]";
        assert_eq!(read("A", text).body, "`![[map.png]]` and\n\n```\n[[a/b]] ![x](map.png)\n```\n\n\\![[b]]");
    }

    #[test]
    fn odd_text_never_panics() {
        for text in ["![[", "[[é", "![é](", "[](", "%", "![a](%é)", "[a](b.md", "---\n", "![[é|", "[é](é.md)", "\\é[["]
        {
            read("é", text);
        }
    }
}
