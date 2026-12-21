//! Conversations and their messages. The chat domain owns the rules (titles,
//! which messages form the history); this module only reads and writes rows.

use rusqlite::{OptionalExtension, Row, params};

use crate::{Result, Store};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConversationRow {
    pub id: String,
    pub title: String,
    /// The provider `model` belongs to: `ollama` or a cloud provider id.
    pub provider: String,
    pub model: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// The user typed the title, so it is never replaced automatically.
    pub title_by_user: bool,
    /// When the conversation was moved to the trash, if it is there.
    pub trashed_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MessageRole {
    User,
    Assistant,
}

/// Where a message stands. Only assistant replies are ever anything but
/// `Complete`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MessageStatus {
    Complete,
    /// Being written right now.
    Streaming,
    /// The user stopped it; the text so far is kept.
    Stopped,
    /// It could not be produced; `error_*` says why.
    Failed,
    /// Kelume closed while it was being written.
    Interrupted,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MessageRow {
    pub id: String,
    pub conversation_id: String,
    pub role: MessageRole,
    pub content: String,
    pub thinking: Option<String>,
    pub model: Option<String>,
    pub status: MessageStatus,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub eval_count: Option<u64>,
    pub eval_duration_ms: Option<u64>,
    pub created_at: String,
    /// The provider that wrote a reply (`None` on replies older than M3,
    /// which all came from Ollama).
    pub provider: Option<String>,
    /// Why the router sent the reply where it did, in one line.
    pub route_reason: Option<String>,
    /// The reply stopped because it reached its token limit, so it can be
    /// continued.
    pub cut_off: bool,
    /// Copies of the notes attached to a user's message, in order. Filled
    /// by [`Store::messages`], [`Store::message`] and
    /// [`Store::insert_message_with_attachments`]; empty elsewhere.
    pub attachments: Vec<AttachmentRow>,
}

/// What a message carries with it, copied as it was when it was sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttachmentRow {
    pub kind: AttachmentKind,
    /// The note's id, or for a chat excerpt the other conversation's id.
    pub note_id: String,
    pub title: String,
    /// The note's revision; 0 for a chat excerpt.
    pub revision: i64,
    pub body: String,
}

/// Where an attachment came from.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum AttachmentKind {
    /// A note the user attached.
    #[default]
    Note,
    /// An excerpt of another conversation, found by searching the user's chats.
    Chat,
}

impl AttachmentKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Note => "note",
            Self::Chat => "chat",
        }
    }
}

/// A message found while scanning chats for a search, with its
/// conversation's title.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScannedMessage {
    pub conversation_id: String,
    pub conversation_title: String,
    pub message_id: String,
    pub role: MessageRole,
    pub content: String,
    pub model: Option<String>,
    pub created_at: String,
}

/// The final state of a reply.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MessageOutcome {
    pub content: String,
    pub thinking: Option<String>,
    pub status: MessageStatus,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub eval_count: Option<u64>,
    pub eval_duration_ms: Option<u64>,
    /// It ended at its token limit rather than finishing.
    pub cut_off: bool,
}

impl MessageRole {
    fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::Assistant => "assistant",
        }
    }
}

impl MessageStatus {
    fn as_str(self) -> &'static str {
        match self {
            Self::Complete => "complete",
            Self::Streaming => "streaming",
            Self::Stopped => "stopped",
            Self::Failed => "failed",
            Self::Interrupted => "interrupted",
        }
    }
}

const CONVERSATION_COLUMNS: &str = "id, title, model, created_at, updated_at, provider, title_by_user, trashed_at_ms";
const MESSAGE_COLUMNS: &str = "id, conversation_id, role, content, thinking, model, status, error_code, \
                               error_message, eval_count, eval_duration_ms, created_at, provider, route_reason, \
                               cut_off";
const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

fn conversation_row(row: &Row<'_>) -> rusqlite::Result<ConversationRow> {
    Ok(ConversationRow {
        id: row.get(0)?,
        title: row.get(1)?,
        model: row.get(2)?,
        created_at: row.get(3)?,
        updated_at: row.get(4)?,
        provider: row.get(5)?,
        title_by_user: row.get::<_, i64>(6)? != 0,
        trashed_at_ms: row.get(7)?,
    })
}

