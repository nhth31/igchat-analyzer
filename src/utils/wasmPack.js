const sharedEncoder = new TextEncoder();

function growBuffer(buf, offset, needed) {
  const nextCap = Math.max(buf.length ? buf.length * 2 : 1024, offset + needed);
  const nextBuf = new Uint8Array(nextCap);
  if (offset > 0) nextBuf.set(buf.subarray(0, offset));
  return nextBuf;
}

export function packVocabularyContents(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const total = list.length;
  if (total === 0) {
    return { bytes: new Uint8Array(0), lens: new Uint32Array(0) };
  }

  let totalUtf16 = 0;
  for (let i = 0; i < total; i++) {
    const content = list[i]?.content;
    if (typeof content === 'string' && content.length > 0) {
      totalUtf16 += content.length;
    }
  }

  if (totalUtf16 === 0) {
    return { bytes: new Uint8Array(0), lens: new Uint32Array(0) };
  }

  const lens = new Uint32Array(total);
  let buf = new Uint8Array(Math.max(1024, totalUtf16 + (totalUtf16 >> 1)));
  let offset = 0;
  let count = 0;

  for (let i = 0; i < total; i++) {
    const content = list[i]?.content;
    if (typeof content !== 'string' || !content) continue;
    const needed = content.length * 3;
    if (offset + needed > buf.length) {
      buf = growBuffer(buf, offset, needed);
    }
    const { written } = sharedEncoder.encodeInto(content, buf.subarray(offset));
    if (written > 0) {
      lens[count++] = written;
      offset += written;
    }
  }

  return {
    bytes: buf.subarray(0, offset),
    lens: lens.subarray(0, count),
  };
}

export function packStatsMessages(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const total = list.length;

  const janOffset = new Date(2024, 0, 1).getTimezoneOffset();
  const julOffset = new Date(2024, 6, 1).getTimezoneOffset();
  let hasDst = janOffset !== julOffset;

  if (total === 0) {
    return {
      timestamps: new Float64Array(0),
      senderIds: new Uint32Array(0),
      uniqueSenders: [],
      bytes: new Uint8Array(0),
      lens: new Uint32Array(0),
      tzOffsetMinutes: janOffset,
      hasDst,
    };
  }

  let totalUtf16 = 0;
  for (let i = 0; i < total; i++) {
    const content = list[i]?.content;
    if (typeof content === 'string' && content.length > 0) {
      totalUtf16 += content.length;
    }
  }

  const timestamps = new Float64Array(total);
  const senderIds = new Uint32Array(total);
  const lens = new Uint32Array(total);
  const uniqueSenders = [];
  const senderMap = new Map();

  let buf = totalUtf16 > 0
    ? new Uint8Array(Math.max(1024, totalUtf16 + (totalUtf16 >> 1)))
    : new Uint8Array(0);
  let offset = 0;
  let validCount = 0;

  let minTs = Infinity;
  let maxTs = -Infinity;

  for (let i = 0; i < total; i++) {
    const msg = list[i];
    if (!msg) continue;
    const ts = Number(msg.timestamp_ms);
    if (!Number.isFinite(ts)) continue;
    if (ts < minTs) minTs = ts;
    if (ts > maxTs) maxTs = ts;

    const rawSender = typeof msg.sender_name === 'string' ? msg.sender_name.trim() : '';
    const sender = rawSender || 'unknown';
    let sid = senderMap.get(sender);
    if (sid === undefined) {
      sid = uniqueSenders.length;
      uniqueSenders.push(sender);
      senderMap.set(sender, sid);
    }

    timestamps[validCount] = ts;
    senderIds[validCount] = sid;

    const content = msg.content;
    if (typeof content === 'string' && content.length > 0) {
      const needed = content.length * 3;
      if (offset + needed > buf.length) {
        buf = growBuffer(buf, offset, needed);
      }
      const { written } = sharedEncoder.encodeInto(content, buf.subarray(offset));
      lens[validCount] = written;
      offset += written;
    } else {
      lens[validCount] = 0;
    }

    validCount++;
  }

  if (!hasDst && validCount > 0) {
    if (
      new Date(minTs).getTimezoneOffset() !== janOffset ||
      new Date(maxTs).getTimezoneOffset() !== janOffset
    ) {
      hasDst = true;
    } else {
      const minYear = new Date(minTs).getFullYear();
      const maxYear = new Date(maxTs).getFullYear();
      if (!Number.isFinite(minYear) || !Number.isFinite(maxYear) || maxYear - minYear > 50) {
        hasDst = true;
      } else {
        for (let y = minYear; y <= maxYear; y++) {
          if (
            new Date(y, 0, 1).getTimezoneOffset() !== janOffset ||
            new Date(y, 6, 1).getTimezoneOffset() !== janOffset
          ) {
            hasDst = true;
            break;
          }
        }
      }
    }
  }

  return {
    timestamps: timestamps.subarray(0, validCount),
    senderIds: senderIds.subarray(0, validCount),
    uniqueSenders,
    bytes: buf.subarray(0, offset),
    lens: lens.subarray(0, validCount),
    tzOffsetMinutes: janOffset,
    hasDst,
  };
}

