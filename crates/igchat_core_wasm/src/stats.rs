use std::collections::HashMap;
use std::sync::OnceLock;
use regex::RegexSet;
use serde::{Deserialize, Serialize};
use crate::hasher::{FastHashMap, FastHashSet};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StatsMessageInput {
    pub content: Option<String>,
    pub sender_name: Option<String>,
    pub timestamp_ms: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[allow(non_snake_case)]
pub struct HourlyDistribution {
    pub nightOwl: u32,
    pub earlyBird: u32,
    pub afternoon: u32,
    pub evening: u32,
}

static REACTION_PATTERN_SET: OnceLock<RegexSet> = OnceLock::new();

fn get_reaction_pattern_set() -> &'static RegexSet {
    REACTION_PATTERN_SET.get_or_init(|| {
        RegexSet::new([
            r"(?i)^Reacted\s+.*to your message\.?$",
            r"(?i)^Đã bày tỏ cảm xúc\s+.*về tin nhắn của bạn\.?$",
            r"(?i)^Đã phản ứng\s+.*với tin nhắn của bạn\.?$",
            r"(?i)^Liked a message\.?$",
            r"(?i)^Đã thích một tin nhắn\.?$",
        ])
        .unwrap()
    })
}

#[inline]
pub fn is_reaction_message(content: Option<&str>) -> bool {
    let text = match content {
        Some(t) => t.trim(),
        None => return false,
    };
    let first_byte = match text.as_bytes().first() {
        Some(&b) => b,
        None => return false,
    };
    // Every reaction pattern starts with 'r'/'R', 'l'/'L', or 'Đ'/'đ' (UTF-8 first byte 0xC4).
    if !matches!(first_byte, b'r' | b'R' | b'l' | b'L' | 0xC4) {
        return false;
    }
    get_reaction_pattern_set().is_match(text)
}

#[inline]
fn count_words(text: &str) -> u32 {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return 0;
    }
    if trimmed.is_ascii() {
        let mut count = 0u32;
        let mut in_word = false;
        for &b in trimmed.as_bytes() {
            if matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0B | 0x0C) {
                in_word = false;
            } else if !in_word {
                in_word = true;
                count += 1;
            }
        }
        return count;
    }
    trimmed.split_whitespace().count() as u32
}

/// Howard Hinnant's civil-from-days algorithm: converts days since 1970-01-01 to (year, month, day).
#[inline]
pub(crate) fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u32;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (y as i32, m, d)
}

#[inline]
fn format_day_strings(ord: i64) -> (String, String, String) {
    let (year, month, day) = civil_from_days(ord);
    let key = format!("{:04}-{:02}-{:02}", year, month, day);
    let date = format!("{:02}/{:02}/{:04}", day, month, year);
    let short_date = format!("{:02}/{:02}", day, month);
    (key, date, short_date)
}

#[cfg(target_arch = "wasm32")]
#[inline]
fn get_tz_offset_ms_cached(
    timestamp_ms: f64,
    default_offset_ms: f64,
    has_dst: bool,
    dst_cache: &mut FastHashMap<i64, f64>,
) -> f64 {
    if !has_dst {
        return default_offset_ms;
    }
    // 30-minute UTC buckets handle even half-hour DST transitions
    let bucket = (timestamp_ms.trunc() / 1_800_000.0).floor() as i64;
    if let Some(&cached) = dst_cache.get(&bucket) {
        return cached;
    }
    let date = js_sys::Date::new(&wasm_bindgen::JsValue::from_f64(timestamp_ms));
    let offset_ms = date.get_timezone_offset() * 60_000.0;
    dst_cache.insert(bucket, offset_ms);
    offset_ms
}

#[cfg(not(target_arch = "wasm32"))]
#[inline]
fn get_tz_offset_ms_cached(
    _timestamp_ms: f64,
    default_offset_ms: f64,
    _has_dst: bool,
    _dst_cache: &mut FastHashMap<i64, f64>,
) -> f64 {
    default_offset_ms
}

