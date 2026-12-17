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
import { applyMediaSizeSettings, applyTheme, loadAppSettings, readCurrentTheme, saveAppSettings } from './utils/settings.js';

const TimelineCard = lazy(() => import('./components/cards/TimelineCard.jsx'));

// Stable identity so the analyzer hook does not treat every render as a new
// participant list (which would restart the worker computation).
const EMPTY_PARTICIPANTS = [];

const IMPORT_PHASES = {
  reading: ['Đang đọc nội dung ZIP', 'Tệp được phân tích ngay trên thiết bị này.'],
  importing: ['Đang nhập và lưu hội thoại', 'Mỗi hội thoại được đọc rồi lưu ngay trên thiết bị này.'],
  saving: ['Đang lưu hội thoại cục bộ', 'Không đóng trang trong khi dữ liệu đang được lưu.'],
};

function ImportFeedback({ summary, error, phase, progress, onDismiss }) {
  if (error) {
    return (
      <div className="import-feedback is-error" role="alert">
        <div className="import-feedback-head">
          <strong>Không thể nhập ZIP</strong>
          {onDismiss && <button type="button" className="import-feedback-dismiss" aria-label="Đóng thông báo" onClick={onDismiss}>✕</button>}
        </div>
        <span>{error}</span>
      </div>
    );
  }
  if (phase && phase !== 'done') {
    const [title, defaultNote] = IMPORT_PHASES[phase] || IMPORT_PHASES.saving;
    let note = defaultNote;
    if (progress && progress.totalConversations > 0) {
      const doneCount = Math.min(progress.conversationsProcessed + 1, progress.totalConversations);
      const parts = [`Hội thoại ${doneCount.toLocaleString('vi-VN')}/${progress.totalConversations.toLocaleString('vi-VN')}`];
      if (progress.messagesImported > 0) {
        parts.push(`${progress.messagesImported.toLocaleString('vi-VN')} tin nhắn mới`);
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
    ? `Đã nhập ${imported.toLocaleString('vi-VN')} hội thoại${updated ? `, cập nhật ${updated.toLocaleString('vi-VN')}` : ''}. ${Number(summary.messagesImported || 0).toLocaleString('vi-VN')} tin nhắn mới được lưu.`
    : 'Không tìm thấy hội thoại hợp lệ để nhập.';

  return (
    <div className={`import-feedback${errors.length || failures ? ' has-warnings' : ' is-success'}`} role="status" aria-live="polite">
      <div className="import-feedback-head">
        <strong>{failures ? 'Đã nhập một phần' : imported + updated ? 'Nhập ZIP hoàn tất' : 'Chưa có dữ liệu được nhập'}</strong>
        {onDismiss && <button type="button" className="import-feedback-dismiss" aria-label="Đóng thông báo" onClick={onDismiss}>✕</button>}
      </div>
      <span>{message} {Number(summary.duplicates || 0) > 0 && `${Number(summary.duplicates).toLocaleString('vi-VN')} tin nhắn đã có sẵn.`}</span>
      {!!errors.length && (
        <details className="import-errors">
          <summary>{errors.length} tệp cần xem lại</summary>
          <ul>
            {errors.map((item, index) => (
              <li key={`${item.path || 'file'}-${index}`}>
                <code>{item.path || 'Tệp trong ZIP'}</code>{item.message ? ` — ${item.message}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function FirstLaunch({ inputRef, onFile, onLoadSample, busy, summary, error, phase, progress, onDismissFeedback }) {
  return (
    <main id="home" className="welcome-main">
      <section className="welcome-copy" aria-labelledby="welcome-title">
        <p className="welcome-kicker">Kho hội thoại cá nhân</p>
        <h1 id="welcome-title">Những cuộc trò chuyện, nhìn theo thời gian.</h1>
        <p className="welcome-description">
          Xem lại nhịp nhắn tin, những ngày đáng nhớ và toàn bộ câu chuyện gốc —
          ngay trên máy của bạn.
        </p>
        <UploadZone inputRef={inputRef} onFile={onFile} onLoadSample={onLoadSample} busy={busy} />
        <p className="file-hint">Instagram hoặc Messenger · Không cần giải nén</p>
        <ImportFeedback summary={summary} error={error} phase={phase} progress={progress} onDismiss={onDismissFeedback} />
      </section>

      <section className="archive-note" aria-label="Thông tin riêng tư">
        <div className="archive-note-mark" aria-hidden="true">↳</div>
        <div>
          <h2>Một cuốn sổ chỉ mở trên máy bạn.</h2>
          <p>Tệp xuất được đọc trực tiếp trong trình duyệt. Tin nhắn không được tải lên máy chủ.</p>
        </div>
      </section>
    </main>
  );
}

function ConversationOverview({ conversation, messages, analysisSettings, isLoadingMessages = false, currentView = 'overview', onChangeView, onOpenSidebar, onSelectDate, onSelectMessage, onOpenTranscript, onDelete }) {
  const participantList = conversation.participants || EMPTY_PARTICIPANTS;
  const participants = useMemo(
    () => participantList.map((item) => typeof item === 'string' ? item : item?.name).filter(Boolean),
    [participantList],
  );
  const date = conversation.lastTimestamp
    ? new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(conversation.lastTimestamp))
    : 'Chưa có mốc hoạt động';

  const [confirmDelete, setConfirmDelete] = useState(false);
  const { stats, vocabulary, isLoading } = useAnalyzerWorker(messages, participantList, analysisSettings);

  useEffect(() => {
    setConfirmDelete(false);
  }, [conversation.id]);
  const participantNames = Object.keys(stats?.messageRatio || {});

  return (
    <main className="analysis-main">
      <div className="analysis-heading-row">
        <div>
          <p className="analysis-kicker">Bản xuất đã nhập · Chỉ trên thiết bị</p>
          <h1>{conversation.title || 'Cuộc trò chuyện'}</h1>
          <p className="analysis-participants">{participants.join(' · ') || 'Chưa có thông tin người tham gia'}</p>
        </div>
        <div className="analysis-heading-actions">
          {Boolean(stats.totalMessages) && (
            <div className="view-mode-tabs" role="tablist" aria-label="Chế độ xem">
              <button
                type="button"
                role="tab"
                aria-selected={currentView === 'overview'}
                className={`view-mode-tab${currentView === 'overview' ? ' is-active' : ''}`}
                onClick={() => onChangeView?.('overview')}
              >
                Tổng quan
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={currentView === 'memories'}
                className={`view-mode-tab${currentView === 'memories' ? ' is-active' : ''}`}
                onClick={() => onChangeView?.('memories')}
              >
                Lịch kỷ niệm
              </button>
            </div>
          )}
          <button className="mobile-conversation-switch" type="button" onClick={onOpenSidebar}>Đổi hội thoại</button>
          {onDelete && (confirmDelete ? (
            <div className="delete-confirm" role="group" aria-label="Xác nhận xóa hội thoại">
              <span>Xóa hội thoại này?</span>
              <button type="button" className="delete-confirm-yes" onClick={() => { setConfirmDelete(false); onDelete(conversation.id); }}>Xóa</button>
              <button type="button" onClick={() => setConfirmDelete(false)}>Hủy</button>
            </div>
          ) : (
            <button className="conversation-delete-button" type="button" onClick={() => setConfirmDelete(true)}>Xóa hội thoại</button>
          ))}
        </div>
      </div>

      {isLoadingMessages || isLoading ? (
        <section className="dashboard-empty-state" role="status" aria-live="polite">
          <span className="empty-line-mark" aria-hidden="true">—</span>
          <h2>{isLoadingMessages ? 'Đang tải tin nhắn…' : 'Đang phân tích hội thoại…'}</h2>
          <p>
            {isLoadingMessages
              ? 'Đang đọc lịch sử hội thoại từ bộ nhớ cục bộ trên thiết bị.'
              : `Đang tổng hợp ${messages.length.toLocaleString('vi-VN')} tin nhắn ngay trên thiết bị.`}
          </p>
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
            <Suspense fallback={<div className="chart-loading" role="status">Đang mở dòng thời gian…</div>}>
              <TimelineCard data={stats.timelineDaily} participants={participantNames} onSelectDate={onSelectDate} />
            </Suspense>
            <div className="secondary-analysis-grid">
              <HabitTimeCard distribution={stats.hourlyDistribution} participants={participantNames} />
              <TopWordsCard vocabulary={vocabulary} />
            </div>
            <div className="transcript-invitation">
              <div><p className="analysis-kicker">Tin nhắn gốc</p><strong>{Number(conversation.messageCount || messages.length).toLocaleString('vi-VN')} tin nhắn theo thứ tự thời gian</strong></div>
              <button type="button" onClick={onOpenTranscript}>Mở toàn bộ hội thoại <span aria-hidden="true">↗</span></button>
            </div>
          </div>
        ) : (
          <ErrorBoundary
            onReset={() => onChangeView?.('overview')}
            fallback={({ error, reset }) => (
              <div className="dashboard-content">
                <section className="dashboard-empty-state" role="alert" style={{ borderStyle: 'solid' }}>
                  <span className="empty-line-mark" aria-hidden="true">—</span>
                  <h2>Không thể tải Lịch kỷ niệm</h2>
                  <p>Đã xảy ra sự cố khi mở giao diện lịch: <code>{error?.message || 'Lỗi không xác định'}</code></p>
                  <button type="button" className="error-boundary-button" onClick={reset}>
                    Quay lại Tổng quan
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
          <h2>{messages.length ? 'Chưa có tin nhắn để tính số liệu.' : 'Hội thoại chưa có tin nhắn.'}</h2>
          <p>{messages.length ? 'Phản ứng được giữ trong lịch sử, nhưng không tạo chỉ số thống kê.' : 'Bản ZIP có thông tin hội thoại nhưng không chứa tin nhắn có thời gian hợp lệ.'}</p>
          {messages.length > 0 && <button type="button" onClick={onOpenTranscript}>Mở hội thoại gốc</button>}
        </section>
      )}
      <p className="conversation-date-note">Mốc ngày dùng múi giờ trên thiết bị: {date}.</p>
    </main>
  );
}

export default function App() {
  const inputRef = useRef(null);
  const [conversations, setConversations] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesConversationId, setMessagesConversationId] = useState(null);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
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
      if (active) setStorageError(error?.message || 'Không thể mở dữ liệu đã lưu trên thiết bị.');
    });
    getStorageInfo().then((info) => { if (active) setStorageInfo(info); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    applyMediaSizeSettings(settings);
  }, [settings]);

  useEffect(() => {
    let active = true;
    if (!selectedId) {
      setMessages([]);
      setMessagesConversationId(null);
      setIsLoadingMessages(false);
      return () => { active = false; };
    }
    setIsLoadingMessages(true);
    setStorageError('');
    getMessages(selectedId).then((stored) => {
      if (active) {
        setMessages(stored);
        setMessagesConversationId(selectedId);
        setIsLoadingMessages(false);
      }
    }).catch((error) => {
      if (active) {
        setStorageError(error?.message || 'Không thể đọc tin nhắn đã lưu.');
        setIsLoadingMessages(false);
      }
    });
    return () => { active = false; };
  }, [selectedId, messagesVersion]);

  const finalizeImport = async (result) => {
    setImportSummary(result);
    const saved = await getConversations();
    setConversations(saved);
    setSelectedId((current) => current && saved.some((conversation) => conversation.id === current)
      ? current
      : saved[0]?.id || null);
    setMessagesVersion((version) => version + 1);
    // Ask the browser to keep this data out of automatic eviction.
    await requestPersistentStorage();
    await refreshStorageInfo();
  };

  const handleImport = async (file) => {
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
    } catch (error) {
      setImportError(error?.message || 'Có lỗi khi đọc hoặc lưu tệp ZIP. Dữ liệu đã lưu trước đó vẫn được giữ nguyên.');
    } finally {
      setBusy(false);
      setPhase('');
      setImportProgress(null);
    }
  };

  const handleLoadSample = async () => {
    setImportError('');
    setStorageError('');
    setImportSummary(null);
    setBusy(true);
    setPhase('saving');
    try {
      const result = await importConversations(createSampleDataset());
      await finalizeImport(result);
    } catch (error) {
      setImportError(error?.message || 'Không thể tải dữ liệu mẫu.');
    } finally {
      setBusy(false);
      setPhase('');
    }
  };

  const handleDeleteConversation = async (conversationId) => {
    setStorageError('');
    try {
      releaseSearchSession();
      await deleteConversation(conversationId);
      const saved = await getConversations();
      setConversations(saved);
      setSelectedId(saved[0]?.id || null);
      setViewerRequest(null);
      await refreshStorageInfo();
    } catch (error) {
      setStorageError(error?.message || 'Không thể xóa hội thoại khỏi thiết bị.');
    }
  };

  const handleClearAllData = async () => {
    setStorageError('');
    try {
      releaseSearchSession();
      await clearAllData();
      setConversations([]);
      setSelectedId(null);
      setMessages([]);
      setMessagesConversationId(null);
      setImportSummary(null);
      setImportError('');
      setQuery('');
      setViewerRequest(null);
      await refreshStorageInfo();
    } catch (error) {
      setStorageError(error?.message || 'Không thể xóa dữ liệu cục bộ.');
    }
  };


  const hasConversations = conversations.length > 0;
  const messagesPending = isLoadingMessages || (Boolean(selectedId) && messagesConversationId !== selectedId);
  const selectedMessages = messagesConversationId === selectedId ? messages : [];
  const inputAction = hasConversations
    ? <UploadZone compact inputRef={inputRef} onFile={handleImport} busy={busy} />
    : null;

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
                  <button type="button" className="import-feedback-dismiss" aria-label="Đóng thông báo lỗi" onClick={() => setStorageError('')}>✕</button>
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
            storageInfo={storageInfo}
            onClearAll={handleClearAllData}
          />
          {selectedConversation && (
            <ConversationOverview
              conversation={selectedConversation}
              messages={selectedMessages}
              analysisSettings={settings.analysis}
              isLoadingMessages={messagesPending}
              currentView={currentView}
              onChangeView={setCurrentView}
              onOpenSidebar={() => setSidebarOpen(true)}
              onSelectDate={(date) => setViewerRequest({ conversationId: selectedConversation.id, initialDate: date })}
              onSelectMessage={(messageId) => setViewerRequest({ conversationId: selectedConversation.id, initialMessageId: messageId })}
              onOpenTranscript={() => setViewerRequest({ conversationId: selectedConversation.id })}
              onDelete={handleDeleteConversation}
            />
          )}
          {viewerRequest?.conversationId === selectedConversation?.id && (
            <ErrorBoundary
              onReset={() => setViewerRequest(null)}
              fallback={({ error, reset }) => (
                <div className="viewer-backdrop" onMouseDown={reset}>
                  <div className="viewer-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} style={{ height: 'auto', minHeight: 'unset', padding: '24px' }}>
                    <header className="viewer-header" style={{ border: 0, padding: 0 }}>
                      <div className="viewer-title-copy">
                        <p className="analysis-kicker">Thông báo hệ thống</p>
                        <h2>Không thể mở hội thoại</h2>
                      </div>
                      <button className="viewer-close-button" type="button" aria-label="Đóng" onClick={reset}>✕</button>
                    </header>
                    <div style={{ padding: '24px 0 12px', color: 'var(--text-secondary)', fontSize: '13px' }}>
                      <p>Đã xảy ra sự cố khi tải dữ liệu tin nhắn: <code>{error?.message || 'Lỗi không xác định'}</code></p>
                      <button type="button" className="error-boundary-button" onClick={reset} style={{ marginTop: '16px' }}>
                        Đóng cửa sổ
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
          hasConversations={hasConversations}
          onClearAll={handleClearAllData}
          onClose={() => setSettingsTab(null)}
        />
      )}
    </div>
  );
}
