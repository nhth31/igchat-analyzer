use std::sync::OnceLock;
use regex::Regex;
use serde::{Deserialize, Serialize};
use unicode_normalization::{is_nfc_quick, IsNormalized, UnicodeNormalization};
use wasm_bindgen::prelude::*;
use crate::hasher::FastHashMap;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct SearchOptions {
    #[serde(rename = "matchMode")]
    pub match_mode: Option<String>,
    #[serde(rename = "caseSensitive")]
    pub case_sensitive: Option<bool>,
    pub sender: Option<String>,
    #[serde(rename = "hasMediaOnly")]
    pub has_media_only: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SearchMessageInput {
    pub content: Option<String>,
    pub sender_name: Option<String>,
    pub photos: Option<Vec<serde_json::Value>>,
    pub videos: Option<Vec<serde_json::Value>>,
    pub audio_files: Option<Vec<serde_json::Value>>,
    pub files: Option<Vec<serde_json::Value>>,
}

static MARK_REGEX: OnceLock<Regex> = OnceLock::new();

#[inline]
fn is_word_char(c: char) -> bool {
    if c.is_alphanumeric() {
        return true;
    }
    if c.is_ascii() {
        return false;
    }
    let mut buf = [0u8; 4];
    let s = c.encode_utf8(&mut buf);
    MARK_REGEX.get_or_init(|| Regex::new(r"^\p{M}$").unwrap()).is_match(s)
}

struct ArenaHaystacks {
    data: String,
    offsets: Vec<u32>,
}

impl ArenaHaystacks {
    fn with_capacity(total: usize, approx_bytes: usize) -> Self {
        let mut offsets = Vec::with_capacity(total + 1);
        offsets.push(0);
        Self {
            data: String::with_capacity(approx_bytes),
            offsets,
        }
    }

    #[inline(always)]
    fn len(&self) -> usize {
        self.offsets.len().saturating_sub(1)
    }

    #[inline(always)]
    fn get(&self, index: usize) -> &str {
        let start = self.offsets[index] as usize;
        let end = self.offsets[index + 1] as usize;
        &self.data[start..end]
    }

    #[inline]
    fn push_lower(&mut self, content: &str, sender_lower_nfc: &str) -> Result<(), &'static str> {
        if content.is_ascii() {
            if !content.bytes().any(|b| b.is_ascii_uppercase()) {
                self.data.push_str(content);
            } else {
                for &b in content.as_bytes() {
                    self.data.push(b.to_ascii_lowercase() as char);
                }
            }
        } else if is_nfc_quick(content.chars()) == IsNormalized::Yes {
            for ch in content.chars() {
                if ch.is_ascii() {
                    self.data.push(ch.to_ascii_lowercase());
                } else {
                    for lc in ch.to_lowercase() {
                        self.data.push(lc);
                    }
                }
            }
        } else {
            for ch in content.nfc() {
                for lc in ch.to_lowercase() {
                    self.data.push(lc);
                }
            }
        }
        self.data.push(' ');
        self.data.push_str(sender_lower_nfc);
        let end = u32::try_from(self.data.len()).map_err(|_| "Search arena exceeds 4GB limit")?;
        self.offsets.push(end);
        Ok(())
    }

    #[inline]
    fn push_raw(&mut self, content: &str, sender_nfc: &str) -> Result<(), &'static str> {
        if content.is_ascii() || is_nfc_quick(content.chars()) == IsNormalized::Yes {
            self.data.push_str(content);
        } else {
            self.data.extend(content.nfc());
        }
        self.data.push(' ');
        self.data.push_str(sender_nfc);
        let end = u32::try_from(self.data.len()).map_err(|_| "Search arena exceeds 4GB limit")?;
        self.offsets.push(end);
        Ok(())
    }
}

struct FastNeedle<'a> {
    bytes: &'a [u8],
    shift: [usize; 256],
}

impl<'a> FastNeedle<'a> {
    fn new(needle: &'a str) -> Self {
        let bytes = needle.as_bytes();
        let m = bytes.len();
        let mut shift = [m.max(1); 256];
        if m > 1 {
            for (i, &b) in bytes[..m - 1].iter().enumerate() {
                shift[b as usize] = m - 1 - i;
            }
        }
        Self { bytes, shift }
    }

