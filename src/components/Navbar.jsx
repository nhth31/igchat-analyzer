import { useEffect, useState } from 'react';
import { Menu, Moon, ShieldCheck, Sun } from 'lucide-react';

export default function Navbar({ actionSlot, onToggleSidebar, showMenu = true }) {
  const [theme, setTheme] = useState('dark');

  useEffect(() => {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    setTheme(current);
  }, []);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('hoi_am_theme', next);
    } catch {}
  };

  return (
    <header className="app-navbar">
      {showMenu && (
        <button className="mobile-menu-button" type="button" aria-label="Mở danh sách hội thoại" onClick={onToggleSidebar}>
          <Menu size={19} aria-hidden="true" />
        </button>
      )}
      <a className="brand" href="#home" aria-label="Hồi âm, trang chủ">
        <span className="brand-mark" aria-hidden="true">h</span>
        <span>hồi âm</span>
      </a>
      <div className="navbar-right">
        <div className="privacy-label">
          <ShieldCheck size={16} strokeWidth={1.7} aria-hidden="true" />
          <span>Dữ liệu ở lại trên thiết bị</span>
        </div>
        <button
          className="theme-toggle-button"
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'}
          title={theme === 'dark' ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'}
        >
          {theme === 'dark' ? <Sun size={17} strokeWidth={1.8} aria-hidden="true" /> : <Moon size={17} strokeWidth={1.8} aria-hidden="true" />}
        </button>
        {actionSlot}
      </div>
    </header>
  );
}
