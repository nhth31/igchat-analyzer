import JSZip from 'jszip';
import { fixEncoding } from './encoding.js';

const MESSAGE_CATEGORIES = '(?:inbox|message_requests|filtered_threads|archived_threads|e2ee_cutover)';
const MESSAGE_PATH = new RegExp(`(?:^|/)messages/(${MESSAGE_CATEGORIES})/(.+)/(message_\\d+\\.json)$`, 'i');
const ARCHIVE_ROOT_PATTERN = new RegExp(
  `^(.*)(?:^|/)((?:your_instagram_activity/)?messages/(?:${MESSAGE_CATEGORIES}|photos|stickers_used)(?:/.*)?)$`,
  'i',
);
const MEDIA_FIELDS = ['photos', 'videos', 'audio_files', 'files'];
const MEDIA_CONCURRENCY = 6;
export const DEFAULT_MEDIA_BATCH_SIZE = 8;
export const DEFAULT_MEDIA_BATCH_BYTES = 48 * 1024 * 1024;

function normalizeStringsInPlace(value) {
  if (typeof value === 'string') return fixEncoding(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      if (typeof item === 'string') {
        value[i] = fixEncoding(item);
      } else if (item && typeof item === 'object') {
        normalizeStringsInPlace(item);
      }
    }
    return value;
  }
  if (value && typeof value === 'object') {
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      const item = value[key];
      if (typeof item === 'string') {
        value[key] = fixEncoding(item);
      } else if (item && typeof item === 'object') {
        normalizeStringsInPlace(item);
      }
    }
    return value;
  }
  return value;
}

function getMimeType(path) {
  const extension = path.split('.').at(-1)?.toLowerCase();
  const types = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
    mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/x-m4v',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg', ogg: 'audio/ogg', wav: 'audio/wav',
    pdf: 'application/pdf',
  };
  return types[extension] || 'application/octet-stream';
}

