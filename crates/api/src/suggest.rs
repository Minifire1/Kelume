//! Tag ideas from the local model (v1.3.4). Asked for by the user on one
//! chat or note; the text goes only to the local Ollama, never to a cloud
//! model, and the answer is only a suggestion: nothing is tagged until the
//! user accepts a tag.

use kelume_ai::{ChatTurn, Role};
use kelume_knowledge::images_as_words;

use crate::organize::{ItemKind, MAX_SUGGESTED_TAGS, tag_name};
use crate::{Api, ApiError, ErrorCode};

/// How much of the item the model reads, in characters.
const READ_CHARS: usize = 4000;
/// Enough for three short tags and some stray words.
const SUGGEST_MAX_TOKENS: u64 = 40;
const SUGGEST_CONTEXT: u64 = 4096;
/// Existing tags offered to the model, so it reuses them.
const KNOWN_TAGS: usize = 60;

impl Api {
    /// Up to [`MAX_SUGGESTED_TAGS`] tags for the chat or note, written by
    /// the local model: the chat's own local model, or the default one.
    /// Tags the item already has are left out; an existing tag keeps its
    /// spelling. An empty list when the model has no usable idea.
    pub async fn suggest_tags(&self, kind: ItemKind, id: &str) -> Result<Vec<String>, ApiError> {
        let (text, model, conversation) = match kind {
            ItemKind::Chat => {
                let c = self
                    .store
                    .conversation(id)?
                    .filter(|c| c.trashed_at_ms.is_none())
                    .ok_or_else(|| ApiError::new(ErrorCode::NotFound, "That conversation no longer exists."))?;
                let body: String = self.store.messages(id)?.iter().map(|m| format!("{}\n\n", m.content)).collect();
                let own = c.model.filter(|_| c.provider == kelume_chat::OLLAMA_PROVIDER);
                (format!("Title: {}\n\n{body}", c.title), own, Some(id))
            }
            ItemKind::Note => {
                let n = self
                    .store
                    .note(id)?
                    .filter(|n| n.trashed_at_ms.is_none())
                    .ok_or_else(|| ApiError::new(ErrorCode::NotFound, "That note no longer exists."))?;
                (format!("Title: {}\n\n{}", n.title, images_as_words(&n.body)), None, None)
            }
        };
        let model = match model {
            Some(m) => m,
            None => self.preferences()?.default_model.ok_or_else(|| {
                ApiError::new(ErrorCode::InvalidInput, "Pick a local model in Chat first; tag ideas come from it.")
            })?,
        };
        let have: Vec<String> = self.store.label(kind.into(), id)?.tags.iter().map(|t| t.to_lowercase()).collect();
        let known: Vec<String> = self.store.tags()?.into_iter().map(|t| t.name).collect();
        let excerpt: String = text.chars().take(READ_CHARS).collect();
        let prompt = format!(
            "Suggest at most {MAX_SUGGESTED_TAGS} short tags for the text below. A tag is one or two words joined \
             with -, no # sign. Reuse one of these existing tags when it fits: {}.\nAnswer with the tags only, \
             separated by commas.\n\n---\n{excerpt}",
            if known.is_empty() {
                "(none yet)".to_owned()
            } else {
                known.iter().take(KNOWN_TAGS).cloned().collect::<Vec<_>>().join(", ")
            }
        );
        // Recorded like any message to the local model.
        let _permit = self.authorize_send(conversation)?;
        let answer = self
            .ollama()?
            .quick_reply(&model, &[ChatTurn { role: Role::User, content: prompt }], SUGGEST_CONTEXT, SUGGEST_MAX_TOKENS)
            .await
            .map_err(|e| ApiError::new(ErrorCode::Ollama, e.to_string()))?;
        Ok(pick_tags(&answer, &have, &known))
    }
}

/// Reads the model's answer: comma or line separated, extra words and
/// symbols dropped, existing spellings reused, nothing the item has.
pub(crate) fn pick_tags(answer: &str, have: &[String], known: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for part in answer.split([',', '\n', ';']) {
        let cleaned: String = part
            .trim()
            .trim_start_matches(|c: char| c == '-' || c == '*' || c.is_ascii_digit() || c == '.' || c == ')')
            .trim()
            .trim_matches(|c: char| c == '"' || c == '\'' || c == '`' || c == '.')
            .to_lowercase();
        // A sentence is not a tag.
        if cleaned.split_whitespace().count() > 3 {
            continue;
        }
        let Ok(name) = tag_name(&cleaned) else { continue };
        let name = known.iter().find(|k| k.to_lowercase() == name.to_lowercase()).cloned().unwrap_or(name);
        let lower = name.to_lowercase();
        if have.contains(&lower) || out.iter().any(|o| o.to_lowercase() == lower) {
            continue;
        }
        out.push(name);
        if out.len() == MAX_SUGGESTED_TAGS {
            break;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_are_cleaned_and_limited() {
        let known = vec!["Travel".to_owned()];
        let have = vec!["lisbon".to_owned()];
        assert_eq!(pick_tags("travel, Lisbon, food tips, #budget", &have, &known), ["Travel", "food-tips", "budget"]);
        assert_eq!(pick_tags("1. Rust\n2. borrow checker\n3. rust", &[], &[]), ["rust", "borrow-checker"]);
        assert_eq!(pick_tags("Here are some tags: a/b", &[], &[]), Vec::<String>::new(), "a sentence is not a tag");
        assert_eq!(pick_tags("a, b, c, d", &[], &[]).len(), MAX_SUGGESTED_TAGS);
        assert_eq!(pick_tags("this text is about travel", &[], &[]), Vec::<String>::new());
    }
}
