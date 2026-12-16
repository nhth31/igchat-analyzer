import { BarChart3, CalendarDays, MessageSquareText, PanelLeft } from 'lucide-react';

export default function MobileBottomNav({
  currentView = 'overview',
  onChangeView,
  onOpenSidebar,
  sidebarOpen = false,
  onOpenTranscript,
  hasStats = true,
}) {
  const handleOverview = () => {
    if (sidebarOpen) {
      onChangeView?.('overview');
      return;
    }
    if (currentView === 'overview') {
      if (typeof window !== 'undefined') {
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
        window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
      }
      return;
    }
    onChangeView?.('overview');
  };

  return (
    <nav className="mobile-bottom-nav" aria-label="Điều hướng chính trên di động">
      <button
        type="button"
        className={`mobile-bottom-nav-item${sidebarOpen ? ' is-active' : ''}`}
        aria-expanded={sidebarOpen}
        onClick={onOpenSidebar}
      >
        <PanelLeft size={19} strokeWidth={1.8} aria-hidden="true" />
        <span>Hội thoại</span>
      </button>

      <button
        type="button"
        className={`mobile-bottom-nav-item${!sidebarOpen && currentView === 'overview' ? ' is-active' : ''}`}
        aria-current={!sidebarOpen && currentView === 'overview' ? 'page' : undefined}
        onClick={handleOverview}
      >
        <BarChart3 size={19} strokeWidth={1.8} aria-hidden="true" />
        <span>Tổng quan</span>
      </button>

      <button
        type="button"
        className={`mobile-bottom-nav-item${!sidebarOpen && currentView === 'memories' ? ' is-active' : ''}`}
        disabled={!hasStats}
        aria-current={!sidebarOpen && currentView === 'memories' ? 'page' : undefined}
        onClick={() => onChangeView?.('memories')}
      >
        <CalendarDays size={19} strokeWidth={1.8} aria-hidden="true" />
        <span>Lịch kỷ niệm</span>
      </button>

      <button
        type="button"
        className="mobile-bottom-nav-item"
        onClick={onOpenTranscript}
      >
        <MessageSquareText size={19} strokeWidth={1.8} aria-hidden="true" />
        <span>Tin nhắn</span>
      </button>
    </nav>
  );
}
