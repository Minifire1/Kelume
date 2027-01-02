//! `[[wikilinks]]` between notes (v1.4.0), written as Obsidian writes them:
//! `[[Title]]`, `[[Title|shown text]]` and `[[Title#Heading]]`.
//!
//! A link names a note by its title, ignoring case. Nothing about links is
//! stored: they are read from the notes' text, so an import, a restored
//! version or a merge can never leave them out of step. The note editor
//! follows the same rules (`apps/desktop/src/notes/wikilinks.ts`).

use std::collections::HashMap;
use std::ops::Range;

/// One link in a note's Markdown.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WikiLink {
    /// The whole link, brackets included.
    pub range: Range<usize>,
    /// The note it names (with `#Heading`, if written), without spaces around.
    pub target: Range<usize>,
    /// What a reader sees: the text after `|`, or else the target.
    pub shown: Range<usize>,
}

/// `range` without the white space at its ends.
fn trimmed(text: &str, range: Range<usize>) -> Range<usize> {
    let part = &text[range.clone()];
    let start = range.start + (part.len() - part.trim_start().len());
    start..start + part.trim().len()
}

/// The link starting at `at`, where `text` has `[[`.
fn link_at(text: &str, at: usize) -> Option<WikiLink> {
    let inner = at + 2;
    let line = text[inner..].split('\n').next().unwrap_or("");
    let mut close = line.find("]]")?;
    // `[[Plan [draft]]]`: the title itself ends in a bracket.
    if line[close + 2..].starts_with(']') {
        close += 1;
    }
    let content = &line[..close];
    if content.contains("[[") || (content.starts_with('[') && !content.contains(']')) {
        return None; // the link, if any, starts at the inner brackets
    }
    let end = inner + close;
    let bar = content.find('|').map(|i| inner + i);
    let target = trimmed(text, inner..bar.unwrap_or(end));
    let alias = bar.map(|b| trimmed(text, b + 1..end)).filter(|r| !r.is_empty());
    let shown = alias.unwrap_or_else(|| target.clone());
    (!target.is_empty()).then_some(WikiLink { range: at..end + 2, target, shown })
}

/// Every link in the text, in order. Code is not read for links.
pub(crate) fn wiki_links(text: &str) -> Vec<WikiLink> {
    let mut links = Vec::new();
    outside_code(text, |at| {
        let link = text[at..].starts_with("[[").then(|| link_at(text, at)).flatten()?;
        let end = link.range.end;
        links.push(link);
        Some(end)
    });
    links
}

/// Calls `visit` with the place of every `[` (or `![`) that is neither in
/// code nor escaped. It returns where to go on, or `None` for the next one.
pub(crate) fn outside_code(text: &str, mut visit: impl FnMut(usize) -> Option<usize>) {
    let bytes = text.as_bytes();
    let mut fence: Option<(u8, usize)> = None;
    let mut skip_to = 0; // the end of inline code that runs over several lines
    let mut line_start = 0;
    for line in text.split_inclusive('\n') {
        let start = line_start;
        line_start += line.len();
        let lead = line.trim_start();
        let mark = lead.bytes().next().filter(|b| matches!(b, b'`' | b'~'));
        let run = mark.map_or(0, |m| lead.bytes().take_while(|b| *b == m).count());
        if let Some((open, length)) = fence {
            if mark == Some(open) && run >= length && lead[run..].trim().is_empty() {
                fence = None;
            }
            continue;
        }
        if start >= skip_to
            && let Some(m) = mark
            && run >= 3
            && !(m == b'`' && lead[run..].contains('`'))
        {
            fence = Some((m, run));
            continue;
        }
        let mut at = start.max(skip_to);
        while at < line_start {
            match bytes[at] {
                b'\\' => at += 2,
                b'`' => {
                    let run = bytes[at..].iter().take_while(|b| **b == b'`').count();
                    at = code_end(text, at + run, run).unwrap_or(at + run);
                }
                b'[' => at = visit(at).unwrap_or(at + 1),
                b'!' if bytes.get(at + 1) == Some(&b'[') => at = visit(at).unwrap_or(at + 1),
                _ => at += 1,
            }
        }
        skip_to = at;
    }
}

/// Where inline code opened by `run` backticks ends, if it is closed before
/// the paragraph is over.
fn code_end(text: &str, from: usize, run: usize) -> Option<usize> {
    let paragraph = text[from..].find("\n\n").map_or(text.len(), |i| from + i);
    let bytes = &text.as_bytes()[..paragraph];
    let mut at = from;
    while at < bytes.len() {
        let here = bytes[at..].iter().take_while(|b| **b == b'`').count();
        if here == run {
            return Some(at + run);
        }
        at += here.max(1);
    }
    None
}

/// `text` with every link replaced by what a reader sees.
pub(crate) fn shown_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut from = 0;
    for link in wiki_links(text) {
        out.push_str(&text[from..link.range.start]);
        out.push_str(&text[link.shown]);
        from = link.range.end;
    }
    out.push_str(&text[from..]);
    out
}