/**
 * Single-pass UTF-8 packer for both conversation stats and vocabulary analysis.
 * Encodes message content once so `ANALYZE_PACKED` can reuse `stats.bytes`/`stats.lens`
 * directly without a second TextEncoder pass or duplicate ArrayBuffer transfer.
 */
export function packAnalyzeMessages(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const total = list.length;

  const janOffset = new Date(2024, 0, 1).getTimezoneOffset();
  const julOffset = new Date(2024, 6, 1).getTimezoneOffset();
  let hasDst = janOffset !== julOffset;

  if (total === 0) {
    const stats = {
      timestamps: new Float64Array(0),
      senderIds: new Uint32Array(0),
      uniqueSenders: [],
      bytes: new Uint8Array(0),
      lens: new Uint32Array(0),
      tzOffsetMinutes: janOffset,
      hasDst,
    };
    return {
      stats,
      vocabulary: null,
      transferables: [
        stats.timestamps.buffer,
        stats.senderIds.buffer,
        stats.bytes.buffer,
        stats.lens.buffer,
      ],
    };
  }

  let totalUtf16 = 0;
  for (let i = 0; i < total; i++) {
    const content = list[i]?.content;
    if (typeof content === 'string' && content.length > 0) {
      totalUtf16 += content.length;
    }
  }

  const timestamps = new Float64Array(total);
  const senderIds = new Uint32Array(total);
  const lens = new Uint32Array(total);
  const uniqueSenders = [];
  const senderMap = new Map();

  let buf = totalUtf16 > 0
    ? new Uint8Array(Math.max(1024, totalUtf16 + (totalUtf16 >> 1)))
    : new Uint8Array(0);
  let offset = 0;
  let validCount = 0;
  let minTs = Infinity;
  let maxTs = -Infinity;

  // Messages with non-finite timestamp_ms still contribute to vocabulary if they have text
  let extraVocabContents = null;

  for (let i = 0; i < total; i++) {
    const msg = list[i];
    if (!msg) continue;
    const ts = Number(msg.timestamp_ms);
    if (!Number.isFinite(ts)) {
      if (typeof msg.content === 'string' && msg.content.length > 0) {
        if (!extraVocabContents) extraVocabContents = [];
        extraVocabContents.push(msg.content);
      }
      continue;
    }
    if (ts < minTs) minTs = ts;
    if (ts > maxTs) maxTs = ts;

    const rawSender = typeof msg.sender_name === 'string' ? msg.sender_name.trim() : '';
    const sender = rawSender || 'unknown';
    let sid = senderMap.get(sender);
    if (sid === undefined) {
      sid = uniqueSenders.length;
      uniqueSenders.push(sender);
      senderMap.set(sender, sid);
    }

    timestamps[validCount] = ts;
    senderIds[validCount] = sid;

    const content = msg.content;
    if (typeof content === 'string' && content.length > 0) {
      const needed = content.length * 3;
      if (offset + needed > buf.length) {
        buf = growBuffer(buf, offset, needed);
      }
      const { written } = sharedEncoder.encodeInto(content, buf.subarray(offset));
      lens[validCount] = written;
      offset += written;
    } else {
      lens[validCount] = 0;
    }

    validCount++;
  }

  if (!hasDst && validCount > 0) {
    if (
      new Date(minTs).getTimezoneOffset() !== janOffset ||
      new Date(maxTs).getTimezoneOffset() !== janOffset
    ) {
      hasDst = true;
    } else {
      const minYear = new Date(minTs).getFullYear();
      const maxYear = new Date(maxTs).getFullYear();
      if (!Number.isFinite(minYear) || !Number.isFinite(maxYear) || maxYear - minYear > 50) {
        hasDst = true;
      } else {
        for (let y = minYear; y <= maxYear; y++) {
          if (
            new Date(y, 0, 1).getTimezoneOffset() !== janOffset ||
            new Date(y, 6, 1).getTimezoneOffset() !== janOffset
          ) {
            hasDst = true;
            break;
          }
        }
      }
    }
  }

  const stats = {
    timestamps: timestamps.subarray(0, validCount),
    senderIds: senderIds.subarray(0, validCount),
    uniqueSenders,
    bytes: buf.subarray(0, offset),
    lens: lens.subarray(0, validCount),
    tzOffsetMinutes: janOffset,
    hasDst,
  };

  const transferables = [
    stats.timestamps.buffer,
    stats.senderIds.buffer,
    stats.bytes.buffer,
    stats.lens.buffer,
  ];

  let vocabulary = null;
  if (extraVocabContents && extraVocabContents.length > 0) {
    let extraUtf16 = 0;
    for (let i = 0; i < extraVocabContents.length; i++) {
      extraUtf16 += extraVocabContents[i].length;
    }
    let vocabBuf = new Uint8Array(offset + Math.max(256, extraUtf16 * 3));
    if (offset > 0) vocabBuf.set(stats.bytes, 0);
    const vocabLens = new Uint32Array(validCount + extraVocabContents.length);
    if (validCount > 0) vocabLens.set(stats.lens, 0);

    let vocabOffset = offset;
    let vocabCount = validCount;
    for (let i = 0; i < extraVocabContents.length; i++) {
      const text = extraVocabContents[i];
      const needed = text.length * 3;
      if (vocabOffset + needed > vocabBuf.length) {
        vocabBuf = growBuffer(vocabBuf, vocabOffset, needed);
      }
      const { written } = sharedEncoder.encodeInto(text, vocabBuf.subarray(vocabOffset));
      vocabLens[vocabCount++] = written;
      vocabOffset += written;
    }
    vocabulary = {
      bytes: vocabBuf.subarray(0, vocabOffset),
      lens: vocabLens.subarray(0, vocabCount),
    };
    transferables.push(vocabulary.bytes.buffer, vocabulary.lens.buffer);
  }

  return { stats, vocabulary, transferables };
}

