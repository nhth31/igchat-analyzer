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

#[wasm_bindgen]
pub fn fix_encoding(input: &str) -> String {
    encoding::fix_encoding(input)
}

#[wasm_bindgen]
pub fn fix_encoding_batch(inputs: Vec<String>) -> Vec<String> {
    encoding::fix_encoding_batch(inputs)
}

#[wasm_bindgen]
pub fn is_system_message_text(text: &str) -> bool {
    word_analysis::is_system_message_text(text)
}

#[wasm_bindgen]
pub fn analyze_vocabulary(messages_val: JsValue) -> Result<JsValue, JsValue> {
    let messages: Vec<word_analysis::RawMessageInput> = serde_wasm_bindgen::from_value(messages_val)
        .unwrap_or_default();
    let result = word_analysis::analyze_vocabulary(&messages);
    result
        .serialize(&JSON_SERIALIZER)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn analyze_vocabulary_packed(
    contents_bytes: &[u8],
    contents_lens: &[u32],
) -> Result<JsValue, JsValue> {
    let result = word_analysis::analyze_vocabulary_packed(contents_bytes, contents_lens);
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
) -> Result<JsValue, JsValue> {
    let messages: Vec<stats::StatsMessageInput> = serde_wasm_bindgen::from_value(messages_val)
        .unwrap_or_default();
    let participants: Vec<String> = serde_wasm_bindgen::from_value(participants_val)
        .unwrap_or_default();
    let result = stats::calculate_conversation_stats(&messages, &participants);
    result
        .serialize(&JSON_SERIALIZER)
        .map_err(|e| JsValue::from_str(&e.to_string()))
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
) -> Result<JsValue, JsValue> {
    let result = stats::calculate_conversation_stats_packed(
        timestamps,
        sender_ids,
        &unique_senders,
        contents_bytes,
        contents_lens,
        &participants,
        tz_offset_minutes,
        has_dst,
    );
    result
        .serialize(&JSON_SERIALIZER)
        .map_err(|e| JsValue::from_str(&e.to_string()))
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
