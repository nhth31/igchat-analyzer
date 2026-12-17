import { useRef, useState } from 'react';
import { ArrowDownToLine, LoaderCircle, Upload } from 'lucide-react';
import { useI18n } from '../hooks/useI18n.js';

export default function UploadZone({ busy = false, compact = false, inputRef: forwardedRef, onFile, onLoadSample }) {
  const { t } = useI18n();
  const localRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = forwardedRef || localRef;

  const acceptFile = (file) => {
    if (file) onFile?.(file);
  };

  const openPicker = () => inputRef.current?.click();
  const onKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openPicker();
    }
  };

  return (
    <div className={compact ? 'compact-upload' : 'upload-zone-wrap'}>
      <input
        ref={inputRef}
        className="sr-only"
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        aria-label={t('upload.inputAria')}
        disabled={busy}
        onChange={(event) => {
          acceptFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      {compact ? (
        <button
          className="compact-upload-button"
          type="button"
          disabled={busy}
          aria-label={busy ? t('upload.importingAria') : t('upload.importAria')}
          onClick={openPicker}
        >
          {busy ? <LoaderCircle className="spinning" size={16} aria-hidden="true" /> : <Upload size={16} aria-hidden="true" />}
          <span className="compact-upload-label">{busy ? t('upload.importingShort') : t('upload.importShort')}</span>
        </button>
      ) : (
        <section
          className={`upload-zone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
          aria-label={t('upload.zoneAria')}
          onDragEnter={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            if (!busy) acceptFile(event.dataTransfer.files?.[0]);
          }}
        >
          <div className="upload-zone-symbol" aria-hidden="true">
            {busy ? <LoaderCircle className="spinning" size={22} /> : <ArrowDownToLine size={22} />}
          </div>
          <div className="upload-zone-copy">
            <strong>{busy ? t('upload.readingTitle') : dragging ? t('upload.dropTitle') : t('upload.idleTitle')}</strong>
            <span>{busy ? t('upload.readingDesc') : t('upload.idleDesc')}</span>
          </div>
          <div className="upload-actions">
            <button className="upload-action" type="button" disabled={busy} onClick={openPicker} onKeyDown={onKeyDown}>
              <span>{busy ? t('upload.wait') : t('upload.chooseZip')}</span>
              <Upload size={17} aria-hidden="true" />
            </button>
            {onLoadSample && (
              <button className="upload-sample-action" type="button" disabled={busy} onClick={() => onLoadSample()}>
                {t('upload.loadSample')}
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