#[inline]
fn get_ord_and_hour(
    timestamp_ms: f64,
    default_offset_ms: f64,
    has_dst: bool,
    dst_cache: &mut FastHashMap<i64, f64>,
) -> (i64, u32) {
    let offset_ms = get_tz_offset_ms_cached(timestamp_ms, default_offset_ms, has_dst, dst_cache);
    let local_ms = timestamp_ms.trunc() - offset_ms;
    let total_secs = (local_ms / 1000.0).floor() as i64;
    let ord = total_secs.div_euclid(86400);
    let rem_secs = total_secs.rem_euclid(86400);
    let hour = (rem_secs / 3600) as u32;
    (ord, hour)
}

#[derive(Clone, Copy, Debug)]
pub struct StatsOptions {
    pub initiator_reset_hour: u32,
    pub max_response_hours: u32,
    pub exclude_reactions: bool,
}

impl Default for StatsOptions {
    fn default() -> Self {
        Self {
            initiator_reset_hour: 3,
            max_response_hours: 8,
            exclude_reactions: true,
        }
    }
}

impl StatsOptions {
    #[inline]
    pub fn normalized(self) -> Self {
        Self {
            initiator_reset_hour: self.initiator_reset_hour.min(23),
            max_response_hours: self.max_response_hours.clamp(1, 168),
            exclude_reactions: self.exclude_reactions,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[allow(non_snake_case)]
pub struct ParticipantStat {
    pub messageCount: u32,
    pub messageRatio: f64,
    pub avgResponseMinutes: Option<f64>,
    pub responseCount: u32,
    pub initiatorCount: u32,
    pub initiatorRatio: f64,
    pub totalWords: u32,
    pub avgWordsPerMessage: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[allow(non_snake_case)]
pub struct InitiatorDetail {
    pub count: u32,
    pub ratio: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[allow(non_snake_case)]
pub struct InitiatorStats {
    pub totalSessions: u32,
    pub topInitiator: Option<String>,
    pub byParticipant: HashMap<String, InitiatorDetail>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[allow(non_snake_case)]
pub struct PeakDay {
    pub key: String,
    pub date: String,
    pub messageCount: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[allow(non_snake_case)]
pub struct StreakRange {
    pub startKey: String,
    pub endKey: String,
    pub startDate: String,
    pub endDate: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[allow(non_snake_case)]
pub struct ConversationStatsResult {
    pub totalMessages: usize,
    pub messageRatio: HashMap<String, f64>,
    pub participantStats: HashMap<String, ParticipantStat>,
    pub avgMessagesPerDay: f64,
    pub maxStreak: u32,
    pub maxStreakRange: Option<StreakRange>,
    pub avgResponseMinutes: Option<f64>,
    pub fastestResponder: Option<String>,
    pub initiatorStats: InitiatorStats,
    pub peakDay: Option<PeakDay>,
    pub totalWords: u32,
    pub hourlyDistribution: HashMap<String, HourlyDistribution>,
    pub timelineDaily: Vec<serde_json::Value>,
    pub timelineDailyActive: Vec<serde_json::Value>,
}

struct PackedDayRecord {
    ord: i64,
    daily: u32,
    cumulative: u32,
    senders: Vec<u32>,
}

#[allow(clippy::too_many_arguments)]
pub fn calculate_conversation_stats_packed(
    timestamps: &[f64],
    sender_ids: &[u32],
    unique_senders: &[String],
    contents_bytes: &[u8],
    contents_lens: &[u32],
    participants: &[String],
    tz_offset_minutes: i32,
    has_dst: bool,
) -> ConversationStatsResult {
    calculate_conversation_stats_packed_with_options(
        timestamps,
        sender_ids,
        unique_senders,
        contents_bytes,
        contents_lens,
        participants,
        tz_offset_minutes,
        has_dst,
        StatsOptions::default(),
    )
}

#[allow(clippy::too_many_arguments)]
pub fn calculate_conversation_stats_packed_with_options(
    timestamps: &[f64],
    sender_ids: &[u32],
    unique_senders: &[String],
    contents_bytes: &[u8],
    contents_lens: &[u32],
    participants: &[String],
    tz_offset_minutes: i32,
    has_dst: bool,
    options: StatsOptions,
) -> ConversationStatsResult {
    let options = options.normalized();
    let max_response_ms = (options.max_response_hours as f64) * 3600.0 * 1000.0;
    let msg_count = timestamps
        .len()
        .min(sender_ids.len())
        .min(contents_lens.len());

    // Keep unique_senders lookup lazy so reaction-only senders never pollute all_participants
    let mut all_participants: Vec<String> = Vec::with_capacity(unique_senders.len() + participants.len());
    let mut name_to_id: FastHashMap<String, usize> = FastHashMap::default();

    for p in participants {
        if !p.is_empty() && !name_to_id.contains_key(p.as_str()) {
            let id = all_participants.len();
            all_participants.push(p.clone());
            name_to_id.insert(p.clone(), id);
        }
    }

    let mut mapped_unique_sender_ids: Vec<Option<usize>> = unique_senders
        .iter()
        .map(|s| name_to_id.get(s.as_str()).copied())
        .collect();

    let resolve_sender_id = |raw_sid: usize,
                             unique_senders: &[String],
                             mapped: &mut [Option<usize>],
                             all_participants: &mut Vec<String>,
                             name_to_id: &mut FastHashMap<String, usize>|
     -> usize {
        if let Some(Some(id)) = mapped.get(raw_sid) {
            return *id;
        }
        let name = unique_senders
            .get(raw_sid)
            .map(|s| s.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("unknown");
        let id = if let Some(&existing) = name_to_id.get(name) {
            existing
        } else {
            let next_id = all_participants.len();
            all_participants.push(name.to_string());
            name_to_id.insert(name.to_string(), next_id);
            next_id
        };
        if raw_sid < mapped.len() {
            mapped[raw_sid] = Some(id);
        }
        id
    };

    // Pre-reserve enough capacity for all unique_senders + participants + fallback unknown
    let max_p = participants.len() + unique_senders.len() + 1;
    let mut sender_counts: Vec<u32> = vec![0; max_p];
    let mut hourly_vec: Vec<HourlyDistribution> = vec![HourlyDistribution::default(); max_p];
    let mut participant_response_times: Vec<(f64, u32)> = vec![(0.0, 0); max_p];
    let mut initiator_counts: Vec<u32> = vec![0; max_p];
    let mut participant_words: Vec<u32> = vec![0; max_p];
    let mut participant_text_counts: Vec<u32> = vec![0; max_p];

    let mut days: FastHashMap<i64, PackedDayRecord> = FastHashMap::default();
    let mut visited_3am_cycles: FastHashSet<i64> = FastHashSet::default();
    let mut dst_cache: FastHashMap<i64, f64> = FastHashMap::default();

    let default_offset_ms = (tz_offset_minutes as f64) * 60_000.0;
    let mut response_total_ms: f64 = 0.0;
    let mut response_count: u32 = 0;
    let mut previous_message: Option<(usize, f64)> = None;
    let mut total_initiations: u32 = 0;
    let mut total_words: u32 = 0;
    let mut total_messages: usize = 0;

    let mut byte_offset: usize = 0;
    for i in 0..msg_count {
        let len = contents_lens[i] as usize;
        let end = byte_offset.saturating_add(len).min(contents_bytes.len());
        let content_str = if byte_offset < end {
            std::str::from_utf8(&contents_bytes[byte_offset..end]).unwrap_or("")
        } else {
            ""
        };
        byte_offset = end;

        let timestamp = timestamps[i];
        if !timestamp.is_finite() {
            continue;
        }
        if options.exclude_reactions && !content_str.is_empty() && is_reaction_message(Some(content_str)) {
            continue;
        }

        total_messages += 1;

        let raw_sid = sender_ids[i] as usize;
        let sid = resolve_sender_id(
            raw_sid,
            unique_senders,
            &mut mapped_unique_sender_ids,
            &mut all_participants,
            &mut name_to_id,
        );

        sender_counts[sid] += 1;

        let (ord, hour) = get_ord_and_hour(timestamp, default_offset_ms, has_dst, &mut dst_cache);
        let hourly = &mut hourly_vec[sid];
        if hour < 6 {
            hourly.nightOwl += 1;
        } else if hour < 12 {
            hourly.earlyBird += 1;
        } else if hour < 18 {
            hourly.afternoon += 1;
        } else {
            hourly.evening += 1;
        }

        let p_len = all_participants.len();
        let day = days.entry(ord).or_insert_with(|| PackedDayRecord {
            ord,
            daily: 0,
            cumulative: 0,
            senders: vec![0; p_len],
        });
        if day.senders.len() < p_len {
            day.senders.resize(p_len, 0);
        }
        day.daily += 1;
        day.senders[sid] += 1;

        if let Some((prev_sid, prev_time)) = previous_message {
            if sid != prev_sid {
                let delta = timestamp - prev_time;
                if (0.0..=max_response_ms).contains(&delta) {
                    response_total_ms += delta;
                    response_count += 1;
                    participant_response_times[sid].0 += delta;
                    participant_response_times[sid].1 += 1;
                }
            }
        }
        previous_message = Some((sid, timestamp));

        let cycle_ord = if hour < options.initiator_reset_hour {
            ord - 1
        } else {
            ord
        };
        if visited_3am_cycles.insert(cycle_ord) {
            total_initiations += 1;
            initiator_counts[sid] += 1;
        }

        if !content_str.is_empty() {
            let words = count_words(content_str);
            if words > 0 {
                total_words += words;
                participant_words[sid] += words;
                participant_text_counts[sid] += 1;
            }
        }
    }

    let p_count = all_participants.len();
    let mut ordered_days: Vec<PackedDayRecord> = days.into_values().collect();
    ordered_days.sort_unstable_by_key(|d| d.ord);

    let mut cumulative: u32 = 0;
    let mut max_streak: u32 = 0;
    let mut current_streak: u32 = 0;
    let mut previous_ord: Option<i64> = None;
    let mut current_streak_start: Option<(String, String)> = None;
    let mut max_streak_range: Option<StreakRange> = None;
    let mut peak_day: Option<PeakDay> = None;

    let mut timeline_daily_active: Vec<serde_json::Value> = Vec::with_capacity(ordered_days.len());

    for day in &mut ordered_days {
        cumulative += day.daily;
        day.cumulative = cumulative;

        let (key, date, short_date) = format_day_strings(day.ord);

        if let Some(prev) = previous_ord {
            if day.ord == prev + 1 {
                current_streak += 1;
            } else {
                current_streak = 1;
                current_streak_start = Some((key.clone(), date.clone()));
            }
        } else {
            current_streak = 1;
            current_streak_start = Some((key.clone(), date.clone()));
        }

        if current_streak > max_streak {
            max_streak = current_streak;
            if let Some((start_key, start_date)) = &current_streak_start {
                max_streak_range = Some(StreakRange {
                    startKey: start_key.clone(),
                    endKey: key.clone(),
                    startDate: start_date.clone(),
                    endDate: date.clone(),
                });
            }
        }
        previous_ord = Some(day.ord);

        if peak_day.as_ref().is_none_or(|p| day.daily > p.messageCount) {
            peak_day = Some(PeakDay {
                key: key.clone(),
                date: date.clone(),
                messageCount: day.daily,
            });
        }

        let mut map = serde_json::Map::with_capacity(6);
        map.insert("key".to_string(), serde_json::Value::String(key));
        map.insert("date".to_string(), serde_json::Value::String(date));
        map.insert("shortDate".to_string(), serde_json::Value::String(short_date));
        map.insert("daily".to_string(), serde_json::Value::Number(day.daily.into()));
        map.insert("cumulative".to_string(), serde_json::Value::Number(day.cumulative.into()));
        let mut by_sender = serde_json::Map::with_capacity(p_count);
        for (sid, &cnt) in day.senders.iter().enumerate() {
            if cnt > 0 && sid < p_count {
                by_sender.insert(all_participants[sid].clone(), serde_json::Value::Number(cnt.into()));
            }
        }
        map.insert("bySender".to_string(), serde_json::Value::Object(by_sender));
        timeline_daily_active.push(serde_json::Value::Object(map));
    }

    // Fill zero-message days between first and last active day
    let timeline_daily = if let (Some(first_day), Some(last_day)) = (ordered_days.first(), ordered_days.last()) {
        let span = (last_day.ord - first_day.ord).max(0) as usize + 1;
        // Guard against pathological date spans (> ~547 years)
        if span <= 200_000 {
            let mut continuous = Vec::with_capacity(span);
            let mut active_idx = 0usize;
            let mut running_cumulative: u32 = 0;

            for ord in first_day.ord..=last_day.ord {
                if active_idx < ordered_days.len() && ordered_days[active_idx].ord == ord {
                    running_cumulative = ordered_days[active_idx].cumulative;
                    continuous.push(timeline_daily_active[active_idx].clone());
                    active_idx += 1;
                } else {
                    let (key, date, short_date) = format_day_strings(ord);
                    let mut map = serde_json::Map::with_capacity(6);
                    map.insert("key".to_string(), serde_json::Value::String(key));
                    map.insert("date".to_string(), serde_json::Value::String(date));
                    map.insert("shortDate".to_string(), serde_json::Value::String(short_date));
                    map.insert("daily".to_string(), serde_json::Value::Number(0u32.into()));
                    map.insert("cumulative".to_string(), serde_json::Value::Number(running_cumulative.into()));
                    let mut by_sender = serde_json::Map::with_capacity(p_count);
                    for name in &all_participants {
                        by_sender.insert(name.clone(), serde_json::Value::Number(0u32.into()));
                    }
                    map.insert("bySender".to_string(), serde_json::Value::Object(by_sender));
                    continuous.push(serde_json::Value::Object(map));
                }
            }
            continuous
        } else {
            timeline_daily_active.clone()
        }
    } else {
        Vec::new()
    };

    let mut message_ratio: HashMap<String, f64> = HashMap::with_capacity(p_count);
    let mut participant_stats: HashMap<String, ParticipantStat> = HashMap::with_capacity(p_count);
    let mut initiator_by_part: HashMap<String, InitiatorDetail> = HashMap::with_capacity(p_count);
    let mut hourly_distribution: HashMap<String, HourlyDistribution> = HashMap::with_capacity(p_count);

    let mut max_initiations: u32 = 0;
    let mut top_initiator_candidate: Option<String> = None;
    let mut is_initiator_tie = false;

    for sid in 0..p_count {
        let name = &all_participants[sid];
        let count = sender_counts[sid];
        let ratio = if total_messages > 0 {
            let raw = (count as f64 / total_messages as f64) * 100.0;
            (raw * 10.0).round() / 10.0
        } else {
            0.0
        };
        message_ratio.insert(name.clone(), ratio);
        hourly_distribution.insert(name.clone(), hourly_vec[sid].clone());

        let resp = participant_response_times[sid];
        let words = participant_words[sid];
        let text_count = participant_text_counts[sid];
        let init_count = initiator_counts[sid];
        let init_ratio = if total_initiations > 0 {
            let raw = (init_count as f64 / total_initiations as f64) * 100.0;
            (raw * 10.0).round() / 10.0
        } else {
            0.0
        };

        initiator_by_part.insert(
            name.clone(),
            InitiatorDetail {
                count: init_count,
                ratio: init_ratio,
            },
        );

        if init_count > max_initiations {
            max_initiations = init_count;
            top_initiator_candidate = Some(name.clone());
            is_initiator_tie = false;
        } else if init_count == max_initiations && init_count > 0 {
            is_initiator_tie = true;
        }

        let avg_resp_min = if resp.1 > 0 {
            let minutes = (resp.0 / resp.1 as f64) / 60000.0;
            Some((minutes * 10.0).round() / 10.0)
        } else {
            None
        };

        let avg_words = if text_count > 0 {
            let raw = words as f64 / text_count as f64;
            (raw * 10.0).round() / 10.0
        } else {
            0.0
        };

        participant_stats.insert(
            name.clone(),
            ParticipantStat {
                messageCount: count,
                messageRatio: ratio,
                avgResponseMinutes: avg_resp_min,
                responseCount: resp.1,
                initiatorCount: init_count,
                initiatorRatio: init_ratio,
                totalWords: words,
                avgWordsPerMessage: avg_words,
            },
        );
    }

    let top_initiator = if !is_initiator_tie {
        top_initiator_candidate
    } else {
        None
    };

    let mut responders: Vec<(&String, f64)> = participant_stats
        .iter()
        .filter_map(|(name, stat)| stat.avgResponseMinutes.map(|avg| (name, avg)))
        .collect();
    responders.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));

    let fastest_responder = if !responders.is_empty() {
        if responders.len() == 1 || responders[0].1 < responders[1].1 {
            Some(responders[0].0.clone())
        } else {
            None
        }
    } else {
        None
    };

    let avg_resp_min_overall = if response_count > 0 {
        let minutes = (response_total_ms / response_count as f64) / 60000.0;
        Some((minutes * 10.0).round() / 10.0)
    } else {
        None
    };

    let avg_per_day = if total_messages > 0 && !ordered_days.is_empty() {
        let first_ord = ordered_days[0].ord;
        let last_ord = ordered_days.last().unwrap().ord;
        let span = (last_ord - first_ord + 1) as f64;
        ((total_messages as f64 / span) * 10.0).round() / 10.0
    } else {
        0.0
    };

    ConversationStatsResult {
        totalMessages: total_messages,
        messageRatio: message_ratio,
        participantStats: participant_stats,
        avgMessagesPerDay: avg_per_day,
        maxStreak: max_streak,
        maxStreakRange: max_streak_range,
        avgResponseMinutes: avg_resp_min_overall,
        fastestResponder: fastest_responder,
        initiatorStats: InitiatorStats {
            totalSessions: total_initiations,
            topInitiator: top_initiator,
            byParticipant: initiator_by_part,
        },
        peakDay: peak_day,
        totalWords: total_words,
        hourlyDistribution: hourly_distribution,
        timelineDaily: timeline_daily,
        timelineDailyActive: timeline_daily_active,
    }
}

pub fn calculate_conversation_stats(
    messages: &[StatsMessageInput],
    participants: &[String],
) -> ConversationStatsResult {
    calculate_conversation_stats_with_options(messages, participants, StatsOptions::default())
}

pub fn calculate_conversation_stats_with_options(
    messages: &[StatsMessageInput],
    participants: &[String],
    options: StatsOptions,
) -> ConversationStatsResult {
    let mut timestamps = Vec::with_capacity(messages.len());
    let mut sender_ids = Vec::with_capacity(messages.len());
    let mut unique_senders: Vec<String> = Vec::new();
    let mut sender_map: FastHashMap<String, u32> = FastHashMap::default();
    let mut contents_bytes: Vec<u8> = Vec::new();
    let mut contents_lens: Vec<u32> = Vec::with_capacity(messages.len());

    for msg in messages {
        let ts = match msg.timestamp_ms {
            Some(v) if v.is_finite() => v,
            _ => continue,
        };
        let sender = match &msg.sender_name {
            Some(s) if !s.trim().is_empty() => s.trim().to_string(),
            _ => "unknown".to_string(),
        };
        let sid = if let Some(&id) = sender_map.get(&sender) {
            id
        } else {
            let id = unique_senders.len() as u32;
            unique_senders.push(sender.clone());
            sender_map.insert(sender, id);
            id
        };

        timestamps.push(ts);
        sender_ids.push(sid);
        if let Some(c) = &msg.content {
            contents_bytes.extend_from_slice(c.as_bytes());
            contents_lens.push(c.len() as u32);
        } else {
            contents_lens.push(0);
        }
    }

    calculate_conversation_stats_packed_with_options(
        &timestamps,
        &sender_ids,
        &unique_senders,
        &contents_bytes,
        &contents_lens,
        participants,
        0,
        cfg!(target_arch = "wasm32"),
        options,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_civil_from_days_known_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(11016), (2000, 2, 29));
        assert_eq!(civil_from_days(11017), (2000, 3, 1));
        assert_eq!(civil_from_days(19782), (2024, 2, 29));
        assert_eq!(civil_from_days(19783), (2024, 3, 1));
        assert_eq!(civil_from_days(20520), (2026, 3, 8));
        assert_eq!(civil_from_days(47540), (2100, 2, 28));
        assert_eq!(civil_from_days(47541), (2100, 3, 1));
    }

    #[test]
    fn test_reaction_fast_path() {
        assert!(is_reaction_message(Some("Reacted ❤️ to your message")));
        assert!(is_reaction_message(Some("Reacted ❤️ to your message.")));
        assert!(is_reaction_message(Some("Reacted ❤️to your message")));
        assert!(is_reaction_message(Some("Reacted to your message")));
        assert!(is_reaction_message(Some("Đã bày tỏ cảm xúc ❤️ về tin nhắn của bạn")));
        assert!(is_reaction_message(Some("Đã bày tỏ cảm xúc ❤️ về tin nhắn của bạn.")));
        assert!(is_reaction_message(Some("Đã bày tỏ cảm xúc ❤️về tin nhắn của bạn")));
        assert!(is_reaction_message(Some("Đã bày tỏ cảm xúc về tin nhắn của bạn")));
        assert!(is_reaction_message(Some("Liked a message")));
        assert!(is_reaction_message(Some("Liked a message.")));
        assert!(is_reaction_message(Some("Đã thích một tin nhắn")));
        assert!(is_reaction_message(Some("Đã thích một tin nhắn.")));
        assert!(!is_reaction_message(Some("Reacted to your message yesterday")));
        assert!(!is_reaction_message(Some("Đã bày tỏ cảm xúc về tin nhắn của bạn hôm qua")));
        assert!(!is_reaction_message(Some("Chúc bạn một ngày vui")));
        assert!(!is_reaction_message(Some("")));
        assert!(!is_reaction_message(None));
    }

    #[test]
    fn test_packed_stats_fills_zero_days_and_counts_words() {
        // UTC+7 (-420 min): 2026-03-08 09:00 UTC+7 = 2026-03-08 02:00 UTC
        let day8 = 20520.0 * 86_400_000.0 + 2.0 * 3_600_000.0;
        let day10 = 20522.0 * 86_400_000.0 + 2.0 * 3_600_000.0;
        let ts = [day8, day10];
        let sids = [0, 1];
        let senders = vec!["A".to_string(), "B".to_string()];
        let c1 = "hello world";
        let c2 = "xin chào";
        let mut bytes = Vec::new();
        bytes.extend_from_slice(c1.as_bytes());
        bytes.extend_from_slice(c2.as_bytes());
        let lens = [c1.len() as u32, c2.len() as u32];
        let participants = vec!["A".to_string(), "B".to_string()];

        let res = calculate_conversation_stats_packed(
            &ts,
            &sids,
            &senders,
            &bytes,
            &lens,
            &participants,
            -420,
            false,
        );
        assert_eq!(res.totalMessages, 2);
        assert_eq!(res.totalWords, 4);
        assert_eq!(res.timelineDaily.len(), 3);
        assert_eq!(res.timelineDailyActive.len(), 2);
        assert_eq!(res.timelineDaily[1]["daily"], 0);
        assert_eq!(res.timelineDaily[1]["bySender"]["A"], 0);
        assert_eq!(res.timelineDaily[1]["bySender"]["B"], 0);
        assert_eq!(res.timelineDaily[1]["cumulative"], 1);
    }

    #[test]
    fn test_packed_stats_isolates_special_sender_names_in_by_sender() {
        let day = 20520.0 * 86_400_000.0 + 2.0 * 3_600_000.0;
        let next = day + 2.0 * 86_400_000.0;
        let senders = vec![
            "daily".to_string(),
            "key".to_string(),
            "bySender".to_string(),
            "__proto__".to_string(),
            "a.b[0]".to_string(),
        ];
        let ts = [day, day + 1000.0, day + 2000.0, day + 3000.0, day + 4000.0, next];
        let sids = [0, 1, 2, 3, 4, 1];
        let contents = ["h", "h", "h", "h", "h", "h"];
        let mut bytes = Vec::new();
        let mut lens = Vec::new();
        for c in contents {
            bytes.extend_from_slice(c.as_bytes());
            lens.push(c.len() as u32);
        }

        let res = calculate_conversation_stats_packed(
            &ts, &sids, &senders, &bytes, &lens, &senders, -420, false,
        );
        assert_eq!(res.timelineDaily[0]["daily"], 5);
        assert_eq!(res.timelineDaily[0]["key"], "2026-03-08");
        assert_eq!(res.timelineDaily[1]["daily"], 0);
        for name in &senders {
            assert_eq!(res.timelineDaily[0]["bySender"][name], 1);
            assert_eq!(res.timelineDaily[1]["bySender"][name], 0);
        }
        assert_eq!(res.timelineDaily[2]["bySender"]["key"], 1);
    }

    #[test]
    fn test_reaction_only_sender_excluded_from_participants() {
        let day8 = 20520.0 * 86_400_000.0 + 2.0 * 3_600_000.0;
        let ts = [day8, day8 + 60_000.0];
        let sids = [0, 1];
        let senders = vec!["A".to_string(), "GhostReact".to_string()];
        let c1 = "hello";
        let c2 = "Reacted ❤️ to your message";
        let mut bytes = Vec::new();
        bytes.extend_from_slice(c1.as_bytes());
        bytes.extend_from_slice(c2.as_bytes());
        let lens = [c1.len() as u32, c2.len() as u32];
        let participants = vec!["A".to_string()];

        let res = calculate_conversation_stats_packed(
            &ts,
            &sids,
            &senders,
            &bytes,
            &lens,
            &participants,
            -420,
            false,
        );
        assert_eq!(res.totalMessages, 1);
        assert!(res.participantStats.contains_key("A"));
        assert!(!res.participantStats.contains_key("GhostReact"));
    }

    #[test]
    fn test_packed_stats_custom_options() {
        // UTC (tz_offset = 0):
        // Msg 0: 01:00 UTC by A
        // Msg 1: 04:00 UTC by B (3 hours later)
        // Msg 2: 04:05 UTC by A (reaction notice)
        let base = 20520.0 * 86_400_000.0;
        let ts = [
            base + 1.0 * 3_600_000.0,
            base + 4.0 * 3_600_000.0,
            base + 4.0 * 3_600_000.0 + 5.0 * 60_000.0,
        ];
        let sids = [0, 1, 0];
        let senders = vec!["A".to_string(), "B".to_string()];
        let c0 = "hi";
        let c1 = "hello";
        let c2 = "Reacted ❤️ to your message";
        let mut bytes = Vec::new();
        bytes.extend_from_slice(c0.as_bytes());
        bytes.extend_from_slice(c1.as_bytes());
        bytes.extend_from_slice(c2.as_bytes());
        let lens = [c0.len() as u32, c1.len() as u32, c2.len() as u32];
        let participants = vec!["A".to_string(), "B".to_string()];

        // Default: reset=3am -> 01:00 and 04:00 are in DIFFERENT cycles (2 sessions); max_resp=8h -> 3h counts; reaction excluded
        let default_res = calculate_conversation_stats_packed_with_options(
            &ts, &sids, &senders, &bytes, &lens, &participants, 0, false, StatsOptions::default(),
        );
        assert_eq!(default_res.totalMessages, 2);
        assert_eq!(default_res.initiatorStats.totalSessions, 2);
        assert_eq!(default_res.avgResponseMinutes, Some(180.0));

        // Custom: reset=0am -> 01:00 and 04:00 in SAME cycle (1 session); max_resp=2h -> 3h excluded (only 5m reaction reply counts); reactions included
        let custom_res = calculate_conversation_stats_packed_with_options(
            &ts,
            &sids,
            &senders,
            &bytes,
            &lens,
            &participants,
            0,
            false,
            StatsOptions {
                initiator_reset_hour: 0,
                max_response_hours: 2,
                exclude_reactions: false,
            },
        );
        assert_eq!(custom_res.totalMessages, 3);
        assert_eq!(custom_res.initiatorStats.totalSessions, 1);
        assert_eq!(custom_res.avgResponseMinutes, Some(5.0));
    }
}
