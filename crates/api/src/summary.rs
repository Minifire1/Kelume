//! A chat summarized into a new note (v1.4.2). Always written by a local
//! model: the chat's own, or the default one when the chat uses a cloud
//! model. A long chat is read in parts, each summed up on its own, and the
//! parts are then made into one summary, so nothing falls out of the model's
//! context unnoticed. The user can stop it at any time; the note is only
//! made at the end.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use kelume_ai::{ChatTurn, Role};
use kelume_knowledge::MAX_TITLE_CHARS;
use kelume_security::{Action, Request, Subject as Actor};
use kelume_store::{MessageRole, MessageRow, MessageStatus};
use serde::Serialize;
use tokio::sync::Notify;
use ts_rs::TS;

use crate::organize::ItemKind;
use crate::{Api, ApiError, ErrorCode, Note};

/// The model's context, the smallest a chat is loaded with, so Ollama
/// usually keeps the model as it is.
const CONTEXT: u64 = 8_192;
/// Text read at once, in bytes. Counted as [`kelume_ai::context_window`]
/// does (3 to a token) this leaves room for the answer.
const PART_BYTES: usize = 16_000;
const PART_MAX_TOKENS: u64 = 700;
const SUMMARY_MAX_TOKENS: u64 = 1_600;

/// How far a summary is, in requests to the model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SummaryProgress {
    /// Parts already read.
    pub done: u32,
    /// All parts, with the step that joins them. Can still grow for a very long chat.
    pub total: u32,
}

/// The summaries being written, by conversation, each with its stop signal.
#[derive(Default)]
pub(crate) struct Running(Mutex<HashMap<String, Arc<Notify>>>);

impl Running {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Notify>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `None` if one is already being written for this conversation.
    fn start(&self, id: &str) -> Option<RunningGuard<'_>> {
        let mut running = self.lock();
        if running.contains_key(id) {
            return None;
        }
        let stop = Arc::new(Notify::new());
        running.insert(id.to_owned(), stop.clone());
        Some(RunningGuard { all: self, id: id.to_owned(), stop })
    }
}

/// Forgets the summary when it ends, however it ends.
struct RunningGuard<'a> {
    all: &'a Running,
    id: String,
    stop: Arc<Notify>,
}

impl Drop for RunningGuard<'_> {
    fn drop(&mut self) {
        self.all.lock().remove(&self.id);
    }
}

impl Api {
    /// Writes a summary of the chat into a new note, in the chat's note
    /// folder if it has one. `None` if the user stopped it: then no note is
    /// made. The chat itself is not changed.
    pub async fn summarize_chat(
        &self,
        conversation_id: &str,
        mut on_progress: impl FnMut(SummaryProgress) + Send,
    ) -> Result<Option<Note>, ApiError> {
        let conversation = self.chat.conversation(conversation_id)?;
        if conversation.trashed_at_ms.is_some() {
            return Err(kelume_chat::ChatError::InTrash.into());
        }
        let own = conversation.model.clone().filter(|_| conversation.provider == kelume_chat::OLLAMA_PROVIDER);
        let model = match own {
            Some(model) => model,
            None => self.preferences()?.default_model.ok_or_else(|| {
                ApiError::new(
                    ErrorCode::InvalidInput,
                    "Summaries are written by a local model. Use one in a chat first, then try again.",
                )
            })?,
        };
        let parts = self::parts(&turns(&self.chat.messages(conversation_id)?));
        if parts.is_empty() {
            return Err(ApiError::new(ErrorCode::InvalidInput, "There is nothing to summarize in this chat yet."));
        }
        let running = self
            .summaries
            .start(conversation_id)
            .ok_or_else(|| ApiError::new(ErrorCode::InvalidInput, "This chat is already being summarized."))?;

        let text = tokio::select! {
            biased;
            () = running.stop.notified() => {
                tracing::info!(conversation = conversation_id, "summary stopped");
                return Ok(None);
            }
            text = self.write_summary(conversation_id, &model, parts, &mut on_progress) => text?,
        };

        let title: String = format!("Summary: {}", conversation.title).chars().take(MAX_TITLE_CHARS).collect();
        let day = chrono::Local::now().format("%Y-%m-%d");
        let body = format!(
            "{text}\n\n---\n\nSummary of the chat \u{201c}{}\u{201d}, written by {model} on this PC on {day}.",
            conversation.title
        );
        let folder = self.store.label(ItemKind::Chat.into(), conversation_id)?.folder_id;
        let permit =
            self.security.authorize(Request::new(Actor::User, Action::NoteWrite, kelume_knowledge::NEW_RESOURCE))?;
        let note = self.notes.create(&permit, folder.as_deref(), &title, &body)?;
        tracing::info!(conversation = conversation_id, note = %note.id, "chat summarized into a note");
        Ok(Some(note.into()))
    }

    /// Stops the summary being written for this chat. False if there is none.
    pub fn stop_summary(&self, conversation_id: &str) -> bool {
        match self.summaries.lock().get(conversation_id) {
            Some(stop) => {
                stop.notify_one();
                true
            }
            None => false,
        }
    }