function normalizePath(path) {
  return String(path || '').replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function baseName(path) {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function getRawMessagesPrefix(folderPath) {
  const match = normalizePath(folderPath).match(ARCHIVE_ROOT_PATTERN);
  return match ? match[1].replace(/\/+$/, '') : '';
}

function getArchiveRoot(folderPath) {
  return getRawMessagesPrefix(folderPath).replace(/(?:^|\/)your_instagram_activity$/i, '');
}

function resolveMediaEntry(zip, filesByBasename, conversationPaths, uri) {
  const normalizedUri = normalizePath(uri);
  if (!normalizedUri) return null;

  const folders = (Array.isArray(conversationPaths) ? conversationPaths : [conversationPaths])
    .map((p) => normalizePath(p))
    .filter(Boolean);
  const strippedUri = normalizedUri.replace(/^your_instagram_activity\//i, '');
  const isBareMessagesUri = strippedUri === normalizedUri && /^messages\//i.test(normalizedUri);

  const archiveRoots = new Set();
  const folderDirectPaths = [];
  const rawPrefixDirectPaths = [];
  const rootDirectPaths = [];

  for (const normalizedFolder of folders) {
    folderDirectPaths.push(`${normalizedFolder}/${normalizedUri}`);
    if (isBareMessagesUri || strippedUri !== normalizedUri) {
      const rawPrefix = getRawMessagesPrefix(normalizedFolder);
      if (rawPrefix) {
        rawPrefixDirectPaths.push(`${rawPrefix}/${strippedUri}`);
      } else if (isBareMessagesUri) {
        rawPrefixDirectPaths.push(strippedUri);
      }
    }
    const archiveRoot = getArchiveRoot(normalizedFolder);
    if (archiveRoot && !archiveRoots.has(archiveRoot)) {
      archiveRoots.add(archiveRoot);
      rootDirectPaths.push(`${archiveRoot}/${normalizedUri}`);
      if (strippedUri !== normalizedUri) {
        rootDirectPaths.push(`${archiveRoot}/${strippedUri}`);
      } else if (isBareMessagesUri) {
        rootDirectPaths.push(`${archiveRoot}/your_instagram_activity/${normalizedUri}`);
      }
    }
  }

  const directPaths = [...folderDirectPaths, ...rawPrefixDirectPaths, ...rootDirectPaths, normalizedUri];
  if (strippedUri !== normalizedUri) directPaths.push(strippedUri);
  else if (isBareMessagesUri) directPaths.push(`your_instagram_activity/${normalizedUri}`);

  for (const candidatePath of directPaths) {
    const direct = zip.files[candidatePath];
    if (direct && !direct.dir) return direct;
  }

  const candidates = filesByBasename.get(baseName(normalizedUri));
  if (!candidates) return null;

  const prefixes = folders.map((folder) => `${folder}/`);
  const suffix = `/${normalizedUri}`;
  const isSharedActivityMedia = /(?:^|\/)messages\/(?:photos|stickers_used)\//i.test(normalizedUri);
  const sharedSuffix = `/${strippedUri}`;

  for (let i = 0; i < candidates.length; i++) {
    const entry = candidates[i];
    const entryName = normalizePath(entry.name);
    let matchesArchiveRoot = false;
    for (const archiveRoot of archiveRoots) {
      if (
        entryName === `${archiveRoot}/${normalizedUri}` ||
        (strippedUri !== normalizedUri && entryName === `${archiveRoot}/${strippedUri}`)
      ) {
        matchesArchiveRoot = true;
        break;
      }
    }
    if (
      entryName === normalizedUri ||
      matchesArchiveRoot ||
      (strippedUri !== normalizedUri && entryName === strippedUri) ||
      (entryName.endsWith(suffix) && prefixes.some((prefix) => entryName.startsWith(prefix))) ||
      (isSharedActivityMedia && (entryName.endsWith(suffix) || entryName.endsWith(sharedSuffix)))
    ) {
      return entry;
    }
  }
  return null;
}

function addError(errors, path, category, message, conversationId) {
  errors.push({ path, category, message, ...(conversationId ? { conversationId } : {}) });
}

async function readJsonEntry(entry, errors, folderName) {
  try {
    const raw = JSON.parse(await entry.async('string'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.messages)) {
      addError(errors, entry.name, 'json', 'Tệp JSON không có danh sách messages hợp lệ.', folderName);
      return null;
    }
    return normalizeStringsInPlace(raw);
  } catch {
    addError(errors, entry.name, 'json', 'Không đọc được tệp JSON trong cuộc trò chuyện này.', folderName);
    return null;
  }
}

async function loadZip(source) {
  try {
    return await JSZip.loadAsync(source);
  } catch {
    throw new Error('Tệp đã chọn không phải là ZIP hợp lệ hoặc đã bị hỏng.');
  }
}

function indexArchive(zip) {
  const filesByConversation = new Map();
  const filesByBasename = new Map();

  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const match = entry.name.match(MESSAGE_PATH);
    if (match) {
      const threadCategory = match[1].toLowerCase();
      const folderPath = entry.name.replace(/\/message_\d+\.json$/i, '');
      const folderName = folderPath.split('/').at(-1);
      // Merge inbox and e2ee_cutover threads sharing the same folderName into one conversation
      const groupKey = threadCategory === 'inbox' || threadCategory === 'e2ee_cutover'
        ? `inbox:${folderName}`
        : `${threadCategory}:${folderPath}`;

      let group = filesByConversation.get(groupKey);
      if (!group) {
        group = {
          folderName,
          threadCategory,
          sourcePath: folderPath,
          sourcePaths: [folderPath],
          entries: [],
        };
        filesByConversation.set(groupKey, group);
      } else {
        if (!group.sourcePaths.includes(folderPath)) {
          group.sourcePaths.push(folderPath);
        }
        // Prefer inbox category and sourcePath when merging with e2ee_cutover
        if (threadCategory === 'inbox' && group.threadCategory !== 'inbox') {
          group.threadCategory = 'inbox';
          group.sourcePath = folderPath;
        }
      }
      group.entries.push(entry);
    } else {
      const name = baseName(entry.name);
      let bucket = filesByBasename.get(name);
      if (!bucket) {
        bucket = [];
        filesByBasename.set(name, bucket);
      }
      bucket.push(entry);
    }
  }

  return { filesByConversation, filesByBasename };
}

async function readConversation(group, zip, filesByBasename, errors) {
  const orderedEntries = group.entries.sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }));
  const conversation = {
    id: group.folderName,
    folderName: group.folderName,
    title: group.folderName,
    participants: [],
    messages: [],
    sourcePath: group.sourcePath,
    sourcePaths: group.sourcePaths,
    threadCategory: group.threadCategory || 'inbox',
    messageCount: 0,
    lastTimestamp: null,
    lastSyncedAt: null,
    source: 'zip',
  };
  const participantNames = new Set();
  const resolvedMedia = new Map();
  const isMerged = group.sourcePaths.length > 1;
  const rootFn = isMerged
    ? (() => {
      const strippedRoots = group.sourcePaths.map(getArchiveRoot);
      const rawRoots = group.sourcePaths.map(getRawMessagesPrefix);
      const hasMixedRawSameRoot = strippedRoots.some((root, i) =>
        rawRoots.some((otherRaw, j) => strippedRoots[j] === root && otherRaw !== rawRoots[i]),
      );
      return hasMixedRawSameRoot ? getRawMessagesPrefix : getArchiveRoot;
    })()
    : getArchiveRoot;
  const commonArchiveRoot = isMerged
    ? (() => {
      const roots = group.sourcePaths.map(rootFn);
      return roots.every((root) => root === roots[0]) ? roots[0] : null;
    })()
    : null;
  let validChunks = 0;

  const resolveChunkMediaRef = (item, chunkFolder) => {
    const uri = item?.uri;
    if (typeof uri !== 'string' || !uri) return;
    const normalizedUri = normalizePath(uri);
    const isCanonicalMetaPath = /^(?:your_instagram_activity\/)?messages\//i.test(normalizedUri);
    const chunkRoot = isMerged && commonArchiveRoot === null ? rootFn(chunkFolder) : null;
    const rawChunkPrefix = getRawMessagesPrefix(chunkFolder);
    let zipEntry = resolveMediaEntry(zip, filesByBasename, [chunkFolder], uri);
    if (zipEntry && chunkRoot !== null && rootFn(zipEntry.name) !== chunkRoot) {
      zipEntry = null;
    }
    if (!zipEntry) {
      if (chunkRoot !== null && rawChunkPrefix && isCanonicalMetaPath) {
        const suffixUri = /(?:^|\/)your_instagram_activity$/i.test(rawChunkPrefix)
          ? normalizedUri.replace(/^your_instagram_activity\//i, '')
          : normalizedUri;
        item.uri = `${rawChunkPrefix}/${suffixUri}`;
      }
      return;
    }

    let storagePath = uri;
    if (isMerged && (!isCanonicalMetaPath || commonArchiveRoot === null)) {
      const entryPath = normalizePath(zipEntry.name);
      storagePath = commonArchiveRoot && entryPath.startsWith(`${commonArchiveRoot}/`)
        ? entryPath.slice(commonArchiveRoot.length + 1)
        : entryPath;
      item.uri = storagePath;
    }
    resolvedMedia.set(storagePath, zipEntry);
  };

  for (const entry of orderedEntries) {
    const chunk = await readJsonEntry(entry, errors, group.folderName);
    if (!chunk) continue;
    validChunks += 1;
    const chunkFolder = entry.name.replace(/\/message_\d+\.json$/i, '');
    if (typeof chunk.title === 'string' && chunk.title.trim() && conversation.title === group.folderName) {
      conversation.title = chunk.title.trim();
    }
    for (const participant of Array.isArray(chunk.participants) ? chunk.participants : []) {
      const name = typeof participant === 'string' ? participant : participant?.name;
      if (typeof name !== 'string' || !name.trim() || participantNames.has(name.trim())) continue;
      participantNames.add(name.trim());
      conversation.participants.push({ name: name.trim() });
    }
    if (chunk.thread_path) conversation.thread_path = chunk.thread_path;
    if (chunk.thread_type) conversation.thread_type = chunk.thread_type;

    for (const [index, rawMessage] of chunk.messages.entries()) {
      if (!rawMessage || typeof rawMessage !== 'object' || Array.isArray(rawMessage)) {
        addError(errors, `${entry.name}#messages[${index}]`, 'message', 'Bản ghi tin nhắn không hợp lệ.', conversation.id);
        continue;
      }
      const timestamp = Number(rawMessage.timestamp_ms);
      if (rawMessage.timestamp_ms == null || !Number.isFinite(timestamp)) {
        addError(errors, `${entry.name}#messages[${index}]`, 'message', 'Bỏ qua tin nhắn không có thời gian hợp lệ.', conversation.id);
        continue;
      }
      for (const field of MEDIA_FIELDS) {
        const list = rawMessage[field];
        if (!Array.isArray(list)) continue;
        for (const item of list) resolveChunkMediaRef(item, chunkFolder);
      }
      if (Array.isArray(rawMessage.reactions)) {
        for (const reaction of rawMessage.reactions) resolveChunkMediaRef(reaction?.sticker_reaction, chunkFolder);
      }
      rawMessage.timestamp_ms = timestamp;
      rawMessage.conversationId = conversation.id;
      conversation.messages.push(rawMessage);
    }
  }

  if (!validChunks) return null;

  conversation.messages.sort((left, right) => left.timestamp_ms - right.timestamp_ms);
  conversation.messageCount = conversation.messages.length;
  conversation.lastTimestamp = conversation.messages.at(-1)?.timestamp_ms ?? null;
  return { conversation, resolvedMedia };
}

