//! Finding near-identical notes and joining their texts (v1.3.5).
//!
//! Two notes are compared by the pairs of neighbouring words in their text,
//! ignoring case, punctuation and Markdown marks: the share of pairs they
//! have in common, out of all the pairs in either (Jaccard similarity).
//! Titles do not count, since a copy is often renamed. Everything runs on
//! this PC with no model.

use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};

/// The share of word pairs two notes must have in common to be reported.
pub const SIMILAR_FROM: f64 = 0.8;

/// A text's word pairs, hashed, sorted and each once. A text of one word
/// has that word; a text with no words has nothing.
fn word_pairs(text: &str) -> Vec<u64> {
    let words: Vec<String> =
        text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect();
    let hash = |pair: &[String]| {
        let mut hasher = DefaultHasher::new();
        pair.hash(&mut hasher);
        hasher.finish()
    };
    let mut pairs: Vec<u64> = match words.len() {
        0 => Vec::new(),
        1 => vec![hash(&words)],
        _ => words.windows(2).map(hash).collect(),
    };
    pairs.sort_unstable();
    pairs.dedup();
    pairs
}

/// The share of pairs in both, out of the pairs in either. Both sorted.
fn share(a: &[u64], b: &[u64]) -> f64 {
    let (mut i, mut j, mut both) = (0, 0, 0usize);
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            std::cmp::Ordering::Equal => {
                both += 1;
                i += 1;
                j += 1;
            }
        }
    }
    let either = a.len() + b.len() - both;
    if either == 0 { 0.0 } else { both as f64 / either as f64 }
}

/// How alike two texts are, in whole percent. 100 only for the same text
/// (spaces around it aside), so "identical" is never said of texts that
/// differ in a comma.
pub fn percent_alike(a: &str, b: &str) -> u32 {
    if a.trim() == b.trim() {
        return 100;
    }
    ((share(&word_pairs(a), &word_pairs(b)) * 100.0) as u32).min(99)
}

/// Groups the texts that are near-identical, as indexes into `texts`. A
/// text joins a group when it is close to at least one text in it. Groups
/// and their members keep the order of `texts`; texts with no words, or
/// like no other, are left out.
pub fn similar_groups(texts: &[&str]) -> Vec<Vec<usize>> {
    let sets: Vec<Vec<u64>> = texts.iter().map(|t| word_pairs(t)).collect();
    let mut leader: Vec<usize> = (0..texts.len()).collect();
    fn find(leader: &mut [usize], mut i: usize) -> usize {
        while leader[i] != i {
            leader[i] = leader[leader[i]];
            i = leader[i];
        }
        i
    }

    // Comparing every note with every other is slow with thousands of them.
    // Put every set in one same order; two sets that share enough must then
    // also share one of their first `len - ceil(SIMILAR_FROM * len) + 1`
    // entries, so only notes that meet in this index are compared. Nothing
    // is missed. The order is rarest first, so few unrelated notes meet.
    let mut uses: HashMap<u64, u32> = HashMap::new();
    for pair in sets.iter().flatten() {
        *uses.entry(*pair).or_default() += 1;
    }
    let mut index: HashMap<u64, Vec<usize>> = HashMap::new();
    for (i, set) in sets.iter().enumerate() {
        if set.is_empty() {
            continue;
        }
        let first = set.len() - (SIMILAR_FROM * set.len() as f64).ceil() as usize + 1;
        let mut rarest = set.clone();
        rarest.sort_unstable_by_key(|pair| (uses[pair], *pair));
        let mut met: HashSet<usize> = HashSet::new();
        for pair in &rarest[..first.min(set.len())] {
            let seen = index.entry(*pair).or_default();
            met.extend(seen.iter().copied());
            seen.push(i);
        }
        for j in met {
            let (small, large) = (set.len().min(sets[j].len()), set.len().max(sets[j].len()));
            if (small as f64) < SIMILAR_FROM * large as f64 || share(set, &sets[j]) < SIMILAR_FROM {
                continue;
            }
            let (a, b) = (find(&mut leader, i), find(&mut leader, j));
            leader[a.max(b)] = a.min(b);
        }
    }

    let mut groups: Vec<Vec<usize>> = vec![Vec::new(); texts.len()];
    for (i, set) in sets.iter().enumerate() {
        if !set.is_empty() {
            let at = find(&mut leader, i);
            groups[at].push(i);
        }
    }
    groups.retain(|g| g.len() > 1);
    groups
}

/// A run of lines with no blank line between them. A fenced code block is
/// one block, blank lines included.
fn blocks(text: &str) -> Vec<Vec<&str>> {
    let mut out: Vec<Vec<&str>> = Vec::new();
    let mut block: Vec<&str> = Vec::new();
    let mut fence: Option<&str> = None;
    for line in text.lines() {
        let mark = ["```", "~~~"].into_iter().find(|m| line.trim_start().starts_with(m));
        match (fence, mark) {
            (Some(open), Some(mark)) if open == mark => {
                block.push(line);
                fence = None;
                out.push(std::mem::take(&mut block));
            }
            (Some(_), _) => block.push(line),
            (None, Some(mark)) => {
                if !block.is_empty() {
                    out.push(std::mem::take(&mut block));
                }
                fence = Some(mark);
                block.push(line);
            }
            (None, None) if line.trim().is_empty() => {
                if !block.is_empty() {
                    out.push(std::mem::take(&mut block));
                }
            }
            (None, None) => block.push(line),
        }
    }
    if !block.is_empty() {
        out.push(block);
    }
    out
}

/// Code blocks and tables only make sense whole.
fn is_whole(block: &[&str]) -> bool {
    let first = block[0].trim_start();
    first.starts_with("```") || first.starts_with("~~~") || first.starts_with('|')
}