    #[inline(always)]
    fn contains_in(&self, haystack: &str) -> bool {
        let h = haystack.as_bytes();
        let n = self.bytes;
        let m = n.len();
        if m == 0 {
            return true;
        }
        if h.len() < m {
            return false;
        }
        if m == 1 {
            return h.contains(&n[0]);
        }
        let last_idx = m - 1;
        let last_byte = n[last_idx];
        let mut pos = 0;
        let limit = h.len() - m;
        while pos <= limit {
            if h[pos + last_idx] == last_byte && h[pos..pos + last_idx] == n[..last_idx] {
                return true;
            }
            pos += self.shift[h[pos + last_idx] as usize];
        }
        false
    }
}

#[inline]
fn match_exact_word(haystack: &str, needle: &str, first_is_word: bool, last_is_word: bool) -> bool {
    let mut search_start = 0;
    while let Some(pos) = haystack[search_start..].find(needle) {
        let match_start = search_start + pos;
        let match_end = match_start + needle.len();

        let before_ok = if match_start == 0 {
            true
        } else {
            let prev_char = haystack[..match_start].chars().next_back().unwrap();
            if first_is_word {
                !is_word_char(prev_char)
            } else {
                prev_char.is_whitespace()
            }
        };

        let after_ok = if match_end == haystack.len() {
            true
        } else {
            let next_char = haystack[match_end..].chars().next().unwrap();
            if last_is_word {
                !is_word_char(next_char)
            } else {
                next_char.is_whitespace()
            }
        };

        if before_ok && after_ok {
            return true;
        }

        let step = haystack[match_start..]
            .chars()
            .next()
            .map_or(1, |c| c.len_utf8());
        search_start = match_start + step;
        if search_start >= haystack.len() {
            break;
        }
    }
    false
}

/// Pre-indexed stateful search engine designed for 200,000+ messages
#[wasm_bindgen]
pub struct TranscriptSearchEngine {
    lower_arena: ArenaHaystacks,
    raw_arena: Option<ArenaHaystacks>,
    sender_ids: Vec<u32>,
    unique_senders: Vec<String>,
    has_media: Vec<u8>,
    total_messages: usize,
}

#[wasm_bindgen]
impl TranscriptSearchEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(messages_val: JsValue) -> Result<TranscriptSearchEngine, JsValue> {
        let messages: Vec<SearchMessageInput> = serde_wasm_bindgen::from_value(messages_val)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        let total = messages.len();
        let mut lower_arena = ArenaHaystacks::with_capacity(total, total.saturating_mul(32));
        let mut raw_arena = ArenaHaystacks::with_capacity(total, total.saturating_mul(32));
        let mut sender_ids = Vec::with_capacity(total);
        let mut unique_senders: Vec<String> = Vec::new();
        let mut unique_senders_nfc: Vec<String> = Vec::new();
        let mut unique_senders_lower_nfc: Vec<String> = Vec::new();
        let mut sender_map: FastHashMap<String, u32> = FastHashMap::default();
        let mut has_media = Vec::with_capacity(total);

        for msg in messages {
            let content = msg.content.as_deref().unwrap_or("");
            let sender = msg.sender_name.as_deref().unwrap_or("");

            let sid = if let Some(&id) = sender_map.get(sender) {
                id
            } else {
                let id = unique_senders.len() as u32;
                let nfc: String = sender.nfc().collect();
                let lower = nfc.to_lowercase();
                unique_senders.push(sender.to_string());
                unique_senders_nfc.push(nfc);
                unique_senders_lower_nfc.push(lower);
                sender_map.insert(sender.to_string(), id);
                id
            };

            let sid_usize = sid as usize;
            lower_arena
                .push_lower(content, &unique_senders_lower_nfc[sid_usize])
                .map_err(JsValue::from_str)?;
            raw_arena
                .push_raw(content, &unique_senders_nfc[sid_usize])
                .map_err(JsValue::from_str)?;
            sender_ids.push(sid);

            let has_attachment = msg.photos.as_ref().is_some_and(|p| !p.is_empty())
                || msg.videos.as_ref().is_some_and(|v| !v.is_empty())
                || msg.audio_files.as_ref().is_some_and(|a| !a.is_empty())
                || msg.files.as_ref().is_some_and(|f| !f.is_empty());
            has_media.push(u8::from(has_attachment));
        }

