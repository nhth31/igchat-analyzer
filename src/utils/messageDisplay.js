const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', '\'', '"', '…']);
const BRACKET_PAIRS = {
  ')': '(',
  ']': '[',
  '}': '{',
};
const MAX_CONTENT_LINK_PREVIEWS = 3;

const ATTACHMENT_PLACEHOLDER_PATTERNS = [
  /^(?:bạn|.+?)\s+đã gửi một (?:file đính kèm|tệp đính kèm|hình ảnh|ảnh|video|file|tệp|đoạn ghi âm|nhãn dán|sticker)\.?$/i,
  /^(?:you\s+sent|sent|.+?\s+sent)\s+(?:an attachment|a photo|a video|a file|an audio file|a sticker)\.?$/i,
];

export function parseSafeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed;
  } catch {
    return null;
  }
}

function countChar(str, ch) {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === ch) count += 1;
  }
  return count;
}

function splitUrlAndTrailing(rawMatch) {
  let end = rawMatch.length;
  while (end > 0) {
    const last = rawMatch[end - 1];
    if (TRAILING_PUNCTUATION.has(last) || last === '>') {
      end -= 1;
      continue;
    }
    const opener = BRACKET_PAIRS[last];
    if (opener) {
      const slice = rawMatch.slice(0, end);
      if (countChar(slice, last) > countChar(slice, opener)) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return {
    candidate: rawMatch.slice(0, end),
    trailing: rawMatch.slice(end),
  };
}

export function tokenizeMessageContent(content) {
  if (typeof content !== 'string' || !content) return [];
  const tokens = [];
  let lastIndex = 0;
  URL_PATTERN.lastIndex = 0;

  let match;
  while ((match = URL_PATTERN.exec(content)) !== null) {
    const matchStart = match.index;
    if (matchStart > lastIndex) {
      tokens.push({ type: 'text', value: content.slice(lastIndex, matchStart) });
    }
    const { candidate, trailing } = splitUrlAndTrailing(match[0]);
    const parsed = parseSafeHttpUrl(candidate);
    if (parsed) {
      tokens.push({ type: 'link', value: candidate, href: parsed.href });
    } else if (candidate) {
      tokens.push({ type: 'text', value: candidate });
    }
    if (trailing) {
      tokens.push({ type: 'text', value: trailing });
    }
    lastIndex = matchStart + match[0].length;
  }

  if (lastIndex < content.length) {
    tokens.push({ type: 'text', value: content.slice(lastIndex) });
  }
  return tokens;
}

export function classifyShareUrl(rawUrl) {
  const url = parseSafeHttpUrl(rawUrl);
  if (!url) {
    return {
      kind: 'share-unavailable',
      label: 'Nội dung được chia sẻ',
      domain: '',
      displayUrl: '',
      isDirectImage: false,
    };
  }

  const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  const pathname = url.pathname || '/';
  const compactPath = pathname === '/' ? '' : pathname;
  const displayUrl = `${hostname}${compactPath}${url.search ? '…' : ''}`;

  if (hostname === 'instagram.com' || hostname.endsWith('.instagram.com') || hostname === 'instagr.am') {
    const reelMatch = pathname.match(/^\/reels?\/([^/?#]+)/i);
    if (reelMatch) {
      return { kind: 'ig-reel', label: 'Instagram Reel', domain: 'instagram.com', displayUrl, shortcode: reelMatch[1], isDirectImage: false };
    }
    const postMatch = pathname.match(/^\/p\/([^/?#]+)/i);
    if (postMatch) {
      return { kind: 'ig-post', label: 'Instagram Post', domain: 'instagram.com', displayUrl, shortcode: postMatch[1], isDirectImage: false };
    }
    const storyMatch = pathname.match(/^\/stories\/([^/?#]+)/i);
    if (storyMatch) {
      return { kind: 'ig-story', label: 'Instagram Story', domain: 'instagram.com', displayUrl, storyAuthor: storyMatch[1], isDirectImage: false };
    }
    const tvMatch = pathname.match(/^\/tv\/([^/?#]+)/i);
    if (tvMatch) {
      return { kind: 'ig-video', label: 'Instagram Video', domain: 'instagram.com', displayUrl, shortcode: tvMatch[1], isDirectImage: false };
    }
    return { kind: 'instagram', label: 'Instagram', domain: 'instagram.com', displayUrl, isDirectImage: false };
  }

  if (hostname === 'threads.com' || hostname === 'threads.net' || hostname.endsWith('.threads.com') || hostname.endsWith('.threads.net')) {
    return { kind: 'threads', label: 'Threads', domain: hostname, displayUrl, isDirectImage: false };
  }

  if (hostname === 'giphy.com' || hostname.endsWith('.giphy.com') || hostname === 'tenor.com' || hostname.endsWith('.tenor.com')) {
    const isDirectImage = /\.(gif|webp|png|jpe?g)$/i.test(pathname);
    return { kind: 'gif', label: 'GIF', domain: hostname, displayUrl, isDirectImage };
  }

  if (hostname === 'tiktok.com' || hostname.endsWith('.tiktok.com')) {
    return { kind: 'tiktok', label: 'TikTok', domain: hostname, displayUrl, isDirectImage: false };
  }

  if (hostname === 'youtube.com' || hostname.endsWith('.youtube.com') || hostname === 'youtu.be') {
    const isShorts = pathname.startsWith('/shorts/');
    return { kind: 'youtube', label: isShorts ? 'YouTube Shorts' : 'YouTube', domain: hostname, displayUrl, isDirectImage: false };
  }

  if (hostname === 'facebook.com' || hostname.endsWith('.facebook.com') || hostname === 'fb.watch') {
    return { kind: 'facebook', label: 'Facebook', domain: hostname, displayUrl, isDirectImage: false };
  }

  if (/\.(gif|webp|png|jpe?g)$/i.test(pathname)) {
    return { kind: 'image-link', label: 'Hình ảnh / GIF', domain: hostname, displayUrl, isDirectImage: true };
  }

  return { kind: 'link', label: hostname, domain: hostname, displayUrl, isDirectImage: false };
}

export function extractShareMetadata(message) {
  const share = message?.share;
  if (!share || typeof share !== 'object' || Array.isArray(share)) return null;

  const parsedLink = parseSafeHttpUrl(share.link);
  const link = parsedLink ? parsedLink.href : '';
  const classified = classifyShareUrl(link);
  const rawOwner = typeof share.original_content_owner === 'string'
    ? share.original_content_owner.trim().replace(/^@+/, '')
    : '';
  const owner = rawOwner || (classified.storyAuthor && classified.storyAuthor !== 'highlights' ? classified.storyAuthor : '');
  const text = typeof share.share_text === 'string' ? share.share_text.trim() : '';

  if (!link && !owner && !text) return null;
  return { link, owner, text, classified };
}

export function extractContentUrls(content, excludeHref = '') {
  if (typeof content !== 'string' || !content) return [];
  const excluded = parseSafeHttpUrl(excludeHref)?.href || '';
  const seen = new Set(excluded ? [excluded] : []);
  const items = [];

  for (const token of tokenizeMessageContent(content)) {
    if (token.type !== 'link' || seen.has(token.href)) continue;
    seen.add(token.href);
    items.push({
      href: token.href,
      classified: classifyShareUrl(token.href),
    });
    if (items.length >= MAX_CONTENT_LINK_PREVIEWS) break;
  }

  return items;
}

export function isAttachmentPlaceholderContent(text) {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  return ATTACHMENT_PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function normalizeReactionTimestampMs(rawTimestamp) {
  const ts = Number(rawTimestamp);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  return ts < 1e12 ? ts * 1000 : ts;
}

export function normalizeReactions(message) {
  const list = Array.isArray(message?.reactions) ? message.reactions : [];
  if (!list.length) return [];

  const normalized = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const actor = typeof item.actor === 'string' && item.actor.trim() ? item.actor.trim() : 'Ai đó';
    const timestampMs = normalizeReactionTimestampMs(item.timestamp);
    const stickerUri = typeof item.sticker_reaction?.uri === 'string' ? item.sticker_reaction.uri.trim() : '';
    const emoji = typeof item.reaction === 'string' ? item.reaction.trim() : '';

    if (stickerUri) {
      normalized.push({
        type: 'sticker',
        key: `sticker:${stickerUri}`,
        uri: stickerUri,
        emoji,
        actor,
        timestampMs,
      });
    } else if (emoji) {
      normalized.push({
        type: 'emoji',
        key: `emoji:${emoji}`,
        uri: '',
        emoji,
        actor,
        timestampMs,
      });
    }
  }
  return normalized;
}

export function groupReactions(normalizedReactions = []) {
  if (!Array.isArray(normalizedReactions) || !normalizedReactions.length) return [];
  const groups = new Map();
  for (const item of normalizedReactions) {
    if (!item?.key) continue;
    let group = groups.get(item.key);
    if (!group) {
      group = {
        key: item.key,
        type: item.type,
        uri: item.uri,
        emoji: item.emoji,
        entries: [],
      };
      groups.set(item.key, group);
    }
    group.entries.push({ actor: item.actor, timestampMs: item.timestampMs });
  }
  return [...groups.values()];
}

export function buildSearchResultSnippet(message) {
  const content = typeof message?.content === 'string' ? message.content.replace(/\s+/g, ' ').trim() : '';
  const shareInfo = extractShareMetadata(message);

  if (content && !(shareInfo && isAttachmentPlaceholderContent(content))) {
    return content;
  }

  if (shareInfo) {
    const parts = [shareInfo.classified.label];
    if (shareInfo.owner) parts.push(`@${shareInfo.owner}`);
    const head = parts.join(' · ');
    if (shareInfo.text) return `${head}: ${shareInfo.text.replace(/\s+/g, ' ')}`;
    if (shareInfo.link) return `${head} — ${shareInfo.classified.displayUrl || shareInfo.link}`;
    return head;
  }

  const hasAttachments = Boolean(
    (Array.isArray(message?.photos) && message.photos.length) ||
    (Array.isArray(message?.videos) && message.videos.length) ||
    (Array.isArray(message?.audio_files) && message.audio_files.length) ||
    (Array.isArray(message?.files) && message.files.length)
  );
  if (hasAttachments) return 'Tin nhắn có tệp đính kèm';

  if (normalizeReactions(message).length > 0) return 'Tin nhắn có cảm xúc';

  return content || 'Nội dung không có trong bản xuất.';
}
