import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Navbar from './components/Navbar.jsx';
import Sidebar from './components/Sidebar.jsx';
import UploadZone from './components/UploadZone.jsx';
import MobileBottomNav from './components/MobileBottomNav.jsx';
import OverviewStats from './components/cards/OverviewStats.jsx';
import HabitTimeCard from './components/cards/HabitTimeCard.jsx';
import TopWordsCard from './components/cards/TopWordsCard.jsx';
import MemoriesCalendarView from './components/cards/MemoriesCalendarView.jsx';
import MessageViewerModal from './components/MessageViewerModal.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { getConversations, getMessages, deleteConversation, clearAllData, getStorageInfo, requestPersistentStorage, importConversations } from './services/db.js';
import { releaseSearchSession } from './services/analyzerClient.js';
import { importMetaZip } from './utils/importFlow.js';
import { createSampleDataset } from './utils/sampleDataset.js';
import { useAnalyzerWorker } from './hooks/useAnalyzerWorker.js';
import { I18nProvider, useI18n } from './hooks/useI18n.js';
import { formatLongDate, translate } from './utils/i18n.js';
import { applyLanguage, applyMediaSizeSettings, applyTheme, loadAppSettings, readCurrentTheme, saveAppSettings } from './utils/settings.js';

const TimelineCard = lazy(() => import('./components/cards/TimelineCard.jsx'));

// Stable identities so hooks do not treat every render as a new array.
const EMPTY_PARTICIPANTS = [];
const EMPTY_MESSAGES = [];
const IDLE_MESSAGES_STATE = Object.freeze({
  id: null,
  version: 0,
  status: 'idle',
  messages: EMPTY_MESSAGES,
  error: '',
});

function sameParticipants(left, right) {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = typeof left[i] === 'string' ? left[i] : left[i]?.name;
    const b = typeof right[i] === 'string' ? right[i] : right[i]?.name;
    if (a !== b) return false;
  }
  return true;
}

function mergeStableConversations(prevList, nextList) {
  if (!Array.isArray(prevList) || prevList.length === 0) return nextList;
  const prevById = new Map(prevList.map((item) => [item.id, item]));
  return nextList.map((next) => {
    const prev = prevById.get(next.id);
    if (prev && sameParticipants(prev.participants, next.participants)) {
      return { ...next, participants: prev.participants };
    }
    return next;
  });
}

