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
            r"(?i)^(?:[\p{L}\p{M}\p{N}._-]+(?:\s+[\p{L}\p{M}\p{N}._-]+){0,3}\s+)?đã gửi một (?:file đính kèm|tệp đính kèm|hình ảnh|ảnh|video|file|tệp|đoạn ghi âm|nhãn dán|sticker)\.?$",
            r"(?i)^(?:[\p{L}\p{M}\p{N}._-]+(?:\s+[\p{L}\p{M}\p{N}._-]+){0,3}\s+)?sent (?:an attachment|a photo|a video|a file|an audio file|a sticker)\.?$",
            r"(?i)^cuộc gọi (?:video|thoại|âm thanh)(?: (?:đã bắt đầu|đã kết thúc|bị nhỡ|nhỡ))?\.?$",
            r"(?i)^(?:[\p{L}\p{M}\p{N}._-]+(?:\s+[\p{L}\p{M}\p{N}._-]+){0,3}\s+)?(?:đã bỏ lỡ|đã nhỡ|đã bắt đầu|đã kết thúc|đã gọi) (?:một )?cuộc gọi (?:video|thoại|âm thanh)\.?$",
            r"(?i)^(?:video|audio|phone) call (?:started|ended|missed)\.?$",
            r"(?i)^(?:[\p{L}\p{M}\p{N}._-]+(?:\s+[\p{L}\p{M}\p{N}._-]+){0,3}\s+)?(?:missed|started|ended) (?:(?:a|an) )?(?:video|audio|phone) call\.?$",
            r"(?i)^tin nhắn đã (?:bị thu hồi|được gỡ)\.?$",
            r"(?i)^this message was unsent\.?$",
            r"(?i)^reacted\s+.*to your message\.?$",
            r"(?i)^đã bày tỏ cảm xúc\s+.*về tin nhắn của bạn\.?$",
            r"(?i)^đã phản ứng\s+.*với tin nhắn của bạn\.?$",
            r"(?i)^liked a message\.?$",
            r"(?i)^đã thích một tin nhắn\.?$",
        ])
        .unwrap()
    })
}

fn get_emoji_regex() -> &'static Regex {
    EMOJI_REGEX.get_or_init(|| {
        Regex::new(r"(?:[#*0-9]\u{FE0F}?\u{20E3}|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:[\u{E0020}-\u{E007E}]+\u{E007F}|\p{Emoji_Modifier}|\u{FE0F}|\u{FE0E})?(?:\u{200D}\p{Extended_Pictographic}(?:[\u{E0020}-\u{E007E}]+\u{E007F}|\p{Emoji_Modifier}|\u{FE0F}|\u{FE0E})?)*|\p{Emoji_Modifier})[\u{FE0F}\u{FE0E}]*").unwrap()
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

enum StopwordFilter<'a> {
    Default(&'static FastHashSet<&'static str>),
    Custom(&'a FastHashSet<String>),
}

impl<'a> StopwordFilter<'a> {
    #[inline]
    fn contains(&self, word: &str) -> bool {
        match self {
            Self::Default(set) => set.contains(word),
            Self::Custom(set) => set.contains(word),
        }
    }
}

fn build_custom_stopwords_set(words: &[String]) -> FastHashSet<String> {
    let mut set = FastHashSet::default();
    for raw in words {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let normalized = trimmed.nfc().collect::<String>().to_lowercase();
        if !normalized.is_empty() {
            set.insert(normalized);
        }
    }
    set
}

#[inline]
fn record_word(
    word: &str,
    stopwords: &StopwordFilter<'_>,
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

#[inline]
fn extract_words_from_slice(
    slice: &str,
    word_re: &Regex,
    stopwords: &StopwordFilter<'_>,
    word_counts: &mut FastHashMap<String, u32>,
    scratch: &mut String,
    nfc_scratch: &mut String,
) {
    if slice.is_empty() {
        return;
    }
    for mat in word_re.find_iter(slice) {
        let token = mat.as_str();
        scratch.clear();
        if token.is_ascii() {
            for &b in token.as_bytes() {
                scratch.push(b.to_ascii_lowercase() as char);
            }
        } else {
            nfc_scratch.clear();
            nfc_scratch.extend(token.nfc());
            if nfc_scratch.contains('Σ') {
                scratch.push_str(&nfc_scratch.to_lowercase());
            } else {
                for ch in nfc_scratch.chars() {
                    for lc in ch.to_lowercase() {
                        scratch.push(lc);
                    }
                }
            }
        }
        record_word(scratch.as_str(), stopwords, word_counts);
    }
}

fn analyze_vocabulary_iter<'a, I>(contents: I, custom_stopwords: Option<&[String]>) -> VocabularyResult
where
    I: Iterator<Item = &'a str>,
{
    let custom_set = custom_stopwords.map(build_custom_stopwords_set);
    let stopwords = match &custom_set {
        Some(set) => StopwordFilter::Custom(set),
        None => StopwordFilter::Default(get_stopwords()),
    };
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
                    record_word(scratch.as_str(), &stopwords, &mut word_counts);
                } else {
                    i += 1;
                }
            }
            continue;
        }

        // Single-pass emoji counting & word extraction on slices between emojis
        let mut last_end = 0usize;
        for mat in emoji_re.find_iter(content) {
            let emoji_str = mat.as_str();
            if let Some(count) = emoji_counts.get_mut(emoji_str) {
                *count += 1;
            } else {
                emoji_counts.insert(emoji_str.to_string(), 1);
            }
            extract_words_from_slice(
                &content[last_end..mat.start()],
                word_re,
                &stopwords,
                &mut word_counts,
                &mut scratch,
                &mut nfc_scratch,
            );
            last_end = mat.end();
        }

        extract_words_from_slice(
            &content[last_end..],
            word_re,
            &stopwords,
            &mut word_counts,
            &mut scratch,
            &mut nfc_scratch,
        );
    }

    VocabularyResult {
        top_words: sort_terms(word_counts),
        top_emojis: sort_terms(emoji_counts),
    }
}

