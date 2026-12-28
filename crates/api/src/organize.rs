//! Organize commands (v1.3.0): pin, color-mark and tag chats and notes;
//! since v1.3.3 also color tags and put chats in named groups; since v1.3.4
//! archive items, save smart lists and ask the local model for tag ideas;
//! since v1.3.5 keep chats in note folders and rename many items at once.
//!
//! Labels are kept apart from conversations and notes, so none of the chat
//! or note commands change: the UI loads every label once with
//! [`Api::labels`] and keeps it up to date from what each change returns.
//! Nothing here sends or deletes content, so nothing asks for approval.

use kelume_security::iso_utc;
use kelume_store::{GroupRow, ItemKind as StoreKind, LabelRow, SmartListRow, TagRow};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Api, ApiError, ErrorCode};

/// The most tags one item can carry.
pub const MAX_TAGS_PER_ITEM: usize = 12;
/// The longest tag name, in characters.
pub const MAX_TAG_CHARS: usize = 32;
/// The longest chat group name, in characters.
pub const MAX_GROUP_CHARS: usize = 60;
/// The longest smart list name, in characters.
pub const MAX_SMART_LIST_CHARS: usize = 40;
/// The most smart lists one list can keep.
pub const MAX_SMART_LISTS: usize = 20;
/// The most tags the local model may suggest at once.
pub const MAX_SUGGESTED_TAGS: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ItemKind {
    Chat,
    Note,
}

impl From<ItemKind> for StoreKind {
    fn from(kind: ItemKind) -> Self {
        match kind {
            ItemKind::Chat => Self::Chat,
            ItemKind::Note => Self::Note,
        }
    }
}

impl From<StoreKind> for ItemKind {
    fn from(kind: StoreKind) -> Self {
        match kind {
            StoreKind::Chat => Self::Chat,
            StoreKind::Note => Self::Note,
        }
    }
}

/// The six color marks. The UI picks the shade for the theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ItemColor {
    Red,
    Orange,
    Yellow,
    Green,
    Blue,
    Violet,
}

impl ItemColor {
    const ALL: [Self; 6] = [Self::Red, Self::Orange, Self::Yellow, Self::Green, Self::Blue, Self::Violet];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Red => "red",
            Self::Orange => "orange",
            Self::Yellow => "yellow",
            Self::Green => "green",
            Self::Blue => "blue",
            Self::Violet => "violet",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|c| c.as_str() == value)
    }
}

/// A chat's or note's pin, color mark and tags.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ItemLabels {
    pub kind: ItemKind,
    pub id: String,
    /// When it was pinned; null if it is not.
    pub pinned_at: Option<String>,
    pub color: Option<ItemColor>,
    /// Tag names, in alphabetical order.
    pub tags: Vec<String>,
    /// The id of the chat group it is in (chats only); null if none.
    pub group: Option<String>,
    /// When it was archived (v1.3.4); null if it is not.
    pub archived_at: Option<String>,
    /// The id of the note folder it sits in (chats only, v1.3.5; a note's
    /// folder is on the note itself); null if none.
    pub folder: Option<String>,
}

impl ItemLabels {
    fn from_row(kind: StoreKind, id: String, row: LabelRow) -> Self {
        Self {
            kind: kind.into(),
            id,
            pinned_at: row.pinned_at_ms.map(iso_utc),
            color: row.color.as_deref().and_then(ItemColor::parse),
            tags: row.tags,
            group: row.group_id,
            archived_at: row.archived_at_ms.map(iso_utc),
            folder: row.folder_id,
        }
    }
}

/// A chat's or note's title, for renaming several at once (v1.3.5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ItemTitle {
    pub id: String,
    pub title: String,
}

/// A named group of chats (v1.3.3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ChatGroup {
    pub id: String,
    pub name: String,
    /// Chats in it, leaving out the trash.
    pub chats: u32,
}

impl From<GroupRow> for ChatGroup {
    fn from(g: GroupRow) -> Self {
        Self { id: g.id, name: g.name, chats: g.chats }
    }
}

/// A tag, with how many chats and notes (not in the trash) carry it.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TagInfo {
    pub id: String,
    pub name: String,
    pub chats: u32,
    pub notes: u32,
    /// The tag's own color (v1.3.3), shown as a small mark next to it.
    pub color: Option<ItemColor>,
}

