import { BarChart3, CalendarDays, MessageSquareText, PanelLeft } from 'lucide-react';
import { useI18n } from '../hooks/useI18n.js';

export default function MobileBottomNav({
  currentView = 'overview',
  onChangeView,
  onOpenSidebar,
  sidebarOpen = false,
  onOpenTranscript,
  hasStats = true,
}) {
  const { t } = useI18n();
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
    <nav className="mobile-bottom-nav" aria-label={t('mobileNav.aria')}>
      <button
        type="button"
        className={`mobile-bottom-nav-item${sidebarOpen ? ' is-active' : ''}`}
        aria-expanded={sidebarOpen}
        onClick={onOpenSidebar}
      >
        <PanelLeft size={19} strokeWidth={1.8} aria-hidden="true" />
        <span>{t('mobileNav.conversations')}</span>
      </button>

      <button
        type="button"
        className={`mobile-bottom-nav-item${!sidebarOpen && currentView === 'overview' ? ' is-active' : ''}`}
        aria-current={!sidebarOpen && currentView === 'overview' ? 'page' : undefined}
        onClick={handleOverview}
      >
        <BarChart3 size={19} strokeWidth={1.8} aria-hidden="true" />
        <span>{t('mobileNav.overview')}</span>
      </button>

      <button
        type="button"
        className={`mobile-bottom-nav-item${!sidebarOpen && currentView === 'memories' ? ' is-active' : ''}`}
        disabled={!hasStats}
        aria-current={!sidebarOpen && currentView === 'memories' ? 'page' : undefined}
        onClick={() => onChangeView?.('memories')}
      >
        <CalendarDays size={19} strokeWidth={1.8} aria-hidden="true" />
        <span>{t('mobileNav.memories')}</span>
      </button>

      <button
        type="button"
        className="mobile-bottom-nav-item"
        onClick={onOpenTranscript}
      >
        <MessageSquareText size={19} strokeWidth={1.8} aria-hidden="true" />
        <span>{t('mobileNav.messages')}</span>
      </button>
    </nav>
  );
}
