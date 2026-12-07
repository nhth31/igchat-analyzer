import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import 'fake-indexeddb/auto';
import { fixEncoding, fixEncodingJs, fixEncodingWasm } from './src/utils/encoding.js';
import { createSearchEngine, searchTranscriptJs, searchWithEngineLimited } from './src/utils/transcriptSearch.js';
import { calculateConversationStatsJs, calculateConversationStatsWasm } from './src/utils/statsCalculator.js';
import { analyzeVocabularyJs, analyzeVocabularyWasm } from './src/utils/wordAnalysis.js';
import { parseMetaZip } from './src/utils/zipParser.js';
import { importConversations } from './src/services/db.js';
import { initWasm, isWasmReady } from './src/wasm/loader.js';

test('Scale Benchmark: 50,000 Messages & 20,000 Strings', async () => {
  await initWasm();
  assert.equal(isWasmReady(), true);

  console.log('\n=============================================================');
  console.log('       SCALE BENCHMARK (50,000 MESSAGES / REALISTIC DATA)');
  console.log('=============================================================\n');

  // -------------------------------------------------------------------------
  // 1. Benchmark fixEncoding with Fast-Path (20,000 strings)
  // -------------------------------------------------------------------------
  const realisticStrings = [
    'Hôm nay bạn có rảnh đi cà phê không nè? 🚀', // Tiếng Việt chuẩn (Fast path)
    'Hello world, are we meeting at 3pm today?', // Plain ASCII (Fast path)
    'Ä\u0090Æ°á»\u009dng chÃ¢n trá»\u009di', // Mojibake (Slow path)
    'ok nhé, lát gặp!', // Tiếng Việt chuẩn (Fast path)
    'ChÃ o buá»\u0095i sÃ¡ng ☕️ — thá»\u009di tiáº¿t Ä\u0091áº¹p quÃ¡! ✨', // Mixed mojibake (Slow path)
  ];

  const stringBatch = [];
  for (let i = 0; i < 20000; i++) {
    stringBatch.push(realisticStrings[i % realisticStrings.length]);
  }

  for (const str of realisticStrings) {
    assert.strictEqual(fixEncodingWasm(str), fixEncodingJs(str));
    assert.strictEqual(fixEncoding(str), fixEncodingJs(str));
  }

  const tJs0 = performance.now();
  for (let i = 0; i < stringBatch.length; i++) {
    fixEncodingJs(stringBatch[i]);
  }
  const tJsDuration = performance.now() - tJs0;

  const tFix0 = performance.now();
  for (let i = 0; i < stringBatch.length; i++) {
    fixEncoding(stringBatch[i]);
  }
  const tFixDuration = performance.now() - tFix0;

  console.log('  1. fixEncoding (20,000 chuỗi thực tế - 60% chuẩn, 40% mojibake):');
  console.log(`     - JS Time:          ${tJsDuration.toFixed(2)} ms`);
  console.log(`     - Optimized Time:   ${tFixDuration.toFixed(2)} ms\n`);

  // -------------------------------------------------------------------------
  // Dataset: 50,000 realistic messages
  // -------------------------------------------------------------------------
  const samplePhrases = [
    'Hôm nay bạn có rảnh đi cà phê không nè?',
    'Cuối tuần này mình đi Đà Lạt chơi nhé!',
    'ok mai gặp ở quán quen nha 🚀',
    'Nhớ mang theo tài liệu dự án nhé bạn',
    'Thời tiết hôm nay đẹp thật đấy ✨',
    'Gửi bạn hình ảnh chuyến đi hôm qua',
    'Alo bạn ơi có đó không?',
  ];

  const bigDataset = [];
  for (let i = 0; i < 50000; i++) {
    bigDataset.push({
      sender_name: i % 2 === 0 ? 'Hoàng Nam' : 'Phương Linh',
      content: samplePhrases[i % samplePhrases.length] + ` [id ${i}]`,
      timestamp_ms: 1700000000000 + i * 30000,
    });
  }
  const participants = [{ name: 'Hoàng Nam' }, { name: 'Phương Linh' }];

  // -------------------------------------------------------------------------
  // 2. Benchmark calculateConversationStats (50,000 messages)
  // -------------------------------------------------------------------------
  const tStatsJs0 = performance.now();
  const statsJs = calculateConversationStatsJs(bigDataset, participants);
  const tStatsJs = performance.now() - tStatsJs0;

  const tStatsWasm0 = performance.now();
  const statsWasm = calculateConversationStatsWasm(bigDataset, participants);
  const tStatsWasm = performance.now() - tStatsWasm0;
  assert.deepStrictEqual(statsWasm, statsJs);

  console.log('  2. calculateConversationStats (50,000 tin nhắn):');
  console.log(`     - JS Time:   ${tStatsJs.toFixed(2)} ms`);
  console.log(`     - WASM Time: ${tStatsWasm.toFixed(2)} ms`);
  console.log(`     - Speedup:   ${(tStatsJs / tStatsWasm).toFixed(2)}x\n`);

  // -------------------------------------------------------------------------
  // 3. Benchmark analyzeVocabulary (50,000 messages)
  // -------------------------------------------------------------------------
  const tVocabJs0 = performance.now();
  const vocabJs = analyzeVocabularyJs(bigDataset);
  const tVocabJs = performance.now() - tVocabJs0;

  const tVocabWasm0 = performance.now();
  const vocabWasm = analyzeVocabularyWasm(bigDataset);
  const tVocabWasm = performance.now() - tVocabWasm0;
  assert.deepStrictEqual(vocabWasm, vocabJs);

  console.log('  3. analyzeVocabulary (50,000 tin nhắn):');
  console.log(`     - JS Time:   ${tVocabJs.toFixed(2)} ms`);
  console.log(`     - WASM Time: ${tVocabWasm.toFixed(2)} ms`);
  console.log(`     - Speedup:   ${(tVocabJs / tVocabWasm).toFixed(2)}x\n`);

  // -------------------------------------------------------------------------
  // 4. Benchmark TranscriptSearchEngine on 50,000 Messages
  // -------------------------------------------------------------------------
  const tInitStart = performance.now();
  const engine = createSearchEngine(bigDataset);
  const tInitDuration = performance.now() - tInitStart;
  assert.ok(engine, 'Engine must be created');

  const testQueries = ['cà phê', 'Đà Lạt', 'dự án', 'Hoàng Nam', 'không có từ này'];
  for (const q of testQueries) {
    const jsResults = searchTranscriptJs(bigDataset, q, { matchMode: 'contains' });
    const wasmIndices = engine.search(q, { matchMode: 'contains' });
    assert.strictEqual(wasmIndices.length, jsResults.length, `Count mismatch for "${q}"`);
  }

  const queryRuns = 20;
  const tSearchJsStart = performance.now();
  for (let i = 0; i < queryRuns; i++) {
    searchTranscriptJs(bigDataset, 'cà phê', { matchMode: 'contains' });
  }
  const tSearchJsDuration = performance.now() - tSearchJsStart;

  const tSearchWasmStart = performance.now();
  for (let i = 0; i < queryRuns; i++) {
    searchWithEngineLimited(engine, 'cà phê', { matchMode: 'contains' }, 500);
  }
  const tSearchWasmDuration = performance.now() - tSearchWasmStart;
  engine.free();

  // 200,000-message search benchmark (broad + selective queries)
  const huge200k = new Array(200000);
  for (let i = 0; i < 200000; i++) {
    huge200k[i] = bigDataset[i % bigDataset.length];
  }
  const t200Init0 = performance.now();
  const engine200k = createSearchEngine(huge200k);
  const t200Init = performance.now() - t200Init0;

  const t200Broad0 = performance.now();
  const broadRes = searchWithEngineLimited(engine200k, 'h', { matchMode: 'contains' }, 500);
  const t200Broad = performance.now() - t200Broad0;

  const t200Sel0 = performance.now();
  const selRes = searchWithEngineLimited(engine200k, 'cà phê', { matchMode: 'contains' }, 500);
  const t200Sel = performance.now() - t200Sel0;
  engine200k.free();

  console.log('  4. TranscriptSearchEngine (50,000 tin nhắn, 20 truy vấn):');
  console.log(`     - Init Time:       ${tInitDuration.toFixed(2)} ms`);
  console.log(`     - JS Search:       ${tSearchJsDuration.toFixed(2)} ms (TB: ${(tSearchJsDuration / queryRuns).toFixed(2)} ms/query)`);
  console.log(`     - WASM Search:     ${tSearchWasmDuration.toFixed(2)} ms (TB: ${(tSearchWasmDuration / queryRuns).toFixed(2)} ms/query)`);
  console.log(`     - Speedup:         ${(tSearchJsDuration / tSearchWasmDuration).toFixed(2)}x`);
  console.log(`     - [200k tin nhắn] Init: ${t200Init.toFixed(2)} ms | Broad "h" (${broadRes.total} hits -> cap ${broadRes.indices.length}): ${t200Broad.toFixed(2)} ms | "cà phê" (${selRes.total} hits -> cap ${selRes.indices.length}): ${t200Sel.toFixed(2)} ms\n`);

  // -------------------------------------------------------------------------
  // 5. Benchmark parseMetaZip & IndexedDB import (20,000 messages)
  // -------------------------------------------------------------------------
  const zip = new JSZip();
  const chunkMsgs = bigDataset.slice(0, 20000);
  zip.file('messages/inbox/bench_chat/message_1.json', JSON.stringify({
    title: 'Benchmark Chat',
    participants,
    messages: chunkMsgs,
  }));
  const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });

  const tZip0 = performance.now();
  const parsed = await parseMetaZip(zipBuffer);
  const tZip = performance.now() - tZip0;
  assert.equal(parsed.conversations[0].messages.length, 20000);

  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase('IgChatAnalyzerDB');
    req.onsuccess = resolve;
    req.onerror = () => reject(req.error);
  });

  const tDb0 = performance.now();
  const dbRes = await importConversations(parsed);
  const tDb = performance.now() - tDb0;
  assert.equal(dbRes.messagesImported, 20000);

  const tDbDup0 = performance.now();
  const dbDupRes = await importConversations(parsed);
  const tDbDup = performance.now() - tDbDup0;
  assert.equal(dbDupRes.duplicates, 20000);

  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase('IgChatAnalyzerDB');
    req.onsuccess = resolve;
    req.onerror = () => reject(req.error);
  });

  console.log('  5. ZIP Parse + IndexedDB Import (20,000 tin nhắn):');
  console.log(`     - parseMetaZip:          ${tZip.toFixed(2)} ms`);
  console.log(`     - DB Import (new):       ${tDb.toFixed(2)} ms`);
  console.log(`     - DB Import (re-import): ${tDbDup.toFixed(2)} ms\n`);
});
