use std::borrow::Cow;
use std::sync::OnceLock;
use regex::{Regex, RegexSet};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use crate::hasher::{FastHashMap, FastHashSet};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TermCount {
    pub term: String,
    pub count: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct VocabularyResult {
    #[serde(rename = "topWords")]
    pub top_words: Vec<TermCount>,
    #[serde(rename = "topEmojis")]
    pub top_emojis: Vec<TermCount>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct RawMessageInput {
    pub content: Option<String>,
}

const TOP_LIMIT: usize = 20;

const STOPWORDS: &[&str] = &[
    "và", "thì", "là", "mà", "ở", "của", "cho", "với", "nè", "nha", "nhé", "ơi", "ạ",
    "em", "anh", "mình", "tôi", "bạn", "có", "được", "đã", "đang", "sẽ", "này", "đó",
    "kia", "rồi", "nhưng", "hay", "thôi", "đi", "ừ", "uh", "ok", "oke",
];

static STOPWORDS_SET: OnceLock<FastHashSet<&'static str>> = OnceLock::new();
static SYSTEM_PATTERN_SET: OnceLock<RegexSet> = OnceLock::new();
static EMOJI_REGEX: OnceLock<Regex> = OnceLock::new();
static WORD_REGEX: OnceLock<Regex> = OnceLock::new();

fn get_stopwords() -> &'static FastHashSet<&'static str> {
    STOPWORDS_SET.get_or_init(|| STOPWORDS.iter().copied().collect())
}

fn get_system_pattern_set() -> &'static RegexSet {
    SYSTEM_PATTERN_SET.get_or_init(|| {
        RegexSet::new([
            r"(?i)đã gửi một (file đính kèm|tệp đính kèm|hình ảnh|ảnh|video|file|tệp|đoạn ghi âm)",
            r"(?i)sent (an attachment|a photo|a video|a file|an audio file)",
            r"(?i)cuộc gọi (video|thoại|âm thanh)",
            r"(?i)(video|audio|phone) call (started|ended|missed)",
            r"(?i)tin nhắn đã (bị thu hồi|được gỡ)",
            r"(?i)this message was unsent",
            r"(?i)reacted\s+.*to your message",
            r"(?i)đã bày tỏ cảm xúc\s+.*về tin nhắn của bạn",
            r"(?i)liked a message",
            r"(?i)đã thích một tin nhắn",
            r"(?i)đã phản ứng\s+.*với tin nhắn của bạn",
        ])
        .unwrap()
    })
}

fn get_emoji_regex() -> &'static Regex {
    EMOJI_REGEX.get_or_init(|| {
        Regex::new(r"(?:[#*0-9]\u{FE0F}?\u{20E3}|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:[\u{E0020}-\u{E007E}]+\u{E007F}|\p{Emoji_Modifier}|\u{FE0F}|\u{FE0E})?(?:\u{200D}\p{Extended_Pictographic}(?:[\u{E0020}-\u{E007E}]+\u{E007F}|\p{Emoji_Modifier}|\u{FE0F}|\u{FE0E})?)*)").unwrap()
    })
}

fn get_word_regex() -> &'static Regex {
    WORD_REGEX.get_or_init(|| {
        Regex::new(r"[\p{L}\p{M}\p{N}]+").unwrap()
    })
}

pub fn is_system_message_text(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return true;
    }
    get_system_pattern_set().is_match(trimmed)
}

fn sort_terms(counts: FastHashMap<String, u32>) -> Vec<TermCount> {
    let mut list: Vec<TermCount> = counts
        .into_iter()
        .map(|(term, count)| TermCount { term, count })
        .collect();

    if list.len() > TOP_LIMIT {
        list.select_nth_unstable_by(TOP_LIMIT - 1, |left, right| {
            right.count.cmp(&left.count)
        });
        let cutoff_count = list[TOP_LIMIT - 1].count;
        list.retain(|item| item.count >= cutoff_count);
    }

    list.sort_by(|left, right| {
        right.count.cmp(&left.count).then_with(|| left.term.cmp(&right.term))
    });

    list
}

#[inline]
fn record_word(
    word: &str,
    stopwords: &FastHashSet<&'static str>,
    word_counts: &mut FastHashMap<String, u32>,
) {
    if stopwords.contains(word) {
        return;
    }
    if let Some(count) = word_counts.get_mut(word) {
        *count += 1;
    } else {
        word_counts.insert(word.to_string(), 1);
    }
}