function ImportFeedback({ summary, error, phase, progress, onDismiss }) {
  const { t, formatNumber } = useI18n();
  if (error) {
    return (
      <div className="import-feedback is-error" role="alert">
        <div className="import-feedback-head">
          <strong>{t('import.errorTitle')}</strong>
          {onDismiss && <button type="button" className="import-feedback-dismiss" aria-label={t('import.dismissAria')} onClick={onDismiss}>✕</button>}
        </div>
        <span>{error}</span>
      </div>
    );
  }
  if (phase && phase !== 'done') {
    const phaseKey = phase === 'reading' || phase === 'importing' ? phase : 'saving';
    const title = t(`import.phase.${phaseKey}.title`);
    let note = t(`import.phase.${phaseKey}.note`);
    if (progress && progress.totalConversations > 0) {
      const doneCount = Math.min(progress.conversationsProcessed + 1, progress.totalConversations);
      const parts = [t('import.progressConversations', {
        done: formatNumber(doneCount),
        total: formatNumber(progress.totalConversations),
      })];
      if (progress.messagesImported > 0) {
        parts.push(t('import.progressNewMessages', { count: formatNumber(progress.messagesImported) }));
      }
      if (progress.currentTitle) {
        parts.push(progress.currentTitle);
      }
      note = parts.join(' · ');
    }
    return (
      <div className="import-feedback is-progress" role="status" aria-live="polite">
        <div className="import-feedback-head">
          <strong>{title}</strong>
        </div>
        <span>{note}</span>
      </div>
    );
  }
  if (!summary) return null;
  const imported = Number(summary.conversationsImported || 0);
  const updated = Number(summary.conversationsUpdated || 0);
  const failures = Number(summary.failed || 0);
  const errors = Array.isArray(summary.errors) ? summary.errors : [];
  const message = imported + updated
    ? t('import.summaryImported', {
      imported: formatNumber(imported),
      updatedPart: updated ? t('import.summaryUpdatedPart', { updated: formatNumber(updated) }) : '',
      messages: formatNumber(summary.messagesImported || 0),
    })
    : t('import.summaryEmpty');

  return (
    <div className={`import-feedback${errors.length || failures ? ' has-warnings' : ' is-success'}`} role="status" aria-live="polite">
      <div className="import-feedback-head">
        <strong>{failures ? t('import.partialTitle') : imported + updated ? t('import.doneTitle') : t('import.emptyTitle')}</strong>
        {onDismiss && <button type="button" className="import-feedback-dismiss" aria-label={t('import.dismissAria')} onClick={onDismiss}>✕</button>}
      </div>
      <span>{message} {Number(summary.duplicates || 0) > 0 && t('import.duplicatesNote', { count: formatNumber(summary.duplicates) })}</span>
      {!!errors.length && (
        <details className="import-errors">
          <summary>{t('import.reviewFiles', { count: errors.length })}</summary>
          <ul>
            {errors.map((item, index) => (
              <li key={`${item.path || 'file'}-${index}`}>
                <code>{item.path || t('import.zipFileFallback')}</code>{item.message ? ` — ${item.message}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function FirstLaunch({ inputRef, onFile, onLoadSample, busy, summary, error, phase, progress, onDismissFeedback }) {
  const { t } = useI18n();
  return (
    <main id="home" className="welcome-main">
      <section className="welcome-copy" aria-labelledby="welcome-title">
        <p className="welcome-kicker">{t('welcome.kicker')}</p>
        <h1 id="welcome-title">{t('welcome.title')}</h1>
        <p className="welcome-description">{t('welcome.description')}</p>
        <UploadZone inputRef={inputRef} onFile={onFile} onLoadSample={onLoadSample} busy={busy} />
        <p className="file-hint">{t('welcome.fileHint')}</p>
        <ImportFeedback summary={summary} error={error} phase={phase} progress={progress} onDismiss={onDismissFeedback} />
      </section>

      <section className="archive-note" aria-label={t('welcome.privacyAria')}>
        <div className="archive-note-mark" aria-hidden="true">↳</div>
        <div>
          <h2>{t('welcome.privacyHeading')}</h2>
          <p>{t('welcome.privacyBody')}</p>
        </div>
      </section>
    </main>
  );
}

function ConversationOverview({ conversation, messages, analysisSettings, isLoadingMessages = false, messagesError = '', onRetryMessages, busy = false, currentView = 'overview', onChangeView, onOpenSidebar, onSelectDate, onSelectMessage, onOpenTranscript, onDelete }) {
  const { lang, t, formatNumber } = useI18n();
  const participantList = conversation.participants || EMPTY_PARTICIPANTS;
  const date = conversation.lastTimestamp
    ? formatLongDate(conversation.lastTimestamp, lang)
    : t('app.noActivityYet');

  const [confirmDelete, setConfirmDelete] = useState(false);
  const { stats, vocabulary, isLoading } = useAnalyzerWorker(messages, participantList, analysisSettings);

  useEffect(() => {
    setConfirmDelete(false);
  }, [conversation.id, busy]);

  // Keep participantList untouched for useAnalyzerWorker, and derive a single
  // display list from ZIP metadata plus active senders reported by stats.
  const participants = useMemo(() => {
    const seen = new Set();
    const unified = [];
    for (const item of participantList) {
      const name = typeof item === 'string' ? item : item?.name;
      if (name && !seen.has(name)) {
        seen.add(name);
        unified.push(name);
      }
    }
    const ratio = stats?.messageRatio;
    if (ratio && typeof ratio === 'object') {
      for (const name of Object.keys(ratio)) {
        if (name && !seen.has(name)) {
          seen.add(name);
          unified.push(name);
        }
      }
    }
    return unified;
  }, [participantList, stats?.messageRatio]);

  return (
    <main className="analysis-main">
      <div className="analysis-heading-row">
        <div>
          <p className="analysis-kicker">{t('app.overviewKicker')}</p>
          <h1>{conversation.title || t('common.conversationFallback')}</h1>
          <p className="analysis-participants">{participants.join(' · ') || t('common.noParticipantInfo')}</p>
        </div>
        <div className="analysis-heading-actions">
          {Boolean(stats.totalMessages) && (
            <div className="view-mode-tabs" role="tablist" aria-label={t('app.viewModeAria')}>
              <button
                type="button"
                role="tab"
                aria-selected={currentView === 'overview'}
                className={`view-mode-tab${currentView === 'overview' ? ' is-active' : ''}`}
                onClick={() => onChangeView?.('overview')}
              >
                {t('app.tabOverview')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={currentView === 'memories'}
                className={`view-mode-tab${currentView === 'memories' ? ' is-active' : ''}`}
                onClick={() => onChangeView?.('memories')}
              >
                {t('app.tabMemories')}
              </button>
            </div>
          )}
          <button className="mobile-conversation-switch" type="button" onClick={onOpenSidebar}>{t('app.switchConversation')}</button>
          {onDelete && (confirmDelete ? (
            <div className="delete-confirm" role="group" aria-label={t('app.deleteConfirmAria')}>
              <span>{t('app.deleteConfirmPrompt')}</span>
              <button type="button" className="delete-confirm-yes" disabled={busy} onClick={() => { if (busy) return; setConfirmDelete(false); onDelete(conversation.id); }}>{t('common.delete')}</button>
              <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</button>
            </div>
          ) : (
            <button className="conversation-delete-button" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>{t('app.deleteConversation')}</button>
          ))}
        </div>
      </div>

      {isLoadingMessages ? (
        <section className="dashboard-empty-state" role="status" aria-live="polite">
          <span className="empty-line-mark" aria-hidden="true">—</span>
          <h2>{t('app.loadingMessagesTitle')}</h2>
          <p>{t('app.loadingMessagesDesc')}</p>
        </section>
      ) : messagesError ? (
        <section className="dashboard-empty-state" role="alert" style={{ borderStyle: 'solid' }}>
          <span className="empty-line-mark" aria-hidden="true">—</span>
          <h2>{t('app.messagesErrorTitle')}</h2>
          <p>{messagesError}</p>
          {onRetryMessages && (
            <button type="button" className="error-boundary-button" onClick={onRetryMessages}>
              {t('app.retryLoadMessages')}
            </button>
          )}
        </section>
      ) : isLoading ? (
        <section className="dashboard-empty-state" role="status" aria-live="polite">
          <span className="empty-line-mark" aria-hidden="true">—</span>
          <h2>{t('app.analyzingTitle')}</h2>
          <p>{t('app.analyzingDesc', { count: formatNumber(messages.length) })}</p>
        </section>
      ) : stats.totalMessages ? (
        currentView === 'overview' ? (
          <div className="dashboard-content">
            <OverviewStats
              stats={stats}
              participants={participants}
              analysisSettings={analysisSettings}
              onSelectDate={onSelectDate}
            />
            <ErrorBoundary
              language={lang}
              fallback={({ error }) => (
                <section className="timeline-card error-boundary-fallback" role="alert">
                  <div className="error-boundary-content">
                    <h3>{t('app.timelineErrorTitle')}</h3>
                    <p>{t('app.timelineErrorBody')} <code>{error?.message || t('common.unknownError')}</code></p>
                  </div>
                  <button
                    type="button"
                    className="error-boundary-button"
                    disabled={busy}
                    onClick={() => {
                      if (!busy && typeof window !== 'undefined') window.location.reload();
                    }}
                  >
                    {t('app.reloadPage')}
                  </button>
                </section>
              )}
            >
              <Suspense fallback={<div className="chart-loading" role="status">{t('app.timelineLoading')}</div>}>
                <TimelineCard data={stats.timelineDaily} participants={participants} onSelectDate={onSelectDate} />
              </Suspense>
            </ErrorBoundary>
            <div className="secondary-analysis-grid">
              <HabitTimeCard distribution={stats.hourlyDistribution} participants={participants} />
              <TopWordsCard vocabulary={vocabulary} />
            </div>
            <div className="transcript-invitation">
              <div><p className="analysis-kicker">{t('app.originalMessagesKicker')}</p><strong>{t('app.chronologicalCount', { count: formatNumber(conversation.messageCount || messages.length) })}</strong></div>
              <button type="button" onClick={onOpenTranscript}>{t('app.openTranscript')} <span aria-hidden="true">↗</span></button>
            </div>
          </div>
        ) : (
          <ErrorBoundary
            language={lang}
            onReset={() => onChangeView?.('overview')}
            fallback={({ error, reset }) => (
              <div className="dashboard-content">
                <section className="dashboard-empty-state" role="alert" style={{ borderStyle: 'solid' }}>
                  <span className="empty-line-mark" aria-hidden="true">—</span>
                  <h2>{t('app.memoriesErrorTitle')}</h2>
                  <p>{t('app.memoriesErrorBody')} <code>{error?.message || t('common.unknownError')}</code></p>
                  <button type="button" className="error-boundary-button" onClick={reset}>
                    {t('app.backToOverview')}
                  </button>
                </section>
              </div>
            )}
          >
            <MemoriesCalendarView
              messages={messages}
              conversation={conversation}
              streakRange={stats.maxStreakRange}
              onSelectDate={onSelectDate}
              onSelectMessage={onSelectMessage}
            />
          </ErrorBoundary>
        )
      ) : (
        <section className="dashboard-empty-state">
          <span className="empty-line-mark" aria-hidden="true">—</span>
          <h2>{messages.length ? t('app.noStatsMessagesTitle') : t('app.emptyConversationTitle')}</h2>
          <p>{messages.length ? t('app.reactionsOnlyDesc') : t('app.emptyConversationDesc')}</p>
          {messages.length > 0 && <button type="button" onClick={onOpenTranscript}>{t('app.openOriginalTranscript')}</button>}
        </section>
      )}
      <p className="conversation-date-note">{t('app.deviceTimezoneDate', { date })}</p>
    </main>
  );
}

export default function App() {
  const inputRef = useRef(null);
  const writeLockRef = useRef(false);
  const [conversations, setConversations] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const [messagesState, setMessagesState] = useState(IDLE_MESSAGES_STATE);
  const [messagesVersion, setMessagesVersion] = useState(0);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState('');
  const [importProgress, setImportProgress] = useState(null);
  const [importSummary, setImportSummary] = useState(null);
  const [importError, setImportError] = useState('');
  const [storageError, setStorageError] = useState('');
  const [storageInfo, setStorageInfo] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentView, setCurrentView] = useState('overview');
  const [viewerRequest, setViewerRequest] = useState(null);
  const [settings, setSettings] = useState(() => loadAppSettings());
  const languageRef = useRef(settings.language);
  languageRef.current = settings.language;
  const [theme, setTheme] = useState(() => readCurrentTheme());
  const [settingsTab, setSettingsTab] = useState(null);
  const settingsOpen = settingsTab !== null;

  const handleUpdateSettings = (patch) => {
    setSettings((prev) => saveAppSettings({
      ...prev,
      ...patch,
      mediaSizes: patch?.mediaSizes
        ? { ...prev.mediaSizes, ...patch.mediaSizes }
        : prev.mediaSizes,
      analysis: patch?.analysis
        ? { ...prev.analysis, ...patch.analysis }
        : prev.analysis,
      externalMediaPolicy: patch?.externalMediaPolicy
        ? { ...prev.externalMediaPolicy, ...patch.externalMediaPolicy }
        : prev.externalMediaPolicy,
    }));
  };

  const handleThemeChange = (nextTheme) => {
    setTheme(applyTheme(nextTheme));
  };

  const handleToggleTheme = () => {
    handleThemeChange(theme === 'dark' ? 'light' : 'dark');
  };

  const handleOpenSettings = useCallback((tab = 'appearance') => {
    setSettingsTab(typeof tab === 'string' ? tab : 'appearance');
  }, []);

  const handleGoHome = useCallback(() => {
    setCurrentView('overview');
    setSidebarOpen(false);
    setViewerRequest(null);
    setSettingsTab(null);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({
        top: 0,
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 'auto' : 'smooth',
      });
    }
  }, []);

  const selectedConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === selectedId) || null,
    [conversations, selectedId],
  );

  const refreshStorageInfo = async () => {
    const info = await getStorageInfo();
    setStorageInfo(info);
    return info;
  };

  useEffect(() => {
    let active = true;
    getConversations().then((saved) => {
      if (!active) return;
      setConversations(saved);
      setSelectedId((current) => current && saved.some((conversation) => conversation.id === current)
        ? current
        : saved[0]?.id || null);
    }).catch((error) => {
      if (active) setStorageError(error?.message || translate(languageRef.current, 'app.errorOpenStorage'));
    });
    getStorageInfo().then((info) => { if (active) setStorageInfo(info); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    applyMediaSizeSettings(settings);
    applyLanguage(settings.language);
  }, [settings]);

  useEffect(() => {
    let active = true;
    if (!selectedId) {
      setMessagesState({
        id: null,
        version: messagesVersion,
        status: 'idle',
        messages: EMPTY_MESSAGES,
        error: '',
      });
      return () => { active = false; };
    }
    setMessagesState({
      id: selectedId,
      version: messagesVersion,
      status: 'loading',
      messages: EMPTY_MESSAGES,
      error: '',
    });
    getMessages(selectedId).then((stored) => {
      if (!active) return;
      setMessagesState({
        id: selectedId,
        version: messagesVersion,
        status: 'ready',
        messages: Array.isArray(stored) ? stored : EMPTY_MESSAGES,
        error: '',
      });
    }).catch((error) => {
      if (!active) return;
      setMessagesState({
        id: selectedId,
        version: messagesVersion,
        status: 'error',
        messages: EMPTY_MESSAGES,
        error: error?.message || translate(languageRef.current, 'app.errorReadMessages'),
      });
    });
    return () => { active = false; };
  }, [selectedId, messagesVersion]);

  const handleRetryMessages = useCallback(() => {
    setMessagesVersion((version) => version + 1);
  }, []);

  const handleSelectConversation = useCallback((id) => {
    selectedIdRef.current = id;
    setSelectedId(id);
  }, []);

  const reloadConversations = async (touchedIds = null) => {
    const saved = await getConversations();
    const validIds = new Set(saved.map((conversation) => conversation.id));
    setConversations((prev) => mergeStableConversations(prev, saved));
    setSelectedId((latest) => (latest && validIds.has(latest) ? latest : saved[0]?.id || null));
    const current = selectedIdRef.current;
    if (current && validIds.has(current) && (touchedIds === null || touchedIds.includes(current))) {
      setMessagesVersion((version) => version + 1);
    }
  };

  const finalizeImport = async (result) => {
    setImportSummary(result);
    const touchedIds = Array.isArray(result?.touchedConversationIds)
      ? result.touchedConversationIds
      : null;
    await reloadConversations(touchedIds);
    // Ask the browser to keep this data out of automatic eviction.
    await requestPersistentStorage();
    await refreshStorageInfo();
  };

  const handleImport = async (file) => {
    if (writeLockRef.current) return false;
    writeLockRef.current = true;
    setImportError('');
    setStorageError('');
    setImportSummary(null);
    setImportProgress(null);
    setBusy(true);
    setPhase('reading');
    try {
      const result = await importMetaZip(file, {
        onPhase: setPhase,
        onProgress: setImportProgress,
      });
      await finalizeImport(result);
      return true;
    } catch (error) {
      setImportError(error?.message || translate(languageRef.current, 'app.errorImportFallback'));
      await Promise.allSettled([reloadConversations(), refreshStorageInfo()]);
      return false;
    } finally {
      writeLockRef.current = false;
      setBusy(false);
      setPhase('');
      setImportProgress(null);
    }
  };

  const handleLoadSample = async () => {
    if (writeLockRef.current) return false;
    writeLockRef.current = true;
    setImportError('');
    setStorageError('');
    setImportSummary(null);
    setBusy(true);
    setPhase('saving');
    try {
      const result = await importConversations(createSampleDataset());
      await finalizeImport(result);
      return true;
    } catch (error) {
      setImportError(error?.message || translate(languageRef.current, 'app.errorLoadSample'));
      return false;
    } finally {
      writeLockRef.current = false;
      setBusy(false);
      setPhase('');
    }
  };

  const currentReadMatches = Boolean(selectedId)
    && messagesState.id === selectedId
    && messagesState.version === messagesVersion;
  const messagesPending = Boolean(selectedId) && (!currentReadMatches || messagesState.status === 'loading');
  const messagesReady = currentReadMatches && messagesState.status === 'ready';
  const messagesError = currentReadMatches && messagesState.status === 'error' ? messagesState.error : '';
  const selectedMessages = messagesReady ? messagesState.messages : EMPTY_MESSAGES;

  // Release the worker search index when the backing messages array is replaced
  // or cleared, while reusing it across viewer close/reopen on the same array.
  useEffect(() => {
    if (!selectedMessages || selectedMessages === EMPTY_MESSAGES) return undefined;
    return () => {
      releaseSearchSession(selectedMessages);
    };
  }, [selectedMessages]);

  const handleDeleteConversation = async (conversationId) => {
    if (writeLockRef.current) return false;
    writeLockRef.current = true;
    setBusy(true);
    setStorageError('');
    setViewerRequest((current) => (current?.conversationId === conversationId ? null : current));
    try {
      releaseSearchSession();
      await deleteConversation(conversationId);
      const saved = await getConversations();
      setConversations(saved);
      setSelectedId(saved[0]?.id || null);
      setViewerRequest(null);
      await refreshStorageInfo();
      return true;
    } catch (error) {
      setStorageError(error?.message || translate(languageRef.current, 'app.errorDeleteConversation'));
      return false;
    } finally {
      writeLockRef.current = false;
      setBusy(false);
    }
  };

  const handleClearAllData = async () => {
    if (writeLockRef.current) return false;
    writeLockRef.current = true;
    setBusy(true);
    setStorageError('');
    if (!messagesReady) {
      setViewerRequest(null);
    }
    try {
      releaseSearchSession();
      await clearAllData();
      setConversations([]);
      setSelectedId(null);
      setMessagesState(IDLE_MESSAGES_STATE);
      setImportSummary(null);
      setImportError('');
      setQuery('');
      setViewerRequest(null);
      await refreshStorageInfo();
      return true;
    } catch (error) {
      setStorageError(error?.message || translate(languageRef.current, 'app.errorClearAll'));
      return false;
    } finally {
      writeLockRef.current = false;
      setBusy(false);
    }
  };


  const hasConversations = conversations.length > 0;
  const inputAction = hasConversations
    ? <UploadZone compact inputRef={inputRef} onFile={handleImport} busy={busy} />
    : null;

  return (
    <I18nProvider language={settings.language}>
      <AppShell
        hasConversations={hasConversations}
        inputAction={inputAction}
        setSidebarOpen={setSidebarOpen}
        theme={theme}
        handleToggleTheme={handleToggleTheme}
        handleOpenSettings={handleOpenSettings}
        handleGoHome={handleGoHome}
        importSummary={importSummary}
        importError={importError}
        phase={phase}
        storageError={storageError}
        importProgress={importProgress}
        setImportSummary={setImportSummary}
        setImportError={setImportError}
        setStorageError={setStorageError}
        conversations={conversations}
        selectedId={selectedId}
        query={query}
        setQuery={setQuery}
        setSelectedId={handleSelectConversation}
        setViewerRequest={setViewerRequest}
        setCurrentView={setCurrentView}
        sidebarOpen={sidebarOpen}
        storageInfo={storageInfo}
        handleClearAllData={handleClearAllData}
        selectedConversation={selectedConversation}
        selectedMessages={selectedMessages}
        settings={settings}
        messagesPending={messagesPending}
        messagesReady={messagesReady}
        messagesError={messagesError}
        onRetryMessages={handleRetryMessages}
        currentView={currentView}
        handleDeleteConversation={handleDeleteConversation}
        viewerRequest={viewerRequest}
        settingsOpen={settingsOpen}
        inputRef={inputRef}
        handleImport={handleImport}
        handleLoadSample={handleLoadSample}
        busy={busy}
        settingsTab={settingsTab}
        handleUpdateSettings={handleUpdateSettings}
        handleThemeChange={handleThemeChange}
        setSettingsTab={setSettingsTab}
      />
    </I18nProvider>
  );
}

function AppShell({
  hasConversations,
  inputAction,
  setSidebarOpen,
  theme,
  handleToggleTheme,
  handleOpenSettings,
  handleGoHome,
  importSummary,
  importError,
  phase,
  storageError,
  importProgress,
  setImportSummary,
  setImportError,
  setStorageError,
  conversations,
  selectedId,
  query,
  setQuery,
  setSelectedId,
  setViewerRequest,
  setCurrentView,
  sidebarOpen,
  storageInfo,
  handleClearAllData,
  selectedConversation,
  selectedMessages,
  settings,
  messagesPending,
  messagesReady,
  messagesError,
  onRetryMessages,
  currentView,
  handleDeleteConversation,
  viewerRequest,
  settingsOpen,
  inputRef,
  handleImport,
  handleLoadSample,
  busy,
  settingsTab,
  handleUpdateSettings,
  handleThemeChange,
  setSettingsTab,
}) {
  const { lang, t } = useI18n();
  return (
    <div className={`app-shell${hasConversations ? ' has-conversations' : ''}`}>
      <Navbar
        actionSlot={inputAction}
        onToggleSidebar={() => setSidebarOpen(true)}
        showMenu={hasConversations}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onOpenSettings={handleOpenSettings}
        onGoHome={hasConversations ? handleGoHome : undefined}
      />
      {hasConversations ? (
        <div className="workspace-layout">
          {(importSummary || importError || phase || storageError) && (
            <div className="workspace-toast-region" aria-live="polite">
              <ImportFeedback
                summary={importSummary}
                error={importError}
                phase={phase}
                progress={importProgress}
                onDismiss={() => {
                  setImportSummary(null);
                  setImportError('');
                }}
              />
              {storageError && (
                <div className="storage-error" role="alert">
                  <span>{storageError}</span>
                  <button type="button" className="import-feedback-dismiss" aria-label={t('import.dismissErrorAria')} onClick={() => setStorageError('')}>✕</button>
                </div>
              )}
            </div>
          )}
          <Sidebar
            conversations={conversations}
            selectedId={selectedId}
            query={query}
            onQueryChange={setQuery}
            onSelect={(id) => { setSelectedId(id); setSidebarOpen(false); setViewerRequest(null); setCurrentView('overview'); }}
            onClose={() => setSidebarOpen(false)}
            open={sidebarOpen}
            busy={busy}
            storageInfo={storageInfo}
            onClearAll={handleClearAllData}
          />
          {selectedConversation && (
            <ConversationOverview
              key={selectedConversation.id}
              conversation={selectedConversation}
              messages={selectedMessages}
              analysisSettings={settings.analysis}
              isLoadingMessages={messagesPending}
              messagesError={messagesError}
              onRetryMessages={onRetryMessages}
              busy={busy}
              currentView={currentView}
              onChangeView={setCurrentView}
              onOpenSidebar={() => setSidebarOpen(true)}
              onSelectDate={(date) => setViewerRequest({ conversationId: selectedConversation.id, initialDate: date })}
              onSelectMessage={(messageId) => setViewerRequest({ conversationId: selectedConversation.id, initialMessageId: messageId })}
              onOpenTranscript={() => setViewerRequest({ conversationId: selectedConversation.id })}
              onDelete={handleDeleteConversation}
            />
          )}
          {Boolean(selectedConversation)
            && Boolean(viewerRequest)
            && viewerRequest.conversationId === selectedConversation.id
            && messagesReady && (
            <ErrorBoundary
              language={lang}
              onReset={() => setViewerRequest(null)}
              fallback={({ error, reset }) => (
                <div className="viewer-backdrop" onMouseDown={reset}>
                  <div className="viewer-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} style={{ height: 'auto', minHeight: 'unset', padding: '24px' }}>
                    <header className="viewer-header" style={{ border: 0, padding: 0 }}>
                      <div className="viewer-title-copy">
                        <p className="analysis-kicker">{t('app.systemNotice')}</p>
                        <h2>{t('app.viewerCrashTitle')}</h2>
                      </div>
                      <button className="viewer-close-button" type="button" aria-label={t('common.close')} onClick={reset}>✕</button>
                    </header>
                    <div style={{ padding: '24px 0 12px', color: 'var(--text-secondary)', fontSize: '13px' }}>
                      <p>{t('app.viewerCrashBody')} <code>{error?.message || t('common.unknownError')}</code></p>
                      <button type="button" className="error-boundary-button" onClick={reset} style={{ marginTop: '16px' }}>
                        {t('app.closeWindow')}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            >
              <MessageViewerModal
                key={`${selectedConversation.id}-${viewerRequest.initialDate || viewerRequest.initialMessageId || 'all'}`}
                conversation={selectedConversation}
                messages={selectedMessages}
                initialDate={viewerRequest.initialDate}
                initialMessageId={viewerRequest.initialMessageId}
                allowExternalMediaPreview={settings.allowExternalMediaPreview}
                externalMediaPolicy={settings.externalMediaPolicy}
                onOpenSettings={handleOpenSettings}
                focusTrapActive={!settingsOpen}
                onClose={() => setViewerRequest(null)}
              />
            </ErrorBoundary>
          )}
        </div>
      ) : (
        <>
          <FirstLaunch
            inputRef={inputRef}
            onFile={handleImport}
            onLoadSample={handleLoadSample}
            busy={busy}
            summary={importSummary}
            error={importError || storageError}
            phase={phase}
            progress={importProgress}
            onDismissFeedback={() => {
              setImportSummary(null);
              setImportError('');
              setStorageError('');
            }}
          />
          <footer className="welcome-footer">
            <span>Hồi âm</span>
            <span>Instagram · Messenger</span>
          </footer>
        </>
      )}
      {hasConversations && selectedConversation && (
        <MobileBottomNav
          currentView={currentView}
          onChangeView={(nextView) => {
            setCurrentView(nextView);
            setSidebarOpen(false);
          }}
          onOpenSidebar={() => setSidebarOpen((prev) => !prev)}
          sidebarOpen={sidebarOpen}
          onOpenTranscript={() => {
            setSidebarOpen(false);
            setViewerRequest({ conversationId: selectedConversation.id });
          }}
          hasStats={selectedMessages.length > 0}
        />
      )}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          initialTab={settingsTab}
          onUpdateSettings={handleUpdateSettings}
          theme={theme}
          onThemeChange={handleThemeChange}
          storageInfo={storageInfo}
          busy={busy}
          onClearAll={handleClearAllData}
          onClose={() => setSettingsTab(null)}
        />
      )}
    </div>
  );
}
