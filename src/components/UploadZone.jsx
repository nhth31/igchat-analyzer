import { useRef, useState } from 'react';
import { ArrowDownToLine, LoaderCircle, Upload } from 'lucide-react';

export default function UploadZone({ busy = false, compact = false, inputRef: forwardedRef, onFile }) {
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
        accept=".zip,application/zip"
        aria-label="Chọn tệp ZIP xuất từ Meta"
        disabled={busy}
        onChange={(event) => {
          acceptFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      {compact ? (
        <button className="compact-upload-button" type="button" disabled={busy} onClick={openPicker}>
          {busy ? <LoaderCircle className="spinning" size={16} aria-hidden="true" /> : <Upload size={16} aria-hidden="true" />}
          <span>{busy ? 'Đang nhập…' : 'Nhập ZIP'}</span>
        </button>
      ) : (
        <section
          className={`upload-zone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
          aria-label="Khu vực nhập tệp ZIP"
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
            <strong>{busy ? 'Đang đọc tệp xuất…' : dragging ? 'Thả tệp ZIP vào đây' : 'Bắt đầu từ bản xuất của bạn'}</strong>
            <span>{busy ? 'Phân tích và lưu trực tiếp trên thiết bị.' : 'Instagram hoặc Messenger · ZIP được đọc ngay trong trình duyệt.'}</span>
          </div>
          <button className="upload-action" type="button" disabled={busy} onClick={openPicker} onKeyDown={onKeyDown}>
            <span>{busy ? 'Vui lòng chờ' : 'Chọn tệp ZIP từ Meta'}</span>
            <Upload size={17} aria-hidden="true" />
          </button>
        </section>
      )}
    </div>
  );
}