        Ok(TranscriptSearchEngine {
            lower_arena,
            raw_arena: Some(raw_arena),
            sender_ids,
            unique_senders,
            has_media,
            total_messages: total,
        })
    }

    pub fn from_packed(
        contents_bytes: &[u8],
        contents_lens: &[u32],
        sender_ids_in: &[u32],
        unique_senders: Vec<String>,
        has_media_in: &[u8],
    ) -> Result<TranscriptSearchEngine, JsValue> {
        let total = contents_lens
            .len()
            .min(sender_ids_in.len())
            .min(has_media_in.len());

        let unique_senders_lower_nfc: Vec<String> = unique_senders
            .iter()
            .map(|s| {
                if s.is_ascii() {
                    s.to_ascii_lowercase()
                } else {
                    s.nfc().collect::<String>().to_lowercase()
                }
            })
            .collect();

        let approx_bytes = contents_bytes.len().saturating_add(total.saturating_mul(16));
        let mut lower_arena = ArenaHaystacks::with_capacity(total, approx_bytes);
        let mut sender_ids = Vec::with_capacity(total);
        let mut has_media = Vec::with_capacity(total);

        let mut offset: usize = 0;
        for i in 0..total {
            let len = contents_lens[i] as usize;
            let end = offset.saturating_add(len).min(contents_bytes.len());
            let content = if offset < end {
                std::str::from_utf8(&contents_bytes[offset..end]).unwrap_or("")
            } else {
                ""
            };
            offset = end;

            let sid = sender_ids_in[i];
            let sender_lower = unique_senders_lower_nfc
                .get(sid as usize)
                .map(String::as_str)
                .unwrap_or("");

            lower_arena
                .push_lower(content, sender_lower)
                .map_err(JsValue::from_str)?;
            sender_ids.push(sid);
            has_media.push(has_media_in[i]);
        }

        Ok(TranscriptSearchEngine {
            lower_arena,
            raw_arena: None,
            sender_ids,
            unique_senders,
            has_media,
            total_messages: total,
        })
    }

    pub fn from_packed_joined(
        joined_bytes: &[u8],
        sender_ids_in: &[u32],
        unique_senders: Vec<String>,
        has_media_in: &[u8],
    ) -> Result<TranscriptSearchEngine, JsValue> {
        let total = sender_ids_in.len().min(has_media_in.len());

        let unique_senders_lower_nfc: Vec<String> = unique_senders
            .iter()
            .map(|s| {
                if s.is_ascii() {
                    s.to_ascii_lowercase()
                } else {
                    s.nfc().collect::<String>().to_lowercase()
                }
            })
            .collect();

        let approx_bytes = joined_bytes.len().saturating_add(total.saturating_mul(16));
        let mut lower_arena = ArenaHaystacks::with_capacity(total, approx_bytes);
        let mut sender_ids = Vec::with_capacity(total);
        let mut has_media = Vec::with_capacity(total);

        let mut segments = joined_bytes.split(|&b| b == 0);
        for i in 0..total {
            let slice = segments.next().unwrap_or(&[]);
            let content = std::str::from_utf8(slice).unwrap_or("");
            let sid = sender_ids_in[i];
            let sender_lower = unique_senders_lower_nfc
                .get(sid as usize)
                .map(String::as_str)
                .unwrap_or("");

            lower_arena
                .push_lower(content, sender_lower)
                .map_err(JsValue::from_str)?;
            sender_ids.push(sid);
            has_media.push(has_media_in[i]);
        }

        Ok(TranscriptSearchEngine {
            lower_arena,
            raw_arena: None,
            sender_ids,
            unique_senders,
            has_media,
            total_messages: total,
        })
    }

    pub fn has_raw(&self) -> bool {
        self.raw_arena.is_some()
    }

    pub fn populate_raw(&mut self, contents_bytes: &[u8], contents_lens: &[u32]) -> Result<(), JsValue> {
        if self.raw_arena.is_some() {
            return Ok(());
        }
        let unique_senders_nfc: Vec<String> = self
            .unique_senders
            .iter()
            .map(|s| {
                if s.is_ascii() {
                    s.clone()
                } else {
                    s.nfc().collect()
                }
            })
            .collect();

        let mut raw_arena = ArenaHaystacks::with_capacity(
            self.total_messages,
            contents_bytes.len().saturating_add(self.total_messages.saturating_mul(16)),
        );
        let mut offset: usize = 0;
        let n = self.total_messages.min(contents_lens.len());
        for i in 0..n {
            let len = contents_lens[i] as usize;
            let end = offset.saturating_add(len).min(contents_bytes.len());
            let content = if offset < end {
                std::str::from_utf8(&contents_bytes[offset..end]).unwrap_or("")
            } else {
                ""
            };
            offset = end;

            let sid = self.sender_ids[i] as usize;
            let sender_nfc = unique_senders_nfc
                .get(sid)
                .map(String::as_str)
                .unwrap_or("");
            raw_arena
                .push_raw(content, sender_nfc)
                .map_err(JsValue::from_str)?;
        }
        while raw_arena.len() < self.total_messages {
            let sid = self.sender_ids[raw_arena.len()] as usize;
            let sender_nfc = unique_senders_nfc
                .get(sid)
                .map(String::as_str)
                .unwrap_or("");
            raw_arena
                .push_raw("", sender_nfc)
                .map_err(JsValue::from_str)?;
        }
        self.raw_arena = Some(raw_arena);
        Ok(())
    }

    pub fn populate_raw_joined(&mut self, joined_bytes: &[u8]) -> Result<(), JsValue> {
        if self.raw_arena.is_some() {
            return Ok(());
        }
        let unique_senders_nfc: Vec<String> = self
            .unique_senders
            .iter()
            .map(|s| {
                if s.is_ascii() {
                    s.clone()
                } else {
                    s.nfc().collect()
                }
            })
            .collect();

        let mut raw_arena = ArenaHaystacks::with_capacity(
            self.total_messages,
            joined_bytes.len().saturating_add(self.total_messages.saturating_mul(16)),
        );
        let mut segments = joined_bytes.split(|&b| b == 0);
        for &sid in self.sender_ids.iter().take(self.total_messages) {
            let slice = segments.next().unwrap_or(&[]);
            let content = std::str::from_utf8(slice).unwrap_or("");
            let sender_nfc = unique_senders_nfc
                .get(sid as usize)
                .map(String::as_str)
                .unwrap_or("");
            raw_arena
                .push_raw(content, sender_nfc)
                .map_err(JsValue::from_str)?;
        }
        self.raw_arena = Some(raw_arena);
        Ok(())
    }

    #[wasm_bindgen(getter)]
    pub fn size(&self) -> usize {
        self.total_messages
    }

    fn run_search(&self, query: &str, options: &SearchOptions, limit: Option<usize>) -> Result<(u32, Vec<u32>), JsValue> {
        let match_mode = options.match_mode.as_deref().unwrap_or("contains");
        let case_sensitive = options.case_sensitive.unwrap_or(false);
        let sender_filter = options.sender.as_deref().unwrap_or("");
        let has_media_only = options.has_media_only.unwrap_or(false);

        let raw_needle = query.trim();
        if raw_needle.is_empty() && sender_filter.is_empty() && !has_media_only {
            return Ok((0, Vec::new()));
        }

        let sender_id_filter: Option<u32> = if sender_filter.is_empty() {
            None
        } else {
            match self.unique_senders.iter().position(|s| s == sender_filter) {
                Some(pos) => Some(pos as u32),
                None => return Ok((0, Vec::new())),
            }
        };

        let arena: &ArenaHaystacks = if case_sensitive {
            match &self.raw_arena {
                Some(raw) => raw,
                None => return Err(JsValue::from_str("RAW_NOT_INITIALIZED")),
            }
        } else {
            &self.lower_arena
        };

        let needle: String = if raw_needle.is_ascii() {
            if case_sensitive {
                raw_needle.to_string()
            } else {
                raw_needle.to_ascii_lowercase()
            }
        } else {
            let n: String = raw_needle.nfc().collect();
            if case_sensitive {
                n
            } else {
                n.to_lowercase()
            }
        };

        let is_exact = match_mode == "exactWord" && !needle.is_empty();
        let (first_is_word, last_is_word) = if is_exact {
            let mut chars = needle.chars();
            let first = chars.next().is_some_and(is_word_char);
            let last = needle.chars().next_back().is_some_and(is_word_char);
            (first, last)
        } else {
            (false, false)
        };

        let fast_needle = if !is_exact && !needle.is_empty() {
            Some(FastNeedle::new(&needle))
        } else {
            None
        };

        let max_keep = limit.unwrap_or(usize::MAX);
        let mut matched_indices: Vec<u32> = Vec::with_capacity(max_keep.min(512));
        let mut total_hits: u32 = 0;

        for i in 0..self.total_messages {
            if let Some(target_sid) = sender_id_filter {
                if self.sender_ids[i] != target_sid {
                    continue;
                }
            }

            if has_media_only && self.has_media[i] == 0 {
                continue;
            }

            let is_match = if needle.is_empty() {
                true
            } else {
                let haystack = arena.get(i);
                if let Some(ref finder) = fast_needle {
                    finder.contains_in(haystack)
                } else {
                    match_exact_word(haystack, &needle, first_is_word, last_is_word)
                }
            };

            if is_match {
                total_hits += 1;
                if matched_indices.len() < max_keep {
                    matched_indices.push(i as u32);
                }
            }
        }

        Ok((total_hits, matched_indices))
    }

    /// Fast search returning all matched indices
    pub fn search(&self, query: &str, options_val: JsValue) -> Result<Vec<u32>, JsValue> {
        let options: SearchOptions = serde_wasm_bindgen::from_value(options_val)
            .unwrap_or_default();
        let (_, indices) = self.run_search(query, &options, None)?;
        Ok(indices)
    }

    /// Bounded search returning [total_hits, idx_0, idx_1, ...] with at most `limit` indices.
    /// Eliminates multi-hundred-thousand element array allocations on short/broad queries.
    pub fn search_limited(&self, query: &str, options_val: JsValue, limit: usize) -> Result<Vec<u32>, JsValue> {
        let options: SearchOptions = serde_wasm_bindgen::from_value(options_val)
            .unwrap_or_default();
        let (total_hits, mut indices) = self.run_search(query, &options, Some(limit))?;
        let mut out = Vec::with_capacity(1 + indices.len());
        out.push(total_hits);
        out.append(&mut indices);
        Ok(out)
    }
}

