import { Fragment, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Film,
  Globe,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  Play,
} from 'lucide-react';
import { useI18n } from '../../hooks/useI18n.js';
import { tokenizeMessageContent } from '../../utils/messageDisplay.js';
import { evaluateExternalMediaUrl } from '../../utils/settings.js';

const SHARE_CAPTION_CLAMP_CHARS = 240;
const SHARE_CAPTION_CLAMP_LINES = 4;

export function MessageRichText({ text }) {
  const tokens = tokenizeMessageContent(text);
  if (!tokens.length) return text;
  return tokens.map((token, idx) => (
    token.type === 'link'
      ? (
        <a
          key={`${idx}-${token.href}`}
          className="transcript-inline-link"
          href={token.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {token.value}
        </a>
      )
      : <Fragment key={idx}>{token.value}</Fragment>
  ));
}

export function ShareKindIcon({ kind }) {
  if (kind === 'ig-reel' || kind === 'ig-video') return <Film size={13} aria-hidden="true" />;
  if (kind === 'ig-post' || kind === 'gif' || kind === 'image-link') return <ImageIcon size={13} aria-hidden="true" />;
  if (kind === 'ig-story' || kind === 'tiktok' || kind === 'youtube') return <Play size={13} aria-hidden="true" />;
  if (kind === 'threads') return <MessageSquare size={13} aria-hidden="true" />;
  if (kind === 'link') return <Globe size={13} aria-hidden="true" />;
  return <Link2 size={13} aria-hidden="true" />;
}

export function MessageShareCard({
  shareInfo,
  onOpenImage,
  allowExternalMediaPreview = false,
  externalMediaPolicy = null,
  onOpenSettings,
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [gifFailed, setGifFailed] = useState(false);

  const { link, owner, text, classified } = shareInfo;
  const externalCheck = classified.isDirectImage && link
    ? evaluateExternalMediaUrl(link, { allowExternalMediaPreview, externalMediaPolicy })
    : { allowed: false, reason: 'not-image', domain: '' };

  useEffect(() => {
    setExpanded(false);
    setGifFailed(false);
  }, [link, text, externalCheck.allowed]);

  const lineCount = text ? text.split('\n').length : 0;
  const isLongCaption = text.length > SHARE_CAPTION_CLAMP_CHARS || lineCount > SHARE_CAPTION_CLAMP_LINES;
  const previewText = !expanded && isLongCaption
    ? `${text.split('\n').slice(0, SHARE_CAPTION_CLAMP_LINES).join('\n').slice(0, SHARE_CAPTION_CLAMP_CHARS).trimEnd()}…`
    : text;

  const showDirectGif = Boolean(externalCheck.allowed && !gifFailed);

  return (
    <div className={`message-share-card kind-${classified.kind}`}>
      <div className="share-card-header">
        <div className="share-card-identity">
          <span className="share-card-badge">
            <ShareKindIcon kind={classified.kind} />
            <span>{classified.label}</span>
          </span>
          {owner && <span className="share-card-owner">@{owner}</span>}
        </div>
        {link && (
          <a
            className="share-card-open"
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('viewer.openShareAria', {
              label: classified.label,
              ownerPart: owner ? t('viewer.ownerPart', { owner }) : '',
            })}
          >
            <span>{t('viewer.openLink')}</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>

      {showDirectGif && (
        <div className="share-card-media">
          <button
            type="button"
            className="attachment-image-button share-card-gif-button"
            onClick={() => onOpenImage({
              url: link,
              name: owner ? `GIF · @${owner}` : t('viewer.sharedGifTitle'),
              isExternal: true,
            })}
            aria-label={t('viewer.zoomGifAria')}
          >
            <img
              src={link}
              alt={owner ? t('viewer.sharedGifFrom', { owner }) : t('viewer.sharedGifTitle')}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setGifFailed(true)}
            />
            <span><ImageIcon size={14} aria-hidden="true" /> {t('viewer.openGif')}</span>
          </button>
        </div>
      )}

      {classified.isDirectImage && link && !externalCheck.allowed && (
        <div className="share-card-privacy-row">
          <p className="share-card-note">
            {externalCheck.reason === 'domain-blocked' && externalCheck.domain ? (
              <>{t('viewer.domainBlockedPrefix')} <code>{externalCheck.domain}</code> {t('viewer.domainBlockedSuffix')}</>
            ) : (
              t('viewer.externalDisabledNote')
            )}
          </p>
          {onOpenSettings && (
            <button
              type="button"
              className="share-card-settings-link"
              onClick={() => onOpenSettings('privacy')}
            >
              {t('common.openSettings')}
            </button>
          )}
        </div>
      )}

      {externalCheck.allowed && gifFailed && (
        <p className="share-card-note">{t('viewer.gifLoadFailed')}</p>
      )}

      {text && (
        <div className="share-card-caption-wrap">
          <p className="share-card-caption"><MessageRichText text={previewText} /></p>
          {isLongCaption && (
            <button
              type="button"
              className="share-card-expand"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <><ChevronUp size={13} aria-hidden="true" /><span>{t('viewer.collapse')}</span></>
              ) : (
                <><ChevronDown size={13} aria-hidden="true" /><span>{t('viewer.expand')}</span></>
              )}
            </button>
          )}
        </div>
      )}

      {link ? (
        !showDirectGif && (
          <a
            className="share-card-url"
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            title={link}
          >
            {classified.displayUrl || link}
          </a>
        )
      ) : (
        <p className="share-card-note">{t('viewer.missingShareLink')}</p>
      )}
    </div>
  );
}

export function ContentLinkCard({ item }) {
  const { href, classified } = item;
  return (
    <a
      className={`content-link-card kind-${classified.kind}`}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={href}
    >
      <span className="content-link-badge">
        <ShareKindIcon kind={classified.kind} />
        <span>{classified.label}</span>
      </span>
      <span className="content-link-url">{classified.displayUrl || href}</span>
      <ExternalLink size={12} className="content-link-arrow" aria-hidden="true" />
    </a>
  );
}