impl From<TagRow> for TagInfo {
    fn from(t: TagRow) -> Self {
        let color = t.color.as_deref().and_then(ItemColor::parse);
        Self { id: t.id, name: t.name, chats: t.chats, notes: t.notes, color }
    }
}

/// A saved filter for the chat or notes list (v1.3.4). `filter` is the JSON
/// object the UI saved; the core only checks that it is one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SmartList {
    pub id: String,
    pub kind: ItemKind,
    pub name: String,
    pub filter: String,
}

impl From<SmartListRow> for SmartList {
    fn from(r: SmartListRow) -> Self {
        Self { id: r.id, kind: r.kind.into(), name: r.name, filter: r.filter }
    }
}

/// A group name as typed, trimmed and with inner runs of spaces made one.
pub fn group_name(typed: &str) -> Result<String, ApiError> {
    let name = typed.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err(ApiError::new(ErrorCode::InvalidInput, "A group needs a name."));
    }
    if name.chars().count() > MAX_GROUP_CHARS {
        return Err(ApiError::new(
            ErrorCode::InvalidInput,
            format!("A group name can be at most {MAX_GROUP_CHARS} characters long."),
        ));
    }
    Ok(name)
}

/// Turns what was typed into a tag name: spaces around it and leading `#`
/// go, spaces inside become `-`. Letters, digits, `-` and `_` only.
pub fn tag_name(typed: &str) -> Result<String, ApiError> {
    let name = typed.trim().trim_start_matches('#').split_whitespace().collect::<Vec<_>>().join("-");
    if name.is_empty() {
        return Err(ApiError::new(ErrorCode::InvalidInput, "A tag needs a name."));
    }
    if name.chars().count() > MAX_TAG_CHARS {
        return Err(ApiError::new(
            ErrorCode::InvalidInput,
            format!("A tag can be at most {MAX_TAG_CHARS} characters long."),
        ));
    }
    if !name.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_') {
        return Err(ApiError::new(ErrorCode::InvalidInput, "A tag can hold letters, digits, - and _ only."));
    }
    Ok(name)
}

impl Api {
    /// Every chat and note that has a pin, a color or a tag. Labels of
    /// notes in the trash are included, so they show again on restore.
    pub fn labels(&self) -> Result<Vec<ItemLabels>, ApiError> {
        Ok(self.store.labels()?.into_iter().map(|((kind, id), row)| ItemLabels::from_row(kind, id, row)).collect())
    }

    pub fn set_pinned(&self, kind: ItemKind, id: &str, pinned: bool) -> Result<ItemLabels, ApiError> {
        self.existing_item(kind, id)?;
        let at = pinned.then(|| self.security.now_ms());
        // Pinning an item that is already pinned keeps its place.
        let current = self.store.label(kind.into(), id)?;
        if pinned != current.pinned_at_ms.is_some() {
            self.store.set_pinned(kind.into(), id, at)?;
        }
        self.item_labels(kind, id)
    }

    pub fn set_color(&self, kind: ItemKind, id: &str, color: Option<ItemColor>) -> Result<ItemLabels, ApiError> {
        self.existing_item(kind, id)?;
        self.store.set_color(kind.into(), id, color.map(ItemColor::as_str))?;
        self.item_labels(kind, id)
    }

