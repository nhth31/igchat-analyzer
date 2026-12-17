import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Image as ImageIcon } from 'lucide-react';
import { getMedia } from '../../services/db.js';
import { useI18n } from '../../hooks/useI18n.js';
import { fileName, mediaKind } from '../../utils/mediaExtractor.js';

export const ATTACHMENT_FIELDS = [
  ['photos', 'image'],
  ['videos', 'video'],
  ['audio_files', 'audio'],
  ['files', 'file'],
];

export function attachmentsFor(message) {
  const output = [];
  for (const [field, fallback] of ATTACHMENT_FIELDS) {
    for (const item of Array.isArray(message?.[field]) ? message[field] : []) {
      const path = typeof item === 'string' ? item : item?.uri;
      if (!path) continue;
      output.push({ path, kind: mediaKind(typeof item === 'object' ? item : {}, fallback) });
    }
  }
  return output;
}

export function useLocalMediaBlob(conversationId, path, containerRef) {
  const [state, setState] = useState('idle');
  const [url, setUrl] = useState('');
  const [mediaType, setMediaType] = useState('');

  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';
    let started = false;
    setState('idle');
    setUrl('');
    setMediaType('');

    if (!conversationId || !path) {
      setState('missing');
      return undefined;
    }

    const load = async () => {
      if (started) return;
      started = true;
      setState('loading');
      try {
        const blob = await getMedia(conversationId, path);
        if (cancelled) return;
        if (!blob) {
          setState('missing');
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setMediaType(blob.type || 'application/octet-stream');
        setUrl(objectUrl);
        setState('ready');
      } catch {
        if (!cancelled) setState('missing');
      }
    };

    let observer;
    if (typeof IntersectionObserver === 'function' && containerRef.current) {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          load();
          observer?.disconnect();
        }
      }, { rootMargin: '220px' });
      observer.observe(containerRef.current);
    } else {
      load();
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [conversationId, path, containerRef]);

  return { state, url, mediaType };
}

export function LocalMedia({ conversationId, path, kind, onOpenImage }) {
  const { t } = useI18n();
  const containerRef = useRef(null);
  const { state, url, mediaType } = useLocalMediaBlob(conversationId, path, containerRef);

  const name = fileName(path);
  const normalizedPath = String(path || '').replaceAll('\\', '/');
  const subtypeClass = kind === 'image'
    ? (/(?:^|\/)stickers_used\//i.test(normalizedPath)
      ? ' attachment-sticker'
      : (/\.gif$/i.test(normalizedPath) ? ' attachment-gif' : ''))
    : '';
  const kindLabel = t(`viewer.media.${kind === 'image' || kind === 'video' || kind === 'audio' ? kind : 'file'}`);
  return (
    <div className={`message-attachment attachment-${kind}${subtypeClass}`} ref={containerRef}>
      {state === 'ready' && kind === 'image' && (
        <button type="button" className="attachment-image-button" onClick={() => onOpenImage({ url, name })} aria-label={t('viewer.openImageAria', { name })}>
          <img src={url} alt={name} loading="lazy" />
          <span><ImageIcon size={14} aria-hidden="true" /> {t('viewer.openImage')}</span>
        </button>
      )}
      {state === 'ready' && kind === 'video' && <video controls preload="metadata" playsInline aria-label={name}><source src={url} type={mediaType} />{t('common.videoUnsupported')}</video>}
      {state === 'ready' && kind === 'audio' && <audio controls preload="metadata" aria-label={name}><source src={url} type={mediaType} />{t('common.audioUnsupported')}</audio>}
      {state === 'ready' && kind === 'file' && <a className="attachment-file-link" href={url} download={name}><Download size={15} aria-hidden="true" /><span>{name}</span></a>}
      {(state === 'idle' || state === 'loading') && <div className="attachment-placeholder"><FileText size={15} aria-hidden="true" /><span>{t('viewer.openingMedia', { kind: kindLabel })}</span></div>}
      {state === 'missing' && <div className="attachment-placeholder is-missing"><FileText size={15} aria-hidden="true" /><span>{t('viewer.missingMedia', { kind: kindLabel, name })}</span></div>}
    </div>
  );
}
