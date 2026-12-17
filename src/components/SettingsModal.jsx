import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Database,
  Globe,
  Maximize2,
  Moon,
  Plus,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useModalFocus } from '../hooks/useModalFocus.js';
import { useIsMobile } from '../hooks/useMobileViewport.js';
import { useSwipeDismiss } from '../hooks/useSwipeDismiss.js';
import {
  ANALYSIS_LIMITS,
  DEFAULT_ANALYSIS_SETTINGS,
  DEFAULT_EXTERNAL_MEDIA_POLICY,
  DEFAULT_SETTINGS,
  DEFAULT_STOPWORDS,
  EXTERNAL_MEDIA_PRESETS,
  MEDIA_SIZE_LIMITS,
  areStopwordsEqual,
  formatStorageBytes,
  getEffectiveStopwords,
  isDefaultAnalysisSettings,
  normalizeAnalysisSettings,
  normalizeDomainEntry,
  normalizeExternalMediaPolicy,
  normalizeMediaSizes,
  parseStopwordsInput,
} from '../utils/settings.js';

const SETTINGS_TABS = [
  { id: 'appearance', label: 'Hiển thị', icon: Maximize2 },
  { id: 'analysis', label: 'Phân tích', icon: SlidersHorizontal },
  { id: 'privacy', label: 'Quyền riêng tư', icon: ShieldCheck },
  { id: 'storage', label: 'Dữ liệu', icon: Database },
];

const MEDIA_SIZE_CONTROLS = [
  { key: 'gif', label: 'Sticker (GIF)', hint: 'GIF chia sẻ và tệp .gif' },
  { key: 'sticker', label: 'Sticker', hint: 'Nhãn dán cảm xúc và sticker' },
  { key: 'image', label: 'Ảnh', hint: 'Hình ảnh đính kèm trong tin nhắn' },
  { key: 'video', label: 'Video', hint: 'Video đính kèm trong tin nhắn' },
];

function resolveTabId(tab) {
  return SETTINGS_TABS.some((item) => item.id === tab) ? tab : 'appearance';
}

