import { useEffect, useRef, useState } from 'react';
import { Database, Maximize2, Moon, RotateCcw, ShieldCheck, Sun, Trash2, X } from 'lucide-react';
import { useModalFocus } from '../hooks/useModalFocus.js';
import { useIsMobile } from '../hooks/useMobileViewport.js';
import { useSwipeDismiss } from '../hooks/useSwipeDismiss.js';
import { DEFAULT_SETTINGS, MEDIA_SIZE_LIMITS, formatStorageBytes, normalizeMediaSizes } from '../utils/settings.js';

const MEDIA_SIZE_CONTROLS = [
  { key: 'gif', label: 'Sticker (GIF)', hint: 'GIF chia sẻ và tệp .gif' },
  { key: 'sticker', label: 'Sticker', hint: 'Nhãn dán cảm xúc và sticker' },
  { key: 'image', label: 'Ảnh', hint: 'Hình ảnh đính kèm trong tin nhắn' },
  { key: 'video', label: 'Video', hint: 'Video đính kèm trong tin nhắn' },
];

export default function SettingsModal({
  settings,
  onUpdateSettings,
  theme = 'dark',
  onThemeChange,
  storageInfo = null,
  hasConversations = false,
  onClearAll,
  onClose,
}) {
  const dialogRef = useRef(null);
  const bodyRef = useRef(null);
  const closeButtonRef = useRef(null);
  const isMobile = useIsMobile();
  const [confirmClear, setConfirmClear] = useState(false);

  useModalFocus(dialogRef, {
    initialFocusRef: closeButtonRef,
    onEscape: onClose,
  });

  const sheetSwipe = useSwipeDismiss({
    direction: 'down',
    enabled: isMobile,
    scrollRef: bodyRef,
    onDismiss: onClose,
  });

  useEffect(() => {
    if (!hasConversations) setConfirmClear(false);
  }, [hasConversations]);

  const allowExternal = Boolean(settings?.allowExternalMediaPreview);
  const mediaSizes = normalizeMediaSizes(settings?.mediaSizes);
  const isDefaultMediaSizes = MEDIA_SIZE_CONTROLS.every(
    ({ key }) => mediaSizes[key] === DEFAULT_SETTINGS.mediaSizes[key],
  );
  const persistenceLabel = storageInfo?.persisted === true
    ? 'Đã bật lưu bền vững'
    : storageInfo?.persisted === false
      ? 'Lưu tạm theo trình duyệt'
      : null;

  return (
    <div
      className="viewer-backdrop settings-backdrop is-sheet-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <section
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
        ref={dialogRef}
        {...sheetSwipe.handlers}
        style={sheetSwipe.dragStyle}
      >
        <div className="sheet-drag-handle" aria-hidden="true" />
        <header className="viewer-header settings-header">
          <div className="viewer-title-copy">
            <p className="analysis-kicker">Tùy chọn ứng dụng</p>
            <h2 id="settings-title">Cài đặt</h2>
          </div>
          <button
            ref={closeButtonRef}
            className="viewer-close-button"
            type="button"
            aria-label="Đóng cài đặt"
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <div className="settings-body" ref={bodyRef}>
          <section className="settings-section" aria-labelledby="settings-privacy-heading">
            <div className="settings-section-header">
              <ShieldCheck size={16} aria-hidden="true" />
              <h3 id="settings-privacy-heading">Quyền riêng tư & Kết nối</h3>
            </div>
            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title" id="setting-external-media-label">
                  Tự động tải xem trước ảnh/GIF từ liên kết ngoài
                </span>
                <p className="settings-row-description">
                  Mặc định tắt để trình duyệt không gửi yêu cầu tới máy chủ bên thứ ba (như Giphy, Tenor).
                  Khi bật, ảnh xem trước được tải với <code>no-referrer</code>.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={allowExternal}
                aria-labelledby="setting-external-media-label"
                className={`settings-switch${allowExternal ? ' is-checked' : ''}`}
                onClick={() => onUpdateSettings?.({ allowExternalMediaPreview: !allowExternal })}
              >
                <span className="settings-switch-thumb" aria-hidden="true" />
              </button>
            </div>
          </section>

          <section className="settings-section" aria-labelledby="settings-appearance-heading">
            <div className="settings-section-header">
              {theme === 'light' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
              <h3 id="settings-appearance-heading">Giao diện</h3>
            </div>
            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">Chế độ hiển thị</span>
                <p className="settings-row-description">
                  Đồng bộ với nút chuyển nhanh trên thanh điều hướng.
                </p>
              </div>
              <div className="settings-theme-options" role="group" aria-label="Chọn nền giao diện">
                <button
                  type="button"
                  className={`settings-theme-pill${theme === 'dark' ? ' is-active' : ''}`}
                  aria-pressed={theme === 'dark'}
                  onClick={() => onThemeChange?.('dark')}
                >
                  <Moon size={14} aria-hidden="true" />
                  <span>Nền tối</span>
                </button>
                <button
                  type="button"
                  className={`settings-theme-pill${theme === 'light' ? ' is-active' : ''}`}
                  aria-pressed={theme === 'light'}
                  onClick={() => onThemeChange?.('light')}
                >
                  <Sun size={14} aria-hidden="true" />
                  <span>Nền sáng</span>
                </button>
              </div>
            </div>
          </section>

          <section className="settings-section" aria-labelledby="settings-media-size-heading">
            <div className="settings-section-bar">
              <div className="settings-section-header">
                <Maximize2 size={16} aria-hidden="true" />
                <h3 id="settings-media-size-heading">Kích thước hiển thị đa phương tiện</h3>
              </div>
              <button
                type="button"
                className="settings-reset-button"
                disabled={isDefaultMediaSizes}
                onClick={() => onUpdateSettings?.({ mediaSizes: { ...DEFAULT_SETTINGS.mediaSizes } })}
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>Đặt lại mặc định</span>
              </button>
            </div>
            <div className="settings-slider-list">
              {MEDIA_SIZE_CONTROLS.map(({ key, label, hint }) => {
                const limits = MEDIA_SIZE_LIMITS[key];
                const value = mediaSizes[key];
                const inputId = `setting-media-size-${key}`;
                return (
                  <div className="settings-slider-row" key={key}>
                    <div className="settings-slider-top">
                      <label htmlFor={inputId} className="settings-row-title">
                        {label}
                      </label>
                      <span className="settings-slider-value">{value} px</span>
                    </div>
                    <input
                      id={inputId}
                      type="range"
                      className="settings-range-input"
                      min={limits.min}
                      max={limits.max}
                      step={limits.step}
                      value={value}
                      aria-label={`Kích thước ${label}`}
                      onChange={(event) =>
                        onUpdateSettings?.({
                          mediaSizes: {
                            ...mediaSizes,
                            [key]: Number(event.target.value),
                          },
                        })
                      }
                    />
                    <span className="settings-slider-hint">{hint}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="settings-section" aria-labelledby="settings-storage-heading">
            <div className="settings-section-header">
              <Database size={16} aria-hidden="true" />
              <h3 id="settings-storage-heading">Dữ liệu cục bộ</h3>
            </div>
            <div className="settings-storage-card">
              <div className="settings-storage-metrics">
                <div>
                  <span className="settings-storage-label">Dung lượng đang dùng</span>
                  <strong>{storageInfo ? formatStorageBytes(storageInfo.usage) : 'Chưa xác định'}</strong>
                </div>
                {storageInfo?.quota > 0 && (
                  <div>
                    <span className="settings-storage-label">Hạn mức trình duyệt</span>
                    <strong>{formatStorageBytes(storageInfo.quota)}</strong>
                  </div>
                )}
                {persistenceLabel && (
                  <div>
                    <span className="settings-storage-label">Trạng thái lưu</span>
                    <strong>{persistenceLabel}</strong>
                  </div>
                )}
              </div>

              {hasConversations && onClearAll && (
                <div className="settings-storage-actions">
                  {confirmClear ? (
                    <div className="settings-clear-confirm" role="group" aria-label="Xác nhận xóa toàn bộ dữ liệu">
                      <span>Xóa vĩnh viễn toàn bộ hội thoại trên thiết bị này?</span>
                      <div className="settings-clear-buttons">
                        <button
                          type="button"
                          className="settings-danger-confirm"
                          onClick={async () => {
                            setConfirmClear(false);
                            await onClearAll();
                            onClose?.();
                          }}
                        >
                          Xác nhận xóa hết
                        </button>
                        <button
                          type="button"
                          className="settings-cancel-button"
                          onClick={() => setConfirmClear(false)}
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="settings-clear-button"
                      onClick={() => setConfirmClear(true)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>Xóa toàn bộ dữ liệu</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>

        <footer className="settings-footer">
          <span>Cài đặt được lưu cục bộ trên trình duyệt này.</span>
        </footer>
      </section>
    </div>
  );
}
