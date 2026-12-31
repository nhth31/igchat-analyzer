const REACTION_PATTERNS = [
  /^Reacted\s+.*to your message$/i,
  /^Reacted\s+to your message/i,
  /^Đã bày tỏ cảm xúc\s+.*về tin nhắn của bạn$/i,
  /^Đã bày tỏ cảm xúc\s+về tin nhắn của bạn/i,
  /^Đã phản ứng\s+.*với tin nhắn của bạn$/i,
  /^Liked a message$/i,
  /^Đã thích một tin nhắn$/i,
];

const DAY_MS = 24 * 60 * 60 * 1000;

export function isReactionMessage(message) {
  if (!message || typeof message.content !== 'string') return false;
  const content = message.content.trim();
  if (!content) return false;
  return REACTION_PATTERNS.some((pattern) => pattern.test(content));
}

export const isReactionMessageJs = isReactionMessage;

function getLocalDayKey(timestamp) {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDate(dayKey) {
  const [year, month, day] = dayKey.split('-');
  return `${day}/${month}/${year}`;
}

function calendarOrdinal(dayKey) {
  const [year, month, day] = dayKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

function emptyHours() {
  return { nightOwl: 0, earlyBird: 0, afternoon: 0, evening: 0 };
}

function setOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function getHourBucket(hour) {
  if (hour < 6) return 'nightOwl';
  if (hour < 12) return 'earlyBird';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

function normalizeStatsOptions(options) {
  const rawReset = Number(options?.initiatorResetHour);
  const initiatorResetHour = Number.isFinite(rawReset)
    ? Math.min(23, Math.max(0, Math.round(rawReset)))
    : 3;
  const rawMaxResp = Number(options?.maxResponseHours);
  const maxResponseHours = Number.isFinite(rawMaxResp)
    ? Math.min(168, Math.max(1, Math.round(rawMaxResp)))
    : 8;
  const excludeReactions = options?.excludeReactions === undefined
    ? true
    : Boolean(options.excludeReactions);
  return { initiatorResetHour, maxResponseHours, excludeReactions };
}

function getInitiatorCycleKey(timestamp, resetHour) {
  // Trừ resetHour tiếng để chu kỳ từ resetHour:00 hôm nay đến trước resetHour:00 hôm sau thành 1 ngày
  const date = new Date(timestamp - resetHour * 60 * 60 * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function calculateConversationStats(messages = [], participants = [], options = {}) {
  const { initiatorResetHour, maxResponseHours, excludeReactions } = normalizeStatsOptions(options);
  const maxResponseMs = maxResponseHours * 60 * 60 * 1000;
  const validMessages = (Array.isArray(messages) ? messages : []).filter((message) =>
    message
    && (!excludeReactions || !isReactionMessage(message))
    && Number.isFinite(Number(message.timestamp_ms)),
  );
  const senderCounts = new Map();
  const participantNames = new Set(
    (Array.isArray(participants) ? participants : [])
      .map((participant) => typeof participant === 'string' ? participant : participant?.name)
      .filter(Boolean),
  );
  const hourlyDistribution = {};
  for (const name of participantNames) setOwn(hourlyDistribution, name, emptyHours());

  const days = new Map();
  const participantResponseTimes = new Map();
  let responseTotalMs = 0;
  let responseCount = 0;
  let previousMessage = null;

  // Thống kê người mở lời sau mốc 3h sáng
  const visited3AmCycles = new Set();
  const initiatorCounts = new Map();
  let totalInitiations = 0;

  // Thống kê độ dài từ ngữ
  const participantWords = new Map();
  const participantTextCounts = new Map();
  let totalWords = 0;

  for (const message of validMessages) {
    const timestamp = Number(message.timestamp_ms);
    const sender = typeof message.sender_name === 'string' && message.sender_name.trim()
      ? message.sender_name.trim()
      : 'unknown';
    participantNames.add(sender);
    senderCounts.set(sender, (senderCounts.get(sender) || 0) + 1);
    if (!Object.hasOwn(hourlyDistribution, sender)) setOwn(hourlyDistribution, sender, emptyHours());

    const date = new Date(timestamp);
    hourlyDistribution[sender][getHourBucket(date.getHours())] += 1;

    const key = getLocalDayKey(timestamp);
    if (!days.has(key)) {
      days.set(key, {
        key,
        date: formatDate(key),
        shortDate: `${key.slice(8, 10)}/${key.slice(5, 7)}`,
        daily: 0,
        cumulative: 0,
        bySender: {},
      });
    }
    const day = days.get(key);
    day.daily += 1;
    const prevCount = Object.hasOwn(day.bySender, sender) ? day.bySender[sender] : 0;
    setOwn(day.bySender, sender, prevCount + 1);

    // Thời gian phản hồi: chỉ tính khi đổi người nhắn, trong khoảng 0s - maxResponseHours tiếng
    if (previousMessage && sender !== previousMessage.sender) {
      const delta = timestamp - previousMessage.timestamp;
      if (delta >= 0 && delta <= maxResponseMs) {
        responseTotalMs += delta;
        responseCount += 1;
        const current = participantResponseTimes.get(sender) || { totalMs: 0, count: 0 };
        current.totalMs += delta;
        current.count += 1;
        participantResponseTimes.set(sender, current);
      }
    }
    previousMessage = { sender, timestamp };

    // Người mở lời: tin nhắn đầu tiên sau mốc initiatorResetHour
    const cycleKey = getInitiatorCycleKey(timestamp, initiatorResetHour);
    if (!visited3AmCycles.has(cycleKey)) {
      visited3AmCycles.add(cycleKey);
      totalInitiations += 1;
      initiatorCounts.set(sender, (initiatorCounts.get(sender) || 0) + 1);
    }

    // Đếm số từ trong tin nhắn văn bản
    if (typeof message.content === 'string' && message.content.trim()) {
      const words = message.content.trim().split(/\s+/).filter(Boolean).length;
      totalWords += words;
      participantWords.set(sender, (participantWords.get(sender) || 0) + words);
      participantTextCounts.set(sender, (participantTextCounts.get(sender) || 0) + 1);
    }
  }

  const orderedDays = [...days.values()].sort((left, right) => left.key.localeCompare(right.key));
  let cumulative = 0;
  let maxStreak = 0;
  let currentStreak = 0;
  let previousOrdinal = null;
  let currentStreakStart = null;
  let maxStreakRange = null;
  let peakDay = null;

  for (const day of orderedDays) {
    cumulative += day.daily;
    day.cumulative = cumulative;
    const ordinal = calendarOrdinal(day.key);
    if (previousOrdinal !== null && ordinal === previousOrdinal + 1) {
      currentStreak += 1;
    } else {
      currentStreak = 1;
      currentStreakStart = day;
    }
    if (currentStreak > maxStreak) {
      maxStreak = currentStreak;
      maxStreakRange = {
        startKey: currentStreakStart.key,
        endKey: day.key,
        startDate: currentStreakStart.date,
        endDate: day.date,
      };
    }
    previousOrdinal = ordinal;

    // Tìm ngày kỷ lục tin nhắn cao nhất
    if (!peakDay || day.daily > peakDay.messageCount) {
      peakDay = {
        key: day.key,
        date: day.date,
        messageCount: day.daily,
      };
    }
  }

  const totalMessages = validMessages.length;
  const messageRatio = {};
  const participantStats = {};
  const initiatorStats = {
    totalSessions: totalInitiations,
    topInitiator: null,
    byParticipant: {},
  };

  let maxInitiations = 0;
  let topInitiatorCandidate = null;
  let isInitiatorTie = false;

  for (const name of participantNames) {
    const count = senderCounts.get(name) || 0;
    const percentage = totalMessages ? (count / totalMessages) * 100 : 0;
    const ratio = Math.round(percentage * 10) / 10;
    setOwn(messageRatio, name, ratio);

    const resp = participantResponseTimes.get(name);
    const words = participantWords.get(name) || 0;
    const textCount = participantTextCounts.get(name) || 0;
    const initCount = initiatorCounts.get(name) || 0;
    const initRatio = totalInitiations ? Math.round((initCount / totalInitiations) * 1000) / 10 : 0;

    setOwn(initiatorStats.byParticipant, name, {
      count: initCount,
      ratio: initRatio,
    });

    if (initCount > maxInitiations) {
      maxInitiations = initCount;
      topInitiatorCandidate = name;
      isInitiatorTie = false;
    } else if (initCount === maxInitiations && initCount > 0) {
      isInitiatorTie = true;
    }

    setOwn(participantStats, name, {
      messageCount: count,
      messageRatio: ratio,
      avgResponseMinutes: resp && resp.count ? Math.round((resp.totalMs / resp.count / 60_000) * 10) / 10 : null,
      responseCount: resp ? resp.count : 0,
      initiatorCount: initCount,
      initiatorRatio: initRatio,
      totalWords: words,
      avgWordsPerMessage: textCount ? Math.round((words / textCount) * 10) / 10 : 0,
    });
  }

  if (!isInitiatorTie && topInitiatorCandidate) {
    initiatorStats.topInitiator = topInitiatorCandidate;
  }

  const respondersWithAverage = Object.entries(participantStats)
    .filter(([, stat]) => stat.avgResponseMinutes !== null)
    .map(([name, stat]) => ({ name, avgResponseMinutes: stat.avgResponseMinutes }))
    .sort((a, b) => a.avgResponseMinutes - b.avgResponseMinutes);

  let fastestResponder = null;
  if (respondersWithAverage.length > 0) {
    if (respondersWithAverage.length === 1 || respondersWithAverage[0].avgResponseMinutes < respondersWithAverage[1].avgResponseMinutes) {
      fastestResponder = respondersWithAverage[0].name;
    }
  }

  let avgMessagesPerDay = 0;
  if (totalMessages && orderedDays.length) {
    const daySpan = calendarOrdinal(orderedDays.at(-1).key) - calendarOrdinal(orderedDays[0].key) + 1;
    avgMessagesPerDay = Math.round((totalMessages / daySpan) * 10) / 10;
  }

  // Điền chuỗi ngày liên tục từ ngày đầu tiên có tin nhắn đến ngày cuối cùng
  const continuousDays = [];
  if (orderedDays.length > 0) {
    const daySpan = calendarOrdinal(orderedDays.at(-1).key) - calendarOrdinal(orderedDays[0].key) + 1;
    if (daySpan > 200_000) {
      continuousDays.push(...orderedDays);
    } else {
      const [startYear, startMonth, startDay] = orderedDays[0].key.split('-').map(Number);
      const [endYear, endMonth, endDay] = orderedDays.at(-1).key.split('-').map(Number);
      const current = new Date(Date.UTC(startYear, startMonth - 1, startDay));
      const end = new Date(Date.UTC(endYear, endMonth - 1, endDay));
      let runningCumulative = 0;

      while (current <= end) {
        const y = current.getUTCFullYear();
        const m = String(current.getUTCMonth() + 1).padStart(2, '0');
        const d = String(current.getUTCDate()).padStart(2, '0');
        const key = `${y}-${m}-${d}`;

        const existing = days.get(key);
        if (existing) {
          runningCumulative = existing.cumulative;
          continuousDays.push(existing);
        } else {
          const bySender = {};
          for (const name of participantNames) {
            setOwn(bySender, name, 0);
          }
          const zeroDay = {
            key,
            date: formatDate(key),
            shortDate: `${d}/${m}`,
            daily: 0,
            cumulative: runningCumulative,
            bySender,
          };
          continuousDays.push(zeroDay);
        }

        current.setUTCDate(current.getUTCDate() + 1);
      }
    }
  }

  return {
    totalMessages,
    messageRatio,
    participantStats,
    avgMessagesPerDay,
    maxStreak,
    maxStreakRange,
    avgResponseMinutes: responseCount
      ? Math.round((responseTotalMs / responseCount / 60_000) * 10) / 10
      : null,
    fastestResponder,
    initiatorStats,
    peakDay,
    totalWords,
    hourlyDistribution,
    timelineDaily: continuousDays,
    timelineDailyActive: orderedDays,
  };
}

export const calculateConversationStatsJs = calculateConversationStats;