/**
 * Packed payload for the search worker. Always uses the flat UTF-8 buffer
 * (never a joined JS string) so the whole transcript is transferred as typed
 * arrays instead of being copied into a huge string.
 */
export function collectSearchWorkerPayload(messages) {
  const list = Array.isArray(messages) ? messages : [];
  return {
    ...packSearchMessages(list),
    total: list.length,
  };
}

export function packSearchMessages(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const total = list.length;
  if (total === 0) {
    return {
      bytes: new Uint8Array(0),
      lens: new Uint32Array(0),
      senderIds: new Uint32Array(0),
      uniqueSenders: [],
      hasMedia: new Uint8Array(0),
    };
  }

  let totalUtf16 = 0;
  for (let i = 0; i < total; i++) {
    const content = list[i]?.content;
    if (typeof content === 'string' && content.length > 0) {
      totalUtf16 += content.length;
    }
  }

  const lens = new Uint32Array(total);
  const senderIds = new Uint32Array(total);
  const hasMedia = new Uint8Array(total);
  const uniqueSenders = [];
  const senderMap = new Map();

  let buf = totalUtf16 > 0
    ? new Uint8Array(Math.max(1024, totalUtf16 + (totalUtf16 >> 1)))
    : new Uint8Array(0);
  let offset = 0;

  for (let i = 0; i < total; i++) {
    const msg = list[i];
    const sender = typeof msg?.sender_name === 'string' ? msg.sender_name : '';
    let sid = senderMap.get(sender);
    if (sid === undefined) {
      sid = uniqueSenders.length;
      uniqueSenders.push(sender);
      senderMap.set(sender, sid);
    }
    senderIds[i] = sid;

    hasMedia[i] = (
      (Array.isArray(msg?.photos) && msg.photos.length > 0) ||
      (Array.isArray(msg?.videos) && msg.videos.length > 0) ||
      (Array.isArray(msg?.audio_files) && msg.audio_files.length > 0) ||
      (Array.isArray(msg?.files) && msg.files.length > 0)
    ) ? 1 : 0;

    const content = msg?.content;
    if (typeof content === 'string' && content.length > 0) {
      const needed = content.length * 3;
      if (offset + needed > buf.length) {
        buf = growBuffer(buf, offset, needed);
      }
      const { written } = sharedEncoder.encodeInto(content, buf.subarray(offset));
      lens[i] = written;
      offset += written;
    } else {
      lens[i] = 0;
    }
  }

  return {
    bytes: buf.subarray(0, offset),
    lens,
    senderIds,
    uniqueSenders,
    hasMedia,
  };
}

export function packRawSearchContents(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const total = list.length;
  if (total === 0) {
    return { bytes: new Uint8Array(0), lens: new Uint32Array(0) };
  }

  let totalUtf16 = 0;
  for (let i = 0; i < total; i++) {
    const content = list[i]?.content;
    if (typeof content === 'string' && content.length > 0) {
      totalUtf16 += content.length;
    }
  }

  const lens = new Uint32Array(total);
  let buf = totalUtf16 > 0
    ? new Uint8Array(Math.max(1024, totalUtf16 + (totalUtf16 >> 1)))
    : new Uint8Array(0);
  let offset = 0;

  for (let i = 0; i < total; i++) {
    const content = list[i]?.content;
    if (typeof content === 'string' && content.length > 0) {
      const needed = content.length * 3;
      if (offset + needed > buf.length) {
        buf = growBuffer(buf, offset, needed);
      }
      const { written } = sharedEncoder.encodeInto(content, buf.subarray(offset));
      lens[i] = written;
      offset += written;
    } else {
      lens[i] = 0;
    }
  }

  return { bytes: buf.subarray(0, offset), lens };
}
