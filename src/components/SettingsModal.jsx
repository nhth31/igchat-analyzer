import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Database,
  Globe,
  Languages,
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
import { useI18n } from '../hooks/useI18n.js';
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
  normalizeLanguage,
  normalizeMediaSizes,
  parseStopwordsInput,
} from '../utils/settings.js';

const SETTINGS_TABS = [
  { id: 'appearance', labelKey: 'settings.tab.appearance', icon: Maximize2 },
  { id: 'analysis', labelKey: 'settings.tab.analysis', icon: SlidersHorizontal },
  { id: 'privacy', labelKey: 'settings.tab.privacy', icon: ShieldCheck },
  { id: 'storage', labelKey: 'settings.tab.storage', icon: Database },
];

const MEDIA_SIZE_KEYS = ['gif', 'sticker', 'image', 'video'];
const SLIDER_COMMIT_DELAY_MS = 220;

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
  busy = false,
  onClearAll,
  onClose,
}) {
  const { lang: contextLang, locale, t } = useI18n();
  const dialogRef = useRef(null);
  const bodyRef = useRef(null);
  const closeButtonRef = useRef(null);
  const isMobile = useIsMobile();

  const [activeTab, setActiveTab] = useState(() => resolveTabId(initialTab));
  const [confirmClear, setConfirmClear] = useState(false);

  const currentLanguage = normalizeLanguage(settings?.language ?? contextLang);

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
  const [resetHourDraft, setResetHourDraft] = useState(analysis.initiatorResetHour);
  const [maxResponseDraft, setMaxResponseDraft] = useState(analysis.maxResponseHours);
  const [domainInput, setDomainInput] = useState('');
  const [domainError, setDomainError] = useState('');
  const pendingSliderRef = useRef(null);
  const sliderTimerRef = useRef(null);
  const onUpdateSettingsRef = useRef(onUpdateSettings);
  onUpdateSettingsRef.current = onUpdateSettings;

  const takePendingSlider = useCallback(() => {
    if (sliderTimerRef.current !== null) {
      clearTimeout(sliderTimerRef.current);
      sliderTimerRef.current = null;
    }
    const pending = pendingSliderRef.current;
    pendingSliderRef.current = null;
    return pending;
  }, []);

  const flushSliderCommit = useCallback(() => {
    const pending = takePendingSlider();
    if (!pending) return;
    onUpdateSettingsRef.current?.({ analysis: pending });
  }, [takePendingSlider]);

  const scheduleSliderChange = (key, rawValue) => {
    const value = Number(rawValue);
    if (key === 'initiatorResetHour') setResetHourDraft(value);
    else if (key === 'maxResponseHours') setMaxResponseDraft(value);
    pendingSliderRef.current = { ...pendingSliderRef.current, [key]: value };
    if (sliderTimerRef.current !== null) clearTimeout(sliderTimerRef.current);
    sliderTimerRef.current = setTimeout(flushSliderCommit, SLIDER_COMMIT_DELAY_MS);
  };

  useEffect(() => {
    if (pendingSliderRef.current?.initiatorResetHour === undefined) {
      setResetHourDraft(analysis.initiatorResetHour);
    }
  }, [analysis.initiatorResetHour]);

  useEffect(() => {
    if (pendingSliderRef.current?.maxResponseHours === undefined) {
      setMaxResponseDraft(analysis.maxResponseHours);
    }
  }, [analysis.maxResponseHours]);

  useEffect(() => () => flushSliderCommit(), [flushSliderCommit]);

  useEffect(() => {
    setActiveTab(resolveTabId(initialTab));
  }, [initialTab]);

  useEffect(() => {
    setStopwordsDraft(effectiveStopwordsText);
  }, [effectiveStopwordsText]);

  useEffect(() => {
    if (busy) setConfirmClear(false);
  }, [busy]);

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
  const isDefaultMediaSizes = MEDIA_SIZE_KEYS.every(
    (key) => mediaSizes[key] === DEFAULT_SETTINGS.mediaSizes[key],
  );
  const isDefaultAnalysis = isDefaultAnalysisSettings(analysis);

  const draftStopwords = useMemo(() => parseStopwordsInput(stopwordsDraft), [stopwordsDraft]);
  const stopwordsDirty = !areStopwordsEqual(draftStopwords, effectiveStopwords);
  const stopwordsAreDefault = areStopwordsEqual(effectiveStopwords, DEFAULT_STOPWORDS);

  const persistenceLabel = storageInfo?.persisted === true
    ? t('settings.persisted')
    : storageInfo?.persisted === false
      ? t('settings.temporary')
      : null;

  const commitStopwordsDraft = () => {
    const parsed = parseStopwordsInput(stopwordsDraft);
    const nextCustom = areStopwordsEqual(parsed, DEFAULT_STOPWORDS) ? null : parsed;
    if (!areStopwordsEqual(parsed, effectiveStopwords)) {
      const pending = takePendingSlider();
      onUpdateSettings?.({
        analysis: {
          ...pending,
          customStopwords: nextCustom,
        },
      });
    }
    setStopwordsDraft(parsed.join(', '));
  };

  const handleResetStopwords = () => {
    const pending = takePendingSlider();
    setStopwordsDraft(DEFAULT_STOPWORDS.join(', '));
    onUpdateSettings?.({
      analysis: {
        ...pending,
        customStopwords: null,
      },
    });
  };

  const handleAddCustomDomain = (event) => {
    event.preventDefault();
    const normalized = normalizeDomainEntry(domainInput);
    if (!normalized) {
      setDomainError(t('settings.customDomainInvalid'));
      return;
    }
    if (externalPolicy.customDomains.includes(normalized)) {
      setDomainError(t('settings.customDomainDuplicate', { domain: normalized }));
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
            <p className="analysis-kicker">{t('settings.kicker')}</p>
            <h2 id="settings-title">{t('settings.title')}</h2>
          </div>
          <button
            ref={closeButtonRef}
            className="viewer-close-button"
            type="button"
            aria-label={t('settings.closeAria')}
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <nav className="settings-tabs" role="tablist" aria-label={t('settings.tabsAria')}>
          {SETTINGS_TABS.map(({ id, labelKey, icon: TabIcon }) => {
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
                <span>{t(labelKey)}</span>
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
                  <h3 id="settings-appearance-heading">{t('settings.appearanceHeading')}</h3>
                </div>
                <div className="settings-row">
                  <div className="settings-row-copy">
                    <span className="settings-row-title">{t('settings.themeTitle')}</span>
                    <p className="settings-row-description">{t('settings.themeDesc')}</p>
                  </div>
                  <div className="settings-theme-options" role="group" aria-label={t('settings.themeGroupAria')}>
                    <button
                      type="button"
                      className={`settings-theme-pill${theme === 'dark' ? ' is-active' : ''}`}
                      aria-pressed={theme === 'dark'}
                      onClick={() => onThemeChange?.('dark')}
                    >
                      <Moon size={14} aria-hidden="true" />
                      <span>{t('settings.themeDark')}</span>
                    </button>
                    <button
                      type="button"
                      className={`settings-theme-pill${theme === 'light' ? ' is-active' : ''}`}
                      aria-pressed={theme === 'light'}
                      onClick={() => onThemeChange?.('light')}
                    >
                      <Sun size={14} aria-hidden="true" />
                      <span>{t('settings.themeLight')}</span>
                    </button>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-copy">
                    <span className="settings-row-title">{t('settings.languageTitle')}</span>
                    <p className="settings-row-description">{t('settings.languageDesc')}</p>
                  </div>
                  <div className="settings-theme-options" role="group" aria-label={t('settings.languageGroupAria')}>
                    <button
                      type="button"
                      id="setting-language-vi"
                      className={`settings-theme-pill${currentLanguage === 'vi' ? ' is-active' : ''}`}
                      aria-pressed={currentLanguage === 'vi'}
                      onClick={() => onUpdateSettings?.({ language: 'vi' })}
                    >
                      <Languages size={14} aria-hidden="true" />
                      <span>Tiếng Việt</span>
                    </button>
                    <button
                      type="button"
                      id="setting-language-en"
                      className={`settings-theme-pill${currentLanguage === 'en' ? ' is-active' : ''}`}
                      aria-pressed={currentLanguage === 'en'}
                      onClick={() => onUpdateSettings?.({ language: 'en' })}
                    >
                      <Languages size={14} aria-hidden="true" />
                      <span>English</span>
                    </button>
                  </div>
                </div>
              </section>

              <section className="settings-section" aria-labelledby="settings-media-size-heading">
                <div className="settings-section-bar">
                  <div className="settings-section-header">
                    <Maximize2 size={16} aria-hidden="true" />
                    <h3 id="settings-media-size-heading">{t('settings.mediaSizeHeading')}</h3>
                  </div>
                  <button
                    type="button"
                    className="settings-reset-button"
                    disabled={isDefaultMediaSizes}
                    onClick={() => onUpdateSettings?.({ mediaSizes: { ...DEFAULT_SETTINGS.mediaSizes } })}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>{t('common.resetDefault')}</span>
                  </button>
                </div>
                <div className="settings-slider-list">
                  {MEDIA_SIZE_KEYS.map((key) => {
                    const limits = MEDIA_SIZE_LIMITS[key];
                    const value = mediaSizes[key];
                    const label = t(`settings.media.${key}.label`);
                    const hint = t(`settings.media.${key}.hint`);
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
                          aria-label={t('settings.mediaSizeAria', { label })}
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
                    <h3 id="settings-analysis-heading">{t('settings.analysisHeading')}</h3>
                  </div>
                  <button
                    type="button"
                    className="settings-reset-button"
                    disabled={isDefaultAnalysis && !pendingSliderRef.current}
                    onClick={() => {
                      takePendingSlider();
                      setResetHourDraft(DEFAULT_ANALYSIS_SETTINGS.initiatorResetHour);
                      setMaxResponseDraft(DEFAULT_ANALYSIS_SETTINGS.maxResponseHours);
                      setStopwordsDraft(DEFAULT_STOPWORDS.join(', '));
                      onUpdateSettings?.({ analysis: { ...DEFAULT_ANALYSIS_SETTINGS } });
                    }}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>{t('common.resetDefault')}</span>
                  </button>
                </div>

                <div className="settings-slider-list">
                  <div className="settings-slider-row">
                    <div className="settings-slider-top">
                      <label htmlFor="setting-analysis-reset-hour" className="settings-row-title">
                        {t('settings.resetHourLabel')}
                      </label>
                      <span className="settings-slider-value">
                        {String(resetHourDraft).padStart(2, '0')}:00
                      </span>
                    </div>
                    <input
                      id="setting-analysis-reset-hour"
                      type="range"
                      className="settings-range-input"
                      min={ANALYSIS_LIMITS.initiatorResetHour.min}
                      max={ANALYSIS_LIMITS.initiatorResetHour.max}
                      step={ANALYSIS_LIMITS.initiatorResetHour.step}
                      value={resetHourDraft}
                      aria-label={t('settings.resetHourAria')}
                      onChange={(event) => scheduleSliderChange('initiatorResetHour', event.target.value)}
                      onPointerUp={flushSliderCommit}
                      onMouseUp={flushSliderCommit}
                      onTouchEnd={flushSliderCommit}
                      onKeyUp={flushSliderCommit}
                      onBlur={flushSliderCommit}
                    />
                    <span className="settings-slider-hint">{t('settings.resetHourHint')}</span>
                  </div>

                  <div className="settings-slider-row">
                    <div className="settings-slider-top">
                      <label htmlFor="setting-analysis-max-response" className="settings-row-title">
                        {t('settings.maxRespLabel')}
                      </label>
                      <span className="settings-slider-value">
                        {t('settings.maxRespValue', { hours: maxResponseDraft })}
                      </span>
                    </div>
                    <input
                      id="setting-analysis-max-response"
                      type="range"
                      className="settings-range-input"
                      min={ANALYSIS_LIMITS.maxResponseHours.min}
                      max={ANALYSIS_LIMITS.maxResponseHours.max}
                      step={ANALYSIS_LIMITS.maxResponseHours.step}
                      value={maxResponseDraft}
                      aria-label={t('settings.maxRespAria')}
                      onChange={(event) => scheduleSliderChange('maxResponseHours', event.target.value)}
                      onPointerUp={flushSliderCommit}
                      onMouseUp={flushSliderCommit}
                      onTouchEnd={flushSliderCommit}
                      onKeyUp={flushSliderCommit}
                      onBlur={flushSliderCommit}
                    />
                    <span className="settings-slider-hint">{t('settings.maxRespHint')}</span>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-copy">
                    <span className="settings-row-title" id="setting-exclude-reactions-label">
                      {t('settings.excludeReactionsTitle')}
                    </span>
                    <p className="settings-row-description">{t('settings.excludeReactionsDesc')}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={analysis.excludeReactions}
                    aria-labelledby="setting-exclude-reactions-label"
                    className={`settings-switch${analysis.excludeReactions ? ' is-checked' : ''}`}
                    onClick={() => {
                      const pending = takePendingSlider();
                      onUpdateSettings?.({
                        analysis: {
                          ...pending,
                          excludeReactions: !analysis.excludeReactions,
                        },
                      });
                    }}
                  >
                    <span className="settings-switch-thumb" aria-hidden="true" />
                  </button>
                </div>
              </section>

              <section className="settings-section" aria-labelledby="settings-stopwords-heading">
                <div className="settings-section-bar">
                  <div className="settings-section-header">
                    <h3 id="settings-stopwords-heading">{t('settings.stopwordsHeading')}</h3>
                    <span className="settings-count-badge">
                      {t('settings.stopwordsCount', { count: draftStopwords.length })}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="settings-reset-button"
                    disabled={stopwordsAreDefault && !stopwordsDirty}
                    onClick={handleResetStopwords}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>{t('settings.stopwordsRestore', { count: DEFAULT_STOPWORDS.length })}</span>
                  </button>
                </div>
                <p className="settings-row-description">{t('settings.stopwordsDesc')}</p>
                <label className="sr-only" htmlFor="setting-analysis-stopwords">
                  {t('settings.stopwordsAria')}
                </label>
                <textarea
                  id="setting-analysis-stopwords"
                  className="settings-textarea"
                  rows={4}
                  value={stopwordsDraft}
                  placeholder={t('settings.stopwordsPlaceholder')}
                  onChange={(event) => setStopwordsDraft(event.target.value)}
                  onBlur={commitStopwordsDraft}
                />
                <div className="settings-textarea-footer">
                  <span className="settings-slider-hint">
                    {stopwordsDirty ? t('settings.stopwordsDirty') : t('settings.stopwordsSynced')}
                  </span>
                  <button
                    type="button"
                    className="settings-apply-button"
                    disabled={!stopwordsDirty}
                    onClick={commitStopwordsDraft}
                  >
                    <Check size={13} aria-hidden="true" />
                    <span>{t('common.apply')}</span>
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
                  <h3 id="settings-privacy-heading">{t('settings.privacyHeading')}</h3>
                </div>
                <div className="settings-row">
                  <div className="settings-row-copy">
                    <span className="settings-row-title" id="setting-external-media-label">
                      {t('settings.externalMediaTitle')}
                    </span>
                    <p className="settings-row-description">
                      {t('settings.externalMediaDescPrefix')} <code>no-referrer</code>.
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
                    <h3 id="settings-domains-heading">{t('settings.domainsHeading')}</h3>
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
                    <span>{t('common.resetDefault')}</span>
                  </button>
                </div>

                {!allowExternal && (
                  <p className="settings-policy-notice">{t('settings.policyDisabledNotice')}</p>
                )}

                <div className="settings-preset-grid" role="group" aria-label={t('settings.presetsGroupAria')}>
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
                        <span className="settings-preset-state">
                          {checked ? t('settings.allowed') : t('settings.blocked')}
                        </span>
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
                      <strong>{t('settings.otherDomainsTitle')}</strong>
                      <span>{t('settings.otherDomainsHint')}</span>
                    </div>
                    <span className="settings-preset-state">
                      {externalPolicy.allowOtherDomains ? t('settings.allowed') : t('settings.blocked')}
                    </span>
                  </button>
                </div>

                <div className="settings-custom-domains">
                  <label htmlFor="setting-custom-domain-input" className="settings-row-title">
                    {t('settings.customDomainsTitle')}
                  </label>
                  <p className="settings-row-description">
                    {t('settings.customDomainsDescBefore')} <code>imgur.com</code> {t('settings.customDomainsDescMiddle')} <code>i.imgur.com</code>{t('settings.customDomainsDescAfter')}
                  </p>
                  <form className="settings-domain-form" onSubmit={handleAddCustomDomain}>
                    <input
                      id="setting-custom-domain-input"
                      type="text"
                      className="settings-text-input"
                      placeholder={t('settings.customDomainPlaceholder')}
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
                      <span>{t('common.add')}</span>
                    </button>
                  </form>
                  {domainError && <p className="settings-field-error" role="alert">{domainError}</p>}

                  {externalPolicy.customDomains.length > 0 ? (
                    <ul className="settings-domain-chips" aria-label={t('settings.customDomainsListAria')}>
                      {externalPolicy.customDomains.map((domain) => (
                        <li key={domain} className="settings-domain-chip">
                          <span>{domain}</span>
                          <button
                            type="button"
                            disabled={!allowExternal}
                            aria-label={t('settings.removeDomainAria', { domain })}
                            onClick={() => handleRemoveCustomDomain(domain)}
                          >
                            <X size={12} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="settings-slider-hint">{t('settings.noCustomDomains')}</span>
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
                  <h3 id="settings-storage-heading">{t('settings.storageHeading')}</h3>
                </div>
                <div className="settings-storage-card">
                  <div className="settings-storage-metrics">
                    <div>
                      <span className="settings-storage-label">{t('settings.storageUsed')}</span>
                      <strong>{storageInfo ? formatStorageBytes(storageInfo.usage, locale) : t('settings.storageUnknown')}</strong>
                    </div>
                    {storageInfo?.quota > 0 && (
                      <div>
                        <span className="settings-storage-label">{t('settings.storageQuota')}</span>
                        <strong>{formatStorageBytes(storageInfo.quota, locale)}</strong>
                      </div>
                    )}
                    {persistenceLabel && (
                      <div>
                        <span className="settings-storage-label">{t('settings.storageStatus')}</span>
                        <strong>{persistenceLabel}</strong>
                      </div>
                    )}
                  </div>

                  {onClearAll && (
                    <div className="settings-storage-actions">
                      {confirmClear ? (
                        <div className="settings-clear-confirm" role="group" aria-label={t('settings.clearConfirmAria')}>
                          <span>{t('settings.clearConfirmPrompt')}</span>
                          <div className="settings-clear-buttons">
                            <button
                              type="button"
                              className="settings-danger-confirm"
                              disabled={busy}
                              onClick={async () => {
                                if (busy) return;
                                setConfirmClear(false);
                                await onClearAll();
                                onClose?.();
                              }}
                            >
                              {t('settings.clearConfirmYes')}
                            </button>
                            <button
                              type="button"
                              className="settings-cancel-button"
                              disabled={busy}
                              onClick={() => setConfirmClear(false)}
                            >
                              {t('common.cancel')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="settings-clear-button"
                          disabled={busy}
                          onClick={() => setConfirmClear(true)}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          <span>{t('settings.clearAll')}</span>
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
          <span>{t('settings.footer')}</span>
        </footer>
      </section>
    </div>
  );
}
