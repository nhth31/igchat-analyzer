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

    const largeMarkup = renderToStaticMarkup(createElement(Probe, { messages: largeMessages, participants: ['A', 'B'] }));
    assert.match(largeMarkup, /data-loading="true"/);
    assert.match(largeMarkup, /data-total="0"/);
  } finally {
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
  }
});

test('analyzerClient rejects asynchronously instead of throwing when Worker or packing fails', async () => {
  const client = await import('./src/services/analyzerClient.js');
  const prevWorker = globalThis.Worker;
  const sample = [{ sender_name: 'A', content: 'hi', timestamp_ms: 1700000000000 }];
  const badMsg = [{
    sender_name: 'A',
    timestamp_ms: 1700000000000,
    get content() { throw new Error('pack boom'); },
  }];

  const expectRejected = async (fn, pattern, label) => {
    let promise;
    assert.doesNotThrow(() => { promise = fn(); }, `${label} must not throw synchronously`);
    await assert.rejects(() => promise, pattern, label);
  };

  try {
    client.resetAnalyzerWorker();
    delete globalThis.Worker;
    await expectRejected(() => client.analyzeMessagesInWorker(sample, ['A']), /unavailable/i, 'analyze without Worker');
    await expectRejected(() => client.ensureSearchSession(sample), /unavailable/i, 'search init without Worker');
    await expectRejected(() => client.querySearchSession(1, 'hi', {}), /unavailable/i, 'search query without Worker');

    let ctorCalls = 0;
    globalThis.Worker = class ThrowingWorker {
      constructor() {
        ctorCalls += 1;
        throw new Error('ctor boom');
      }
    };
    await expectRejected(() => client.analyzeMessagesInWorker(sample, ['A']), /ctor boom/, 'analyze ctor throw');
    await expectRejected(() => client.ensureSearchSession(sample), /ctor boom/, 'search init ctor throw');
    await expectRejected(() => client.querySearchSession(1, 'hi', {}), /ctor boom/, 'search query ctor throw');
    assert.equal(ctorCalls, 3);

    await expectRejected(() => client.analyzeMessagesInWorker(badMsg, ['A']), /pack boom/, 'analyze pack throw');
    await expectRejected(() => client.ensureSearchSession(badMsg), /pack boom/, 'search init pack throw');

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
    await expectRejected(() => client.ensureSearchSession(sample), /post boom/, 'search init post throw');
    const first = client.ensureSearchSession(sample);
    const second = client.ensureSearchSession(sample);
    assert.equal(first, second, 'same array should reuse cached search session promise');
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

    const { collectSearchWorkerPayload } = await import('./src/utils/wasmPack.js');
    const sessionMsgs = [
      { sender_name: 'A', content: 'Chào buổi sáng', timestamp_ms: 1700000000000 },
      { sender_name: 'B', content: 'chào bạn nhé', timestamp_ms: 1700000060000 },
      { sender_name: 'A', content: 'Chào lần hai', timestamp_ms: 1700000120000 },
    ];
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
    const { packAnalyzeMessages } = await import('./src/utils/wasmPack.js');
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
  for (let i = 0; i < special.length; i++) {
    assert.equal(typeof capturedBars[i].dataKey, 'function', `Expected function dataKey for ${special[i]}`);
    assert.equal(capturedBars[i].name, special[i]);
    assert.equal(capturedBars[i].dataKey(row), 2);
  }
  assert.ok(capturedTooltipContent);
  const tooltipMarkup = renderToStaticMarkup(createElement(capturedTooltipContent.type, {
    ...capturedTooltipContent.props,
    active: true,
    payload: [{ payload: row }],
  }));
  assert.match(tooltipMarkup, /a\.b\[0\]: 2/);
  assert.match(tooltipMarkup, /__proto__: 2/);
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