    /// Replaces the item's tags. Names are cleaned up as [`tag_name`]
    /// says; the same name twice (whatever its case) counts once.
    pub fn set_tags(&self, kind: ItemKind, id: &str, names: &[String]) -> Result<ItemLabels, ApiError> {
        self.existing_item(kind, id)?;
        let mut tags: Vec<(String, String)> = Vec::new();
        for typed in names {
            let name = tag_name(typed)?;
            if !tags.iter().any(|(_, n)| n.to_lowercase() == name.to_lowercase()) {
                tags.push((uuid::Uuid::now_v7().to_string(), name));
            }
        }
        if tags.len() > MAX_TAGS_PER_ITEM {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("An item can carry at most {MAX_TAGS_PER_ITEM} tags."),
            ));
        }
        self.store.set_tags(kind.into(), id, &tags, self.security.now_ms())?;
        self.item_labels(kind, id)
    }

    /// Adds and takes off tags on several chats or notes at once (v1.3.2).
    /// Each item keeps its other tags. Every item is checked before any
    /// changes, so an item that would pass the tag limit stops the whole
    /// change. Returns the items' labels as they are now.
    pub fn tag_items(
        &self,
        kind: ItemKind,
        ids: &[String],
        add: &[String],
        remove: &[String],
    ) -> Result<Vec<ItemLabels>, ApiError> {
        let ids = crate::trash::unique(ids)?;
        let add = add.iter().map(|t| tag_name(t)).collect::<Result<Vec<_>, _>>()?;
        let remove = remove.iter().map(|t| tag_name(t).map(|n| n.to_lowercase())).collect::<Result<Vec<_>, _>>()?;
        let mut plans = Vec::with_capacity(ids.len());
        for id in &ids {
            self.existing_item(kind, id)?;
            let mut names: Vec<String> = self
                .store
                .label(kind.into(), id)?
                .tags
                .into_iter()
                .filter(|n| !remove.contains(&n.to_lowercase()))
                .collect();
            for name in &add {
                if !names.iter().any(|n| n.to_lowercase() == name.to_lowercase()) {
                    names.push(name.clone());
                }
            }
            if names.len() > MAX_TAGS_PER_ITEM {
                return Err(ApiError::new(
                    ErrorCode::InvalidInput,
                    format!("An item can carry at most {MAX_TAGS_PER_ITEM} tags, and one of these would have more."),
                ));
            }
            plans.push((id, names));
        }
        let mut out = Vec::with_capacity(plans.len());
        for (id, names) in plans {
            out.push(self.set_tags(kind, id, &names)?);
        }
        Ok(out)
    }

    pub fn tags(&self) -> Result<Vec<TagInfo>, ApiError> {
        Ok(self.store.tags()?.into_iter().map(Into::into).collect())
    }

    /// Renames a tag everywhere. Renaming it to the name of another tag
    /// joins the two. Returns the tags as they are now.
    pub fn rename_tag(&self, tag_id: &str, name: &str) -> Result<Vec<TagInfo>, ApiError> {
        let name = tag_name(name)?;
        if self.store.rename_tag(tag_id, &name)?.is_none() {
            return Err(ApiError::new(ErrorCode::NotFound, "That tag no longer exists."));
        }
        tracing::info!(tag = tag_id, "tag renamed");
        self.tags()
    }

    /// Takes a tag off every chat and note. The chats and notes stay.
    pub fn delete_tag(&self, tag_id: &str) -> Result<Vec<TagInfo>, ApiError> {
        if !self.store.delete_tag(tag_id)? {
            return Err(ApiError::new(ErrorCode::NotFound, "That tag no longer exists."));
        }
        tracing::info!(tag = tag_id, "tag deleted");
        self.tags()
    }

    /// Gives a tag one of the six colors, or takes its color off.
    pub fn set_tag_color(&self, tag_id: &str, color: Option<ItemColor>) -> Result<Vec<TagInfo>, ApiError> {
        if !self.store.set_tag_color(tag_id, color.map(ItemColor::as_str))? {
            return Err(ApiError::new(ErrorCode::NotFound, "That tag no longer exists."));
        }
        self.tags()
    }

    pub fn chat_groups(&self) -> Result<Vec<ChatGroup>, ApiError> {
        Ok(self.store.chat_groups()?.into_iter().map(Into::into).collect())
    }

    /// Makes a new, empty chat group.
    pub fn create_chat_group(&self, name: &str) -> Result<ChatGroup, ApiError> {
        let name = group_name(name)?;
        if self.store.chat_group_named(&name)?.is_some() {
            return Err(ApiError::new(ErrorCode::InvalidInput, "There is already a group with that name."));
        }
        let id = uuid::Uuid::now_v7().to_string();
        self.store.create_chat_group(&id, &name, self.security.now_ms())?;
        tracing::info!(group = %id, "chat group created");
        Ok(ChatGroup { id, name, chats: 0 })
    }

    pub fn rename_chat_group(&self, group_id: &str, name: &str) -> Result<Vec<ChatGroup>, ApiError> {
        let name = group_name(name)?;
        if self.store.chat_group_named(&name)?.is_some_and(|other| other != group_id) {
            return Err(ApiError::new(ErrorCode::InvalidInput, "There is already a group with that name."));
        }
        if !self.store.rename_chat_group(group_id, &name)? {
            return Err(ApiError::new(ErrorCode::NotFound, "That group no longer exists."));
        }
        self.chat_groups()
    }

    /// Deletes a group. Its chats stay, out of any group.
    pub fn delete_chat_group(&self, group_id: &str) -> Result<Vec<ChatGroup>, ApiError> {
        if !self.store.delete_chat_group(group_id)? {
            return Err(ApiError::new(ErrorCode::NotFound, "That group no longer exists."));
        }
        tracing::info!(group = group_id, "chat group deleted");
        self.chat_groups()
    }

    /// Puts chats in a group, or takes them out of their group with `None`.
    /// Every chat is checked first, so a missing one changes nothing.
    pub fn set_chat_group(&self, ids: &[String], group_id: Option<&str>) -> Result<Vec<ItemLabels>, ApiError> {
        let ids = crate::trash::unique(ids)?;
        if let Some(group) = group_id
            && !self.store.chat_group_exists(group)?
        {
            return Err(ApiError::new(ErrorCode::NotFound, "That group no longer exists."));
        }
        for id in &ids {
            self.existing_item(ItemKind::Chat, id)?;
        }
        self.store.set_chat_group(&ids, group_id)?;
        ids.iter().map(|id| self.item_labels(ItemKind::Chat, id)).collect()
    }

    /// Puts chats in a note folder (v1.3.5), or takes them out with `None`.
    /// They stay in the chat list too. Every chat is checked first.
    pub fn set_chat_folder(&self, ids: &[String], folder_id: Option<&str>) -> Result<Vec<ItemLabels>, ApiError> {
        let ids = crate::trash::unique(ids)?;
        if let Some(folder) = folder_id {
            self.notes.folder(folder)?;
        }
        for id in &ids {
            self.existing_item(ItemKind::Chat, id)?;
        }
        self.store.set_chat_folder(&ids, folder_id)?;
        ids.iter().map(|id| self.item_labels(ItemKind::Chat, id)).collect()
    }

    /// Gives several chats or notes a new title each (v1.3.5). Every title
    /// and item is checked before any changes. Returns the titles they had,
    /// leaving out items whose title stays, so the change can be undone by
    /// passing them back. Links to renamed notes follow (v1.4.0).
    pub fn rename_items(&self, kind: ItemKind, titles: &[ItemTitle]) -> Result<Vec<ItemTitle>, ApiError> {
        let ids: Vec<String> = titles.iter().map(|t| t.id.clone()).collect();
        if crate::trash::unique(&ids)?.len() != ids.len() {
            return Err(ApiError::new(ErrorCode::InvalidInput, "Each item can get one title only."));
        }
        let longest = match kind {
            ItemKind::Chat => kelume_chat::MAX_TITLE_CHARS,
            ItemKind::Note => kelume_knowledge::MAX_TITLE_CHARS,
        };
        let mut before = Vec::new();
        let mut changes = Vec::new();
        for item in titles {
            let title = item.title.trim();
            if title.is_empty() || title.chars().count() > longest {
                return Err(ApiError::new(
                    ErrorCode::InvalidInput,
                    format!("Every title needs at least one character and at most {longest}. Nothing was renamed."),
                ));
            }
            self.existing_item(kind, &item.id)?;
            let current = match kind {
                ItemKind::Chat => self.chat.conversation(&item.id)?.title,
                ItemKind::Note => self.notes.note(&item.id)?.title,
            };
            if current != title {
                before.push(ItemTitle { id: item.id.clone(), title: current });
                changes.push((item.id.as_str(), title));
            }
        }
        for (id, title) in changes {
            match kind {
                ItemKind::Chat => drop(self.chat.rename(id, title)?),
                ItemKind::Note => {
                    let note = self.notes.note(id)?;
                    self.save_note(id, note.revision, title, &note.body)?;
                }
            }
        }
        if kind == ItemKind::Note && !before.is_empty() {
            let renamed: Vec<_> = before.iter().map(|t| (t.id.clone(), t.title.clone())).collect();
            self.relink(&renamed, None)?;
        }
        Ok(before)
    }

    /// Archives chats or notes (hidden from the lists, nothing deleted), or
    /// brings them back with `archived` false. Every item is checked first.
    pub fn set_archived(&self, kind: ItemKind, ids: &[String], archived: bool) -> Result<Vec<ItemLabels>, ApiError> {
        let ids = crate::trash::unique(ids)?;
        for id in &ids {
            self.existing_item(kind, id)?;
        }
        self.store.set_archived(kind.into(), &ids, archived.then(|| self.security.now_ms()))?;
        tracing::info!(kind = StoreKind::from(kind).as_str(), items = ids.len(), archived, "archive changed");
        ids.iter().map(|id| self.item_labels(kind, id)).collect()
    }

    pub fn smart_lists(&self) -> Result<Vec<SmartList>, ApiError> {
        Ok(self.store.smart_lists()?.into_iter().map(Into::into).collect())
    }

    /// Saves a filter under a name, for the chat list or the notes list.
    pub fn create_smart_list(&self, kind: ItemKind, name: &str, filter: &str) -> Result<SmartList, ApiError> {
        let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
        if name.is_empty() || name.chars().count() > MAX_SMART_LIST_CHARS {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("A smart list needs a name of at most {MAX_SMART_LIST_CHARS} characters."),
            ));
        }
        if filter.len() > crate::MAX_LIST_VIEW_BYTES
            || !serde_json::from_str::<serde_json::Value>(filter).is_ok_and(|v| v.is_object())
        {
            return Err(ApiError::new(ErrorCode::InvalidInput, "That filter cannot be saved."));
        }
        if self.store.smart_list_named(kind.into(), &name)? {
            return Err(ApiError::new(ErrorCode::InvalidInput, "There is already a smart list with that name."));
        }
        if self.store.smart_lists()?.iter().filter(|l| ItemKind::from(l.kind) == kind).count() >= MAX_SMART_LISTS {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("A list can keep at most {MAX_SMART_LISTS} smart lists. Delete one first."),
            ));
        }
        let row = SmartListRow {
            id: uuid::Uuid::now_v7().to_string(),
            kind: kind.into(),
            name,
            filter: filter.to_owned(),
            created_at_ms: self.security.now_ms(),
        };
        self.store.create_smart_list(&row)?;
        Ok(row.into())
    }

    /// Deletes a saved filter; no chat or note changes.
    pub fn delete_smart_list(&self, id: &str) -> Result<Vec<SmartList>, ApiError> {
        if !self.store.delete_smart_list(id)? {
            return Err(ApiError::new(ErrorCode::NotFound, "That smart list no longer exists."));
        }
        self.smart_lists()
    }

    fn existing_item(&self, kind: ItemKind, id: &str) -> Result<(), ApiError> {
        if self.store.item_exists(kind.into(), id)? {
            Ok(())
        } else {
            Err(ApiError::new(
                ErrorCode::NotFound,
                match kind {
                    ItemKind::Chat => "That conversation no longer exists, or it is in the trash.",
                    ItemKind::Note => "That note no longer exists, or it is in the trash.",
                },
            ))
        }
    }

    fn item_labels(&self, kind: ItemKind, id: &str) -> Result<ItemLabels, ApiError> {
        Ok(ItemLabels::from_row(kind.into(), id.to_owned(), self.store.label(kind.into(), id)?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tag_names_are_cleaned_up_or_refused() {
        assert_eq!(tag_name("  #Work ").unwrap(), "Work");
        assert_eq!(tag_name("road trip  2027").unwrap(), "road-trip-2027");
        assert_eq!(tag_name("été_notes").unwrap(), "été_notes");
        for bad in ["", " # ", "a/b", "x".repeat(MAX_TAG_CHARS + 1).as_str(), "c++"] {
            assert_eq!(tag_name(bad).unwrap_err().code, ErrorCode::InvalidInput, "{bad:?}");
        }
    }

    #[test]
    fn group_names_are_tidied_or_refused() {
        assert_eq!(group_name("  Road   trip ").unwrap(), "Road trip");
        assert_eq!(group_name("   ").unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(group_name(&"g".repeat(MAX_GROUP_CHARS + 1)).unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn colors_round_trip_through_their_stored_form() {
        for c in ItemColor::ALL {
            assert_eq!(ItemColor::parse(c.as_str()), Some(c));
            assert_eq!(serde_json::to_value(c).unwrap(), c.as_str());
        }
    }
}
