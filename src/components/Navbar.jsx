import { useEffect, useState } from 'react';
import { Menu, Moon, Settings, ShieldCheck, Sun } from 'lucide-react';
import { applyTheme, readCurrentTheme } from '../utils/settings.js';
import { useI18n } from '../hooks/useI18n.js';

export default function Navbar({
  actionSlot,
  onToggleSidebar,
  showMenu = true,
  theme: controlledTheme,
  onToggleTheme,
  onOpenSettings,
  onGoHome,
}) {
  const { t } = useI18n();
  const [internalTheme, setInternalTheme] = useState(() => readCurrentTheme());
  const theme = controlledTheme || internalTheme;

  useEffect(() => {
    if (!controlledTheme) {
      setInternalTheme(readCurrentTheme());
    }
  }, [controlledTheme]);

  const toggleTheme = () => {
    if (onToggleTheme) {
      onToggleTheme();
      return;
    }
    const next = applyTheme(theme === 'dark' ? 'light' : 'dark');
    setInternalTheme(next);
  };

  return (
    <header className="app-navbar">
      {showMenu && (
        <button className="mobile-menu-button" type="button" aria-label={t('navbar.openSidebar')} onClick={onToggleSidebar}>
          <Menu size={19} aria-hidden="true" />
        </button>
      )}
      <a
        className="brand"
        href="#home"
        aria-label={t('navbar.brandAria')}
        onClick={onGoHome ? (event) => {
          event.preventDefault();
          onGoHome();
        } : undefined}
      >
        <span className="brand-mark" aria-hidden="true">h</span>
        <span>hồi âm</span>
      </a>
      <div className="navbar-right">
        <div className="privacy-label">
          <ShieldCheck size={16} strokeWidth={1.7} aria-hidden="true" />
          <span>{t('navbar.privacyLabel')}</span>
        </div>
        <button
          className="theme-toggle-button"
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? t('navbar.switchToLight') : t('navbar.switchToDark')}
          title={theme === 'dark' ? t('navbar.switchToLight') : t('navbar.switchToDark')}
        >
          {theme === 'dark' ? <Sun size={17} strokeWidth={1.8} aria-hidden="true" /> : <Moon size={17} strokeWidth={1.8} aria-hidden="true" />}
        </button>
        {onOpenSettings && (
          <button
            className="settings-toggle-button"
            type="button"
            onClick={onOpenSettings}
            aria-label={t('navbar.openSettings')}
            title={t('common.settings')}
          >
            <Settings size={17} strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
        {actionSlot}
      </div>
    </header>
  );
}