function collectMediaTasks(resolvedMedia, conversation, errors) {
  const tasks = [];
  const seen = new Set();

  function enqueueUri(uri) {
    if (typeof uri !== 'string' || !uri) return;
    const key = `${conversation.id}:${uri}`;
    if (seen.has(key)) return;
    seen.add(key);

    const entry = resolvedMedia.get(uri);
    if (!entry) {
      addError(errors, uri, 'media', 'Tệp đính kèm không có trong ZIP.', conversation.id);
      return;
    }

    tasks.push({ uri, entry, mimeType: getMimeType(entry.name) });
  }

  for (const message of conversation.messages) {
    for (const field of MEDIA_FIELDS) {
      const list = message[field];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        enqueueUri(item?.uri);
      }
    }

    if (Array.isArray(message.reactions)) {
      for (const reaction of message.reactions) {
        enqueueUri(reaction?.sticker_reaction?.uri);
      }
    }
  }

  return tasks;
}

async function readMediaBatch(tasks, conversationId, errors) {
  const media = new Array(tasks.length);
  let nextIndex = 0;
  const workerCount = Math.min(MEDIA_CONCURRENCY, tasks.length);

  async function worker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= tasks.length) break;
      const { uri, entry, mimeType } = tasks[idx];
      try {
        const rawBlob = await entry.async('blob');
        const blob = rawBlob instanceof Blob && rawBlob.type === mimeType
          ? rawBlob
          : new Blob([rawBlob], { type: mimeType });
        media[idx] = { conversationId, path: uri, blob, mimeType };
      } catch {
        addError(errors, uri, 'media', 'Không giải nén được tệp đính kèm trong ZIP.', conversationId);
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return media.filter(Boolean);
}

