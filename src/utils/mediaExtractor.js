const ATTACHMENT_FIELDS = [
  ['photos', 'image'],
  ['videos', 'video'],
  ['audio_files', 'audio'],
  ['files', 'file'],
];

export function fileName(path) {
  return String(path || 'Tệp đính kèm').replaceAll('\\', '/').split('/').at(-1) || 'Tệp đính kèm';
}

export function mediaKind(item, fallback) {
  const type = String(item?.mimeType || item?.mime_type || '').toLowerCase();
  const extension = String(item?.uri || item?.name || '').split('.').at(-1)?.toLowerCase();
  if (type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic'].includes(extension)) return 'image';
  if (type.startsWith('video/') || ['mp4', 'mov', 'webm', 'm4v'].includes(extension)) return 'video';
  if (type.startsWith('audio/') || ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav'].includes(extension)) return 'audio';
  return fallback;
}

export function getLocalDayKey(timestamp) {
  const date = new Date(Number(timestamp));
  if (!Number.isFinite(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function extractMediaItems(messages = []) {
  const items = [];
  if (!Array.isArray(messages)) return items;

  for (let messageIndex = 0; messageIndex < messages.length; messageIndex++) {
    const message = messages[messageIndex];
    if (!message) continue;

    // Fast path: skip messages without any media arrays
    const photos = Array.isArray(message.photos) ? message.photos : [];
    const videos = Array.isArray(message.videos) ? message.videos : [];
    const audio = Array.isArray(message.audio_files) ? message.audio_files : [];
    const files = Array.isArray(message.files) ? message.files : [];
    if (!photos.length && !videos.length && !audio.length && !files.length) continue;

    const rawTimestamp = Number(message.timestamp_ms);
    if (!Number.isFinite(rawTimestamp) || rawTimestamp <= 0) continue;
    const dayKey = getLocalDayKey(rawTimestamp);
    if (!dayKey) continue;

    const senderName = typeof message.sender_name === 'string' && message.sender_name.trim()
      ? message.sender_name.trim()
      : 'Người gửi không rõ';

    let itemIndex = 0;
    for (const [field, fallbackKind] of ATTACHMENT_FIELDS) {
      const attachments = Array.isArray(message[field]) ? message[field] : [];
      for (const raw of attachments) {
        const path = typeof raw === 'string' ? raw : raw?.uri;
        if (!path) continue;
        const kind = mediaKind(typeof raw === 'object' ? raw : {}, fallbackKind);
        items.push({
          id: `${rawTimestamp}_${messageIndex}_${itemIndex}_${path}`,
          conversationId: message.conversationId,
          messageId: message.id || `${rawTimestamp}-${messageIndex}`,
          path,
          kind,
          name: fileName(path),
          senderName,
          timestamp: rawTimestamp,
          dayKey,
        });
        itemIndex++;
      }
    }
  }

  return items;
}

/**
 * Builds monthly calendar matrices ordered from newest month to oldest month.
 * Days of the week follow standard Monday-first (T2..CN).
 * Only generates calendar months that actually contain media, preventing
 * empty ghost years, call-stack overflow, and huge memory overhead on large conversations.
 */
export function buildMemoriesCalendar(messages = [], streakRange = null) {
  const mediaItems = extractMediaItems(messages);

  if (!mediaItems.length) {
    return { months: [], totalMedia: 0, totalMediaDays: 0 };
  }

  const mediaByDay = new Map();
  const monthKeysSet = new Set();

  for (let i = 0; i < mediaItems.length; i++) {
    const item = mediaItems[i];
    let dayList = mediaByDay.get(item.dayKey);
    if (!dayList) {
      dayList = [];
      mediaByDay.set(item.dayKey, dayList);
    }
    dayList.push(item);

    // item.dayKey is 'YYYY-MM-DD' -> slice(0, 7) is 'YYYY-MM'
    monthKeysSet.add(item.dayKey.slice(0, 7));
  }

  // Sort months descending (newest month first, e.g. '2026-10', '2026-06', ...)
  const sortedMonthKeys = Array.from(monthKeysSet).sort((a, b) => b.localeCompare(a));

  const months = [];
  for (const monthKey of sortedMonthKeys) {
    const [yearStr, monthStr] = monthKey.split('-');
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10); // 1-indexed (1..12)
    if (!Number.isFinite(year) || !Number.isFinite(month)) continue;

    const monthLabel = `Tháng ${month}, ${year}`;

    // Number of days in this month
    const daysInMonth = new Date(year, month, 0).getDate();

    // Day of week of the 1st day of the month (Monday = 0 ... Sunday = 6)
    const firstDayDate = new Date(year, month - 1, 1);
    const startDayOfWeek = (firstDayDate.getDay() + 6) % 7;

    const days = [];

    // Prepend empty slots before 1st of month
    for (let slot = 0; slot < startDayOfWeek; slot++) {
      days.push({ type: 'empty', key: `empty-${monthKey}-${slot}` });
    }

    let monthMediaCount = 0;

    // Fill all days of the month
    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const dayKey = `${year}-${String(month).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const dayMedia = mediaByDay.get(dayKey) || [];
      monthMediaCount += dayMedia.length;

      const isStreak = Boolean(
        streakRange &&
        streakRange.startKey &&
        streakRange.endKey &&
        dayKey >= streakRange.startKey &&
        dayKey <= streakRange.endKey,
      );

      // Representative thumbnail: prefer first image, then video, then first attachment
      const primaryMedia = dayMedia.find((m) => m.kind === 'image') || dayMedia.find((m) => m.kind === 'video') || dayMedia[0] || null;

      days.push({
        type: 'day',
        key: dayKey,
        dayNumber: dayNum,
        dayKey,
        dateLabel: `${String(dayNum).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`,
        mediaList: dayMedia,
        primaryMedia,
        hasMedia: dayMedia.length > 0,
        mediaCount: dayMedia.length,
        isStreak,
      });
    }

    months.push({
      monthKey,
      monthLabel,
      year,
      month,
      days,
      mediaCount: monthMediaCount,
    });
  }

  return {
    months,
    totalMedia: mediaItems.length,
    totalMediaDays: mediaByDay.size,
  };
}

