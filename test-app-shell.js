import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import { access, readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { useAnalyzerWorker, WORKER_THRESHOLD } from './src/hooks/useAnalyzerWorker.js';

test('first launch explains local processing and offers a Meta ZIP input', async () => {
  const source = await readFile(new URL('./src/App.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const mockedUpload = ({ inputRef }) => createElement('input', {
    ref: inputRef,
    className: 'sr-only',
    type: 'file',
    accept: '.zip,application/zip',
  });
  const mockedIcons = { ShieldCheck: () => createElement('svg', { 'aria-hidden': true }) };
  const mocks = {
    './components/Navbar.jsx': () => createElement('header'),
    './components/Sidebar.jsx': () => null,
    './components/UploadZone.jsx': mockedUpload,
    './components/MobileBottomNav.jsx': () => null,
    './components/MessageViewerModal.jsx': () => null,
    './components/SettingsModal.jsx': () => null,
    './components/ErrorBoundary.jsx': ({ children }) => children,
    './components/cards/OverviewStats.jsx': () => null,
    './components/cards/TimelineCard.jsx': () => null,
    './components/cards/HabitTimeCard.jsx': () => null,
    './components/cards/TopWordsCard.jsx': () => null,
    './components/cards/MemoriesCalendarView.jsx': () => null,
    './services/db.js': {
      __esModule: true,
      getConversations: async () => [],
      getMessages: async () => [],
      deleteConversation: async () => ({ messages: 0, media: 0 }),
      clearAllData: async () => {},
      getStorageInfo: async () => null,
      requestPersistentStorage: async () => false,
      importConversations: async () => ({}),
    },
    './services/analyzerClient.js': { __esModule: true, releaseSearchSession: () => {} },
    './utils/importFlow.js': { __esModule: true, importMetaZip: async () => ({}) },
    './utils/sampleDataset.js': { __esModule: true, createSampleDataset: () => ({ conversations: [], media: [], errors: [] }) },
    './utils/settings.js': {
      __esModule: true,
      applyLanguage: (lang) => (lang === 'en' ? 'en' : 'vi'),
      applyMediaSizeSettings: () => {},
      applyTheme: (theme) => theme || 'dark',
      loadAppSettings: () => ({
        language: 'vi',
        allowExternalMediaPreview: false,
        mediaSizes: { gif: 280, sticker: 24, image: 320, video: 360 },
      }),
      readCurrentTheme: () => 'dark',
      saveAppSettings: (next) => next,
    },
    './utils/i18n.js': await import('./src/utils/i18n.js'),
    './hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    './hooks/useAnalyzerWorker.js': { __esModule: true, useAnalyzerWorker: () => ({ stats: { totalMessages: 0, messageRatio: {} }, vocabulary: { topWords: [], topEmojis: [] }, isLoading: false }) },
    'lucide-react': { __esModule: true, ...mockedIcons },
  };
  const localRequire = (id) => mocks[id] || nodeRequire(id);
  new Function('require', 'module', 'exports', code)(localRequire, loaded, loaded.exports);
  const App = loaded.exports.default;
  const markup = renderToStaticMarkup(createElement(App));

  assert.match(markup, /<h1[^>]*>Những cuộc trò chuyện, nhìn theo thời gian\.<\/h1>/);
  assert.match(markup, /<input[^>]*type="file"/);
  assert.match(markup, /<input[^>]*accept="\.zip,application\/zip"/);
  assert.match(markup, /Tin nhắn không được tải lên máy chủ\./);
});

test('useAnalyzerWorker uses sync path for <= 3000 messages and async loading state for > 3000 messages', () => {
  assert.equal(WORKER_THRESHOLD, 3000);

  function Probe({ messages, participants }) {
    const res = useAnalyzerWorker(messages, participants);
    return createElement('div', {
      'data-loading': String(res.isLoading),
      'data-total': String(res.stats?.totalMessages ?? 0),
    });
  }

  const smallMessages = Array.from({ length: 10 }, (_, i) => ({
    sender_name: i % 2 === 0 ? 'A' : 'B',
    content: 'xin chào',
    timestamp_ms: 1700000000000 + i * 1000,
  }));

  const exactThresholdMessages = Array.from({ length: WORKER_THRESHOLD }, (_, i) => ({
    sender_name: i % 2 === 0 ? 'A' : 'B',
    content: 'xin chào',
    timestamp_ms: 1700000000000 + i * 1000,
  }));

  const largeMessages = Array.from({ length: WORKER_THRESHOLD + 1 }, (_, i) => ({
    sender_name: i % 2 === 0 ? 'A' : 'B',
    content: 'xin chào',
    timestamp_ms: 1700000000000 + i * 1000,
  }));

  const prevWorker = globalThis.Worker;
  try {
    globalThis.Worker = class MockWorker {};
    const smallMarkup = renderToStaticMarkup(createElement(Probe, { messages: smallMessages, participants: ['A', 'B'] }));
    assert.match(smallMarkup, /data-loading="false"/);
    assert.match(smallMarkup, /data-total="10"/);

    const exactMarkup = renderToStaticMarkup(createElement(Probe, { messages: exactThresholdMessages, participants: ['A', 'B'] }));
    assert.match(exactMarkup, /data-loading="false"/);
    assert.match(exactMarkup, /data-total="3000"/);

    const largeMarkup = renderToStaticMarkup(createElement(Probe, { messages: largeMessages, participants: ['A', 'B'] }));
    assert.match(largeMarkup, /data-loading="true"/);
    assert.match(largeMarkup, /data-total="0"/);

    delete globalThis.Worker;
    const noWorkerMarkup = renderToStaticMarkup(createElement(Probe, { messages: largeMessages, participants: ['A', 'B'] }));
    assert.match(noWorkerMarkup, /data-loading="false"/);
    assert.match(noWorkerMarkup, /data-total="3001"/);
  } finally {
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
  }
});

test('analyzerClient rejects asynchronously instead of throwing when Worker or packing fails', async () => {
  const client = await import('./src/services/analyzerClient.js');
  const prevWorker = globalThis.Worker;
  const sample = [{ sender_name: 'A', content: 'hi', timestamp_ms: 1700000000000 }];
  let packReads = 0;
  const badMsg = [{
    sender_name: 'A',
    timestamp_ms: 1700000000000,
    get content() { packReads += 1; throw new Error('pack boom'); },
  }];

  const expectRejected = async (fn, pattern, label) => {
    let promise;
    assert.doesNotThrow(() => { promise = fn(); }, `${label} must not throw synchronously`);
    await assert.rejects(() => promise, pattern, label);
  };

  try {
    client.resetAnalyzerWorker();
    delete globalThis.Worker;
    await expectRejected(() => client.analyzeMessagesInWorker(badMsg, ['A']), /unavailable/i, 'analyze without Worker');
    await expectRejected(() => client.ensureSearchSession(badMsg), /unavailable/i, 'search init without Worker');
    await expectRejected(() => client.querySearchSession(1, 'hi', {}), /unavailable/i, 'search query without Worker');
    assert.equal(packReads, 0, 'Must not pack messages when Worker is unavailable');

    let ctorCalls = 0;
    globalThis.Worker = class ThrowingWorker {
      constructor() {
        ctorCalls += 1;
        throw new Error('ctor boom');
      }
    };
    await expectRejected(() => client.analyzeMessagesInWorker(badMsg, ['A']), /ctor boom/, 'analyze ctor throw');
    await expectRejected(() => client.ensureSearchSession(badMsg), /ctor boom/, 'search init ctor throw');
    await expectRejected(() => client.querySearchSession(1, 'hi', {}), /ctor boom/, 'search query ctor throw');
    assert.equal(ctorCalls, 3);
    assert.equal(packReads, 0, 'Must not pack messages when Worker constructor throws');

    let postCalls = 0;
    globalThis.Worker = class FakeWorker {
      constructor() { this.listeners = new Map(); }
      addEventListener(type, fn) { this.listeners.set(type, fn); }
      postMessage(msg) {
        postCalls += 1;
        if (postCalls === 1) throw new Error('post boom');
        const handler = this.listeners.get('message');
        queueMicrotask(() => handler?.({ data: { id: msg.id, type: 'SUCCESS', result: { sessionId: msg.payload.sessionId, size: 1 } } }));
      }
      terminate() {}
    };
    client.resetAnalyzerWorker();
    await expectRejected(() => client.analyzeMessagesInWorker(badMsg, ['A']), /pack boom/, 'analyze pack throw');
    await expectRejected(() => client.ensureSearchSession(badMsg), /pack boom/, 'search init pack throw');
    assert.ok(packReads > 0, 'Packing runs when Worker construction succeeds');

    // Trigger synchronous postMessage failure AND immediate same-turn retry without awaiting microtasks.
    const failedSync = client.ensureSearchSession(sample);
    const first = client.ensureSearchSession(sample);
    const second = client.ensureSearchSession(sample);
    assert.notEqual(failedSync, first, 'Synchronous postMessage failure must not be cached across same-turn retry');
    assert.equal(first, second, 'same array should reuse cached search session promise');
    await assert.rejects(() => failedSync, /post boom/, 'search init post throw');
    const ready = await first;
    assert.equal(ready.size, 1);
    assert.equal(postCalls, 2);
  } finally {
    client.resetAnalyzerWorker();
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
  }
});

test('analyzer.worker processes ANALYZE_ALL and SEARCH payloads with WASM/JS parity', async () => {
  const posted = [];
  const prevSelf = globalThis.self;
  globalThis.self = {
    postMessage: (msg) => posted.push(msg),
  };
  try {
    await import('./src/workers/analyzer.worker.js');
    const msgs = [
      { sender_name: 'A', content: 'xin chào bạn', timestamp_ms: 1700000000000 },
      { sender_name: 'B', content: 'chào lại nhé 😊', timestamp_ms: 1700000060000 },
    ];
    await globalThis.self.onmessage({
      data: { id: 1, type: 'ANALYZE_ALL', payload: { messages: msgs, participants: ['A', 'B'] } },
    });
    await globalThis.self.onmessage({
      data: { id: 2, type: 'SEARCH', payload: { messages: msgs, query: '😊', options: {} } },
    });

    assert.equal(posted.length, 2);
    assert.equal(posted[0].id, 1);
    assert.equal(posted[0].type, 'SUCCESS');
    assert.equal(posted[0].result.stats.totalMessages, 2);
    assert.equal(posted[0].result.vocabulary.topEmojis[0].term, '😊');

    assert.equal(posted[1].id, 2);
    assert.equal(posted[1].type, 'SUCCESS');
    assert.equal(posted[1].result.length, 1);

    const { collectSearchWorkerPayload, packAnalyzeMessages } = await import('./src/utils/wasmPack.js');
    const sessionMsgs = [
      { sender_name: 'A', content: 'Chào buổi sáng', timestamp_ms: 1700000000000 },
      { sender_name: 'B', content: 'chào bạn nhé', timestamp_ms: 1700000060000 },
      { sender_name: 'A', content: 'Chào lần hai ΟΣ', timestamp_ms: 1700000120000 },
    ];
    const packedAll = packAnalyzeMessages(sessionMsgs);
    await globalThis.self.onmessage({
      data: {
        id: 10,
        type: 'ANALYZE_PACKED',
        payload: {
          stats: packedAll.stats,
          vocabulary: packedAll.vocabulary,
          participants: ['A', 'B'],
          analysisOptions: null,
        },
      },
    });
    const packedResp = posted.pop();
    assert.equal(packedResp?.id, 10);
    assert.equal(packedResp?.type, 'SUCCESS');
    assert.equal(packedResp.result.stats.totalMessages, 3);
    assert.ok(packedResp.result.vocabulary.topWords.some((w) => w.term === 'ος'));

    const searchPayload = collectSearchWorkerPayload(sessionMsgs);
    await globalThis.self.onmessage({
      data: {
        id: 3,
        type: 'SEARCH_INIT',
        payload: { sessionId: 42, ...searchPayload },
      },
    });
    await globalThis.self.onmessage({
      data: {
        id: 11,
        type: 'SEARCH_QUERY',
        payload: { sessionId: 42, query: 'ΟΣ', options: { matchMode: 'exactWord', caseSensitive: false }, limit: 5 },
      },
    });
    const sigmaResp = posted.pop();
    assert.equal(sigmaResp?.id, 11);
    assert.equal(sigmaResp?.type, 'SUCCESS');
    assert.equal(sigmaResp.result.total, 1);
    assert.deepEqual(Array.from(sigmaResp.result.indices), [2]);
    await globalThis.self.onmessage({
      data: {
        id: 4,
        type: 'SEARCH_QUERY',
        payload: { sessionId: 42, query: 'chào', options: { matchMode: 'contains', caseSensitive: false }, limit: 2 },
      },
    });
    await globalThis.self.onmessage({
      data: {
        id: 5,
        type: 'SEARCH_QUERY',
        payload: { sessionId: 42, query: 'Chào', options: { matchMode: 'contains', caseSensitive: true }, limit: 10 },
      },
    });
    await globalThis.self.onmessage({
      data: { id: 6, type: 'SEARCH_FREE', payload: { sessionId: 42 } },
    });

    assert.equal(posted[2].type, 'SUCCESS');
    assert.equal(posted[2].result.size, 3);
    assert.equal(posted[3].result.total, 3);
    assert.deepEqual(Array.from(posted[3].result.indices), [0, 1]);
    assert.equal(posted[4].result.total, 2);
    assert.deepEqual(Array.from(posted[4].result.indices), [0, 2]);
    assert.equal(posted[5].result.freed, true);

    // Packed analysis: the worker receives typed arrays, not message objects.
    const { packStatsMessages, packVocabularyContents } = await import('./src/utils/wasmPack.js');
    const { calculateConversationStats } = await import('./src/utils/statsCalculator.js');
    const { analyzeVocabulary } = await import('./src/utils/wordAnalysis.js');
    const packedMsgs = [
      ...msgs,
      { sender_name: 'A', content: '', timestamp_ms: 1700000120000, photos: [{ uri: 'photos/x.jpg' }] },
    ];
    await globalThis.self.onmessage({
      data: {
        id: 7,
        type: 'ANALYZE_PACKED',
        payload: {
          stats: packStatsMessages(packedMsgs),
          vocabulary: packVocabularyContents(packedMsgs),
          participants: ['A', 'B'],
        },
      },
    });
    assert.equal(posted[6].type, 'SUCCESS');
    const expectedStats = calculateConversationStats(packedMsgs, ['A', 'B']);
    const expectedVocabulary = analyzeVocabulary(packedMsgs);
    assert.equal(posted[6].result.stats.totalMessages, expectedStats.totalMessages);
    assert.deepEqual(posted[6].result.stats.messageRatio, expectedStats.messageRatio);
    assert.deepEqual(posted[6].result.stats.timelineDaily, expectedStats.timelineDaily);
    assert.deepEqual(posted[6].result.vocabulary.topWords, expectedVocabulary.topWords);
    assert.deepEqual(posted[6].result.vocabulary.topEmojis, expectedVocabulary.topEmojis);

    // Single-pass ANALYZE_PACKED reusing stats.bytes/lens for vocabulary (vocabulary: null)
    const singlePass = packAnalyzeMessages(packedMsgs);
    await globalThis.self.onmessage({
      data: {
        id: 8,
        type: 'ANALYZE_PACKED',
        payload: {
          stats: singlePass.stats,
          vocabulary: singlePass.vocabulary,
          participants: ['A', 'B'],
        },
      },
    });
    assert.equal(posted[7].type, 'SUCCESS');
    assert.deepEqual(posted[7].result.stats.messageRatio, expectedStats.messageRatio);
    assert.deepEqual(posted[7].result.vocabulary.topWords, expectedVocabulary.topWords);
    assert.deepEqual(posted[7].result.vocabulary.topEmojis, expectedVocabulary.topEmojis);
    // Single-pass ANALYZE_PACKED with custom analysisOptions (include reactions + custom stopwords)
    const reactionMsgs = [
      ...packedMsgs,
      { sender_name: 'B', content: 'Reacted ❤️ to your message', timestamp_ms: 1700000180000 },
    ];
    const customPack = packAnalyzeMessages(reactionMsgs);
    const customAnalysisOptions = {
      initiatorResetHour: 0,
      maxResponseHours: 2,
      excludeReactions: false,
      customStopwords: ['xin', 'chào'],
    };
    await globalThis.self.onmessage({
      data: {
        id: 9,
        type: 'ANALYZE_PACKED',
        payload: {
          stats: customPack.stats,
          vocabulary: customPack.vocabulary,
          participants: ['A', 'B'],
          analysisOptions: customAnalysisOptions,
        },
      },
    });
    assert.equal(posted[8].type, 'SUCCESS');
    assert.deepEqual(
      posted[8].result.stats,
      calculateConversationStats(reactionMsgs, ['A', 'B'], customAnalysisOptions),
    );
    assert.deepEqual(
      posted[8].result.vocabulary,
      analyzeVocabulary(reactionMsgs, customAnalysisOptions),
    );
  } finally {
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
  }
});

test('the app shell loads no third-party fonts or stylesheets', async () => {
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  assert.match(html, /viewport-fit=cover/);
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.doesNotMatch(html, /<link[^>]+href="https?:\/\//i);

  const cssUrl = new URL('./src/fonts.css', import.meta.url);
  const css = await readFile(cssUrl, 'utf8');
  assert.match(css, /@font-face/);
  assert.doesNotMatch(css, /url\(['"]?https?:\/\//i);

  const fontUrls = [...css.matchAll(/url\('([^']+)'\)/g)].map((match) => match[1]);
  assert.ok(fontUrls.length > 0, 'fonts.css declares bundled font files');
  for (const fontUrl of fontUrls) {
    await access(new URL(fontUrl, cssUrl));
  }
});

test('MessageViewerModal renders share cards, inline URLs, and reactions cleanly', async () => {
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Icon = () => createElement('svg', { 'aria-hidden': true });
  const mockedIcons = new Proxy({ __esModule: true }, {
    get(target, prop) {
      return prop in target ? target[prop] : Icon;
    },
  });
  const sharedMocks = {
    'services/db.js': { __esModule: true, getMedia: async () => null },
    'services/analyzerClient.js': { __esModule: true, ensureSearchSession: async () => ({ sessionId: 1 }), querySearchSession: async () => ({ sessionId: 1, total: 0, indices: [] }) },
    'wasm/loader.js': { __esModule: true, initWasm: async () => {}, isWasmReady: () => false },
    'hooks/useModalFocus.js': { __esModule: true, useModalFocus: () => {} },
    'hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    'hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => false, useIsCoarsePointer: () => false },
    'hooks/useSwipeDismiss.js': { __esModule: true, useSwipeDismiss: () => ({ handlers: {}, dragStyle: undefined, isDragging: false }) },
    'utils/mediaExtractor.js': await import('./src/utils/mediaExtractor.js'),
    'utils/statsCalculator.js': await import('./src/utils/statsCalculator.js'),
    'utils/wordAnalysis.js': await import('./src/utils/wordAnalysis.js'),
    'utils/messageDisplay.js': await import('./src/utils/messageDisplay.js'),
    'utils/transcriptSearch.js': await import('./src/utils/transcriptSearch.js'),
    'utils/wasmPack.js': await import('./src/utils/wasmPack.js'),
    'utils/settings.js': await import('./src/utils/settings.js'),
    'lucide-react': mockedIcons,
  };

  const moduleCache = new Map();
  const loadJsxModule = async (relPath) => {
    const fileUrl = new URL(relPath, import.meta.url);
    const cacheKey = fileUrl.href;
    if (moduleCache.has(cacheKey)) return moduleCache.get(cacheKey);
    const source = await readFile(fileUrl, 'utf8');
    const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
    const loaded = { exports: {} };
    const localRequire = (id) => {
      if (id in sharedMocks) return sharedMocks[id];
      if (id.startsWith('.')) {
        const resolved = new URL(id, fileUrl);
        if (moduleCache.has(resolved.href)) return moduleCache.get(resolved.href);
        const srcPrefix = new URL('./src/', import.meta.url).href;
        if (resolved.href.startsWith(srcPrefix)) {
          const mockKey = resolved.href.slice(srcPrefix.length);
          if (mockKey in sharedMocks) return sharedMocks[mockKey];
        }
      }
      return nodeRequire(id);
    };
    new Function('require', 'module', 'exports', code)(localRequire, loaded, loaded.exports);
    moduleCache.set(cacheKey, loaded.exports);
    return loaded.exports;
  };

  await loadJsxModule('./src/components/viewer/LocalMedia.jsx');
  await loadJsxModule('./src/components/viewer/MessageShareCard.jsx');
  await loadJsxModule('./src/components/viewer/MessageReactions.jsx');
  await loadJsxModule('./src/components/viewer/MessageRow.jsx');
  const MessageViewerModal = (await loadJsxModule('./src/components/MessageViewerModal.jsx')).default;

  const markup = renderToStaticMarkup(createElement(MessageViewerModal, {
    conversation: { id: 'chat_1', title: 'Test Chat', participants: [{ name: 'Hiếu' }, { name: 'Phú' }] },
    messages: [
      {
        sender_name: 'Hiếu',
        timestamp_ms: 1787499095424,
        content: 'Bạn đã gửi một file đính kèm.',
        share: {
          link: 'https://www.instagram.com/reel/DaI4urQBvFr/?id=123',
          share_text: 'Like thank goodness bestie',
          original_content_owner: 'koltonsmitty',
        },
        reactions: [
          { reaction: '❤️', actor: 'Phú' },
          { reaction: '', sticker_reaction: { uri: 'your_instagram_activity/messages/photos/123.jpg' }, actor: 'Hiếu', timestamp: 1787585281 },
        ],
      },
      {
        sender_name: 'Phú',
        timestamp_ms: 1787499099000,
        content: 'Xem link https://www.cgv.vn/default/newsoffer/',
      },
      {
        sender_name: 'Hiếu',
        timestamp_ms: 1787499105000,
        share: {
          link: 'https://media.giphy.com/media/abc/giphy.gif',
          original_content_owner: 'giphy_user',
        },
      },
    ],
    allowExternalMediaPreview: false,
    onOpenSettings: () => {},
    onClose: () => {},
  }));

  assert.match(markup, /Instagram Reel/);
  assert.match(markup, /@koltonsmitty/);
  assert.match(markup, /Like thank goodness bestie/);
  assert.match(markup, /❤️/);
  assert.match(markup, /Sticker/);
  assert.match(markup, /href="https:\/\/www\.cgv\.vn\/default\/newsoffer\/"/);
  assert.doesNotMatch(markup, /<img[^>]*giphy\.gif/);
  assert.match(markup, /Mở Cài đặt/);
  assert.match(markup, /class="viewer-search-toggle-button"/);
  assert.match(markup, /<button[^>]*class="reaction-chip is-emoji"/);
  assert.match(markup, /Chỉ trên thiết bị<\/span><button class="viewer-settings-button"[^>]*aria-label="Mở cài đặt"[^>]*>.*?<\/button><button class="viewer-close-button"[^>]*aria-label="Đóng hội thoại"/);

  const enabledMarkup = renderToStaticMarkup(createElement(MessageViewerModal, {
    conversation: { id: 'chat_1', title: 'Test Chat', participants: [{ name: 'Hiếu' }, { name: 'Phú' }] },
    messages: [
      {
        sender_name: 'Hiếu',
        timestamp_ms: 1787499105000,
        share: {
          link: 'https://media.giphy.com/media/abc/giphy.gif',
          original_content_owner: 'giphy_user',
        },
      },
      {
        sender_name: 'Phú',
        timestamp_ms: 1787499115000,
        share: {
          link: 'https://media.tenor.com/xyz/wave.gif',
          original_content_owner: 'tenor_user',
        },
      },
      {
        sender_name: 'Hiếu',
        timestamp_ms: 1787499125000,
        share: {
          link: 'https://i.imgur.com/cat.gif',
        },
      },
    ],
    allowExternalMediaPreview: true,
    externalMediaPolicy: {
      giphy: true,
      tenor: false,
      metaCdn: false,
      allowOtherDomains: false,
      customDomains: ['imgur.com'],
    },
    onOpenSettings: () => {},
    onClose: () => {},
  }));
  assert.match(enabledMarkup, /<img[^>]*src="https:\/\/media\.giphy\.com\/media\/abc\/giphy\.gif"/);
  assert.match(enabledMarkup, /<img[^>]*src="https:\/\/i\.imgur\.com\/cat\.gif"/);
  assert.doesNotMatch(enabledMarkup, /<img[^>]*media\.tenor\.com/);
  assert.match(enabledMarkup, /media\.tenor\.com<\/code> chưa được cho phép xem trước/);
  assert.match(enabledMarkup, /referrerPolicy="no-referrer"/i);
});

test('SettingsModal renders tabbed sections for appearance, analysis, privacy, and storage', async () => {
  const source = await readFile(new URL('./src/components/SettingsModal.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Icon = () => createElement('svg', { 'aria-hidden': true });
  const mockedIcons = new Proxy({ __esModule: true }, {
    get(target, prop) {
      return prop in target ? target[prop] : Icon;
    },
  });
  const mocks = {
    '../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    '../hooks/useModalFocus.js': { __esModule: true, useModalFocus: () => {} },
    '../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => false, useIsCoarsePointer: () => false },
    '../hooks/useSwipeDismiss.js': { __esModule: true, useSwipeDismiss: () => ({ handlers: {}, dragStyle: undefined, isDragging: false }) },
    '../utils/settings.js': await import('./src/utils/settings.js'),
    'lucide-react': mockedIcons,
  };
  const localRequire = (id) => mocks[id] || nodeRequire(id);
  new Function('require', 'module', 'exports', code)(localRequire, loaded, loaded.exports);
  const SettingsModal = loaded.exports.default;

  const baseProps = {
    settings: {
      allowExternalMediaPreview: true,
      externalMediaPolicy: {
        giphy: true,
        tenor: false,
        metaCdn: false,
        allowOtherDomains: false,
        customDomains: ['imgur.com'],
      },
      analysis: {
        initiatorResetHour: 5,
        maxResponseHours: 12,
        excludeReactions: false,
        customStopwords: ['anh', 'em'],
      },
      mediaSizes: { gif: 340, sticker: 48, image: 420, video: 500 },
    },
    onUpdateSettings: () => {},
    theme: 'dark',
    onThemeChange: () => {},
    storageInfo: { usage: 2048, quota: 1048576, persisted: true },
    onClearAll: () => {},
    onClose: () => {},
  };

  // Default tab (appearance): independent media sliders
  const appearanceMarkup = renderToStaticMarkup(createElement(SettingsModal, baseProps));
  assert.match(appearanceMarkup, /role="tablist"/);
  assert.match(appearanceMarkup, /id="setting-media-size-gif"[^>]*value="340"/);
  assert.match(appearanceMarkup, /id="setting-media-size-sticker"[^>]*value="48"/);
  assert.match(appearanceMarkup, /id="setting-media-size-image"[^>]*value="420"/);
  assert.match(appearanceMarkup, /id="setting-media-size-video"[^>]*value="500"/);
  assert.match(appearanceMarkup, /Sticker \(GIF\)/);
  assert.match(appearanceMarkup, /Đặt lại mặc định/);

  // Analysis tab: reset hour, max response hours, reaction filter, stopwords editor
  const analysisMarkup = renderToStaticMarkup(createElement(SettingsModal, { ...baseProps, initialTab: 'analysis' }));
  assert.match(analysisMarkup, /id="setting-analysis-reset-hour"[^>]*value="5"/);
  assert.match(analysisMarkup, /id="setting-analysis-max-response"[^>]*value="12"/);
  assert.match(analysisMarkup, /id="setting-analysis-stopwords"[^>]*>anh, em<\/textarea>/);
  assert.match(analysisMarkup, /Lọc tin nhắn phản ứng khỏi số liệu/);

  // Privacy tab: master switch, presets, custom domain chip
  const privacyMarkup = renderToStaticMarkup(createElement(SettingsModal, { ...baseProps, initialTab: 'privacy' }));
  assert.match(privacyMarkup, /Chính sách theo tên miền/);
  assert.match(privacyMarkup, /Giphy/);
  assert.match(privacyMarkup, /Tenor/);
  assert.match(privacyMarkup, /Meta CDN/);
  assert.match(privacyMarkup, /imgur\.com/);

  // Storage tab: storage usage and clear-all action
  const storageMarkup = renderToStaticMarkup(createElement(SettingsModal, { ...baseProps, initialTab: 'storage' }));
  assert.match(storageMarkup, /Dung lượng đang dùng/);
  assert.match(storageMarkup, /Xóa toàn bộ dữ liệu/);
});

test('UploadZone renders secondary sample data button below primary ZIP button', async () => {
  const source = await readFile(new URL('./src/components/UploadZone.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Icon = () => createElement('svg', { 'aria-hidden': true });
  const mockedIcons = new Proxy({ __esModule: true }, {
    get(target, prop) {
      return prop in target ? target[prop] : Icon;
    },
  });
  const uploadMocks = {
    '../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    'lucide-react': mockedIcons,
  };
  const localRequire = (id) => uploadMocks[id] || nodeRequire(id);
  new Function('require', 'module', 'exports', code)(localRequire, loaded, loaded.exports);
  const UploadZone = loaded.exports.default;

  const fullMarkup = renderToStaticMarkup(createElement(UploadZone, { onFile: () => {}, onLoadSample: () => {} }));
  const zipIndex = fullMarkup.indexOf('Chọn tệp ZIP từ Meta');
  const sampleIndex = fullMarkup.indexOf('Dùng dữ liệu mẫu');
  assert.ok(zipIndex !== -1, 'Expected primary Meta ZIP button');
  assert.ok(sampleIndex > zipIndex, 'Expected sample data button below primary ZIP button');
  assert.match(fullMarkup, /class="upload-sample-action"/);

  const compactMarkup = renderToStaticMarkup(createElement(UploadZone, { compact: true, onFile: () => {}, onLoadSample: () => {} }));
  assert.doesNotMatch(compactMarkup, /Dùng dữ liệu mẫu/);
});

test('createSampleDataset generates valid conversations, messages, and media for demo preview', async () => {
  const { createSampleDataset } = await import('./src/utils/sampleDataset.js');
  const { calculateConversationStats } = await import('./src/utils/statsCalculator.js');
  const { analyzeVocabulary } = await import('./src/utils/wordAnalysis.js');

  const dataset = createSampleDataset();
  assert.ok(Array.isArray(dataset.conversations) && dataset.conversations.length >= 2);
  assert.ok(Array.isArray(dataset.media) && dataset.media.length >= 3);
  assert.deepEqual(dataset.errors, []);

  for (const conv of dataset.conversations) {
    assert.ok(conv.id && conv.title);
    assert.ok(Array.isArray(conv.messages) && conv.messages.length > 0);
    const stats = calculateConversationStats(conv.messages, conv.participants);
    const vocab = analyzeVocabulary(conv.messages);
    assert.ok(stats.totalMessages > 0);
    assert.ok(stats.timelineDailyActive.length > 0);
    assert.ok(vocab.topWords.length > 0);
  }
});

test('MobileBottomNav renders 4 mobile navigation actions with ARIA semantics', async () => {
  const source = await readFile(new URL('./src/components/MobileBottomNav.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Icon = () => createElement('svg', { 'aria-hidden': true });
  const mockedIcons = new Proxy({ __esModule: true }, {
    get(target, prop) {
      return prop in target ? target[prop] : Icon;
    },
  });
  const navMocks = {
    '../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    'lucide-react': mockedIcons,
  };
  const localRequire = (id) => navMocks[id] || nodeRequire(id);
  new Function('require', 'module', 'exports', code)(localRequire, loaded, loaded.exports);
  const MobileBottomNav = loaded.exports.default;

  const markup = renderToStaticMarkup(createElement(MobileBottomNav, {
    currentView: 'overview',
    onChangeView: () => {},
    onOpenSidebar: () => {},
    sidebarOpen: false,
    onOpenTranscript: () => {},
    hasStats: true,
  }));

  assert.match(markup, /<nav class="mobile-bottom-nav" aria-label="Điều hướng chính trên di động">/);
  assert.match(markup, /Hội thoại/);
  assert.match(markup, /Tổng quan/);
  assert.match(markup, /Lịch kỷ niệm/);
  assert.match(markup, /Tin nhắn/);
  assert.match(markup, /aria-current="page"/);
});

test('DayMediaModal renders bottom sheet handle and 2-column-ready grid structure', async () => {
  const source = await readFile(new URL('./src/components/DayMediaModal.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Icon = () => createElement('svg', { 'aria-hidden': true });
  const mockedIcons = new Proxy({ __esModule: true }, {
    get(target, prop) {
      return prop in target ? target[prop] : Icon;
    },
  });
  const mocks = {
    '../services/db.js': { __esModule: true, getMediaMany: async () => new Map() },
    '../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    '../hooks/useModalFocus.js': { __esModule: true, useModalFocus: () => {} },
    '../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => true, useIsCoarsePointer: () => true },
    '../hooks/useSwipeDismiss.js': { __esModule: true, useSwipeDismiss: () => ({ handlers: {}, dragStyle: undefined, isDragging: false }) },
    '../utils/transcriptSearch.js': await import('./src/utils/transcriptSearch.js'),
    'lucide-react': mockedIcons,
  };
  const localRequire = (id) => mocks[id] || nodeRequire(id);
  new Function('require', 'module', 'exports', code)(localRequire, loaded, loaded.exports);
  const DayMediaModal = loaded.exports.default;

  const markup = renderToStaticMarkup(createElement(DayMediaModal, {
    day: {
      dayKey: '2026-08-01',
      dateLabel: '1 tháng 8',
      mediaList: [
        { id: 'm1', kind: 'image', path: 'photos/1.jpg', name: '1.jpg', senderName: 'Hiếu', timestamp: 1785542400000 },
      ],
    },
    conversation: { id: 'chat_1', title: 'Test' },
    onClose: () => {},
  }));

  assert.match(markup, /class="viewer-backdrop is-sheet-backdrop"/);
  assert.match(markup, /class="sheet-drag-handle"/);
  assert.match(markup, /class="day-media-grid"/);
});

test('MemoriesCalendarView uses role="group", resets month jump select, and avoids video/audio DOM media tags on grid', async () => {
  const source = await readFile(new URL('./src/components/cards/MemoriesCalendarView.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Icon = () => createElement('svg', { 'aria-hidden': true });
  const mockedIcons = new Proxy({ __esModule: true }, {
    get(target, prop) {
      return prop in target ? target[prop] : Icon;
    },
  });
  const mocks = {
    '../../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    '../../utils/i18n.js': await import('./src/utils/i18n.js'),
    '../../utils/mediaExtractor.js': await import('./src/utils/mediaExtractor.js'),
    '../../services/db.js': { __esModule: true, getMediaMany: async () => new Map() },
    '../DayMediaModal.jsx': () => null,
    'lucide-react': mockedIcons,
  };
  const localRequire = (id) => mocks[id] || nodeRequire(id);
  new Function('require', 'module', 'exports', code)(localRequire, loaded, loaded.exports);
  const MemoriesCalendarView = loaded.exports.default;

  const markup = renderToStaticMarkup(createElement(MemoriesCalendarView, {
    conversation: { id: 'chat_mem', title: 'Memories', participants: [{ name: 'A' }, { name: 'B' }] },
    messages: [
      { sender_name: 'A', timestamp_ms: new Date(2026, 4, 10, 9, 0).getTime(), videos: [{ uri: 'videos/clip.mp4' }] },
      { sender_name: 'B', timestamp_ms: new Date(2026, 6, 12, 9, 0).getTime(), audio_files: [{ uri: 'audio/note.mp3' }] },
    ],
    onSelectDate: () => {},
    onSelectMessage: () => {},
  }));

  assert.match(markup, /class="memories-month-grid" role="group"/);
  assert.doesNotMatch(markup, /role="grid"/);
  assert.doesNotMatch(markup, /<video/);
  assert.doesNotMatch(markup, /<audio/);
  assert.match(markup, /aria-label="Nhảy nhanh đến tháng"/);
});

test('TimelineCard defaults multi-year data to monthly buckets and offers granularity switching', async () => {
  const source = await readFile(new URL('./src/components/cards/TimelineCard.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Stub = ({ children }) => createElement('div', null, children);
  const mocks = {
    recharts: {
      __esModule: true,
      Area: Stub,
      AreaChart: Stub,
      Bar: Stub,
      BarChart: Stub,
      CartesianGrid: Stub,
      ResponsiveContainer: Stub,
      Tooltip: Stub,
      XAxis: Stub,
      YAxis: Stub,
    },
    '../../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    '../../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => false, useIsCoarsePointer: () => false },
    '../../utils/timelineBuckets.js': await import('./src/utils/timelineBuckets.js'),
  };
  const localRequire = (id) => mocks[id] || nodeRequire(id);
  new Function('require', 'module', 'exports', code)(localRequire, loaded, loaded.exports);
  const TimelineCard = loaded.exports.default;

  // 800 continuous days (> 730 -> auto monthly)
  const startMs = Date.UTC(2024, 0, 1);
  const longDays = Array.from({ length: 800 }, (_, i) => {
    const dt = new Date(startMs + i * 86_400_000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return {
      key: `${y}-${m}-${d}`,
      date: `${d}/${m}/${y}`,
      shortDate: `${d}/${m}`,
      daily: 2,
      cumulative: (i + 1) * 2,
      bySender: { A: 1, B: 1 },
    };
  });

  const markup = renderToStaticMarkup(createElement(TimelineCard, {
    data: longDays,
    participants: ['A', 'B'],
    onSelectDate: () => {},
  }));

  assert.match(markup, /aria-label="Gộp mốc thời gian"/);
  assert.match(markup, /aria-pressed="true">Tháng<\/button>/);
  // 800 days spans ~27 months (far fewer than 800 daily buttons!)
  const pickerButtons = markup.match(/class="timeline-day-picker"[\s\S]*?<\/div>/)?.[0]?.match(/<button /g) || [];
  assert.ok(pickerButtons.length >= 26 && pickerButtons.length <= 28, `Expected ~27 monthly buttons, got ${pickerButtons.length}`);
});

test('TimelineCard reads sender counts via bySender function dataKey for special names and mobile summary', async () => {
  const source = await readFile(new URL('./src/components/cards/TimelineCard.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const capturedBars = [];
  let capturedTooltipContent = null;
  const Stub = ({ children }) => createElement('div', null, children);
  const mocks = {
    recharts: {
      __esModule: true,
      Area: Stub,
      AreaChart: Stub,
      Bar: (props) => { capturedBars.push(props); return null; },
      BarChart: Stub,
      CartesianGrid: Stub,
      ResponsiveContainer: Stub,
      Tooltip: (props) => { capturedTooltipContent = props.content; return null; },
      XAxis: Stub,
      YAxis: Stub,
    },
    '../../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    '../../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => false, useIsCoarsePointer: () => false },
    '../../utils/timelineBuckets.js': await import('./src/utils/timelineBuckets.js'),
  };
  new Function('require', 'module', 'exports', code)((id) => mocks[id] || nodeRequire(id), loaded, loaded.exports);
  const TimelineCard = loaded.exports.default;

  const special = ['daily', 'key', 'bySender', 'a.b[0]', '__proto__'];
  const bySender = {};
  for (const name of special) {
    Object.defineProperty(bySender, name, { value: 2, enumerable: true, writable: true, configurable: true });
  }
  const row = { key: '2026-03-08', date: '08/03/2026', shortDate: '08/03', daily: 10, cumulative: 10, bySender };
  renderToStaticMarkup(createElement(TimelineCard, { data: [row], participants: special, onSelectDate: () => {} }));

  assert.equal(capturedBars.length, special.length);
  const firstRenderDataKeys = capturedBars.map((bar) => bar.dataKey);
  for (let i = 0; i < special.length; i++) {
    assert.equal(typeof capturedBars[i].dataKey, 'function', `Expected function dataKey for ${special[i]}`);
    assert.equal(capturedBars[i].name, special[i]);
    assert.equal(capturedBars[i].dataKey(row), 2);
  }
  assert.ok(capturedTooltipContent);

  // Re-rendering with the same participants array reference keeps Bar dataKey function identities stable
  // (using a memo-caching mock React so we test the actual useMemo dependency contract).
  const realReact = nodeRequire('react');
  const memos = [];
  let mIdx = 0;
  const memoMockReact = {
    ...realReact,
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useRef: (init) => ({ current: init }),
    useId: () => ':r1:',
    useEffect: () => {},
    useMemo(fn, deps) {
      const i = mIdx++;
      const prev = memos[i];
      if (prev && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, idx) => Object.is(d, prev.deps[idx]))) {
        return prev.value;
      }
      const value = fn();
      memos[i] = { deps, value };
      return value;
    },
  };
  const memoBars = [];
  const memoLoaded = { exports: {} };
  const memoMocks = {
    ...mocks,
    react: memoMockReact,
    recharts: { ...mocks.recharts, Bar: (props) => { memoBars.push(props); return null; } },
  };
  new Function('require', 'module', 'exports', code)((id) => memoMocks[id] || nodeRequire(id), memoLoaded, memoLoaded.exports);
  const MemoTimelineCard = memoLoaded.exports.default;
  mIdx = 0;
  renderToStaticMarkup(createElement(MemoTimelineCard, { data: [row], participants: special, onSelectDate: () => {} }));
  const firstMemoKeys = memoBars.map((bar) => bar.dataKey);
  memoBars.length = 0;
  mIdx = 0;
  renderToStaticMarkup(createElement(MemoTimelineCard, { data: [row], participants: special, onSelectDate: () => {} }));
  assert.equal(memoBars.length, firstMemoKeys.length);
  for (let i = 0; i < firstMemoKeys.length; i++) {
    assert.equal(memoBars[i].dataKey, firstMemoKeys[i], `Expected memoized dataKey identity for ${special[i]}`);
  }
  assert.equal(firstRenderDataKeys.length, special.length);
  const tooltipMarkup = renderToStaticMarkup(createElement(capturedTooltipContent.type, {
    ...capturedTooltipContent.props,
    active: true,
    payload: [{ payload: row }],
  }));
  assert.match(tooltipMarkup, /a\.b\[0\]: 2/);
  assert.match(tooltipMarkup, /__proto__: 2/);

  // Verify mobile summary panel also reads own counts safely via bySender
  const mobileLoaded = { exports: {} };
  const mobileMocks = {
    ...mocks,
    '../../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => true, useIsCoarsePointer: () => true },
  };
  new Function('require', 'module', 'exports', code)((id) => mobileMocks[id] || nodeRequire(id), mobileLoaded, mobileLoaded.exports);
  const MobileTimelineCard = mobileLoaded.exports.default;
  const mobileMarkup = renderToStaticMarkup(createElement(MobileTimelineCard, {
    data: [row],
    participants: special,
    onSelectDate: () => {},
  }));
  assert.match(mobileMarkup, /timeline-selected-day-people/);
  assert.match(mobileMarkup, /a\.b\[0\]: 2/);
  assert.match(mobileMarkup, /__proto__: 2/);
});

test('I18nProvider renders English UI across SettingsModal and UploadZone when language is set to en', async () => {
  const { I18nProvider } = await import('./src/hooks/useI18n.js');
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Icon = () => createElement('svg', { 'aria-hidden': true });
  const mockedIcons = new Proxy({ __esModule: true }, {
    get(target, prop) {
      return prop in target ? target[prop] : Icon;
    },
  });

  const settingsSource = await readFile(new URL('./src/components/SettingsModal.jsx', import.meta.url), 'utf8');
  const { code: settingsCode } = await transform(settingsSource, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const settingsMod = { exports: {} };
  const settingsMocks = {
    '../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    '../hooks/useModalFocus.js': { __esModule: true, useModalFocus: () => {} },
    '../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => false, useIsCoarsePointer: () => false },
    '../hooks/useSwipeDismiss.js': { __esModule: true, useSwipeDismiss: () => ({ handlers: {}, dragStyle: undefined, isDragging: false }) },
    '../utils/settings.js': await import('./src/utils/settings.js'),
    'lucide-react': mockedIcons,
  };
  new Function('require', 'module', 'exports', settingsCode)(
    (id) => settingsMocks[id] || nodeRequire(id),
    settingsMod,
    settingsMod.exports,
  );
  const SettingsModal = settingsMod.exports.default;

  const enMarkup = renderToStaticMarkup(
    createElement(
      I18nProvider,
      { language: 'en' },
      createElement(SettingsModal, {
        settings: {
          language: 'en',
          allowExternalMediaPreview: false,
          mediaSizes: { gif: 280, sticker: 24, image: 320, video: 360 },
        },
        onUpdateSettings: () => {},
        theme: 'dark',
        onThemeChange: () => {},
        onClose: () => {},
      }),
    ),
  );

  assert.match(enMarkup, />Settings<\/h2>/);
  assert.match(enMarkup, />Display<\/span>/);
  assert.match(enMarkup, />Analysis<\/span>/);
  assert.match(enMarkup, />Privacy<\/span>/);
  assert.match(enMarkup, />Storage<\/span>/);
  assert.match(enMarkup, /Display language/);
  assert.match(enMarkup, /id="setting-language-en"[^>]*aria-pressed="true"/);
});

test('SettingsModal allows Clear All when empty and disables it while busy', async () => {
  const source = await readFile(new URL('./src/components/SettingsModal.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Icon = () => createElement('svg', { 'aria-hidden': true });
  const mockedIcons = new Proxy({ __esModule: true }, {
    get(target, prop) {
      return prop in target ? target[prop] : Icon;
    },
  });
  const mocks = {
    '../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    '../hooks/useModalFocus.js': { __esModule: true, useModalFocus: () => {} },
    '../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => false, useIsCoarsePointer: () => false },
    '../hooks/useSwipeDismiss.js': { __esModule: true, useSwipeDismiss: () => ({ handlers: {}, dragStyle: undefined, isDragging: false }) },
    '../utils/settings.js': await import('./src/utils/settings.js'),
    'lucide-react': mockedIcons,
  };
  new Function('require', 'module', 'exports', code)((id) => mocks[id] || nodeRequire(id), loaded, loaded.exports);
  const SettingsModal = loaded.exports.default;

  const emptyMarkup = renderToStaticMarkup(createElement(SettingsModal, {
    settings: { language: 'vi', allowExternalMediaPreview: false, mediaSizes: { gif: 280, sticker: 48, image: 320, video: 360 } },
    initialTab: 'storage',
    busy: false,
    onUpdateSettings: () => {},
    theme: 'dark',
    onThemeChange: () => {},
    onClearAll: () => {},
    onClose: () => {},
  }));
  assert.match(emptyMarkup, /class="settings-clear-button"/);
  assert.doesNotMatch(emptyMarkup, /class="settings-clear-button"[^>]*disabled=""/);

  const busyMarkup = renderToStaticMarkup(createElement(SettingsModal, {
    settings: { language: 'vi', allowExternalMediaPreview: false, mediaSizes: { gif: 280, sticker: 48, image: 320, video: 360 } },
    initialTab: 'storage',
    busy: true,
    onUpdateSettings: () => {},
    theme: 'dark',
    onThemeChange: () => {},
    onClearAll: () => {},
    onClose: () => {},
  }));
  assert.match(busyMarkup, /<button[^>]*class="settings-clear-button"[^>]*disabled=""/);
});

test('Sidebar disables clear-all button while busy', async () => {
  const source = await readFile(new URL('./src/components/Sidebar.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const Icon = () => createElement('svg', { 'aria-hidden': true });
  const mockedIcons = new Proxy({ __esModule: true }, {
    get(target, prop) {
      return prop in target ? target[prop] : Icon;
    },
  });
  const mocks = {
    '../utils/settings.js': await import('./src/utils/settings.js'),
    '../utils/i18n.js': await import('./src/utils/i18n.js'),
    '../hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    '../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => false, useIsCoarsePointer: () => false },
    '../hooks/useSwipeDismiss.js': { __esModule: true, useSwipeDismiss: () => ({ handlers: {}, dragStyle: undefined, isDragging: false }) },
    'lucide-react': mockedIcons,
  };
  new Function('require', 'module', 'exports', code)((id) => mocks[id] || nodeRequire(id), loaded, loaded.exports);
  const Sidebar = loaded.exports.default;

  const busyMarkup = renderToStaticMarkup(createElement(Sidebar, {
    conversations: [{ id: 'c1', title: 'Chat 1', participants: [{ name: 'A' }], messageCount: 1, lastTimestamp: 1000 }],
    selectedId: 'c1',
    query: '',
    onQueryChange: () => {},
    onSelect: () => {},
    onClose: () => {},
    open: true,
    busy: true,
    onClearAll: () => {},
  }));
  assert.match(busyMarkup, /<button[^>]*class="sidebar-clear-button"[^>]*disabled=""/);
});

test('App write handlers serialize import, sample, delete, and clear operations synchronously', async () => {
  const source = await readFile(new URL('./src/App.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const realReact = nodeRequire('react');

  const refs = [];
  const states = [];
  let refIdx = 0;
  let stateIdx = 0;
  const mockReact = {
    ...realReact,
    useRef(init) {
      const i = refIdx++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useState(init) {
      const i = stateIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      const setState = (val) => {
        states[i] = typeof val === 'function' ? val(states[i]) : val;
      };
      return [states[i], setState];
    },
    useEffect() {},
    useMemo(fn) { return fn(); },
    useCallback(fn) { return fn; },
  };

  let resolveImport;
  let importCalls = 0;
  let deleteCalls = 0;
  let clearCalls = 0;
  let sampleCalls = 0;
  const mockDb = {
    __esModule: true,
    getConversations: async () => [{ id: 'c1', title: 'C1', participants: [{ name: 'A' }], messageCount: 1, lastTimestamp: 1 }],
    getMessages: async () => [],
    deleteConversation: async () => { deleteCalls += 1; return { messages: 1, media: 0 }; },
    clearAllData: async () => { clearCalls += 1; },
    getStorageInfo: async () => null,
    requestPersistentStorage: async () => false,
    importConversations: async () => { sampleCalls += 1; return { conversationsImported: 1, messagesImported: 1, failed: 0, errors: [] }; },
  };
  const mocks = {
    react: mockReact,
    './components/Navbar.jsx': () => null,
    './components/Sidebar.jsx': () => null,
    './components/UploadZone.jsx': () => null,
    './components/MobileBottomNav.jsx': () => null,
    './components/MessageViewerModal.jsx': () => null,
    './components/SettingsModal.jsx': () => null,
    './components/ErrorBoundary.jsx': ({ children }) => children,
    './components/cards/OverviewStats.jsx': () => null,
    './components/cards/TimelineCard.jsx': () => null,
    './components/cards/HabitTimeCard.jsx': () => null,
    './components/cards/TopWordsCard.jsx': () => null,
    './components/cards/MemoriesCalendarView.jsx': () => null,
    './services/db.js': mockDb,
    './services/analyzerClient.js': { __esModule: true, releaseSearchSession: () => {} },
    './utils/importFlow.js': {
      __esModule: true,
      importMetaZip: () => {
        importCalls += 1;
        return new Promise((resolve) => { resolveImport = resolve; });
      },
    },
    './utils/sampleDataset.js': { __esModule: true, createSampleDataset: () => ({ conversations: [], media: [], errors: [] }) },
    './utils/settings.js': {
      __esModule: true,
      applyLanguage: () => 'vi',
      applyMediaSizeSettings: () => {},
      applyTheme: (theme) => theme || 'dark',
      loadAppSettings: () => ({ language: 'vi', allowExternalMediaPreview: false, mediaSizes: { gif: 280, sticker: 24, image: 320, video: 360 } }),
      readCurrentTheme: () => 'dark',
      saveAppSettings: (next) => next,
    },
    './utils/i18n.js': await import('./src/utils/i18n.js'),
    './hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    './hooks/useAnalyzerWorker.js': { __esModule: true, useAnalyzerWorker: () => ({ stats: { totalMessages: 0, messageRatio: {} }, vocabulary: { topWords: [], topEmojis: [] }, isLoading: false }) },
    'lucide-react': { __esModule: true },
  };
  new Function('require', 'module', 'exports', code)((id) => mocks[id] || nodeRequire(id), loaded, loaded.exports);
  const App = loaded.exports.default;

  const tree = App();
  const props = tree.props.children.props;
  assert.equal(props.busy, false);

  const importPromise = props.handleImport({ name: 'a.zip' });
  assert.equal(await props.handleDeleteConversation('c1'), false);
  assert.equal(await props.handleClearAllData(), false);
  assert.equal(await props.handleLoadSample(), false);
  assert.equal(importCalls, 1);
  assert.equal(deleteCalls, 0);
  assert.equal(clearCalls, 0);
  assert.equal(sampleCalls, 0);

  resolveImport({ conversationsImported: 1, messagesImported: 1, failed: 0, errors: [] });
  await importPromise;

  assert.equal(await props.handleDeleteConversation('c1'), true);
  assert.equal(deleteCalls, 1);
});

test('App handleImport refreshes committed partial imports and storage info when importMetaZip rejects', async () => {
  const source = await readFile(new URL('./src/App.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const realReact = nodeRequire('react');

  const refs = [];
  const states = [];
  let refIdx = 0;
  let stateIdx = 0;
  const mockReact = {
    ...realReact,
    useRef(init) {
      const i = refIdx++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useState(init) {
      const i = stateIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      const setState = (val) => {
        states[i] = typeof val === 'function' ? val(states[i]) : val;
      };
      return [states[i], setState];
    },
    useEffect() {},
    useMemo(fn) { return fn(); },
    useCallback(fn) { return fn; },
  };

  let getConversationsCalls = 0;
  let getStorageInfoCalls = 0;
  const mocks = {
    react: mockReact,
    './components/Navbar.jsx': () => null,
    './components/Sidebar.jsx': () => null,
    './components/UploadZone.jsx': () => null,
    './components/MobileBottomNav.jsx': () => null,
    './components/MessageViewerModal.jsx': () => null,
    './components/SettingsModal.jsx': () => null,
    './components/ErrorBoundary.jsx': ({ children }) => children,
    './components/cards/OverviewStats.jsx': () => null,
    './components/cards/TimelineCard.jsx': () => null,
    './components/cards/HabitTimeCard.jsx': () => null,
    './components/cards/TopWordsCard.jsx': () => null,
    './components/cards/MemoriesCalendarView.jsx': () => null,
    './services/db.js': {
      __esModule: true,
      getConversations: async () => {
        getConversationsCalls += 1;
        return [{ id: 'partial', title: 'Partial', participants: [], messageCount: 1, lastTimestamp: 1 }];
      },
      getMessages: async () => [],
      deleteConversation: async () => ({ messages: 0, media: 0 }),
      clearAllData: async () => {},
      getStorageInfo: async () => {
        getStorageInfoCalls += 1;
        return { usage: 10, quota: 100 };
      },
      requestPersistentStorage: async () => false,
      importConversations: async () => ({}),
    },
    './services/analyzerClient.js': { __esModule: true, releaseSearchSession: () => {} },
    './utils/importFlow.js': {
      __esModule: true,
      importMetaZip: async () => { throw new Error('stream crashed'); },
    },
    './utils/sampleDataset.js': { __esModule: true, createSampleDataset: () => ({ conversations: [], media: [], errors: [] }) },
    './utils/settings.js': {
      __esModule: true,
      applyLanguage: () => 'vi',
      applyMediaSizeSettings: () => {},
      applyTheme: (theme) => theme || 'dark',
      loadAppSettings: () => ({ language: 'vi', allowExternalMediaPreview: false, mediaSizes: { gif: 280, sticker: 24, image: 320, video: 360 } }),
      readCurrentTheme: () => 'dark',
      saveAppSettings: (next) => next,
    },
    './utils/i18n.js': await import('./src/utils/i18n.js'),
    './hooks/useI18n.js': await import('./src/hooks/useI18n.js'),
    './hooks/useAnalyzerWorker.js': { __esModule: true, useAnalyzerWorker: () => ({ stats: { totalMessages: 0, messageRatio: {} }, vocabulary: { topWords: [], topEmojis: [] }, isLoading: false }) },
    'lucide-react': { __esModule: true },
  };
  new Function('require', 'module', 'exports', code)((id) => mocks[id] || nodeRequire(id), loaded, loaded.exports);
  const App = loaded.exports.default;

  const props = App().props.children.props;
  assert.equal(await props.handleImport({ name: 'bad.zip' }), false);
  assert.equal(getConversationsCalls, 1);
  assert.equal(getStorageInfoCalls, 1);
  assert.equal(states.includes('stream crashed'), true);
});

test('ConversationOverview unifies ZIP and stats participants and isolates TimelineCard errors', async () => {
  const source = await readFile(new URL('./src/App.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const realReact = nodeRequire('react');
  const i18nMod = await import('./src/utils/i18n.js');
  const i18nHookMod = await import('./src/hooks/useI18n.js');

  const seenProps = {};
  let analyzerParticipants = null;
  const capturedBoundaries = [];
  const HealthyTimeline = (p) => {
    seenProps.timeline = p.participants;
    return createElement('div', { 'data-card': 'timeline' }, p.participants.join(','));
  };
  const MockBoundary = (props) => {
    capturedBoundaries.push(props);
    return props.children;
  };
  const mocks = {
    react: {
      ...realReact,
      lazy: () => HealthyTimeline,
      Suspense: ({ children }) => children,
    },
    './components/Navbar.jsx': () => null,
    './components/Sidebar.jsx': () => null,
    './components/UploadZone.jsx': () => null,
    './components/MobileBottomNav.jsx': () => null,
    './components/MessageViewerModal.jsx': () => null,
    './components/SettingsModal.jsx': () => null,
    './components/ErrorBoundary.jsx': MockBoundary,
    './components/cards/OverviewStats.jsx': (p) => { seenProps.overview = p.participants; return createElement('div', { 'data-card': 'overview' }, p.participants.join(',')); },
    './components/cards/TimelineCard.jsx': HealthyTimeline,
    './components/cards/HabitTimeCard.jsx': (p) => { seenProps.habit = p.participants; return createElement('div', { 'data-card': 'habit' }, p.participants.join(',')); },
    './components/cards/TopWordsCard.jsx': () => createElement('div', { 'data-card': 'words' }),
    './components/cards/MemoriesCalendarView.jsx': () => null,
    './services/db.js': { __esModule: true, getConversations: async () => [], getMessages: async () => [], deleteConversation: async () => ({}), clearAllData: async () => {}, getStorageInfo: async () => null, requestPersistentStorage: async () => false, importConversations: async () => ({}) },
    './services/analyzerClient.js': { __esModule: true, releaseSearchSession: () => {} },
    './utils/importFlow.js': { __esModule: true, importMetaZip: async () => ({}) },
    './utils/sampleDataset.js': { __esModule: true, createSampleDataset: () => ({ conversations: [], media: [], errors: [] }) },
    './utils/settings.js': { __esModule: true, applyLanguage: () => 'vi', applyMediaSizeSettings: () => {}, applyTheme: (t) => t, loadAppSettings: () => ({ language: 'vi', allowExternalMediaPreview: false, mediaSizes: {} }), readCurrentTheme: () => 'dark', saveAppSettings: (n) => n },
    './utils/i18n.js': i18nMod,
    './hooks/useI18n.js': i18nHookMod,
    './hooks/useAnalyzerWorker.js': {
      __esModule: true,
      useAnalyzerWorker: (_msgs, participants) => {
        analyzerParticipants = participants;
        return {
          stats: {
            totalMessages: 2,
            messageRatio: { Lan: 50, Nam: 50 },
            participantStats: { Lan: { messageCount: 1, messageRatio: 50 }, Nam: { messageCount: 1, messageRatio: 50 } },
            hourlyDistribution: { Lan: { nightOwl: 0, earlyBird: 1, afternoon: 0, evening: 0 }, Nam: { nightOwl: 0, earlyBird: 1, afternoon: 0, evening: 0 } },
            timelineDaily: [],
          },
          vocabulary: { topWords: [], topEmojis: [] },
          isLoading: false,
        };
      },
    },
    'lucide-react': { __esModule: true },
  };

  const wrappedCode = `${code}\nmodule.exports.ConversationOverview = ConversationOverview;`;
  const loadedCo = { exports: {} };
  new Function('require', 'module', 'exports', wrappedCode)((id) => mocks[id] || nodeRequire(id), loadedCo, loadedCo.exports);
  const ConversationOverview = loadedCo.exports.ConversationOverview;
  const conv = { id: 'c1', title: 'Lan & Nam', participants: [{ name: 'Lan' }], messageCount: 2, lastTimestamp: 1700000000000 };
  const msgs = [
    { sender_name: 'Lan', content: 'hi', timestamp_ms: 1700000000000 },
    { sender_name: 'Nam', content: 'yo', timestamp_ms: 1700000060000 },
    { sender_name: 'Ghost', content: 'Reacted ❤️ to your message', timestamp_ms: 1700000120000 },
  ];

  // Healthy overview: unified list across heading, OverviewStats, TimelineCard, HabitTimeCard;
  // raw original conv.participants passed to useAnalyzerWorker.
  const html = renderToStaticMarkup(createElement(
    i18nHookMod.I18nProvider,
    { language: 'vi' },
    createElement(ConversationOverview, {
      conversation: conv,
      messages: msgs,
      analysisSettings: null,
      busy: true,
      onOpenTranscript: () => {},
    }),
  ));

  assert.equal(analyzerParticipants, conv.participants, 'useAnalyzerWorker must keep original participant list reference');
  assert.deepEqual(seenProps.overview, ['Lan', 'Nam'], 'OverviewStats must include Nam and exclude Ghost');
  assert.deepEqual(seenProps.timeline, ['Lan', 'Nam'], 'TimelineCard must include Nam and exclude Ghost');
  assert.deepEqual(seenProps.habit, ['Lan', 'Nam'], 'HabitTimeCard must include Nam and exclude Ghost');
  assert.match(html, /Lan · Nam/, 'Heading must show unified participants');
  assert.doesNotMatch(html, /Ghost/, 'Reaction-only Ghost must not appear');
  assert.match(html, /data-card="overview"/);
  assert.match(html, /data-card="timeline"/);
  assert.match(html, /data-card="habit"/);
  assert.match(html, /data-card="words"/);

  // Verify TimelineCard Suspense is isolated inside ErrorBoundary and test its fallback directly
  // (React SSR does not execute componentDidCatch).
  assert.equal(capturedBoundaries.length, 1, 'Only TimelineCard Suspense should be wrapped in ErrorBoundary in overview mode');
  const busyBoundary = capturedBoundaries[0];
  assert.equal(busyBoundary.children.props.children.type, HealthyTimeline);
  const busyFallbackEl = busyBoundary.fallback({ error: new Error('chart chunk failed'), reset: () => {} });
  const busyFallbackHtml = renderToStaticMarkup(busyFallbackEl);
  assert.match(busyFallbackHtml, /role="alert"/, 'TimelineCard failure must render inline alert');
  assert.match(busyFallbackHtml, /chart chunk failed/);
  assert.match(busyFallbackHtml, /disabled=""[^>]*>Tải lại trang<\/button>/, 'Reload button must be disabled while busy');

  // Verify reload button triggers window.location.reload() when idle and is blocked when busy.
  const prevWindow = globalThis.window;
  let reloadCalls = 0;
  try {
    globalThis.window = { location: { reload: () => { reloadCalls += 1; } } };
    const busyButton = busyFallbackEl.props.children.find((el) => el?.type === 'button');
    busyButton.props.onClick();
    assert.equal(reloadCalls, 0, 'Must not reload while busy');

    capturedBoundaries.length = 0;
    renderToStaticMarkup(createElement(
      i18nHookMod.I18nProvider,
      { language: 'vi' },
      createElement(ConversationOverview, {
        conversation: conv,
        messages: msgs,
        analysisSettings: null,
        busy: false,
        onOpenTranscript: () => {},
      }),
    ));
    const idleFallbackEl = capturedBoundaries[0].fallback({ error: new Error('chunk error'), reset: () => {} });
    const idleFallbackHtml = renderToStaticMarkup(idleFallbackEl);
    assert.doesNotMatch(idleFallbackHtml, /disabled=""/);
    const idleButton = idleFallbackEl.props.children.find((el) => el?.type === 'button');
    idleButton.props.onClick();
    assert.equal(reloadCalls, 1, 'Reload button must invoke window.location.reload when idle');
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }

  // Inline messagesError state stops spinner and shows Retry button.
  let retried = 0;
  const errHtml = renderToStaticMarkup(createElement(
    i18nHookMod.I18nProvider,
    { language: 'vi' },
    createElement(ConversationOverview, {
      conversation: conv,
      messages: [],
      isLoadingMessages: false,
      messagesError: 'disk read error',
      onRetryMessages: () => { retried += 1; },
      onOpenTranscript: () => {},
    }),
  ));
  assert.match(errHtml, /role="alert"/);
  assert.match(errHtml, /disk read error/);
  assert.match(errHtml, /Thử lại<\/button>/);
  assert.equal(retried, 0);
});

test('App tracks selected message reads by conversation/version, ignores stale responses, and waits to mount viewer', async () => {
  const source = await readFile(new URL('./src/App.jsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const realReact = nodeRequire('react');
  const i18nHookMod = await import('./src/hooks/useI18n.js');

  const states = [];
  const refs = [];
  const effects = [];
  let sIdx = 0;
  let rIdx = 0;
  let eIdx = 0;
  const mockReact = {
    ...realReact,
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
    },
    useRef(init) {
      const i = rIdx++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useMemo(fn) { return fn(); },
    useCallback(fn) { return fn; },
    useEffect(fn, deps) {
      const i = eIdx++;
      const prev = effects[i];
      const changed = !prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps?.[idx]));
      if (changed) {
        prev?.cleanup?.();
        effects[i] = { deps, cleanup: fn() };
      }
    },
  };

  const pendingReads = [];
  const pendingDeletes = [];
  const pendingClears = [];
  const convs = [
    { id: 'A', title: 'Chat A', participants: ['A'], messageCount: 2, lastTimestamp: 1 },
    { id: 'B', title: 'Chat B', participants: ['B'], messageCount: 1000, lastTimestamp: 2 },
  ];
  const mocks = {
    react: mockReact,
    './components/Navbar.jsx': () => null,
    './components/Sidebar.jsx': () => null,
    './components/UploadZone.jsx': () => null,
    './components/MobileBottomNav.jsx': () => null,
    './components/MessageViewerModal.jsx': ({ messages }) => createElement('div', { 'data-viewer-count': String(messages.length) }),
    './components/SettingsModal.jsx': () => null,
    './components/ErrorBoundary.jsx': ({ children }) => children,
    './components/cards/OverviewStats.jsx': () => null,
    './components/cards/TimelineCard.jsx': () => null,
    './components/cards/HabitTimeCard.jsx': () => null,
    './components/cards/TopWordsCard.jsx': () => null,
    './components/cards/MemoriesCalendarView.jsx': () => null,
    './services/db.js': {
      __esModule: true,
      getConversations: async () => convs,
      getMessages: (id) => new Promise((resolve, reject) => pendingReads.push({ id, resolve, reject })),
      deleteConversation: (id) => new Promise((resolve) => pendingDeletes.push({ id, resolve })),
      clearAllData: () => new Promise((resolve) => pendingClears.push({ resolve })),
      getStorageInfo: async () => null,
      requestPersistentStorage: async () => false,
      importConversations: async () => ({}),
    },
    './services/analyzerClient.js': { __esModule: true, releaseSearchSession: () => {} },
    './utils/importFlow.js': { __esModule: true, importMetaZip: async () => ({}) },
    './utils/sampleDataset.js': { __esModule: true, createSampleDataset: () => ({ conversations: [], media: [], errors: [] }) },
    './utils/settings.js': { __esModule: true, applyLanguage: () => 'vi', applyMediaSizeSettings: () => {}, applyTheme: (t) => t, loadAppSettings: () => ({ language: 'vi', allowExternalMediaPreview: false, mediaSizes: {} }), readCurrentTheme: () => 'dark', saveAppSettings: (n) => n },
    './utils/i18n.js': await import('./src/utils/i18n.js'),
    './hooks/useI18n.js': i18nHookMod,
    './hooks/useAnalyzerWorker.js': { __esModule: true, useAnalyzerWorker: () => ({ stats: { totalMessages: 0, messageRatio: {} }, vocabulary: { topWords: [], topEmojis: [] }, isLoading: false }) },
    'lucide-react': { __esModule: true },
  };
  const exportedCode = `${code}\nmodule.exports.AppShell = AppShell;`;
  new Function('require', 'module', 'exports', exportedCode)((id) => mocks[id] || nodeRequire(id), loaded, loaded.exports);
  const App = loaded.exports.default;
  const AppShell = loaded.exports.AppShell;

  const render = () => {
    sIdx = 0; rIdx = 0; eIdx = 0;
    return App().props.children.props;
  };
  const renderShell = (props) => renderToStaticMarkup(createElement(
    i18nHookMod.I18nProvider,
    { language: 'vi' },
    createElement(AppShell, props),
  ));
  const flush = () => new Promise((r) => setTimeout(r, 0));

  render();
  await flush();
  let p = render(); // selectedId = 'A', starts read A #0
  assert.equal(p.selectedConversation?.id, 'A');
  assert.equal(p.messagesPending, true);
  assert.equal(pendingReads[0].id, 'A');

  // Switch to B before A finishes, queue viewer open immediately (mobile early open)
  p.setSelectedId('B');
  p.setViewerRequest({ conversationId: 'B' });
  p = render(); // starts read B #1, A #0 canceled
  assert.equal(p.selectedConversation?.id, 'B');
  assert.equal(p.messagesPending, true);
  assert.equal(p.selectedMessages.length, 0);
  assert.doesNotMatch(renderShell(p), /data-viewer-count/, 'Viewer must not mount while messages are pending');

  // Stale A response must be ignored
  pendingReads[0].resolve([{ sender_name: 'A', content: 'stale', timestamp_ms: 1 }]);
  await flush();
  p = render();
  assert.equal(p.messagesPending, true);
  assert.equal(p.selectedMessages.length, 0);

  // B fails -> error state with retry (not permanent spinner), viewer still unmounted
  pendingReads[1].reject(new Error('read failed'));
  await flush();
  p = render();
  assert.equal(p.messagesPending, false, 'Failed read must stop spinning');
  assert.equal(p.messagesError, 'read failed');
  assert.equal(p.storageError, '', 'Per-conversation read error must stay distinct from global storageError');
  const errHtml = renderShell(p);
  assert.doesNotMatch(errHtml, /data-viewer-count/, 'Viewer must not mount on read error');
  assert.match(errHtml, /role="alert"/);
  assert.match(errHtml, /read failed/);

  // Retry B -> succeeds with 1000 messages -> viewer mounts with all 1000 messages
  p.onRetryMessages();
  p = render();
  assert.equal(p.messagesPending, true);
  assert.equal(pendingReads[2].id, 'B');
  const thousand = Array.from({ length: 1000 }, (_, i) => ({ sender_name: 'B', content: `m${i}`, timestamp_ms: 1000 + i }));
  pendingReads[2].resolve(thousand);
  await flush();
  p = render();
  assert.equal(p.messagesPending, false);
  assert.equal(p.messagesError, '');
  assert.equal(p.selectedMessages.length, 1000);
  assert.match(renderShell(p), /data-viewer-count="1000"/, 'Viewer must mount once ready');

  // Switch A -> B -> A quickly before either completes: stale A #3 must not satisfy latest A #5
  p.setSelectedId('A');
  p.setViewerRequest({ conversationId: 'A' });
  p = render(); // starts read A #3
  const readAStale = pendingReads[3];
  p.setSelectedId('B');
  p = render(); // starts read B #4, cancels A #3
  p.setSelectedId('A');
  p = render(); // starts read A #5, cancels B #4
  const readACurrent = pendingReads[5];
  readAStale.resolve([{ sender_name: 'A', content: 'stale-a', timestamp_ms: 1 }]);
  await flush();
  p = render();
  assert.equal(p.messagesPending, true, 'Stale A response after A->B->A must be ignored');
  assert.equal(p.selectedMessages.length, 0);
  readACurrent.resolve([]); // true empty conversation is ready
  await flush();
  p = render();
  assert.equal(p.messagesPending, false);
  assert.equal(p.messagesReady, true);
  assert.equal(p.selectedMessages.length, 0);
  assert.match(renderShell(p), /data-viewer-count="0"/, 'True empty ready read may mount viewer');

  // Queued viewerRequest must clear immediately before async delete/clear resolves so late reads do not flash open.
  p.setSelectedId('B');
  p.setViewerRequest({ conversationId: 'B' });
  p = render(); // starts read B #6
  const readBDelete = pendingReads[6];
  const delPromise = p.handleDeleteConversation('B');
  readBDelete.resolve([{ sender_name: 'B', content: 'late', timestamp_ms: 2 }]);
  await flush();
  p = render();
  assert.doesNotMatch(renderShell(p), /data-viewer-count/, 'Queued viewerRequest must not flash open during delete');
  pendingDeletes[0].resolve({ messages: 1, media: 0 });
  await delPromise;
  p = render();

  p.setSelectedId('A');
  p.setViewerRequest({ conversationId: 'A' });
  p = render(); // starts read A #7 (or refreshed)
  const readAClear = pendingReads[pendingReads.length - 1];
  const clearPromise = p.handleClearAllData();
  readAClear.resolve([{ sender_name: 'A', content: 'late', timestamp_ms: 3 }]);
  await flush();
  p = render();
  assert.doesNotMatch(renderShell(p), /data-viewer-count/, 'Queued viewerRequest must not flash open during clearAllData');
  pendingClears[0].resolve();
  await clearPromise;
  p = render();

  // When no conversation is selected, viewer must not mount even if a stale viewerRequest lingers
  p.setSelectedId(null);
  p.setViewerRequest({ conversationId: 'A' });
  p = render();
  assert.doesNotMatch(renderShell(p), /data-viewer-count/, 'Stale viewerRequest must not mount viewer without selectedConversation');
  p.setViewerRequest({ conversationId: undefined });
  p = render();
  assert.doesNotMatch(renderShell(p), /data-viewer-count/, 'Undefined viewerRequest.conversationId must not match unselected conversation');
});

async function loadWithHookHarness(relativePath, mocks = {}, loader = 'jsx') {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const { code } = await transform(source, { loader, format: 'cjs', jsx: 'automatic' });
  const loaded = { exports: {} };
  const nodeRequire = createRequire(new URL('./package.json', import.meta.url));
  const realReact = nodeRequire('react');

  const states = [];
  const refs = [];
  const memos = [];
  const callbacks = [];
  const effects = [];
  const cleanups = [];
  let sIdx = 0; let rIdx = 0; let mIdx = 0; let cbIdx = 0; let eIdx = 0;
  const depsEqual = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  let stateUpdateCount = 0;
  const mockReact = {
    ...realReact,
    useState: (init) => {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], (v) => { stateUpdateCount += 1; states[i] = typeof v === 'function' ? v(states[i]) : v; }];
    },
    useRef: (init) => {
      const i = rIdx++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useMemo: (fn, deps) => {
      const i = mIdx++;
      if (!memos[i] || !depsEqual(memos[i].deps, deps)) memos[i] = { value: fn(), deps };
      return memos[i].value;
    },
    useCallback: (fn, deps) => {
      const i = cbIdx++;
      if (!callbacks[i] || !depsEqual(callbacks[i].deps, deps)) callbacks[i] = { value: fn, deps };
      return callbacks[i].value;
    },
    useEffect: (fn, deps) => {
      const i = eIdx++;
      if (!effects[i] || !depsEqual(effects[i].deps, deps)) effects[i] = { fn, deps, dirty: true };
    },
  };

  new Function('require', 'module', 'exports', code)((id) => {
    if (id === 'react') return mockReact;
    return Object.prototype.hasOwnProperty.call(mocks, id) ? mocks[id] : nodeRequire(id);
  }, loaded, loaded.exports);

  const Component = loaded.exports.default;
  const render = (props = {}) => {
    sIdx = 0; rIdx = 0; mIdx = 0; cbIdx = 0; eIdx = 0;
    const tree = Component(props);
    for (let i = 0; i < effects.length; i += 1) {
      if (effects[i]?.dirty) {
        effects[i].dirty = false;
        cleanups[i]?.();
        cleanups[i] = effects[i].fn();
      }
    }
    return tree;
  };
  const unmount = () => {
    for (let i = 0; i < cleanups.length; i += 1) {
      cleanups[i]?.();
      cleanups[i] = undefined;
    }
  };
  return { render, unmount, getStateUpdateCount: () => stateUpdateCount };
}

function findElements(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props?.children) findElements(node.props.children, predicate, out);
  return out;
}

function findById(node, id) {
  return findElements(node, (el) => el.props?.id === id)[0] || null;
}

test('App skips rereading selected conversation A when import only touches B and keeps participants reference', async () => {
  const i18nHookMod = await import('./src/hooks/useI18n.js');
  const flush = () => new Promise((r) => setImmediate(r));

  let convList = [
    { id: 'A', title: 'Conv A', participants: [{ name: 'Lan' }, { name: 'Nam' }], messageCount: 2, lastTimestamp: 2 },
  ];
  const readCounts = { A: 0, B: 0 };
  const released = [];
  let deferredGetConvs = null;
  let nextImportSummary = { conversationsImported: 1, conversationsUpdated: 0, messagesImported: 1, duplicates: 0, failed: 0, errors: [], touchedConversationIds: ['B'] };

  const harness = await loadWithHookHarness('./src/App.jsx', {
    './components/Navbar.jsx': () => null,
    './components/Sidebar.jsx': () => null,
    './components/UploadZone.jsx': () => null,
    './components/MobileBottomNav.jsx': () => null,
    './components/cards/OverviewStats.jsx': () => null,
    './components/cards/HabitTimeCard.jsx': () => null,
    './components/cards/TopWordsCard.jsx': () => null,
    './components/cards/MemoriesCalendarView.jsx': () => null,
    './components/cards/TimelineCard.jsx': () => null,
    './components/MessageViewerModal.jsx': () => null,
    './components/SettingsModal.jsx': () => null,
    './components/ErrorBoundary.jsx': ({ children }) => children,
    './hooks/useAnalyzerWorker.js': {
      __esModule: true,
      useAnalyzerWorker: (messages) => ({ stats: { totalMessages: messages.length, messageRatio: {}, timelineDaily: [], hourlyDistribution: {} }, vocabulary: { topWords: [], topEmojis: [] }, isLoading: false }),
    },
    './hooks/useI18n.js': i18nHookMod,
    './utils/i18n.js': await import('./src/utils/i18n.js'),
    './utils/settings.js': { __esModule: true, applyLanguage: () => 'vi', applyMediaSizeSettings: () => {}, applyTheme: (t) => t, loadAppSettings: () => ({ language: 'vi', allowExternalMediaPreview: false, mediaSizes: {}, analysis: {} }), readCurrentTheme: () => 'dark', saveAppSettings: (n) => n },
    './services/analyzerClient.js': {
      __esModule: true,
      releaseSearchSession: (ref) => released.push(ref),
    },
    './services/db.js': {
      __esModule: true,
      getConversations: async () => (deferredGetConvs ? deferredGetConvs() : convList.map((c) => ({ ...c, participants: c.participants.map((p) => ({ ...p })) }))),
      getMessages: async (id) => {
        readCounts[id] = (readCounts[id] || 0) + 1;
        return [{ sender_name: 'Lan', content: `${id}-${readCounts[id]}`, timestamp_ms: readCounts[id] }];
      },
      deleteConversation: async () => ({ messages: 0, media: 0 }),
      clearAllData: async () => {},
      getStorageInfo: async () => null,
      requestPersistentStorage: async () => false,
      importConversations: async () => nextImportSummary,
    },
    './utils/importFlow.js': { __esModule: true, importMetaZip: async () => nextImportSummary },
    './utils/sampleDataset.js': { __esModule: true, createSampleDataset: () => ({}) },
    'lucide-react': { __esModule: true },
  });
  const render = () => harness.render().props.children.props;

  let p = render();
  await flush();
  p = render();
  await flush();
  p = render();
  assert.equal(readCounts.A, 1, 'initial read of A');
  const initialParticipantsRef = p.selectedConversation.participants;
  const initialMessagesA = p.selectedMessages;

  // Import unrelated B -> A must NOT be re-read and participants ref must stay stable
  convList = [
    ...convList,
    { id: 'B', title: 'Conv B', participants: [{ name: 'An' }], messageCount: 1, lastTimestamp: 3 },
  ];
  nextImportSummary = { conversationsImported: 1, conversationsUpdated: 0, messagesImported: 1, duplicates: 0, failed: 0, errors: [], touchedConversationIds: ['B'] };
  await p.handleImport({ name: 'b.zip' });
  await flush();
  p = render();
  assert.equal(readCounts.A, 1, 'importing B must NOT re-read selected A');
  assert.strictEqual(p.selectedConversation.participants, initialParticipantsRef, 'participants reference must stay stable when unchanged');
  assert.strictEqual(p.selectedMessages, initialMessagesA);

  // Duplicate-only reimport of A -> A must NOT be re-read
  nextImportSummary = { conversationsImported: 0, conversationsUpdated: 1, messagesImported: 0, duplicates: 2, failed: 0, errors: [], touchedConversationIds: [] };
  await p.handleImport({ name: 'a-dup.zip' });
  await flush();
  p = render();
  assert.equal(readCounts.A, 1, 'duplicate-only import must NOT re-read A');

  // Reimport that actually modifies A -> A MUST be re-read and old msgsA search session released
  nextImportSummary = { conversationsImported: 0, conversationsUpdated: 1, messagesImported: 1, duplicates: 0, failed: 0, errors: [], touchedConversationIds: ['A'] };
  await p.handleImport({ name: 'a-new.zip' });
  await flush();
  p = render();
  await flush();
  p = render();
  assert.equal(readCounts.A, 2, 'touching A MUST re-read A');
  assert.ok(released.includes(initialMessagesA), 'replacing messages A must release search session for old msgsA');

  // Unknown touchedConversationIds (e.g. worker fallback after crash) -> MUST conservatively re-read A
  nextImportSummary = { conversationsImported: 0, conversationsUpdated: 1, messagesImported: 0, duplicates: 2, failed: 0, errors: [], touchedConversationIds: null };
  await p.handleImport({ name: 'a-recovered.zip' });
  await flush();
  p = render();
  await flush();
  p = render();
  assert.equal(readCounts.A, 3, 'null touchedConversationIds must conservatively re-read A');

  // Selecting B right before reloadConversations resolves must NOT revert back to A
  let resolveConvs;
  nextImportSummary = { conversationsImported: 0, conversationsUpdated: 1, messagesImported: 1, duplicates: 0, failed: 0, errors: [], touchedConversationIds: ['A'] };
  deferredGetConvs = () => new Promise((resolve) => { resolveConvs = resolve; });
  const importPromise = p.handleImport({ name: 'a-race.zip' });
  await flush();
  p.setSelectedId('B');
  resolveConvs(convList.map((c) => ({ ...c, participants: c.participants.map((part) => ({ ...part })) })));
  await importPromise;
  await flush();
  p = render();
  await flush();
  p = render();
  assert.equal(p.selectedId, 'B', 'clicking B while import reload is in flight must not revert to A');
  assert.equal(readCounts.A, 3, 'switching to B before reload resolves must not bump A read');
  assert.equal(readCounts.B, 1, 'selected B must load once');
  harness.unmount();
});

test('SettingsModal coalesces rapid analysis slider drags into a single commit on settle', async () => {
  const settingsMod = await import('./src/utils/settings.js');
  const timers = new Map();
  let nextTimerId = 1;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => timers.delete(id);

  try {
    const harness = await loadWithHookHarness('./src/components/SettingsModal.jsx', {
      'lucide-react': new Proxy({ __esModule: true }, { get: (t, p) => (p in t ? t[p] : () => null) }),
      '../hooks/useI18n.js': { __esModule: true, useI18n: () => ({ lang: 'vi', locale: 'vi-VN', t: (k, v) => v ? `${k}:${JSON.stringify(v)}` : k }) },
      '../hooks/useModalFocus.js': { __esModule: true, useModalFocus: () => {} },
      '../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => false },
      '../hooks/useSwipeDismiss.js': { __esModule: true, useSwipeDismiss: () => ({ handlers: {}, dragStyle: {} }) },
      '../utils/settings.js': settingsMod,
    });

    let settingsState = {
      language: 'vi',
      analysis: { initiatorResetHour: 3, maxResponseHours: 8, excludeReactions: true, customStopwords: ['keepme'] },
    };
    const commits = [];
    const onUpdateSettings = (patch) => {
      commits.push(patch);
      settingsState = {
        ...settingsState,
        ...patch,
        analysis: patch?.analysis ? { ...settingsState.analysis, ...patch.analysis } : settingsState.analysis,
      };
    };
    const render = () => harness.render({ settings: settingsState, initialTab: 'analysis', onUpdateSettings });

    let tree = render();
    for (let v = 9; v <= 16; v += 1) {
      findById(tree, 'setting-analysis-max-response').props.onChange({ target: { value: String(v) } });
      tree = render();
    }
    assert.equal(findById(tree, 'setting-analysis-max-response').props.value, 16, 'visible slider draft updates immediately');
    assert.equal(commits.length, 0, '8 rapid slider drags must NOT commit immediately on every tick');

    // Timeout settle commits once and preserves sibling analysis settings
    for (const [, entry] of [...timers]) entry.fn();
    assert.equal(commits.length, 1, 'rapid slider drags must coalesce into exactly 1 commit after settle');
    assert.equal(commits[0].analysis.maxResponseHours, 16);
    assert.deepStrictEqual(settingsState.analysis.customStopwords, ['keepme']);

    // Pointer/mouse release + blur commits exactly once (no double commit)
    tree = render();
    let maxSlider = findById(tree, 'setting-analysis-max-response');
    maxSlider.props.onChange({ target: { value: '20' } });
    tree = render();
    maxSlider = findById(tree, 'setting-analysis-max-response');
    maxSlider.props.onPointerUp();
    maxSlider.props.onMouseUp();
    maxSlider.props.onBlur();
    assert.equal(commits.length, 2, 'pointerUp+mouseUp+blur must not double-commit');
    assert.equal(settingsState.analysis.maxResponseHours, 20);

    // Key release commits once
    tree = render();
    let resetSlider = findById(tree, 'setting-analysis-reset-hour');
    resetSlider.props.onChange({ target: { value: '6' } });
    tree = render();
    resetSlider = findById(tree, 'setting-analysis-reset-hour');
    resetSlider.props.onKeyUp();
    assert.equal(commits.length, 3);
    assert.equal(settingsState.analysis.initiatorResetHour, 6);

    // Toggling a sibling analysis control while a slider drag is pending merges both in one commit
    tree = render();
    findById(tree, 'setting-analysis-max-response').props.onChange({ target: { value: '22' } });
    tree = render();
    assert.equal(timers.size, 1);
    const excludeSwitch = findElements(tree, (el) => el.props?.role === 'switch' && el.props?.['aria-labelledby'] === 'setting-exclude-reactions-label')[0];
    excludeSwitch.props.onClick();
    assert.equal(timers.size, 0, 'sibling analysis control must cancel pending slider timer');
    assert.equal(commits.length, 4, 'sibling toggle with pending slider must send a single merged commit');
    assert.equal(commits[3].analysis.maxResponseHours, 22);
    assert.equal(commits[3].analysis.excludeReactions, false);

    // Reset while a change is pending cancels deferred timer and resets cleanly
    tree = render();
    maxSlider = findById(tree, 'setting-analysis-max-response');
    maxSlider.props.onChange({ target: { value: '24' } });
    tree = render();
    assert.equal(timers.size, 1);
    const resetBtn = findElements(tree, (el) => el.props?.className === 'settings-reset-button')[0];
    resetBtn.props.onClick();
    assert.equal(timers.size, 0, 'reset must cancel pending slider timer');
    assert.equal(commits.length, 5);
    assert.deepStrictEqual(settingsState.analysis, settingsMod.DEFAULT_ANALYSIS_SETTINGS);

    // Unmount flushes pending slider value
    tree = render();
    findById(tree, 'setting-analysis-max-response').props.onChange({ target: { value: '12' } });
    tree = render();
    assert.equal(commits.length, 5);
    harness.unmount();
    assert.equal(commits.length, 6, 'unmount must flush pending slider draft');
    assert.equal(settingsState.analysis.maxResponseHours, 12);
  } finally {
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

test('DayMediaModal coalesces 240-media batch snapshots, stabilizes lightbox URL, cancels stale reads, and deduplicates paths', async () => {
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;
  const prevDoc = globalThis.document;
  let nextUrlId = 1;
  const created = [];
  const revoked = [];
  URL.createObjectURL = (blob) => {
    const url = `blob:test-${nextUrlId++}`;
    created.push({ url, blob });
    return url;
  };
  URL.revokeObjectURL = (url) => revoked.push(url);
  globalThis.document = { addEventListener() {}, removeEventListener() {} };

  const flush = () => new Promise((r) => setImmediate(r));
  let pendingReads = [];
  const readSizes = [];
  const getMediaMany = (_convId, batch) => new Promise((resolve) => {
    readSizes.push(batch.length);
    pendingReads.push({ batch, resolve });
  });

  try {
    const harness = await loadWithHookHarness('./src/components/DayMediaModal.jsx', {
      'lucide-react': new Proxy({ __esModule: true }, { get: (t, p) => (p in t ? t[p] : () => null) }),
      '../services/db.js': { __esModule: true, getMediaMany },
      '../hooks/useI18n.js': { __esModule: true, useI18n: () => ({ locale: 'vi-VN', t: (k, v) => v ? `${k}:${JSON.stringify(v)}` : k }) },
      '../hooks/useModalFocus.js': { __esModule: true, useModalFocus: () => {} },
      '../hooks/useMobileViewport.js': { __esModule: true, useIsMobile: () => false },
      '../hooks/useSwipeDismiss.js': { __esModule: true, useSwipeDismiss: () => ({ handlers: {}, dragStyle: {} }) },
      '../utils/transcriptSearch.js': { __esModule: true, formatTranscriptDate: () => '01/05/2025', formatTranscriptTime: () => '10:00' },
    });

    const items240 = Array.from({ length: 240 }, (_, i) => ({
      id: `m-${i}`,
      path: `messages/inbox/c1/photos/${i}.jpg`,
      name: `${i}.jpg`,
      kind: 'image',
      senderName: 'Lan',
      timestamp: 1700000000000 + i * 1000,
    }));
    const day = { dayKey: '2025-05-01', dateLabel: '01/05', mediaList: items240 };
    const conv = { id: 'c1' };

    const getDayItemElements = (tree) => findElements(tree, (el) => typeof el.type === 'function' && el.type.name === 'DayMediaItem');
    const getLightboxImg = (tree) => findElements(tree, (el) => el.type === 'img' && el.props?.src?.startsWith('blob:test-'))[0] || null;
    const countLoadedBlobs = (tree) => getDayItemElements(tree).filter((el) => Boolean(el.props.blob)).length;

    let tree = harness.render({ day, conversation: conv, onClose() {} });
    const snapshotSizes = [];
    let lastCount = 0;
    let firstLightboxUrl = '';

    for (let b = 0; b < 20; b += 1) {
      assert.equal(pendingReads.length, 1, `batch ${b + 1} should issue one sequential read`);
      const req = pendingReads.shift();
      assert.ok(req.batch.length <= 12, 'read batch must stay <= 12');
      const map = new Map(req.batch.map((p) => [p, new Blob([p])]));
      req.resolve(map);
      await flush();
      tree = harness.render({ day, conversation: conv, onClose() {} });
      const count = countLoadedBlobs(tree);
      if (count !== lastCount) {
        snapshotSizes.push(count);
        lastCount = count;
      }
      if (b === 0) {
        assert.equal(count, 12, 'first batch publishes immediately');
        // Open lightbox on first item while remaining 19 batches are still loading
        getDayItemElements(tree)[0].props.onOpenLightbox('m-0');
        // Flush lightboxItemId -> useEffect creates blob URL -> re-render with lightboxBlobUrl
        tree = harness.render({ day, conversation: conv, onClose() {} });
        tree = harness.render({ day, conversation: conv, onClose() {} });
        firstLightboxUrl = getLightboxImg(tree)?.props.src || '';
        assert.ok(firstLightboxUrl, 'lightbox opens on early image');
      } else {
        assert.equal(getLightboxImg(tree)?.props.src, firstLightboxUrl, `lightbox URL must remain stable during batch ${b + 1}`);
        assert.equal(revoked.length, 0, 'opening early image must not be revoked as later batches arrive');
      }
    }

    assert.equal(readSizes.length, 20, '240 unique images read in 20 batches of 12');
    assert.deepStrictEqual(snapshotSizes, [12, 36, 84, 180, 240], 'coalesced snapshot schedule');
    assert.equal(snapshotSizes.reduce((a, b) => a + b, 0), 552);
    assert.equal(created.length, 1, 'only 1 lightbox URL created while same Blob stayed selected');

    // Navigate to next image -> revokes first URL, creates new URL
    const nextBtn = findElements(tree, (el) => el.props?.className === 'image-lightbox-nav is-next')[0];
    nextBtn.props.onClick();
    tree = harness.render({ day, conversation: conv, onClose() {} });
    tree = harness.render({ day, conversation: conv, onClose() {} });
    assert.deepStrictEqual(revoked, [firstLightboxUrl]);
    const secondLightboxUrl = getLightboxImg(tree)?.props.src;
    assert.ok(secondLightboxUrl && secondLightboxUrl !== firstLightboxUrl);

    // Close lightbox -> revokes second URL
    const closeLb = findElements(tree, (el) => el.props?.['aria-label'] === 'dayMedia.lightboxClose')[0];
    closeLb.props.onClick();
    tree = harness.render({ day, conversation: conv, onClose() {} });
    tree = harness.render({ day, conversation: conv, onClose() {} });
    assert.deepStrictEqual(revoked, [firstLightboxUrl, secondLightboxUrl]);

    // Switching conversation cancels unresolved batch so stale result does not publish
    pendingReads = [];
    const conv2Day = {
      dayKey: '2025-05-02',
      dateLabel: '02/05',
      mediaList: [{ id: 'x-0', path: 'dup.jpg', name: 'd1.jpg', kind: 'image', senderName: 'Lan', timestamp: 1700000000000 }],
    };
    harness.render({ day: conv2Day, conversation: { id: 'c2' }, onClose() {} });
    const staleReq = pendingReads.shift();
    harness.render({ day: conv2Day, conversation: { id: 'c3' }, onClose() {} });
    const freshReq = pendingReads.shift();
    staleReq.resolve(new Map([['dup.jpg', new Blob(['stale'])]]));
    await flush();
    tree = harness.render({ day: conv2Day, conversation: { id: 'c3' }, onClose() {} });
    assert.equal(countLoadedBlobs(tree), 0, 'cancelled conversation read must not publish stale blobs');
    freshReq.resolve(new Map([['dup.jpg', new Blob(['fresh'])]]));
    await flush();
    tree = harness.render({ day: conv2Day, conversation: { id: 'c3' }, onClose() {} });
    assert.equal(countLoadedBlobs(tree), 1);

    // Duplicate media paths across batches are read only once while all display items remain rendered
    pendingReads = [];
    const dupItems = [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `d-${i}`, path: i === 0 ? 'shared.jpg' : `u-${i}.jpg`, name: `${i}.jpg`, kind: 'image', senderName: 'Lan', timestamp: 1700000000000 + i })),
      { id: 'd-12', path: 'shared.jpg', name: 'dup.jpg', kind: 'image', senderName: 'Lan', timestamp: 1700000000020 },
    ];
    const dupDay = { dayKey: '2025-05-03', dateLabel: '03/05', mediaList: dupItems };
    tree = harness.render({ day: dupDay, conversation: { id: 'c4' }, onClose() {} });
    const allRequestedPaths = [];
    while (pendingReads.length > 0) {
      const req = pendingReads.shift();
      allRequestedPaths.push(...req.batch);
      req.resolve(new Map(req.batch.map((p) => [p, new Blob([`${p}-${allRequestedPaths.length}`])])));
      await flush();
      tree = harness.render({ day: dupDay, conversation: { id: 'c4' }, onClose() {} });
    }
    assert.equal(allRequestedPaths.filter((p) => p === 'shared.jpg').length, 1, 'duplicate media paths should be read only once');
    assert.equal(getDayItemElements(tree).length, 13, 'all duplicate display items remain rendered');
    assert.equal(countLoadedBlobs(tree), 13, 'both duplicate items receive the loaded blob');

    // Unmount revokes an open lightbox URL and ignores an in-flight batch resolving afterward
    pendingReads = [];
    const unmountDay = {
      dayKey: '2025-05-04',
      dateLabel: '04/05',
      mediaList: Array.from({ length: 24 }, (_, i) => ({
        id: `u-${i}`,
        path: `unmount-${i}.jpg`,
        name: `u-${i}.jpg`,
        kind: 'image',
        senderName: 'Lan',
        timestamp: 1700000000000 + i,
      })),
    };
    tree = harness.render({ day: unmountDay, conversation: { id: 'c5' }, onClose() {} });
    const firstBatch = pendingReads.shift();
    firstBatch.resolve(new Map(firstBatch.batch.map((p) => [p, new Blob([p])])));
    await flush();
    tree = harness.render({ day: unmountDay, conversation: { id: 'c5' }, onClose() {} });
    getDayItemElements(tree)[0].props.onOpenLightbox('u-0');
    tree = harness.render({ day: unmountDay, conversation: { id: 'c5' }, onClose() {} });
    tree = harness.render({ day: unmountDay, conversation: { id: 'c5' }, onClose() {} });
    const openBeforeUnmount = getLightboxImg(tree)?.props.src || '';
    assert.ok(openBeforeUnmount, 'lightbox open before unmount');
    assert.equal(pendingReads.length, 1, 'second batch still in flight');
    const secondBatch = pendingReads.shift();
    const revokedBefore = revoked.filter((u) => u === openBeforeUnmount).length;
    harness.unmount();
    assert.equal(revoked.filter((u) => u === openBeforeUnmount).length, revokedBefore + 1, 'unmount must revoke open lightbox URL exactly once');
    const updatesAtUnmount = harness.getStateUpdateCount();
    secondBatch.resolve(new Map(secondBatch.batch.map((p) => [p, new Blob([p])])));
    await flush();
    assert.equal(harness.getStateUpdateCount(), updatesAtUnmount, 'in-flight read resolved after unmount must not update state');
  } finally {
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
    globalThis.document = prevDoc;
  }
});