    async fn write_summary(
        &self,
        conversation_id: &str,
        model: &str,
        mut parts: Vec<String>,
        on_progress: &mut (impl FnMut(SummaryProgress) + Send),
    ) -> Result<String, ApiError> {
        let mut progress = SummaryProgress { done: 0, total: 0 };
        let mut whole = true;
        // Each round makes the text several times shorter; the last one that
        // fits in a single request writes the summary.
        while parts.len() > 1 {
            progress.total = progress.done + parts.len() as u32 + 1;
            let mut points = Vec::with_capacity(parts.len());
            for (i, part) in parts.iter().enumerate() {
                on_progress(progress);
                let text =
                    self.ask(conversation_id, model, part_prompt(part, i + 1, parts.len()), PART_MAX_TOKENS).await?;
                points.push(format!("Part {}:\n{text}\n\n", i + 1));
                progress.done += 1;
            }
            let fewer = self::parts(&points);
            if fewer.len() >= parts.len() {
                return Err(ApiError::new(
                    ErrorCode::Ollama,
                    "The model could not shorten this chat. Try another one.",
                ));
            }
            parts = fewer;
            whole = false;
        }
        progress.total = progress.done + 1;
        on_progress(progress);
        self.ask(conversation_id, model, summary_prompt(&parts[0], whole), SUMMARY_MAX_TOKENS).await
    }

    async fn ask(
        &self,
        conversation_id: &str,
        model: &str,
        prompt: String,
        max_tokens: u64,
    ) -> Result<String, ApiError> {
        // Recorded like any message to the local model.
        let _permit = self.authorize_send(Some(conversation_id))?;
        let answer = self
            .ollama()?
            .quick_reply(model, &[ChatTurn { role: Role::User, content: prompt }], CONTEXT, max_tokens)
            .await
            .map_err(|e| ApiError::new(ErrorCode::Ollama, e.to_string()))?;
        let text = clean(&answer);
        if text.is_empty() {
            return Err(ApiError::new(ErrorCode::Ollama, "The model answered with nothing. Try again."));
        }
        Ok(text)
    }
}

/// What was said, each message under who said it. Left out: failed replies
/// without text and one still being written.
fn turns(messages: &[MessageRow]) -> Vec<String> {
    messages
        .iter()
        .filter(|m| m.status != MessageStatus::Streaming && !m.content.trim().is_empty())
        .map(|m| {
            let who = if m.role == MessageRole::User { "User" } else { "Assistant" };
            format!("{who}: {}\n\n", m.content.trim())
        })
        .collect()
}

/// Packs the texts, in order, into as few parts of at most [`PART_BYTES`] as
/// it can without splitting one, except a text that is too long by itself.
fn parts(texts: &[String]) -> Vec<String> {
    let mut parts: Vec<String> = Vec::new();
    for text in texts {
        let mut rest = text.as_str();
        while !rest.is_empty() {
            let mut end = rest.len().min(PART_BYTES);
            while !rest.is_char_boundary(end) {
                end -= 1;
            }
            let (piece, after) = rest.split_at(end);
            match parts.last_mut() {
                Some(last) if last.len() + piece.len() <= PART_BYTES => last.push_str(piece),
                _ => parts.push(piece.to_owned()),
            }
            rest = after;
        }
    }
    parts
}

fn part_prompt(part: &str, n: usize, of: usize) -> String {
    format!(
        "Below is part {n} of {of} of a conversation between a user and an AI assistant. List what matters in it as \
         short points: what was asked, what was found or explained, decisions, open questions and next steps. Keep \
         names, numbers and dates exact. Write in the language of the conversation. Answer with the points only.\n\n\
         <conversation>\n{}\n</conversation>",
        part.trim()
    )
}

fn summary_prompt(text: &str, whole: bool) -> String {
    let (what, tag) = if whole {
        ("the conversation below, between a user and an AI assistant", "conversation")
    } else {
        ("a long conversation between a user and an AI assistant, from the points noted below in order", "points")
    };
    format!(
        "Write a note that summarizes {what}. Write in the language of the conversation. Use Markdown: first two or \
         three sentences that say what it was about and how it ended, then a heading \"## Key points\" with a short \
         list. Add \"## Decisions\" and \"## Next steps\" only if there were any. Keep names, numbers and dates \
         exact, and use only what is in the text. Answer with the note only, without a title.\n\n<{tag}>\n{}\n</{tag}>",
        text.trim()
    )
}

/// The answer without a code fence around it and without a title.
fn clean(answer: &str) -> String {
    let mut text = answer.trim();
    if let Some(inner) = text.strip_prefix("```markdown").or_else(|| text.strip_prefix("```md"))
        && let Some(inner) = inner.trim_end().strip_suffix("```")
    {
        text = inner.trim();
    }
    if let Some(rest) = text.strip_prefix("# ") {
        text = rest.split_once('\n').map_or(rest, |(_, after)| after.trim());
    }
    text.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_chat_is_cut_between_messages_and_a_long_message_between_characters() {
        let short = vec!["User: a\n\n".to_owned(), "Assistant: b\n\n".to_owned()];
        assert_eq!(parts(&short), ["User: a\n\nAssistant: b\n\n"]);
        let big = vec!["x".repeat(PART_BYTES - 10), "y".repeat(100), "é".repeat(PART_BYTES)];
        let cut = parts(&big);
        assert_eq!(cut[0].len(), PART_BYTES - 10, "a message that does not fit starts the next part");
        assert!(cut.iter().all(|p| p.len() <= PART_BYTES));
        assert_eq!(cut.concat(), big.concat(), "nothing is lost");
        assert!(parts(&[]).is_empty());
    }

    #[test]
    fn answers_lose_their_fence_and_title() {
        assert_eq!(clean("```markdown\n# Trip\n\nThey went.\n```"), "They went.");
        assert_eq!(clean("  They went.\n\n## Key points\n- a "), "They went.\n\n## Key points\n- a");
        assert_eq!(clean("```rust\nfn a() {}\n```"), "```rust\nfn a() {}\n```");
        assert_eq!(clean("# Only a title"), "Only a title");
    }
}