fn message_row(row: &Row<'_>) -> rusqlite::Result<MessageRow> {
    let role = match row.get_ref(2)?.as_str()? {
        "user" => MessageRole::User,
        _ => MessageRole::Assistant,
    };
    // The CHECK constraint limits the values; anything else cannot be stored.
    let status = match row.get_ref(6)?.as_str()? {
        "complete" => MessageStatus::Complete,
        "streaming" => MessageStatus::Streaming,
        "stopped" => MessageStatus::Stopped,
        "failed" => MessageStatus::Failed,
        _ => MessageStatus::Interrupted,
    };
    Ok(MessageRow {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        role,
        content: row.get(3)?,
        thinking: row.get(4)?,
        model: row.get(5)?,
        status,
        error_code: row.get(7)?,
        error_message: row.get(8)?,
        eval_count: row.get::<_, Option<i64>>(9)?.map(|v| v.max(0) as u64),
        eval_duration_ms: row.get::<_, Option<i64>>(10)?.map(|v| v.max(0) as u64),
        created_at: row.get(11)?,
        provider: row.get(12)?,
        route_reason: row.get(13)?,
        cut_off: row.get::<_, i64>(14)? != 0,
        attachments: Vec::new(),
    })
}

fn attachment_row(row: &Row<'_>, first: usize) -> rusqlite::Result<AttachmentRow> {
    let kind = match row.get_ref(first + 4)?.as_str()? {
        "chat" => AttachmentKind::Chat,
        _ => AttachmentKind::Note,
    };
    Ok(AttachmentRow {
        kind,
        note_id: row.get(first)?,
        title: row.get(first + 1)?,
        revision: row.get(first + 2)?,
        body: row.get(first + 3)?,
    })
}

fn attachments_of(conn: &rusqlite::Connection, message_id: &str) -> rusqlite::Result<Vec<AttachmentRow>> {
    let mut stmt = conn.prepare(
        "SELECT note_id, title, revision, body, kind FROM message_attachments WHERE message_id = ?1 ORDER BY position",
    )?;
    let rows = stmt.query_map([message_id], |r| attachment_row(r, 0))?;
    rows.collect()
}

/// Escapes `%`, `_` and `\` so a search for "100%" matches literally.
fn like_pattern(query: &str) -> String {
    let mut pattern = String::from("%");
    for c in query.chars() {
        if matches!(c, '%' | '_' | '\\') {
            pattern.push('\\');
        }
        pattern.push(c);
    }
    pattern.push('%');
    pattern
}