/// What `other` says that `kept` does not: the lines of `other` that are not
/// in `kept` word for word, with code blocks and tables taken whole. `None`
/// if there is nothing.
pub fn only_in_other(kept: &str, other: &str) -> Option<String> {
    let kept_lines: HashSet<&str> = kept.lines().map(str::trim).collect();
    let kept_whole: HashSet<Vec<&str>> = blocks(kept).into_iter().filter(|b| is_whole(b)).collect();
    let mut out: Vec<String> = Vec::new();
    for block in blocks(other) {
        if is_whole(&block) {
            if !kept_whole.contains(&block) {
                out.push(block.join("\n"));
            }
            continue;
        }
        let new: Vec<&str> = block.into_iter().filter(|line| !kept_lines.contains(line.trim())).collect();
        if !new.is_empty() {
            out.push(new.join("\n"));
        }
    }
    if out.is_empty() { None } else { Some(out.join("\n\n")) }
}

/// `kept` with an addition from another note under a heading naming it.
pub fn with_addition(kept: &str, title: &str, addition: &str) -> String {
    let kept = kept.trim_end();
    let gap = if kept.is_empty() { "" } else { "\n\n" };
    format!("{kept}{gap}## From \u{201c}{title}\u{201d}\n\n{addition}\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLAN: &str = "# Trip plan\n\nBook the train to Turin for Friday morning and tell Ada.\n\n- pack the charger\n- bring the blue folder\n- water the plants before leaving";

    #[test]
    fn finds_copies_and_small_edits_but_not_other_notes() {
        let edited = PLAN.replace("Friday", "Saturday");
        let reformatted = PLAN.replace("- ", "* ").to_uppercase();
        let other = "Shopping: milk, bread, a new lamp for the desk and two boxes of tea.";
        let texts = [PLAN, other, edited.as_str(), "", reformatted.as_str(), ""];
        assert_eq!(similar_groups(&texts), [vec![0, 2, 4]], "empty notes are never duplicates");
        assert_eq!(percent_alike(PLAN, &format!("\n{PLAN}\n")), 100);
        assert_eq!(percent_alike(PLAN, &reformatted), 99, "alike in every word, yet not the same text");
        assert!((80..99).contains(&percent_alike(PLAN, &edited)));
        assert_eq!(percent_alike(PLAN, other), 0);
    }

    #[test]
    fn short_texts_must_match_closely() {
        assert_eq!(similar_groups(&["Call Bob", "call bob!", "Call Ann"]), [vec![0, 1]]);
        assert_eq!(similar_groups(&["milk", "Milk", "bread"]), [vec![0, 1]]);
    }

    /// The index must give the same answer as comparing every pair.
    #[test]
    fn the_index_misses_nothing() {
        let mut seed = 7u64;
        let mut next = |n: u64| {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 33) % n
        };
        let mut texts: Vec<String> = Vec::new();
        for i in 0..150usize {
            let mut words: Vec<String> = if i % 3 == 0 || texts.is_empty() {
                (0..next(60) + 1).map(|_| format!("w{}", next(40))).collect()
            } else {
                let from = next(texts.len() as u64) as usize;
                texts[from].split(' ').map(str::to_owned).collect()
            };
            for _ in 0..next(5) {
                let at = next(words.len() as u64) as usize;
                words[at] = format!("w{}", next(40));
            }
            texts.push(words.join(" "));
        }
        let texts: Vec<&str> = texts.iter().map(String::as_str).collect();
        let sets: Vec<_> = texts.iter().map(|t| word_pairs(t)).collect();
        let mut group: Vec<usize> = (0..texts.len()).collect();
        for i in 0..texts.len() {
            for j in 0..i {
                if share(&sets[i], &sets[j]) >= SIMILAR_FROM {
                    let (from, to) = (group[i].max(group[j]), group[i].min(group[j]));
                    group.iter_mut().filter(|g| **g == from).for_each(|g| *g = to);
                }
            }
        }
        let expected: Vec<Vec<usize>> = (0..texts.len())
            .map(|g| (0..texts.len()).filter(|i| group[*i] == g).collect::<Vec<_>>())
            .filter(|g| g.len() > 1)
            .collect();
        assert!(expected.len() > 5, "the sample has groups to find");
        assert_eq!(similar_groups(&texts), expected);
    }

    #[test]
    fn takes_only_what_the_kept_text_lacks() {
        assert_eq!(only_in_other(PLAN, PLAN), None);
        let other =
            PLAN.replace("- pack the charger", "- pack the charger\n- call the hotel") + "\n\nAsk about parking.";
        assert_eq!(only_in_other(PLAN, &other).unwrap(), "- call the hotel\n\nAsk about parking.");
    }

    #[test]
    fn code_and_tables_are_taken_whole() {
        let kept = "Setup\n\n```sh\nmake\n\nmake test\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |";
        assert_eq!(only_in_other(kept, kept), None);
        let other = kept.replace("make test", "make check").replace("| 1 | 2 |", "| 1 | 3 |");
        assert_eq!(
            only_in_other(kept, &other).unwrap(),
            "```sh\nmake\n\nmake check\n```\n\n| a | b |\n| - | - |\n| 1 | 3 |"
        );
    }

    #[test]
    fn additions_go_under_a_heading() {
        assert_eq!(with_addition("Text\n", "Copy", "More"), "Text\n\n## From \u{201c}Copy\u{201d}\n\nMore\n");
        assert_eq!(with_addition("", "Copy", "More"), "## From \u{201c}Copy\u{201d}\n\nMore\n");
    }
}