async function* collectMediaBatches(resolvedMedia, conversation, errors, limits) {
  const tasks = collectMediaTasks(resolvedMedia, conversation, errors);
  const batchSize = limits.batchSize;
  const batchBytes = limits.batchBytes;
  let index = 0;

  while (index < tasks.length) {
    const chunk = [];
    let bytes = 0;

    while (index < tasks.length && chunk.length < batchSize) {
      const task = tasks[index];
      const estimate = Number(task.entry?._data?.uncompressedSize) || 0;
      if (chunk.length > 0 && batchBytes > 0 && bytes + estimate > batchBytes) break;
      chunk.push(task);
      bytes += estimate;
      index += 1;
    }

    yield readMediaBatch(chunk, conversation.id, errors);
  }
}

/**
 * Streams one conversation at a time so only a bounded media batch is ever
 * decompressed in memory. `mediaBatchSize` caps the number of files per batch
 * and `mediaBatchBytes` caps the estimated uncompressed size of a batch.
 * Events:
 *   { type: 'conversation', conversation }              messages parsed, ready to persist
 *   { type: 'media', conversationId, media }            one batch of decompressed blobs
 *   { type: 'conversation-done', conversation }         all media for this conversation emitted
 *
 * Errors are appended to `options.errors` (pass the summary array to avoid a copy).
 */
export async function* parseMetaZipStream(source, options = {}) {
  const { mediaBatchSize = DEFAULT_MEDIA_BATCH_SIZE, mediaBatchBytes = DEFAULT_MEDIA_BATCH_BYTES } = options;
  const errors = Array.isArray(options.errors) ? options.errors : [];
  const batchSize = Math.max(1, Math.floor(Number(mediaBatchSize) || DEFAULT_MEDIA_BATCH_SIZE));
  const batchBytes = Math.max(0, Number(mediaBatchBytes) || 0);
  const zip = await loadZip(source);
  const { filesByConversation, filesByBasename } = indexArchive(zip);

  if (!filesByConversation.size) {
    addError(errors, '', 'archive', 'Không tìm thấy tệp hội thoại (messages/*/message_*.json) trong tệp ZIP.');
    return;
  }

  const grouped = [...filesByConversation.values()].sort((left, right) =>
    left.sourcePath.localeCompare(right.sourcePath),
  );

  for (const group of grouped) {
    const parsed = await readConversation(group, zip, filesByBasename, errors);
    if (!parsed) continue;
    const { conversation, resolvedMedia } = parsed;

    yield { type: 'conversation', conversation, totalConversations: grouped.length };

    for await (const media of collectMediaBatches(resolvedMedia, conversation, errors, { batchSize, batchBytes })) {
      if (media.length) yield { type: 'media', conversationId: conversation.id, media };
    }

    yield { type: 'conversation-done', conversation };
  }
}

/**
 * Batch API kept for callers that want the whole archive in memory (tests,
 * small archives). Prefer `parseMetaZipStream` for user-facing imports.
 */
export async function parseMetaZip(source) {
  const errors = [];
  const conversations = [];
  const media = [];

  for await (const event of parseMetaZipStream(source, { errors })) {
    if (event.type === 'conversation') conversations.push(event.conversation);
    else if (event.type === 'media') media.push(...event.media);
  }

  return { conversations, media, errors };
}
