use serde::Serialize;
use serde_wasm_bindgen::Serializer;
use wasm_bindgen::prelude::*;

pub mod encoding;
pub mod hasher;
pub mod search;
pub mod stats;
pub mod word_analysis;

pub use search::TranscriptSearchEngine;

const JSON_SERIALIZER: Serializer = Serializer::json_compatible();

fn serialize_stats_result(result: &stats::ConversationStatsResult) -> Result<JsValue, JsValue> {
    if result.messageRatio.contains_key("__proto__") {
        let json = serde_json::to_string(result)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        return js_sys::JSON::parse(&json);
    }
    result
        .serialize(&JSON_SERIALIZER)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn fix_encoding(input: &str) -> String {
    encoding::fix_encoding(input)
}

#[wasm_bindgen]
pub fn is_system_message_text(text: &str) -> bool {
    word_analysis::is_system_message_text(text)
}

#[wasm_bindgen]
pub fn analyze_vocabulary(
    messages_val: JsValue,
    custom_stopwords: Option<Vec<String>>,
) -> Result<JsValue, JsValue> {
    let messages: Vec<word_analysis::RawMessageInput> = serde_wasm_bindgen::from_value(messages_val)
        .unwrap_or_default();
    let result = word_analysis::analyze_vocabulary_with_stopwords(
        &messages,
        custom_stopwords.as_deref(),
    );
    result
        .serialize(&JSON_SERIALIZER)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn analyze_vocabulary_packed(
    contents_bytes: &[u8],
    contents_lens: &[u32],
    custom_stopwords: Option<Vec<String>>,
) -> Result<JsValue, JsValue> {
    let result = word_analysis::analyze_vocabulary_packed_with_stopwords(
        contents_bytes,
        contents_lens,
        custom_stopwords.as_deref(),
    );
    result
        .serialize(&JSON_SERIALIZER)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn is_reaction_message(content: Option<String>) -> bool {
    stats::is_reaction_message(content.as_deref())
}

#[wasm_bindgen]
pub fn calculate_conversation_stats(
    messages_val: JsValue,
    participants_val: JsValue,
    initiator_reset_hour: Option<u32>,
    max_response_hours: Option<u32>,
    exclude_reactions: Option<bool>,
) -> Result<JsValue, JsValue> {
    let messages: Vec<stats::StatsMessageInput> = serde_wasm_bindgen::from_value(messages_val)
        .unwrap_or_default();
    let participants: Vec<String> = serde_wasm_bindgen::from_value(participants_val)
        .unwrap_or_default();
    let defaults = stats::StatsOptions::default();
    let options = stats::StatsOptions {
        initiator_reset_hour: initiator_reset_hour.unwrap_or(defaults.initiator_reset_hour),
        max_response_hours: max_response_hours.unwrap_or(defaults.max_response_hours),
        exclude_reactions: exclude_reactions.unwrap_or(defaults.exclude_reactions),
    };
    let result = stats::calculate_conversation_stats_with_options(&messages, &participants, options);
    serialize_stats_result(&result)
}

#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub fn calculate_conversation_stats_packed(
    timestamps: &[f64],
    sender_ids: &[u32],
    unique_senders: Vec<String>,
    contents_bytes: &[u8],
    contents_lens: &[u32],
    participants: Vec<String>,
    tz_offset_minutes: i32,
    has_dst: bool,
    initiator_reset_hour: Option<u32>,
    max_response_hours: Option<u32>,
    exclude_reactions: Option<bool>,
) -> Result<JsValue, JsValue> {
    let defaults = stats::StatsOptions::default();
    let options = stats::StatsOptions {
        initiator_reset_hour: initiator_reset_hour.unwrap_or(defaults.initiator_reset_hour),
        max_response_hours: max_response_hours.unwrap_or(defaults.max_response_hours),
        exclude_reactions: exclude_reactions.unwrap_or(defaults.exclude_reactions),
    };
    let result = stats::calculate_conversation_stats_packed_with_options(
        timestamps,
        sender_ids,
        &unique_senders,
        contents_bytes,
        contents_lens,
        &participants,
        tz_offset_minutes,
        has_dst,
        options,
    );
    serialize_stats_result(&result)
}

#[wasm_bindgen]
pub fn search_transcript_indices(
    messages_val: JsValue,
    query: &str,
    options_val: JsValue,
) -> Result<Vec<usize>, JsValue> {
    let messages: Vec<search::SearchMessageInput> = serde_wasm_bindgen::from_value(messages_val)
        .unwrap_or_default();
    let options: search::SearchOptions = serde_wasm_bindgen::from_value(options_val)
        .unwrap_or_default();
    Ok(search::search_transcript_indices(&messages, query, &options))
}