/// Titles are compared without case and with runs of spaces as one.
fn key(title: &str) -> String {
    title.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Whether a link can be written for this title at all.
pub(crate) fn can_link_to(title: &str) -> bool {
    let written = format!("[[{title}]]");
    let links = wiki_links(&written);
    links.len() == 1 && links[0].range == (0..written.len()) && written[links[0].target.clone()] == *title
}

/// Which note each title means. Of several notes with one title, links go
/// to the oldest, so a link does not change its meaning when a note is
/// edited or a newer one gets the same title.
pub(crate) struct Titles<'a>(HashMap<String, (i64, &'a str)>);

impl<'a> Titles<'a> {
    /// From each note's id, title and creation time.
    pub fn new(notes: impl IntoIterator<Item = (&'a str, &'a str, i64)>) -> Self {
        let mut by_title: HashMap<String, (i64, &'a str)> = HashMap::new();
        for (id, title, created) in notes {
            let entry = by_title.entry(key(title)).or_insert((created, id));
            *entry = (*entry).min((created, id));
        }
        Self(by_title)
    }

    pub fn note(&self, title: &str) -> Option<&'a str> {
        self.0.get(&key(title)).map(|(_, id)| *id)
    }

    /// The note a link's target means, and how many of the target's bytes
    /// name it: a title may hold a `#`, so the whole target is tried first,
    /// then what comes before each `#`, from the last one.
    pub fn resolve(&self, target: &str) -> Option<(&'a str, usize)> {
        let mut name = target;
        loop {
            if let Some(id) = self.note(name) {
                return Some((id, name.trim_end().len()));
            }
            name = &name[..name.rfind('#')?];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(text: &str) -> Vec<(&str, &str)> {
        wiki_links(text).into_iter().map(|l| (&text[l.target], &text[l.shown])).collect()
    }

    #[test]
    fn links_are_read_with_their_shown_text() {
        assert_eq!(
            found("See [[Trip]], [[ Trip | the plan ]] and [[Trip#Day 1]].\n[[Caf\u{e9} \u{1f600}]]"),
            [
                ("Trip", "Trip"),
                ("Trip", "the plan"),
                ("Trip#Day 1", "Trip#Day 1"),
                ("Caf\u{e9} \u{1f600}", "Caf\u{e9} \u{1f600}")
            ]
        );
        assert_eq!(found("[[Plan [draft]]] and [[[Odd]]"), [("Plan [draft]", "Plan [draft]"), ("Odd", "Odd")]);
        assert_eq!(found("[[Trip|]]"), [("Trip", "Trip")]);
    }

    #[test]
    fn what_is_not_a_link_is_left_alone() {
        assert!(found("[[]] [[ ]] [[|x]] [Trip] [[open\nend]] \\[[Trip]] [[never closed").is_empty());
        assert_eq!(found("[[a [[Trip]]"), [("Trip", "Trip")]);
    }

    #[test]
    fn code_holds_no_links() {
        assert!(found("`[[A]]` ``x ` [[B]]``\n\n```md\n[[C]]\n```\n~~~\n[[D]]\n```\n[[E]]\n~~~").is_empty());
        assert_eq!(found("`open [[A]]\n\n```\nx\n```\n[[B]] ` \u{e9}"), [("A", "A"), ("B", "B")]);
        assert_eq!(found("`code\nover lines [[A]]` [[B]]\n[[C]]"), [("B", "B"), ("C", "C")]);
        assert!(found("ends in a backslash \\").is_empty());
    }

    #[test]
    fn titles_mean_the_oldest_note_and_may_hold_a_hash() {
        let titles = Titles::new([("new", "Trip", 5), ("old", "trip", 1), ("c", "C# notes", 2)]);
        assert_eq!(titles.resolve("TRIP"), Some(("old", 4)));
        assert_eq!(titles.resolve("Trip #Day 1#Morning"), Some(("old", 4)));
        assert_eq!(titles.resolve("c#  Notes"), Some(("c", 9)));
        assert_eq!(titles.resolve("C# notes#Setup"), Some(("c", 8)));
        assert_eq!(titles.resolve("#Day 1"), None);
        assert_eq!(titles.resolve("Nothing"), None);
    }

    #[test]
    fn some_titles_cannot_be_linked() {
        for title in ["Trip", "C# notes", "Plan [draft]", "a]b"] {
            assert!(can_link_to(title), "{title}");
        }
        for title in ["a|b", "a]]b", "[[a", "a[[b"] {
            assert!(!can_link_to(title), "{title}");
        }
    }

    #[test]
    fn the_shown_text_replaces_the_brackets() {
        assert_eq!(shown_text("Ask [[Ada|her]] about [[Trip]] `[[x]]`"), "Ask her about Trip `[[x]]`");
    }
}