impl Store {
    pub fn create_conversation(
        &self,
        id: &str,
        title: &str,
        provider: &str,
        model: Option<&str>,
    ) -> Result<ConversationRow> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO conversations (id, title, provider, model) VALUES (?1, ?2, ?3, ?4)",
            params![id, title, provider, model],
        )?;
        Ok(conn.query_row(
            &format!("SELECT {CONVERSATION_COLUMNS} FROM conversations WHERE id = ?1"),
            [id],
            conversation_row,
        )?)
    }

    pub fn conversation(&self, id: &str) -> Result<Option<ConversationRow>> {
        Ok(self
            .conn()
            .query_row(
                &format!("SELECT {CONVERSATION_COLUMNS} FROM conversations WHERE id = ?1"),
                [id],
                conversation_row,
            )
            .optional()?)
    }

    /// Conversations not in the trash whose title contains `query`
    /// (case-insensitive for ASCII), most recently active first. An empty
    /// query lists all.
    pub fn list_conversations(&self, query: &str) -> Result<Vec<ConversationRow>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!(
            "SELECT {CONVERSATION_COLUMNS} FROM conversations
             WHERE trashed_at_ms IS NULL AND (?1 = '' OR title LIKE ?2 ESCAPE '\\')
             ORDER BY updated_at DESC, rowid DESC"
        ))?;
        let rows = stmt.query_map(params![query, like_pattern(query)], conversation_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Conversations in the trash, most recently trashed first.
    pub fn trashed_conversations(&self) -> Result<Vec<ConversationRow>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!(
            "SELECT {CONVERSATION_COLUMNS} FROM conversations WHERE trashed_at_ms IS NOT NULL
             ORDER BY trashed_at_ms DESC, rowid DESC"
        ))?;
        let rows = stmt.query_map([], conversation_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Ids of conversations moved to the trash before `cutoff_ms`.
    pub fn conversations_trashed_before(&self, cutoff_ms: i64) -> Result<Vec<String>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT id FROM conversations WHERE trashed_at_ms < ?1 ORDER BY trashed_at_ms")?;
        let rows = stmt.query_map([cutoff_ms], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Moves a conversation into the trash (`Some(time)`) or back out
    /// (`None`). Returns false if it does not exist.
    pub fn set_conversation_trashed(&self, id: &str, trashed_at_ms: Option<i64>) -> Result<bool> {
        Ok(self
            .conn()
            .execute("UPDATE conversations SET trashed_at_ms = ?2 WHERE id = ?1", params![id, trashed_at_ms])?
            > 0)
    }

    /// Sets the title the user typed; from now on it is never replaced
    /// automatically. Returns false if the conversation does not exist.
    pub fn rename_conversation(&self, id: &str, title: &str) -> Result<bool> {
        Ok(self
            .conn()
            .execute("UPDATE conversations SET title = ?2, title_by_user = 1 WHERE id = ?1", params![id, title])?
            > 0)
    }

    /// Replaces an automatic title, only if it is still `current` and the
    /// user has not typed one. Returns false when nothing changed.
    pub fn retitle_conversation(&self, id: &str, current: &str, title: &str) -> Result<bool> {
        Ok(self.conn().execute(
            "UPDATE conversations SET title = ?3 WHERE id = ?1 AND title = ?2 AND title_by_user = 0",
            params![id, current, title],
        )? > 0)
    }

    /// Goes through finished messages with text, newest first, at most
    /// `limit` of them, leaving out the conversation `skip`. Keeps those
    /// `keep` accepts.
    pub fn scan_messages(
        &self,
        skip: Option<&str>,
        limit: u32,
        mut keep: impl FnMut(&str) -> bool,
    ) -> Result<Vec<ScannedMessage>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT m.conversation_id, c.title, m.id, m.role, m.content, m.model, m.created_at
             FROM messages m JOIN conversations c ON c.id = m.conversation_id
             WHERE m.conversation_id IS NOT ?1 AND c.trashed_at_ms IS NULL
               AND m.status IN ('complete', 'stopped') AND m.content <> ''
             ORDER BY m.rowid DESC
             LIMIT ?2",
        )?;
        let mut rows = stmt.query(params![skip, limit])?;
        let mut found = Vec::new();
        while let Some(row) = rows.next()? {
            let content: String = row.get(4)?;
            if !keep(&content) {
                continue;
            }
            let role = if row.get::<_, String>(3)? == "user" { MessageRole::User } else { MessageRole::Assistant };
            found.push(ScannedMessage {
                conversation_id: row.get(0)?,
                conversation_title: row.get(1)?,
                message_id: row.get(2)?,
                role,
                content,
                model: row.get(5)?,
                created_at: row.get(6)?,
            });
        }
        Ok(found)
    }

    pub fn set_conversation_model(&self, id: &str, provider: &str, model: &str) -> Result<bool> {
        Ok(self.conn().execute(
            "UPDATE conversations SET provider = ?2, model = ?3 WHERE id = ?1",
            params![id, provider, model],
        )? > 0)
    }

    /// When replies were written, oldest first: the time (ISO 8601 UTC, as
    /// stored) and whether a cloud model wrote it. Only finished replies and
    /// replies the user stopped count. Capped, because it feeds a summary.
    pub fn reply_times_since(&self, since: &str, limit: u32) -> Result<Vec<(String, bool)>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT created_at, COALESCE(provider, 'ollama') = 'anthropic' FROM messages
             WHERE role = 'assistant' AND status IN ('complete', 'stopped') AND created_at >= ?1
             ORDER BY created_at LIMIT ?2",
        )?;
        let rows = stmt.query_map(rusqlite::params![since, limit], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Deletes the conversation and all its messages.
    pub fn delete_conversation(&self, id: &str) -> Result<bool> {
        Ok(self.conn().execute("DELETE FROM conversations WHERE id = ?1", [id])? > 0)
    }

    /// The conversation's messages in order, with their attachments.
    pub fn messages(&self, conversation_id: &str) -> Result<Vec<MessageRow>> {
        let conn = self.conn();
        let mut stmt =
            conn.prepare(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE conversation_id = ?1 ORDER BY rowid"))?;
        let mut rows: Vec<MessageRow> =
            stmt.query_map([conversation_id], message_row)?.collect::<rusqlite::Result<_>>()?;
        let mut stmt = conn.prepare(
            "SELECT a.message_id, a.note_id, a.title, a.revision, a.body, a.kind
             FROM message_attachments a JOIN messages m ON m.id = a.message_id
             WHERE m.conversation_id = ?1
             ORDER BY a.message_id, a.position",
        )?;
        let attachments = stmt.query_map([conversation_id], |r| Ok((r.get::<_, String>(0)?, attachment_row(r, 1)?)))?;
        for found in attachments {
            let (message_id, attachment) = found?;
            if let Some(row) = rows.iter_mut().find(|m| m.id == message_id) {
                row.attachments.push(attachment);
            }
        }
        Ok(rows)
    }

    /// One message with its attachments.
    pub fn message(&self, id: &str) -> Result<Option<MessageRow>> {
        let conn = self.conn();
        let Some(mut row) = conn
            .query_row(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE id = ?1"), [id], message_row)
            .optional()?
        else {
            return Ok(None);
        };
        row.attachments = attachments_of(&conn, id)?;
        Ok(Some(row))
    }

    /// Adds a message and marks the conversation as just active.
    pub fn insert_message(
        &self,
        id: &str,
        conversation_id: &str,
        role: MessageRole,
        content: &str,
        model: Option<&str>,
        status: MessageStatus,
    ) -> Result<MessageRow> {
        self.insert_message_with_attachments(id, conversation_id, role, content, model, status, &[])
    }

    /// Adds a message together with copies of the notes attached to it, in
    /// one transaction, and marks the conversation as just active.
    // Each argument is one column of the new row.
    #[allow(clippy::too_many_arguments)]
    pub fn insert_message_with_attachments(
        &self,
        id: &str,
        conversation_id: &str,
        role: MessageRole,
        content: &str,
        model: Option<&str>,
        status: MessageStatus,
        attachments: &[AttachmentRow],
    ) -> Result<MessageRow> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO messages (id, conversation_id, role, content, model, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![id, conversation_id, role.as_str(), content, model, status.as_str()],
        )?;
        for (position, a) in attachments.iter().enumerate() {
            tx.execute(
                "INSERT INTO message_attachments (message_id, position, note_id, title, revision, body, kind)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![id, position as i64, a.note_id, a.title, a.revision, a.body, a.kind.as_str()],
            )?;
        }
        tx.execute(&format!("UPDATE conversations SET updated_at = {NOW} WHERE id = ?1"), [conversation_id])?;
        let mut row =
            tx.query_row(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE id = ?1"), [id], message_row)?;
        row.attachments = attachments_of(&tx, id)?;
        tx.commit()?;
        Ok(row)
    }

    /// Records which provider writes a reply and why the router chose it.
    pub fn set_message_route(&self, id: &str, provider: &str, route_reason: &str) -> Result<MessageRow> {
        let conn = self.conn();
        conn.execute(
            "UPDATE messages SET provider = ?2, route_reason = ?3 WHERE id = ?1",
            params![id, provider, route_reason],
        )?;
        Ok(conn.query_row(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE id = ?1"), [id], message_row)?)
    }

    /// Writes the final text and state of a reply.
    pub fn finish_message(&self, id: &str, outcome: &MessageOutcome) -> Result<MessageRow> {
        let conn = self.conn();
        conn.execute(
            "UPDATE messages SET content = ?2, thinking = ?3, status = ?4, error_code = ?5, error_message = ?6,
                                 eval_count = ?7, eval_duration_ms = ?8, cut_off = ?9
             WHERE id = ?1",
            params![
                id,
                outcome.content,
                outcome.thinking,
                outcome.status.as_str(),
                outcome.error_code,
                outcome.error_message,
                outcome.eval_count.map(|v| v as i64),
                outcome.eval_duration_ms.map(|v| v as i64),
                outcome.cut_off,
            ],
        )?;
        Ok(conn.query_row(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE id = ?1"), [id], message_row)?)
    }

    pub fn delete_message(&self, id: &str) -> Result<bool> {
        Ok(self.conn().execute("DELETE FROM messages WHERE id = ?1", [id])? > 0)
    }

    /// Deletes a message of the conversation and every message after it
    /// (their attachments go with them). Returns how many were deleted:
    /// none if the message is not in this conversation.
    pub fn delete_messages_from(&self, conversation_id: &str, message_id: &str) -> Result<usize> {
        Ok(self.conn().execute(
            "DELETE FROM messages WHERE conversation_id = ?1
               AND rowid >= (SELECT rowid FROM messages WHERE id = ?2 AND conversation_id = ?1)",
            [conversation_id, message_id],
        )?)
    }

    /// Opens a finished reply to be written further: marks it streaming
    /// again, keeping its text, and the conversation as just active.
    pub fn reopen_message(&self, id: &str) -> Result<MessageRow> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE messages SET status = 'streaming', cut_off = 0, error_code = NULL, error_message = NULL
             WHERE id = ?1",
            [id],
        )?;
        tx.execute(
            &format!(
                "UPDATE conversations SET updated_at = {NOW}
                 WHERE id = (SELECT conversation_id FROM messages WHERE id = ?1)"
            ),
            [id],
        )?;
        let mut row =
            tx.query_row(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE id = ?1"), [id], message_row)?;
        row.attachments = attachments_of(&tx, id)?;
        tx.commit()?;
        Ok(row)
    }

    /// Replies still marked as streaming when Kelume starts were cut off by
    /// the app closing. Marks them interrupted and returns how many.
    pub fn mark_streaming_interrupted(&self) -> Result<usize> {
        Ok(self.conn().execute("UPDATE messages SET status = 'interrupted' WHERE status = 'streaming'", [])?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store_with_conversation() -> Store {
        let store = Store::open_in_memory().unwrap();
        store.create_conversation("c1", "Rust lifetimes", "ollama", Some("qwen3:8b")).unwrap();
        store
    }

    #[test]
    fn conversation_round_trip_rename_and_model() {
        let store = store_with_conversation();
        let row = store.conversation("c1").unwrap().unwrap();
        assert_eq!(row.title, "Rust lifetimes");
        assert_eq!(row.model.as_deref(), Some("qwen3:8b"));

        assert!(store.rename_conversation("c1", "Borrowing").unwrap());
        assert!(store.set_conversation_model("c1", "anthropic", "claude-opus-5-5").unwrap());
        let row = store.conversation("c1").unwrap().unwrap();
        assert_eq!(
            (row.title.as_str(), row.provider.as_str(), row.model.as_deref()),
            ("Borrowing", "anthropic", Some("claude-opus-5-5"))
        );

        assert!(!store.rename_conversation("missing", "x").unwrap());
        assert_eq!(store.conversation("missing").unwrap(), None);
    }

    #[test]
    fn reply_times_list_finished_replies_since_a_moment() {
        let store = store_with_conversation();
        store.insert_message("u", "c1", MessageRole::User, "hi", None, MessageStatus::Complete).unwrap();
        store.insert_message("a", "c1", MessageRole::Assistant, "hello", Some("m"), MessageStatus::Complete).unwrap();
        store.insert_message("b", "c1", MessageRole::Assistant, "…", Some("m"), MessageStatus::Failed).unwrap();
        store.insert_message("c", "c1", MessageRole::Assistant, "cut", Some("m"), MessageStatus::Stopped).unwrap();
        store.conn().execute("UPDATE messages SET provider = 'anthropic' WHERE id = 'c'", []).unwrap();

        let times = store.reply_times_since("2000-01-01T00:00:00.000Z", 100).unwrap();
        assert_eq!(
            times.iter().map(|t| t.1).collect::<Vec<_>>(),
            [false, true],
            "failed and user messages are left out"
        );
        assert!(store.reply_times_since("2999-01-01T00:00:00.000Z", 100).unwrap().is_empty());
        assert_eq!(store.reply_times_since("2000-01-01T00:00:00.000Z", 1).unwrap().len(), 1, "capped");
    }

    #[test]
    fn an_automatic_title_never_replaces_a_typed_one_or_a_newer_one() {
        let store = store_with_conversation();
        assert!(!store.conversation("c1").unwrap().unwrap().title_by_user);
        assert!(!store.retitle_conversation("c1", "Old title", "Lifetimes").unwrap(), "the title moved on");
        assert!(store.retitle_conversation("c1", "Rust lifetimes", "Lifetimes").unwrap());
        let row = store.conversation("c1").unwrap().unwrap();
        assert_eq!((row.title.as_str(), row.title_by_user), ("Lifetimes", false));

        assert!(store.rename_conversation("c1", "Mine").unwrap());
        assert!(store.conversation("c1").unwrap().unwrap().title_by_user);
        assert!(!store.retitle_conversation("c1", "Mine", "Other").unwrap());
        assert_eq!(store.conversation("c1").unwrap().unwrap().title, "Mine");
    }

    #[test]
    fn scanning_skips_one_conversation_unfinished_replies_and_keeps_newest_first() {
        let store = store_with_conversation();
        store.create_conversation("c2", "Trip to Rome", "ollama", None).unwrap();
        store.insert_message("a", "c1", MessageRole::User, "rome in c1", None, MessageStatus::Complete).unwrap();
        store.insert_message("b", "c2", MessageRole::User, "Rome in May?", None, MessageStatus::Complete).unwrap();
        store
            .insert_message("c", "c2", MessageRole::Assistant, "Rome is warm", Some("m"), MessageStatus::Complete)
            .unwrap();
        store.insert_message("d", "c2", MessageRole::Assistant, "Rome…", Some("m"), MessageStatus::Streaming).unwrap();
        store.insert_message("e", "c2", MessageRole::User, "Paris", None, MessageStatus::Complete).unwrap();

        let found = store.scan_messages(Some("c1"), 100, |text| text.contains("Rome")).unwrap();
        let ids: Vec<_> = found.iter().map(|m| m.message_id.as_str()).collect();
        assert_eq!(ids, ["c", "b"]);
        assert_eq!(found[0].conversation_title, "Trip to Rome");
        assert_eq!(found[0].role, MessageRole::Assistant);
        assert_eq!(store.scan_messages(None, 100, |_| true).unwrap().len(), 4);
        assert_eq!(store.scan_messages(None, 1, |_| true).unwrap().len(), 1);
    }

    #[test]
    fn search_matches_titles_literally_and_lists_recent_first() {
        let store = store_with_conversation();
        store.create_conversation("c2", "Budget 100% done", "ollama", None).unwrap();
        store.create_conversation("c3", "Trip to Rome", "ollama", None).unwrap();
        // c1 becomes the most recently active.
        std::thread::sleep(std::time::Duration::from_millis(5));
        store.insert_message("m1", "c1", MessageRole::User, "hi", None, MessageStatus::Complete).unwrap();

        let all: Vec<_> = store.list_conversations("").unwrap().into_iter().map(|c| c.id).collect();
        assert_eq!(all, ["c1", "c3", "c2"]);

        let ids = |q: &str| store.list_conversations(q).unwrap().into_iter().map(|c| c.id).collect::<Vec<_>>();
        assert_eq!(ids("rust"), ["c1"], "case-insensitive");
        assert_eq!(ids("100%"), ["c2"]);
        assert_eq!(ids("%"), ["c2"], "% is literal, not a wildcard");
        assert_eq!(ids("_"), Vec::<String>::new(), "_ is literal, not a wildcard");
        assert!(ids("nothing like this").is_empty());
    }

    #[test]
    fn messages_keep_order_and_a_reply_is_finished_in_place() {
        let store = store_with_conversation();
        store.insert_message("b", "c1", MessageRole::User, "Question", None, MessageStatus::Complete).unwrap();
        let reply = store
            .insert_message("a", "c1", MessageRole::Assistant, "", Some("qwen3:8b"), MessageStatus::Streaming)
            .unwrap();
        assert_eq!(reply.status, MessageStatus::Streaming);
        assert_eq!(reply.provider, None);
        let routed = store.set_message_route("a", "ollama", "Local: qwen3:8b, chosen for this conversation").unwrap();
        assert_eq!(routed.provider.as_deref(), Some("ollama"));
        assert_eq!(routed.route_reason.as_deref(), Some("Local: qwen3:8b, chosen for this conversation"));

        let done = store
            .finish_message(
                "a",
                &MessageOutcome {
                    content: "Answer".into(),
                    thinking: Some("Hmm".into()),
                    status: MessageStatus::Complete,
                    error_code: None,
                    error_message: None,
                    eval_count: Some(12),
                    eval_duration_ms: Some(300),
                    cut_off: true,
                },
            )
            .unwrap();
        assert_eq!(done.content, "Answer");
        assert!(done.cut_off);
        assert_eq!(done.eval_count, Some(12));

        let messages = store.messages("c1").unwrap();
        let ids: Vec<_> = messages.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["b", "a"], "insertion order, not id order");
        assert_eq!(messages[1].thinking.as_deref(), Some("Hmm"));
    }

    #[test]
    fn deleting_a_conversation_deletes_its_messages() {
        let store = store_with_conversation();
        store.insert_message("m1", "c1", MessageRole::User, "hi", None, MessageStatus::Complete).unwrap();
        assert!(store.delete_conversation("c1").unwrap());
        assert!(store.messages("c1").unwrap().is_empty());
        assert!(!store.delete_conversation("c1").unwrap());
    }

    #[test]
    fn attachments_are_kept_with_their_message_in_order() {
        let store = store_with_conversation();
        let note = |id: &str, title: &str| AttachmentRow {
            kind: AttachmentKind::Note,
            note_id: id.into(),
            title: title.into(),
            revision: 2,
            body: format!("Body of {title}"),
        };
        let sent = store
            .insert_message_with_attachments(
                "m1",
                "c1",
                MessageRole::User,
                "Compare these",
                None,
                MessageStatus::Complete,
                &[note("n2", "Second"), note("n1", "First")],
            )
            .unwrap();
        assert_eq!(sent.attachments.iter().map(|a| a.title.as_str()).collect::<Vec<_>>(), ["Second", "First"]);
        store.insert_message("m2", "c1", MessageRole::Assistant, "Done", None, MessageStatus::Complete).unwrap();

        let messages = store.messages("c1").unwrap();
        assert_eq!(messages[0].attachments, sent.attachments);
        assert!(messages[1].attachments.is_empty());
        assert_eq!(store.message("m1").unwrap().unwrap().attachments.len(), 2);
        assert_eq!(store.message("missing").unwrap(), None);

        assert!(store.delete_conversation("c1").unwrap());
        assert_eq!(store.message("m1").unwrap(), None);
    }

    #[test]
    fn a_message_and_everything_after_it_can_be_deleted() {
        let store = store_with_conversation();
        store.create_conversation("c2", "Other", "ollama", None).unwrap();
        for (id, role) in [("m1", MessageRole::User), ("m2", MessageRole::Assistant), ("m3", MessageRole::User)] {
            store.insert_message(id, "c1", role, "text", None, MessageStatus::Complete).unwrap();
        }
        store.insert_message("other", "c2", MessageRole::User, "text", None, MessageStatus::Complete).unwrap();

        assert_eq!(store.delete_messages_from("c2", "m2").unwrap(), 0, "not in that conversation");
        assert_eq!(store.delete_messages_from("c1", "missing").unwrap(), 0);
        assert_eq!(store.delete_messages_from("c1", "m2").unwrap(), 2);
        let left: Vec<_> = store.messages("c1").unwrap().into_iter().map(|m| m.id).collect();
        assert_eq!(left, ["m1"]);
        assert_eq!(store.messages("c2").unwrap().len(), 1, "other conversations are untouched");
    }

    #[test]
    fn a_reopened_reply_keeps_its_text_and_streams_again() {
        let store = store_with_conversation();
        store.insert_message("a", "c1", MessageRole::Assistant, "", None, MessageStatus::Streaming).unwrap();
        store
            .finish_message(
                "a",
                &MessageOutcome {
                    content: "Half an ans".into(),
                    thinking: None,
                    status: MessageStatus::Complete,
                    error_code: None,
                    error_message: None,
                    eval_count: Some(4),
                    eval_duration_ms: Some(10),
                    cut_off: true,
                },
            )
            .unwrap();
        let reopened = store.reopen_message("a").unwrap();
        assert_eq!(reopened.status, MessageStatus::Streaming);
        assert_eq!(reopened.content, "Half an ans");
        assert!(!reopened.cut_off);
    }

    #[test]
    fn unfinished_replies_are_marked_interrupted() {
        let store = store_with_conversation();
        store.insert_message("m1", "c1", MessageRole::Assistant, "", None, MessageStatus::Streaming).unwrap();
        assert_eq!(store.mark_streaming_interrupted().unwrap(), 1);
        assert_eq!(store.messages("c1").unwrap()[0].status, MessageStatus::Interrupted);
        assert_eq!(store.mark_streaming_interrupted().unwrap(), 0);
    }
}