pub fn analyze_vocabulary(messages: &[RawMessageInput]) -> VocabularyResult {
    analyze_vocabulary_with_stopwords(messages, None)
}

pub fn analyze_vocabulary_with_stopwords(
    messages: &[RawMessageInput],
    custom_stopwords: Option<&[String]>,
) -> VocabularyResult {
    analyze_vocabulary_iter(messages.iter().filter_map(|m| m.content.as_deref()), custom_stopwords)
}

pub fn analyze_vocabulary_packed(contents_bytes: &[u8], contents_lens: &[u32]) -> VocabularyResult {
    analyze_vocabulary_packed_with_stopwords(contents_bytes, contents_lens, None)
}

pub fn analyze_vocabulary_packed_with_stopwords(
    contents_bytes: &[u8],
    contents_lens: &[u32],
    custom_stopwords: Option<&[String]>,
) -> VocabularyResult {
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
    analyze_vocabulary_iter(iter, custom_stopwords)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_system_messages() {
        assert!(is_system_message_text("Đã gửi một hình ảnh"));
        assert!(is_system_message_text("Bạn đã gửi một file đính kèm."));
        assert!(is_system_message_text("Lan đã gửi một video."));
        assert!(is_system_message_text("Nguye\u{0302}\u{0303}n đã gửi một hình ảnh."));
        assert!(is_system_message_text("Hie\u{0302}\u{0301}u sent a photo."));
        assert!(is_system_message_text("Đa\u{0323}t đã bỏ lỡ cuộc gọi video."));
        assert!(is_system_message_text("Sent an attachment"));
        assert!(is_system_message_text("You sent a photo."));
        assert!(is_system_message_text("Reacted ❤️ to your message."));
        assert!(is_system_message_text("Reacted ❤️to your message"));
        assert!(is_system_message_text("Cuộc gọi video đã kết thúc"));
        assert!(is_system_message_text("Lan đã bỏ lỡ cuộc gọi video."));
        assert!(is_system_message_text("You missed a video call."));
        assert!(is_system_message_text("This message was unsent"));
        assert!(is_system_message_text(""));
        assert!(!is_system_message_text("Mai nhắc tớ về cuộc gọi video với Lan nhé!"));
        assert!(!is_system_message_text("I sent a photo last night. Did you see it?"));
        assert!(!is_system_message_text("Hôm qua, tớ đã gửi một hình ảnh."));
        assert!(!is_system_message_text("She reacted angrily to your message yesterday"));
        assert!(!is_system_message_text("He said liked a message"));
    }

    #[test]
    fn test_greek_final_sigma_vocabulary_and_stopwords() {
        let messages = vec![
            RawMessageInput { content: Some("ΟΣ".to_string()) },
            RawMessageInput { content: Some("ΣΟ".to_string()) },
            RawMessageInput { content: Some("ΟΣΟΣ".to_string()) },
        ];
        let res = analyze_vocabulary(&messages);
        assert!(res.top_words.contains(&TermCount { term: "ος".to_string(), count: 1 }));
        assert!(res.top_words.contains(&TermCount { term: "σο".to_string(), count: 1 }));
        assert!(res.top_words.contains(&TermCount { term: "οσος".to_string(), count: 1 }));

        let custom = vec!["ΟΣ".to_string()];
        let filtered = analyze_vocabulary_with_stopwords(&messages, Some(&custom));
        assert!(!filtered.top_words.iter().any(|w| w.term == "ος"));
        assert!(filtered.top_words.iter().any(|w| w.term == "σο"));
        assert!(filtered.top_words.iter().any(|w| w.term == "οσος"));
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

        let trailing_vs = vec![RawMessageInput {
            content: Some("👍🏻\u{FE0F} 1️⃣\u{FE0F} 🇻🇳\u{FE0F} 🏴󠁧󠁢󠁥󠁮󠁧󠁿\u{FE0F} 👨‍👩‍👧‍👦\u{FE0F} ❤️\u{FE0F} 🏻\u{FE0F} ⭐️\u{FE0F} ❤\u{FE0E}\u{FE0F} ✨\u{FE0F}\u{FE0F}".to_string()),
        }];
        let vs_res = analyze_vocabulary(&trailing_vs);
        assert!(vs_res.top_words.is_empty(), "got unexpected words: {:?}", vs_res.top_words);
        assert_eq!(vs_res.top_emojis.len(), 10);
    }

    #[test]
    fn test_analyze_vocabulary_custom_stopwords() {
        let messages = vec![RawMessageInput {
            content: Some("Anh café café ok".to_string()),
        }];
        let custom = vec!["CAFÉ".to_string()];
        let res = analyze_vocabulary_with_stopwords(&messages, Some(&custom));
        assert_eq!(
            res.top_words,
            vec![
                TermCount { term: "anh".to_string(), count: 1 },
                TermCount { term: "ok".to_string(), count: 1 },
            ]
        );

        let empty: Vec<String> = Vec::new();
        let res_empty = analyze_vocabulary_with_stopwords(&messages, Some(&empty));
        assert_eq!(res_empty.top_words[0], TermCount { term: "café".to_string(), count: 2 });
        assert_eq!(res_empty.top_words.len(), 3);
    }
}
