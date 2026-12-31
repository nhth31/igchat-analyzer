import test from 'node:test';
import assert from 'node:assert/strict';
import { fixEncodingJs, fixEncodingWasm } from './src/utils/encoding.js';
import { analyzeVocabularyJs, analyzeVocabularyWasm, isSystemMessageTextJs, isSystemMessageText } from './src/utils/wordAnalysis.js';
import {
  searchTranscriptJs,
  searchTranscriptWasm,
  searchWithEngineLimited,
  createSearchEngine,
  ensureSearchEngineRaw,
} from './src/utils/transcriptSearch.js';
import {
  isReactionMessageJs,
  isReactionMessage,
  calculateConversationStatsJs,
  calculateConversationStatsWasm,
} from './src/utils/statsCalculator.js';
import { initWasm, isWasmReady } from './src/wasm/loader.js';

test('Dual-run Parity & Benchmark: All 4 Modules (JS vs Rust WASM)', async () => {
  await initWasm();
  assert.equal(isWasmReady(), true, 'WASM module must be initialized and ready');

  console.log('\n======================================================');
  console.log('       RUST WEBASSEMBLY (WASM) DUAL-RUN PARITY');
  console.log('======================================================\n');

  // -------------------------------------------------------------------------
  // 1. encoding.js: fixEncoding
  // -------------------------------------------------------------------------
  const sampleSentences = [
    'Ä\u0090Æ°á»\u009dng chÃ¢n trá»\u009di',
    'Đường chân trời — café 😊',
    'Ä\u0090Æ°á»\u009dng chÃ¢n trá»\u009di 😊',
    'ChÃ o buá»\u0095i sÃ¡ng ☕️ — thá»\u009di tiáº¿t Ä\u0091áº¹p quÃ¡! ✨',
    'Hello world, this is a plain ASCII message without any special encoding.',
    'Hôm nay bạn có rảnh đi cà phê không nè? 🚀',
    '',
    null,
    undefined,
  ];

  for (const sample of sampleSentences) {
    const jsResult = fixEncodingJs(sample);
    const wasmResult = fixEncodingWasm(sample);
    assert.strictEqual(wasmResult, jsResult, `fixEncoding mismatch for: ${sample}`);
  }

  // -------------------------------------------------------------------------
  // 2. wordAnalysis.js: isSystemMessageText & analyzeVocabulary
  // -------------------------------------------------------------------------
  const systemSamples = [
    'Đã gửi một hình ảnh',
    'Sent an attachment',
    'Cuộc gọi video đã kết thúc',
    'This message was unsent',
    'Liked a message',
    'Tin nhắn bình thường',
    '',
  ];

  for (const sys of systemSamples) {
    assert.strictEqual(isSystemMessageText(sys), isSystemMessageTextJs(sys), `System msg mismatch for: ${sys}`);
  }

  // Reaction messages
  const reactionSamples = [
    'Reacted ❤️ to your message',
    'Liked a message',
    'Đã thích một tin nhắn',
    'Xin chào bạn nhé',
  ];
  for (const react of reactionSamples) {
    assert.strictEqual(isReactionMessage({ content: react }), isReactionMessageJs({ content: react }));
  }

  // Generate realistic dataset of 2,000 chat messages
  const sampleContents = [
    'Anh ơi mình và em nói hello hello hôm nay nhé',
    'café café café ngon tuyệt vời 😊😊',
    'Đi chơi thôi nè, thời tiết đẹp quá!',
    'ok oke bạn ơi mai gặp nha 🚀',
    'Đã gửi một hình ảnh', // System message
    'Chân trời mới đang chờ đón chúng ta ✨',
    'Hôm nay bạn thế nào rồi? Có mệt không? ❤️',
  ];

  const testMessages = [];
  for (let i = 0; i < 2000; i++) {
    testMessages.push({
      sender_name: i % 2 === 0 ? 'Hoàng' : 'Linh',
      content: sampleContents[i % sampleContents.length],
      timestamp_ms: 1700000000000 + i * 60000,
      photos: i % 50 === 0 ? [{ uri: 'photos/a.jpg' }] : undefined,
    });
  }

  // Vocabulary parity (including flags, skin-tone modifiers, keycap emojis)
  const complexEmojiMsgs = [
    ...testMessages,
    { sender_name: 'Hoàng', content: 'Chào 🇻🇳 👍🏻 1️⃣ ❤️', timestamp_ms: 1700000000000 },
  ];
  const vocabJs = analyzeVocabularyJs(complexEmojiMsgs);
  const vocabWasm = analyzeVocabularyWasm(complexEmojiMsgs);
  assert.deepStrictEqual(vocabWasm.topWords, vocabJs.topWords, 'Top words parity failed');
  assert.deepStrictEqual(vocabWasm.topEmojis, vocabJs.topEmojis, 'Top emojis parity failed');

  const emojiOnlyResJs = analyzeVocabularyJs([{ content: 'Chào 🇻🇳 👍🏻 1️⃣ ❤️' }]);
  const emojiOnlyResWasm = analyzeVocabularyWasm([{ content: 'Chào 🇻🇳 👍🏻 1️⃣ ❤️' }]);
  assert.deepStrictEqual(emojiOnlyResWasm, emojiOnlyResJs, 'Complex emoji parity failed');

  // -------------------------------------------------------------------------
  // 3. statsCalculator.js: Full field-by-field parity
  // -------------------------------------------------------------------------
  const statsParticipants = [{ name: 'Hoàng' }, { name: 'Linh' }];
  const statsJs = calculateConversationStatsJs(testMessages, statsParticipants);
  const statsWasm = calculateConversationStatsWasm(testMessages, statsParticipants);
  assert.deepStrictEqual(statsWasm, statsJs, 'calculateConversationStats parity failed on 2,000 messages');

  // Edge-case dataset: zero-message days, reactions, 3am boundary, ties, unused participant, missing sender
  const ts = (day, hour, min = 0) => new Date(2026, 2, day, hour, min, 0).getTime();
  const edgeMessages = [
    { sender_name: 'Hoàng', content: 'Chào buổi sáng', timestamp_ms: ts(8, 2, 55) }, // belongs to March 7 3am cycle
    { sender_name: 'Linh', content: 'Ngủ ngon', timestamp_ms: ts(8, 3, 5) }, // March 8 3am cycle
    { sender_name: 'Hoàng', content: 'Reacted ❤️ to your message', timestamp_ms: ts(9, 10, 0) }, // reaction -> excluded
    // March 9 & 10 have 0 valid messages (streak break + zero-day filling!)
    { sender_name: 'Linh', content: 'Đá bóng đá', timestamp_ms: ts(11, 14, 0) },
    { sender_name: '   ', content: null, timestamp_ms: ts(11, 15, 0) }, // 'unknown' sender, no content
    { sender_name: 'Hoàng', content: 'hello   world\t!', timestamp_ms: ts(11, 20, 0) },
    { sender_name: 'Hoàng', content: 'tin nhắn không hợp lệ', timestamp_ms: Number.NaN },
  ];
  const edgeParticipants = [{ name: 'Hoàng' }, { name: 'Linh' }, { name: 'Minh' }];
  const edgeStatsJs = calculateConversationStatsJs(edgeMessages, edgeParticipants);
  const edgeStatsWasm = calculateConversationStatsWasm(edgeMessages, edgeParticipants);
  assert.deepStrictEqual(edgeStatsWasm, edgeStatsJs, 'calculateConversationStats parity failed on edge cases');
  assert.deepStrictEqual(
    calculateConversationStatsWasm([], []),
    calculateConversationStatsJs([], []),
    'calculateConversationStats parity failed on empty input',
  );

  // Reaction-only sender must not pollute participants/stats
  const reactionOnlyMsgs = [
    { sender_name: 'Hoàng', content: 'Xin chào', timestamp_ms: ts(8, 10, 0) },
    { sender_name: 'GhostReact', content: 'Reacted ❤️ to your message', timestamp_ms: ts(8, 10, 5) },
  ];
  assert.deepStrictEqual(
    calculateConversationStatsWasm(reactionOnlyMsgs, ['Hoàng']),
    calculateConversationStatsJs(reactionOnlyMsgs, ['Hoàng']),
    'calculateConversationStats parity failed when reaction-only sender is present',
  );

  // Custom analysis options parity (reset hour, max response hours, include reactions, custom stopwords)
  const customAnalysisOptions = {
    initiatorResetHour: 0,
    maxResponseHours: 2,
    excludeReactions: false,
    customStopwords: ['chào', 'buổi'],
  };
  assert.deepStrictEqual(
    calculateConversationStatsWasm(edgeMessages, edgeParticipants, customAnalysisOptions),
    calculateConversationStatsJs(edgeMessages, edgeParticipants, customAnalysisOptions),
    'calculateConversationStats parity failed with custom analysis options',
  );
  assert.deepStrictEqual(
    analyzeVocabularyWasm(complexEmojiMsgs, customAnalysisOptions),
    analyzeVocabularyJs(complexEmojiMsgs, customAnalysisOptions),
    'analyzeVocabulary parity failed with custom stopwords',
  );
  assert.deepStrictEqual(
    analyzeVocabularyWasm(complexEmojiMsgs, { customStopwords: [] }),
    analyzeVocabularyJs(complexEmojiMsgs, { customStopwords: [] }),
    'analyzeVocabulary parity failed with empty stopwords',
  );

  // Known-answer Unicode edge cases: VS16 star (no invisible U+FE0F token) & Greek final sigma
  const starMsgs = [{ content: '⭐️' }];
  assert.deepStrictEqual(analyzeVocabularyJs(starMsgs), { topWords: [], topEmojis: [{ term: '⭐️', count: 1 }] }, 'JS VS16 star must not produce invisible word');
  assert.deepStrictEqual(analyzeVocabularyWasm(starMsgs), { topWords: [], topEmojis: [{ term: '⭐️', count: 1 }] }, 'WASM VS16 star');

  const complexUnicodeMsgs = [{ content: '⭐ text 🇻🇳 👍🏻 1️⃣ ❤️ 👨‍👩‍👧‍👦 🏴󠁧󠁢󠁥󠁮󠁧󠁿' }];
  assert.deepStrictEqual(analyzeVocabularyWasm(complexUnicodeMsgs), analyzeVocabularyJs(complexUnicodeMsgs), 'Complex ZWJ/tag/VS16 parity');
  assert.deepStrictEqual(analyzeVocabularyJs(complexUnicodeMsgs).topWords, [{ term: 'text', count: 1 }]);

  const trailingVsMsgs = [{ content: '👍🏻\uFE0F 1️⃣\uFE0F 🇻🇳\uFE0F 🏴󠁧󠁢󠁥󠁮󠁧󠁿\uFE0F 👨‍👩‍👧‍👦\uFE0F ❤️\uFE0F 🏻\uFE0F ⭐️\uFE0F ❤\uFE0E\uFE0F ✨\uFE0F\uFE0F' }];
  assert.deepStrictEqual(analyzeVocabularyWasm(trailingVsMsgs), analyzeVocabularyJs(trailingVsMsgs), 'Trailing VS16 multi-codepoint emoji parity');
  assert.deepStrictEqual(analyzeVocabularyWasm(trailingVsMsgs).topWords, [], 'Trailing VS16 must not leave U+FE0F word in WASM');
  assert.deepStrictEqual(analyzeVocabularyJs(trailingVsMsgs).topWords, [], 'Trailing VS16 must not leave U+FE0F word in JS');

  // Collation-equal heart variants (localeCompare('vi') === 0) must sort deterministically regardless of input order
  const heartTieA = [{ content: '\u2764\uFE0E\uFE0F \u2764\uFE0F\uFE0F' }];
  const heartTieB = [{ content: '\u2764\uFE0F\uFE0F \u2764\uFE0E\uFE0F' }];
  const expectedHeartOrder = ['\u2764\uFE0E\uFE0F', '\u2764\uFE0F\uFE0F'];
  for (const [label, msgs] of [['FE0E first', heartTieA], ['FE0F first', heartTieB]]) {
    assert.deepStrictEqual(analyzeVocabularyJs(msgs).topEmojis.map((e) => e.term), expectedHeartOrder, `JS heart tie order (${label})`);
    assert.deepStrictEqual(analyzeVocabularyWasm(msgs).topEmojis.map((e) => e.term), expectedHeartOrder, `WASM heart tie order (${label})`);
  }

  const sigmaMsgs = [
    { sender_name: 'A', content: 'ΟΣ', timestamp_ms: ts(8, 10, 0) },
    { sender_name: 'B', content: 'ΣΟ', timestamp_ms: ts(8, 10, 5) },
    { sender_name: 'A', content: 'ΟΣΟΣ', timestamp_ms: ts(8, 10, 10) },
    { sender_name: 'B', content: 'οσ', timestamp_ms: ts(8, 10, 15) },
    { sender_name: 'A', content: 'σ', timestamp_ms: ts(8, 10, 20) },
    { sender_name: 'B', content: 'ς', timestamp_ms: ts(8, 10, 25) },
  ];
  const wasmSigmaVocab = analyzeVocabularyWasm(sigmaMsgs);
  const jsSigmaVocab = analyzeVocabularyJs(sigmaMsgs);
  assert.deepStrictEqual(
    Object.fromEntries(wasmSigmaVocab.topWords.map((w) => [w.term, w.count])),
    { ος: 1, σο: 1, οσος: 1, οσ: 1, σ: 1, ς: 1 },
    'WASM vocabulary final sigma terms/counts',
  );
  assert.deepStrictEqual(wasmSigmaVocab.topEmojis, [], 'WASM vocabulary final sigma emojis');
  assert.deepStrictEqual(wasmSigmaVocab, jsSigmaVocab, 'Vocabulary sigma parity');
  const sigmaStopOpts = { customStopwords: ['ΟΣ'] };
  const wasmSigmaStopped = analyzeVocabularyWasm(sigmaMsgs, sigmaStopOpts);
  const jsSigmaStopped = analyzeVocabularyJs(sigmaMsgs, sigmaStopOpts);
  assert.deepStrictEqual(wasmSigmaStopped, jsSigmaStopped, 'Custom stopword sigma parity');
  assert.equal(wasmSigmaStopped.topWords.some((w) => w.term === 'ος'), false, 'Custom stopword ΟΣ must exclude ος');
  assert.equal(wasmSigmaStopped.topWords.some((w) => w.term === 'σο'), true, 'Custom stopword ΟΣ must keep σο');
  assert.equal(wasmSigmaStopped.topWords.some((w) => w.term === 'οσος'), true, 'Custom stopword ΟΣ must keep οσος');

  const sigmaEngine = createSearchEngine(sigmaMsgs);
  try {
    for (const [q, expectedCount] of [['ΟΣ', 2], ['ος', 2], ['ΣΟ', 2], ['σο', 2], ['ΟΣΟΣ', 1]]) {
      const opts = { matchMode: 'contains', caseSensitive: false };
      assert.equal(searchTranscriptJs(sigmaMsgs, q, opts).length, expectedCount, `JS sigma search ${q}`);
      assert.equal(searchTranscriptWasm(sigmaMsgs, q, opts).length, expectedCount, `Stateless WASM sigma search ${q}`);
      assert.equal(sigmaEngine.search(q, opts).length, expectedCount, `Indexed WASM sigma search ${q}`);
    }
    const exactOpts = { matchMode: 'exactWord', caseSensitive: false };
    assert.deepEqual(searchTranscriptJs(sigmaMsgs, 'ΟΣ', exactOpts).map((m) => sigmaMsgs.indexOf(m)), [0], 'JS exactWord final sigma');
    assert.deepEqual(searchTranscriptWasm(sigmaMsgs, 'ΟΣ', exactOpts).map((m) => sigmaMsgs.indexOf(m)), [0], 'Stateless WASM exactWord final sigma');
    assert.deepEqual(Array.from(sigmaEngine.search('ΟΣ', exactOpts)), [0], 'Indexed exactWord final sigma');
    assert.deepEqual(searchTranscriptJs(sigmaMsgs, 'Σ', exactOpts).map((m) => sigmaMsgs.indexOf(m)), [4], 'JS exactWord Σ -> σ');
    assert.deepEqual(searchTranscriptWasm(sigmaMsgs, 'Σ', exactOpts).map((m) => sigmaMsgs.indexOf(m)), [4], 'Stateless WASM exactWord Σ -> σ');
    assert.deepEqual(Array.from(sigmaEngine.search('Σ', exactOpts)), [4], 'Indexed exactWord Σ -> σ');
    assert.deepEqual(searchTranscriptJs(sigmaMsgs, 'ς', exactOpts).map((m) => sigmaMsgs.indexOf(m)), [5], 'JS exactWord final ς');
    assert.deepEqual(searchTranscriptWasm(sigmaMsgs, 'ς', exactOpts).map((m) => sigmaMsgs.indexOf(m)), [5], 'Stateless WASM exactWord final ς');
    assert.deepEqual(Array.from(sigmaEngine.search('ς', exactOpts)), [5], 'Indexed exactWord final ς');
  } finally {
    sigmaEngine.free();
  }

  // -------------------------------------------------------------------------
  // 4. transcriptSearch.js: searchTranscript & TranscriptSearchEngine.from_packed
  // -------------------------------------------------------------------------
  const searchQueries = [
    { query: 'café', options: { matchMode: 'contains' } },
    { query: 'hello', options: { matchMode: 'exactWord' } },
    { query: 'HÔM NAY', options: { caseSensitive: false } },
    { query: 'Anh', options: { caseSensitive: true } },
    { query: 'chào', options: { matchMode: 'exactWord', caseSensitive: false } },
    { query: '', options: { sender: 'Hoàng' } },
    { query: '', options: { hasMediaOnly: true } },
  ];

  // Non-BMP / surrogate pair exactWord parity (e.g. mathematical bold letters & emoji)
  const nonBmpMsgs = [
    { sender_name: 'Hoàng', content: 'Xin chào 𝐀𝐁 và 😊 nhé', timestamp_ms: ts(8, 10, 0) },
    { sender_name: 'Linh', content: 'Ghép liền 𝐗𝐀𝐁𝐘 không khớp từ', timestamp_ms: ts(8, 10, 5) },
  ];
  const nonBmpEngine = createSearchEngine(nonBmpMsgs);
  for (const query of ['𝐀𝐁', '😊', 'chào']) {
    const opts = { matchMode: 'exactWord', caseSensitive: false };
    const jsRes = searchTranscriptJs(nonBmpMsgs, query, opts);
    const wasmRes = searchTranscriptWasm(nonBmpMsgs, query, opts);
    const engRes = nonBmpEngine.search(query, opts);
    assert.strictEqual(wasmRes.length, jsRes.length, `Non-BMP stateless parity mismatch for "${query}"`);
    assert.strictEqual(engRes.length, jsRes.length, `Non-BMP engine parity mismatch for "${query}"`);
    for (let i = 0; i < jsRes.length; i++) {
      assert.strictEqual(wasmRes[i], jsRes[i]);
      assert.strictEqual(nonBmpMsgs[engRes[i]], jsRes[i]);
    }
  }
  nonBmpEngine.free();

  const engine = createSearchEngine(testMessages);
  assert.ok(engine, 'Search engine must initialize');
  assert.strictEqual(engine.has_raw(), false, 'from_packed should defer haystacks_raw until caseSensitive search');

  for (const { query, options } of searchQueries) {
    const searchJs = searchTranscriptJs(testMessages, query, options);
    const searchWasm = searchTranscriptWasm(testMessages, query, options);
    assert.strictEqual(searchWasm.length, searchJs.length, `Stateless search count mismatch for query: "${query}"`);
    for (let i = 0; i < searchJs.length; i++) {
      assert.strictEqual(searchWasm[i], searchJs[i], `Stateless search item mismatch at index ${i}`);
    }

    if (options.caseSensitive) {
      ensureSearchEngineRaw(engine, testMessages);
      assert.strictEqual(engine.has_raw(), true);
    }
    const engineIndices = engine.search(query, options);
    assert.strictEqual(engineIndices.length, searchJs.length, `Engine search count mismatch for query: "${query}"`);
    for (let i = 0; i < searchJs.length; i++) {
      assert.strictEqual(testMessages[engineIndices[i]], searchJs[i], `Engine search item mismatch at index ${i}`);
    }

    const limited = searchWithEngineLimited(engine, query, options, 5);
    assert.strictEqual(limited.total, searchJs.length, `Limited total mismatch for query: "${query}"`);
    assert.strictEqual(limited.indices.length, Math.min(5, searchJs.length));
  }
  engine.free();

  // -------------------------------------------------------------------------
  // 5. Benchmarks
  // -------------------------------------------------------------------------
  const iters = 10;
  const startStatsJs = performance.now();
  for (let i = 0; i < iters; i++) {
    calculateConversationStatsJs(testMessages, statsParticipants);
  }
  const durStatsJs = performance.now() - startStatsJs;

  const startStatsWasm = performance.now();
  for (let i = 0; i < iters; i++) {
    calculateConversationStatsWasm(testMessages, statsParticipants);
  }
  const durStatsWasm = performance.now() - startStatsWasm;

  const startVocabJs = performance.now();
  for (let i = 0; i < iters; i++) {
    analyzeVocabularyJs(testMessages);
  }
  const durVocabJs = performance.now() - startVocabJs;

  const startVocabWasm = performance.now();
  for (let i = 0; i < iters; i++) {
    analyzeVocabularyWasm(testMessages);
  }
  const durVocabWasm = performance.now() - startVocabWasm;

  const searchIters = 50;
  const startSearchJs = performance.now();
  for (let i = 0; i < searchIters; i++) {
    searchTranscriptJs(testMessages, 'café', { matchMode: 'contains' });
  }
  const durSearchJs = performance.now() - startSearchJs;

  const startSearchWasm = performance.now();
  for (let i = 0; i < searchIters; i++) {
    searchTranscriptWasm(testMessages, 'café', { matchMode: 'contains' });
  }
  const durSearchWasm = performance.now() - startSearchWasm;

  console.log(`  1. calculateConversationStats (2,000 messages x 10 runs):`);
  console.log(`     - JS Time:   ${durStatsJs.toFixed(2)} ms`);
  console.log(`     - WASM Time: ${durStatsWasm.toFixed(2)} ms`);
  console.log(`     - Speedup:   ${(durStatsJs / durStatsWasm).toFixed(2)}x\n`);

  console.log(`  2. analyzeVocabulary (2,000 messages x 10 runs):`);
  console.log(`     - JS Time:   ${durVocabJs.toFixed(2)} ms`);
  console.log(`     - WASM Time: ${durVocabWasm.toFixed(2)} ms`);
  console.log(`     - Speedup:   ${(durVocabJs / durVocabWasm).toFixed(2)}x\n`);

  console.log(`  3. searchTranscript (2,000 messages x 50 queries):`);
  console.log(`     - JS Time:   ${durSearchJs.toFixed(2)} ms`);
  console.log(`     - WASM Time: ${durSearchWasm.toFixed(2)} ms`);
  console.log(`     - Speedup:   ${(durSearchJs / durSearchWasm).toFixed(2)}x\n`);

  console.log('✅ ALL DUAL-RUN PARITY CHECKS PASSED (100% BYTE-FOR-BYTE IDENTICAL)\n');
});
