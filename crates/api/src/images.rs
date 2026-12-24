//! Pictures in notes (v1.4.1). A pasted image is kept in the database and
//! the note's Markdown names it (`![](kelume-image:<id>)`). The webview gets
//! it as a `data:` address, the only image source its content policy allows
//! besides the app's own files: nothing is ever loaded from the network.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use kelume_knowledge::MAX_IMAGE_BYTES;
use kelume_security::{Action, Request, Subject as Actor};

use crate::{Api, ApiError, ErrorCode};

/// An image no note's history names is kept this long, in case the note
/// showing it has not been saved yet.
const STRAY_MS: i64 = 24 * 60 * 60 * 1000;

impl Api {
    /// Keeps an image (PNG, JPEG, GIF or WebP, in Base64) for a note and
    /// returns the address to show it by in the note's Markdown. The same
    /// image is kept once, however many notes show it.
    pub fn add_note_image(&self, note_id: &str, data: &str) -> Result<String, ApiError> {
        // Refused before decoding, so a huge paste costs nothing more.
        if data.len() / 4 * 3 > MAX_IMAGE_BYTES + 3 {
            return Err(kelume_knowledge::NotesError::ImageTooLarge { bytes: data.len() / 4 * 3 }.into());
        }
        let bytes = STANDARD
            .decode(data)
            .map_err(|_| ApiError::new(ErrorCode::InvalidInput, "The image could not be read."))?;
        self.notes.live_note(note_id)?;
        let permit = self.security.authorize(Request::new(Actor::User, Action::NoteWrite, note_id))?;
        Ok(self.notes.add_image(&permit, note_id, bytes)?)
    }

    /// A kept image as a `data:` address.
    pub fn note_image(&self, image_id: &str) -> Result<String, ApiError> {
        let image = self.notes.image(image_id)?;
        Ok(format!("data:{};base64,{}", image.mime, STANDARD.encode(&image.bytes)))
    }

    /// Clears out images that were pasted and taken out again. Runs when
    /// Kelume starts; a failure only leaves them for the next time.
    pub(crate) fn drop_stray_images(&self) {
        match self.store.drop_unused_images(self.security.now_ms() - STRAY_MS) {
            Ok(0) => {}
            Ok(count) => tracing::info!(count, "unused images deleted"),
            Err(err) => tracing::warn!(error = %err, "unused images could not be cleared"),
        }
    }
}