export default function SettingsModal({
  settings,
  initialTab = 'appearance',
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

  const [activeTab, setActiveTab] = useState(() => resolveTabId(initialTab));
  const [confirmClear, setConfirmClear] = useState(false);

  const analysis = useMemo(
    () => normalizeAnalysisSettings(settings?.analysis),
    [settings?.analysis],
  );
  const effectiveStopwords = useMemo(
    () => getEffectiveStopwords(analysis),
    [analysis],
  );
  const effectiveStopwordsText = useMemo(
    () => effectiveStopwords.join(', '),
    [effectiveStopwords],
  );
  const [stopwordsDraft, setStopwordsDraft] = useState(effectiveStopwordsText);
  const [domainInput, setDomainInput] = useState('');
  const [domainError, setDomainError] = useState('');

  useEffect(() => {
    setActiveTab(resolveTabId(initialTab));
  }, [initialTab]);

  useEffect(() => {
    setStopwordsDraft(effectiveStopwordsText);
  }, [effectiveStopwordsText]);

  useEffect(() => {
    if (!hasConversations) setConfirmClear(false);
  }, [hasConversations]);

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

  const allowExternal = Boolean(settings?.allowExternalMediaPreview);
  const externalPolicy = useMemo(
    () => normalizeExternalMediaPolicy(settings?.externalMediaPolicy),
    [settings?.externalMediaPolicy],
  );
  const mediaSizes = normalizeMediaSizes(settings?.mediaSizes);
  const isDefaultMediaSizes = MEDIA_SIZE_CONTROLS.every(
    ({ key }) => mediaSizes[key] === DEFAULT_SETTINGS.mediaSizes[key],
  );
  const isDefaultAnalysis = isDefaultAnalysisSettings(analysis);

  const draftStopwords = useMemo(() => parseStopwordsInput(stopwordsDraft), [stopwordsDraft]);
  const stopwordsDirty = !areStopwordsEqual(draftStopwords, effectiveStopwords);
  const stopwordsAreDefault = areStopwordsEqual(effectiveStopwords, DEFAULT_STOPWORDS);

  const persistenceLabel = storageInfo?.persisted === true
    ? 'Đã bật lưu bền vững'
    : storageInfo?.persisted === false
      ? 'Lưu tạm theo trình duyệt'
      : null;

  const commitStopwordsDraft = () => {
    const parsed = parseStopwordsInput(stopwordsDraft);
    const nextCustom = areStopwordsEqual(parsed, DEFAULT_STOPWORDS) ? null : parsed;
    if (!areStopwordsEqual(parsed, effectiveStopwords)) {
      onUpdateSettings?.({
        analysis: {
          ...analysis,
          customStopwords: nextCustom,
        },
      });
    }
    setStopwordsDraft(parsed.join(', '));
  };

  const handleResetStopwords = () => {
    setStopwordsDraft(DEFAULT_STOPWORDS.join(', '));
    onUpdateSettings?.({
      analysis: {
        ...analysis,
        customStopwords: null,
      },
    });
  };

  const handleAddCustomDomain = (event) => {
    event.preventDefault();
    const normalized = normalizeDomainEntry(domainInput);
    if (!normalized) {
      setDomainError('Nhập tên miền hợp lệ, ví dụ: imgur.com hoặc media.tenor.com.');
      return;
    }
    if (externalPolicy.customDomains.includes(normalized)) {
      setDomainError(`Tên miền "${normalized}" đã có trong danh sách.`);
      return;
    }
    setDomainError('');
    setDomainInput('');
    onUpdateSettings?.({
      externalMediaPolicy: {
        ...externalPolicy,
        customDomains: [...externalPolicy.customDomains, normalized],
      },
    });
  };

  const handleRemoveCustomDomain = (domain) => {
    onUpdateSettings?.({
      externalMediaPolicy: {
        ...externalPolicy,
        customDomains: externalPolicy.customDomains.filter((item) => item !== domain),
      },
    });
  };

  const isDefaultPrivacyPolicy = (
    externalPolicy.giphy === DEFAULT_EXTERNAL_MEDIA_POLICY.giphy
    && externalPolicy.tenor === DEFAULT_EXTERNAL_MEDIA_POLICY.tenor
    && externalPolicy.metaCdn === DEFAULT_EXTERNAL_MEDIA_POLICY.metaCdn
    && externalPolicy.allowOtherDomains === DEFAULT_EXTERNAL_MEDIA_POLICY.allowOtherDomains
    && externalPolicy.customDomains.length === 0
  );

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

        <nav className="settings-tabs" role="tablist" aria-label="Nhóm cài đặt">
          {SETTINGS_TABS.map(({ id, label, icon: TabIcon }) => {
            const selected = activeTab === id;
            return (
              <button
                key={id}
                id={`settings-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`settings-panel-${id}`}
                className={`settings-tab-button${selected ? ' is-active' : ''}`}
                onClick={() => {
                  setActiveTab(id);
                  if (bodyRef.current) bodyRef.current.scrollTop = 0;
                }}
              >
                <TabIcon size={14} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="settings-body" ref={bodyRef}>
          {activeTab === 'appearance' && (
            <div
              id="settings-panel-appearance"
              role="tabpanel"
              aria-labelledby="settings-tab-appearance"
              className="settings-tab-panel"
            >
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
            </div>
          )}

          {activeTab === 'analysis' && (
            <div
              id="settings-panel-analysis"
              role="tabpanel"
              aria-labelledby="settings-tab-analysis"
              className="settings-tab-panel"
            >
              <section className="settings-section" aria-labelledby="settings-analysis-heading">
                <div className="settings-section-bar">
                  <div className="settings-section-header">
                    <SlidersHorizontal size={16} aria-hidden="true" />
                    <h3 id="settings-analysis-heading">Tham số thống kê</h3>
                  </div>
                  <button
                    type="button"
                    className="settings-reset-button"
                    disabled={isDefaultAnalysis}
                    onClick={() => {
                      setStopwordsDraft(DEFAULT_STOPWORDS.join(', '));
                      onUpdateSettings?.({ analysis: { ...DEFAULT_ANALYSIS_SETTINGS } });
                    }}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>Đặt lại mặc định</span>
                  </button>
                </div>

                <div className="settings-slider-list">
                  <div className="settings-slider-row">
                    <div className="settings-slider-top">
                      <label htmlFor="setting-analysis-reset-hour" className="settings-row-title">
                        Mốc giờ mở lời đầu ngày
                      </label>
                      <span className="settings-slider-value">
                        {String(analysis.initiatorResetHour).padStart(2, '0')}:00
                      </span>
                    </div>
                    <input
                      id="setting-analysis-reset-hour"
                      type="range"
                      className="settings-range-input"
                      min={ANALYSIS_LIMITS.initiatorResetHour.min}
                      max={ANALYSIS_LIMITS.initiatorResetHour.max}
                      step={ANALYSIS_LIMITS.initiatorResetHour.step}
                      value={analysis.initiatorResetHour}
                      aria-label="Mốc giờ mở lời đầu ngày"
                      onChange={(event) =>
                        onUpdateSettings?.({
                          analysis: {
                            ...analysis,
                            initiatorResetHour: Number(event.target.value),
                          },
                        })
                      }
                    />
                    <span className="settings-slider-hint">
                      Chỉ áp dụng cho chỉ số &ldquo;Mở lời đầu ngày&rdquo;; Timeline và Chuỗi ngày giữ theo mốc 00:00 lịch thực tế.
                    </span>
                  </div>

                  <div className="settings-slider-row">
                    <div className="settings-slider-top">
                      <label htmlFor="setting-analysis-max-response" className="settings-row-title">
                        Ngưỡng phản hồi tối đa
                      </label>
                      <span className="settings-slider-value">{analysis.maxResponseHours} tiếng</span>
                    </div>
                    <input
                      id="setting-analysis-max-response"
                      type="range"
                      className="settings-range-input"
                      min={ANALYSIS_LIMITS.maxResponseHours.min}
                      max={ANALYSIS_LIMITS.maxResponseHours.max}
                      step={ANALYSIS_LIMITS.maxResponseHours.step}
                      value={analysis.maxResponseHours}
                      aria-label="Ngưỡng thời gian phản hồi tối đa"
                      onChange={(event) =>
                        onUpdateSettings?.({
                          analysis: {
                            ...analysis,
                            maxResponseHours: Number(event.target.value),
                          },
                        })
                      }
                    />
                    <span className="settings-slider-hint">
                      Khoảng cách giữa 2 người nhắn dài hơn ngưỡng này sẽ không tính vào thời gian phản hồi trung bình.
                    </span>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-copy">
                    <span className="settings-row-title" id="setting-exclude-reactions-label">
                      Lọc tin nhắn phản ứng khỏi số liệu
                    </span>
                    <p className="settings-row-description">
                      Bỏ qua các dòng thông báo kiểu &ldquo;Đã bày tỏ cảm xúc…&rdquo; hoặc &ldquo;Liked a message&rdquo; khi đếm tổng tin nhắn, tỷ lệ và thời gian phản hồi.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={analysis.excludeReactions}
                    aria-labelledby="setting-exclude-reactions-label"
                    className={`settings-switch${analysis.excludeReactions ? ' is-checked' : ''}`}
                    onClick={() =>
                      onUpdateSettings?.({
                        analysis: {
                          ...analysis,
                          excludeReactions: !analysis.excludeReactions,
                        },
                      })
                    }
                  >
                    <span className="settings-switch-thumb" aria-hidden="true" />
                  </button>
                </div>
              </section>

              <section className="settings-section" aria-labelledby="settings-stopwords-heading">
                <div className="settings-section-bar">
                  <div className="settings-section-header">
                    <h3 id="settings-stopwords-heading">Danh sách từ bỏ qua (Stopwords)</h3>
                    <span className="settings-count-badge">{draftStopwords.length} từ</span>
                  </div>
                  <button
                    type="button"
                    className="settings-reset-button"
                    disabled={stopwordsAreDefault && !stopwordsDirty}
                    onClick={handleResetStopwords}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>Khôi phục {DEFAULT_STOPWORDS.length} từ mặc định</span>
                  </button>
                </div>
                <p className="settings-row-description">
                  Chỉnh sửa trực tiếp toàn bộ danh sách từ phổ biến bị bỏ qua trong mục &ldquo;Những từ hay xuất hiện&rdquo; (phân tách bằng dấu phẩy hoặc xuống dòng). Xóa hết nếu muốn đếm mọi từ.
                </p>
                <label className="sr-only" htmlFor="setting-analysis-stopwords">
                  Danh sách từ bỏ qua
                </label>
                <textarea
                  id="setting-analysis-stopwords"
                  className="settings-textarea"
                  rows={4}
                  value={stopwordsDraft}
                  placeholder="Nhập các từ cần bỏ qua, cách nhau bằng dấu phẩy…"
                  onChange={(event) => setStopwordsDraft(event.target.value)}
                  onBlur={commitStopwordsDraft}
                />
                <div className="settings-textarea-footer">
                  <span className="settings-slider-hint">
                    {stopwordsDirty
                      ? 'Có thay đổi chưa áp dụng — bấm Áp dụng hoặc rời khỏi ô nhập.'
                      : 'Đang đồng bộ với bảng thống kê từ vựng.'}
                  </span>
                  <button
                    type="button"
                    className="settings-apply-button"
                    disabled={!stopwordsDirty}
                    onClick={commitStopwordsDraft}
                  >
                    <Check size={13} aria-hidden="true" />
                    <span>Áp dụng</span>
                  </button>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'privacy' && (
            <div
              id="settings-panel-privacy"
              role="tabpanel"
              aria-labelledby="settings-tab-privacy"
              className="settings-tab-panel"
            >
              <section className="settings-section" aria-labelledby="settings-privacy-heading">
                <div className="settings-section-header">
                  <ShieldCheck size={16} aria-hidden="true" />
                  <h3 id="settings-privacy-heading">Quyền riêng tư & Kết nối ngoài</h3>
                </div>
                <div className="settings-row">
                  <div className="settings-row-copy">
                    <span className="settings-row-title" id="setting-external-media-label">
                      Tự động tải xem trước ảnh/GIF từ liên kết ngoài
                    </span>
                    <p className="settings-row-description">
                      Mặc định tắt để trình duyệt không gửi yêu cầu tới máy chủ bên thứ ba.
                      Khi bật, ảnh xem trước chỉ tải từ các tên miền được cho phép bên dưới với <code>no-referrer</code>.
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

              <section
                className={`settings-section${allowExternal ? '' : ' is-muted'}`}
                aria-labelledby="settings-domains-heading"
              >
                <div className="settings-section-bar">
                  <div className="settings-section-header">
                    <Globe size={16} aria-hidden="true" />
                    <h3 id="settings-domains-heading">Chính sách theo tên miền</h3>
                  </div>
                  <button
                    type="button"
                    className="settings-reset-button"
                    disabled={isDefaultPrivacyPolicy}
                    onClick={() => {
                      setDomainError('');
                      onUpdateSettings?.({
                        externalMediaPolicy: {
                          ...DEFAULT_EXTERNAL_MEDIA_POLICY,
                          customDomains: [],
                        },
                      });
                    }}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>Đặt lại mặc định</span>
                  </button>
                </div>

                {!allowExternal && (
                  <p className="settings-policy-notice">
                    Bật công tắc tổng phía trên để áp dụng quy tắc cho phép theo từng tên miền.
                  </p>
                )}

                <div className="settings-preset-grid" role="group" aria-label="Nguồn ảnh và GIF được phép">
                  {EXTERNAL_MEDIA_PRESETS.map(({ key, label, hint }) => {
                    const checked = Boolean(externalPolicy[key]);
                    return (
                      <button
                        key={key}
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        disabled={!allowExternal}
                        className={`settings-preset-card${checked ? ' is-active' : ''}`}
                        onClick={() =>
                          onUpdateSettings?.({
                            externalMediaPolicy: {
                              ...externalPolicy,
                              [key]: !checked,
                            },
                          })
                        }
                      >
                        <div className="settings-preset-copy">
                          <strong>{label}</strong>
                          <span>{hint}</span>
                        </div>
                        <span className="settings-preset-state">{checked ? 'Cho phép' : 'Chặn'}</span>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    role="switch"
                    aria-checked={externalPolicy.allowOtherDomains}
                    disabled={!allowExternal}
                    className={`settings-preset-card${externalPolicy.allowOtherDomains ? ' is-active' : ''}`}
                    onClick={() =>
                      onUpdateSettings?.({
                        externalMediaPolicy: {
                          ...externalPolicy,
                          allowOtherDomains: !externalPolicy.allowOtherDomains,
                        },
                      })
                    }
                  >
                    <div className="settings-preset-copy">
                      <strong>Tất cả nguồn khác</strong>
                      <span>Mọi liên kết ảnh/GIF ngoài 3 nhóm trên</span>
                    </div>
                    <span className="settings-preset-state">
                      {externalPolicy.allowOtherDomains ? 'Cho phép' : 'Chặn'}
                    </span>
                  </button>
                </div>

                <div className="settings-custom-domains">
                  <label htmlFor="setting-custom-domain-input" className="settings-row-title">
                    Tên miền tùy chỉnh được phép
                  </label>
                  <p className="settings-row-description">
                    Tự động khớp cả tên miền con (ví dụ thêm <code>imgur.com</code> sẽ cho phép cả <code>i.imgur.com</code>).
                  </p>
                  <form className="settings-domain-form" onSubmit={handleAddCustomDomain}>
                    <input
                      id="setting-custom-domain-input"
                      type="text"
                      className="settings-text-input"
                      placeholder="Ví dụ: imgur.com"
                      value={domainInput}
                      disabled={!allowExternal}
                      onChange={(event) => {
                        setDomainInput(event.target.value);
                        if (domainError) setDomainError('');
                      }}
                    />
                    <button
                      type="submit"
                      className="settings-apply-button"
                      disabled={!allowExternal || !domainInput.trim()}
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>Thêm</span>
                    </button>
                  </form>
                  {domainError && <p className="settings-field-error" role="alert">{domainError}</p>}

                  {externalPolicy.customDomains.length > 0 ? (
                    <ul className="settings-domain-chips" aria-label="Danh sách tên miền tùy chỉnh">
                      {externalPolicy.customDomains.map((domain) => (
                        <li key={domain} className="settings-domain-chip">
                          <span>{domain}</span>
                          <button
                            type="button"
                            disabled={!allowExternal}
                            aria-label={`Xóa tên miền ${domain}`}
                            onClick={() => handleRemoveCustomDomain(domain)}
                          >
                            <X size={12} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="settings-slider-hint">Chưa thêm tên miền tùy chỉnh nào.</span>
                  )}
                </div>
              </section>
            </div>
          )}

          {activeTab === 'storage' && (
            <div
              id="settings-panel-storage"
              role="tabpanel"
              aria-labelledby="settings-tab-storage"
              className="settings-tab-panel"
            >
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
          )}
        </div>

        <footer className="settings-footer">
          <span>Cài đặt được lưu cục bộ trên trình duyệt này.</span>
        </footer>
      </section>
    </div>
  );
}