fn analyze_vocabulary_iter<'a, I>(contents: I) -> VocabularyResult
where
    I: Iterator<Item = &'a str>,
{
    let stopwords = get_stopwords();
    let mut word_counts: FastHashMap<String, u32> = FastHashMap::default();
    let mut emoji_counts: FastHashMap<String, u32> = FastHashMap::default();

    let emoji_re = get_emoji_regex();
    let word_re = get_word_regex();

    let mut scratch = String::with_capacity(64);
    let mut nfc_scratch = String::with_capacity(64);

    for raw in contents {
        let content = raw.trim();
        if is_system_message_text(content) {
            continue;
        }

        if content.is_ascii() {
            // Fast path: ASCII has no emojis, no combining marks, and NFC is a no-op
            let bytes = content.as_bytes();
            let mut i = 0;
            while i < bytes.len() {
                if bytes[i].is_ascii_alphanumeric() {
                    let start = i;
                    i += 1;
                    while i < bytes.len() && bytes[i].is_ascii_alphanumeric() {
                        i += 1;
                    }
                    scratch.clear();
                    for &b in &bytes[start..i] {
                        scratch.push(b.to_ascii_lowercase() as char);
                    }
                    record_word(scratch.as_str(), stopwords, &mut word_counts);
                } else {
                    i += 1;
                }
            }
            continue;
        }

        // Single-pass emoji counting; skip replace_all when no emoji matched
        let mut has_emoji = false;
        for mat in emoji_re.find_iter(content) {
            has_emoji = true;
            let emoji_str = mat.as_str();
            if let Some(count) = emoji_counts.get_mut(emoji_str) {
                *count += 1;
            } else {
                emoji_counts.insert(emoji_str.to_string(), 1);
            }
        }

        let without_emoji: Cow<'_, str> = if has_emoji {
            emoji_re.replace_all(content, " ")
        } else {
            Cow::Borrowed(content)
        };

        for mat in word_re.find_iter(&without_emoji) {
            let token = mat.as_str();
            scratch.clear();
            if token.is_ascii() {
                for &b in token.as_bytes() {
                    scratch.push(b.to_ascii_lowercase() as char);
                }
            } else {
                nfc_scratch.clear();
                nfc_scratch.extend(token.nfc());
                for ch in nfc_scratch.chars() {
                    for lc in ch.to_lowercase() {
                        scratch.push(lc);
                    }
                }
            }
            record_word(scratch.as_str(), stopwords, &mut word_counts);
        }
    }

    VocabularyResult {
        top_words: sort_terms(word_counts),
        top_emojis: sort_terms(emoji_counts),
    }
}

pub fn analyze_vocabulary(messages: &[RawMessageInput]) -> VocabularyResult {
    analyze_vocabulary_iter(messages.iter().filter_map(|m| m.content.as_deref()))
}

pub fn analyze_vocabulary_packed(contents_bytes: &[u8], contents_lens: &[u32]) -> VocabularyResult {
    let mut offset: usize = 0;
    let iter = contents_lens.iter().filter_map(|&len| {
        let len = len as usize;
        let end = offset.saturating_add(len).min(contents_bytes.len());
        let slice = if offset < end {
            std::str::from_utf8(&contents_bytes[offset..end]).ok()
        } else {
            None
        };
        offset = end;
        slice
    });
    analyze_vocabulary_iter(iter)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_system_messages() {
        assert!(is_system_message_text("Đã gửi một hình ảnh"));
        assert!(is_system_message_text("Sent an attachment"));
        assert!(is_system_message_text("Cuộc gọi video đã kết thúc"));
        assert!(is_system_message_text("This message was unsent"));
        assert!(is_system_message_text(""));
    }

    #[test]
    fn test_analyze_vocabulary() {
        let messages = vec![
            RawMessageInput {
                content: Some("Anh ơi mình và em nói hello hello".to_string()),
            },
            RawMessageInput {
                content: Some("café café café 😊😊".to_string()),
            },
            RawMessageInput {
                content: Some("Đã gửi một hình ảnh".to_string()),
            },
        ];

        let result = analyze_vocabulary(&messages);
        assert_eq!(
            result.top_words,
            vec![
                TermCount { term: "café".to_string(), count: 3 },
                TermCount { term: "hello".to_string(), count: 2 },
                TermCount { term: "nói".to_string(), count: 1 },
            ]
        );
        assert_eq!(
            result.top_emojis,
            vec![TermCount { term: "😊".to_string(), count: 2 }]
        );
    }

    #[test]
    fn test_analyze_vocabulary_packed_ascii_and_cutoff() {
        let mut bytes = Vec::new();
        let mut lens = Vec::new();
        let inputs = [
            "Hello world hello 123",
            "Sent an attachment",
            "café café 😊",
            "ok nhé",
        ];
        for s in inputs {
            bytes.extend_from_slice(s.as_bytes());
            lens.push(s.len() as u32);
        }
        let res = analyze_vocabulary_packed(&bytes, &lens);
        assert_eq!(res.top_words[0], TermCount { term: "café".to_string(), count: 2 });
        assert_eq!(res.top_words[1], TermCount { term: "hello".to_string(), count: 2 });
        assert_eq!(res.top_emojis, vec![TermCount { term: "😊".to_string(), count: 1 }]);
    }

    #[test]
    fn test_complex_emojis_flags_skin_tones_keycaps() {
        let messages = vec![RawMessageInput {
            content: Some("Chào 🇻🇳 👍🏻 1️⃣ ❤️".to_string()),
        }];
        let res = analyze_vocabulary(&messages);
        assert_eq!(
            res.top_words,
            vec![TermCount { term: "chào".to_string(), count: 1 }]
        );
        assert_eq!(res.top_emojis.len(), 4);
        assert!(res.top_emojis.contains(&TermCount { term: "🇻🇳".to_string(), count: 1 }));
        assert!(res.top_emojis.contains(&TermCount { term: "👍🏻".to_string(), count: 1 }));
        assert!(res.top_emojis.contains(&TermCount { term: "1️⃣".to_string(), count: 1 }));
        assert!(res.top_emojis.contains(&TermCount { term: "❤️".to_string(), count: 1 }));
    }
}