pub fn search_transcript_indices(
    messages: &[SearchMessageInput],
    query: &str,
    options: &SearchOptions,
) -> Vec<usize> {
    let match_mode = options.match_mode.as_deref().unwrap_or("contains");
    let case_sensitive = options.case_sensitive.unwrap_or(false);
    let sender_filter = options.sender.as_deref().unwrap_or("");
    let has_media_only = options.has_media_only.unwrap_or(false);

    let raw_needle = query.trim();
    if raw_needle.is_empty() && sender_filter.is_empty() && !has_media_only {
        return Vec::new();
    }

    let mut needle: String = raw_needle.nfc().collect();
    if !case_sensitive {
        needle = needle.to_lowercase();
    }

    let is_exact = match_mode == "exactWord" && !needle.is_empty();
    let first_is_word = needle.chars().next().is_some_and(is_word_char);
    let last_is_word = needle.chars().next_back().is_some_and(is_word_char);

    let mut matched_indices = Vec::new();

    for (index, msg) in messages.iter().enumerate() {
        if !sender_filter.is_empty() && msg.sender_name.as_deref().unwrap_or("") != sender_filter {
            continue;
        }

        if has_media_only {
            let has_attachment = msg.photos.as_ref().is_some_and(|p| !p.is_empty())
                || msg.videos.as_ref().is_some_and(|v| !v.is_empty())
                || msg.audio_files.as_ref().is_some_and(|a| !a.is_empty())
                || msg.files.as_ref().is_some_and(|f| !f.is_empty());
            if !has_attachment {
                continue;
            }
        }

        if needle.is_empty() {
            matched_indices.push(index);
            continue;
        }

        let content = msg.content.as_deref().unwrap_or("");
        let sender = msg.sender_name.as_deref().unwrap_or("");
        let combined = format!("{} {}", content, sender);
        let mut haystack: String = combined.nfc().collect();
        if !case_sensitive {
            haystack = haystack.to_lowercase();
        }

        if is_exact {
            if match_exact_word(&haystack, &needle, first_is_word, last_is_word) {
                matched_indices.push(index);
            }
        } else if haystack.contains(&needle) {
            matched_indices.push(index);
        }
    }

    matched_indices
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_search() {
        let messages = vec![
            SearchMessageInput {
                content: Some("Xin chào bạn".to_string()),
                sender_name: Some("Hoàng".to_string()),
                photos: None,
                videos: None,
                audio_files: None,
                files: None,
            },
            SearchMessageInput {
                content: Some("chào buổi sáng".to_string()),
                sender_name: Some("Linh".to_string()),
                photos: None,
                videos: None,
                audio_files: None,
                files: None,
            },
        ];

        let options = SearchOptions {
            match_mode: Some("contains".to_string()),
            case_sensitive: Some(false),
            sender: None,
            has_media_only: None,
        };

        let indices = search_transcript_indices(&messages, "chào", &options);
        assert_eq!(indices, vec![0, 1]);
    }

    #[test]
    fn test_exact_word_multibyte_utf8_no_panic() {
        let messages = vec![
            SearchMessageInput {
                content: Some("đá bóng đá".to_string()),
                sender_name: Some("A".to_string()),
                photos: None,
                videos: None,
                audio_files: None,
                files: None,
            },
        ];
        let options = SearchOptions {
            match_mode: Some("exactWord".to_string()),
            case_sensitive: Some(false),
            sender: None,
            has_media_only: None,
        };
        let indices = search_transcript_indices(&messages, "á", &options);
        assert!(indices.is_empty());
    }

    #[test]
    fn test_from_packed_and_lazy_raw() {
        let c1 = "Xin chào";
        let c2 = "Hello World";
        let mut bytes = Vec::new();
        bytes.extend_from_slice(c1.as_bytes());
        bytes.extend_from_slice(c2.as_bytes());
        let lens = [c1.len() as u32, c2.len() as u32];
        let sids = [0, 1];
        let senders = vec!["Hoàng".to_string(), "Linh".to_string()];
        let has_media = [0u8, 1u8];

        let mut engine = TranscriptSearchEngine::from_packed(&bytes, &lens, &sids, senders, &has_media).unwrap();
        assert_eq!(engine.size(), 2);
        assert!(!engine.has_raw());
        engine.populate_raw(&bytes, &lens).unwrap();
        assert!(engine.has_raw());
        assert_eq!(engine.lower_arena.get(0), "xin chào hoàng");
        assert_eq!(engine.raw_arena.as_ref().unwrap().get(1), "Hello World Linh");
    }

    #[test]
    fn test_from_packed_joined_and_search_limited() {
        let joined = b"Xin ch\xC3\xA0o\0Ch\xC3\xA0o b\xE1\xBA\xA1n\0Ch\xC3\xA0o ng\xC3\xA0y m\xE1\xBB\x9Bi";
        let sids = [0, 1, 0];
        let senders = vec!["Hoàng".to_string(), "Linh".to_string()];
        let has_media = [0u8, 1u8, 0u8];

        let mut engine = TranscriptSearchEngine::from_packed_joined(joined, &sids, senders, &has_media).unwrap();
        assert_eq!(engine.size(), 3);
        let opts = SearchOptions {
            match_mode: Some("contains".to_string()),
            case_sensitive: Some(false),
            sender: None,
            has_media_only: None,
        };
        let (total, limited) = engine.run_search("chào", &opts, Some(2)).unwrap();
        assert_eq!(total, 3);
        assert_eq!(limited, vec![0, 1]);

        engine.populate_raw_joined(joined).unwrap();
        let raw_opts = SearchOptions {
            match_mode: Some("contains".to_string()),
            case_sensitive: Some(true),
            sender: None,
            has_media_only: None,
        };
        let (raw_total, raw_limited) = engine.run_search("Chào", &raw_opts, Some(5)).unwrap();
        assert_eq!(raw_total, 2);
        assert_eq!(raw_limited, vec![1, 2]);
    }

    #[test]
    fn test_exact_word_combining_mark_boundary() {
        let messages = vec![SearchMessageInput {
            content: Some("e\u{0302}\u{0309} test".to_string()),
            sender_name: Some("A".to_string()),
            photos: None,
            videos: None,
            audio_files: None,
            files: None,
        }];
        let options = SearchOptions {
            match_mode: Some("exactWord".to_string()),
            case_sensitive: Some(false),
            sender: None,
            has_media_only: None,
        };
        let indices = search_transcript_indices(&messages, "e\u{0302}", &options);
        assert!(indices.is_empty());
    }
}
