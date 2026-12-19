import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ROLE_LABEL, useAuth } from '../auth.jsx';
import { useTheme } from '../theme.jsx';
import { api } from '../api.js';
import { Avatar, Icon } from './ui.jsx';
import ChatWidget from './ChatWidget.jsx';

// Separate navigation per role. Every page is also protected on the server.
const NAV = {
  student: [
    { section: 'Overview' },
    { to: '/student/dashboard', label: 'Dashboard', icon: Icon.dashboard },
    { to: '/student/exams', label: 'Examinations', icon: Icon.exams },
    { section: 'Performance' },
    { to: '/student/performance', label: 'My performance', icon: Icon.chartLine },
    { to: '/student/history', label: 'Results & reports', icon: Icon.results },
    { to: '/student/analytics', label: 'Topic insights', icon: Icon.target },
    { section: 'Tools' },
    { to: '/student/camera-check', label: 'System check', icon: Icon.camera },
  ],
  admin: [
    { section: 'Overview' },
    { to: '/admin/dashboard', label: 'Dashboard', icon: Icon.dashboard },
    { to: '/admin/insights', label: 'Analytics', icon: Icon.chartLine },
    { section: 'Examinations' },
    { to: '/admin/exams', label: 'Examinations', icon: Icon.exams },
    { to: '/admin/results', label: 'Results', icon: Icon.results },
    { to: '/admin/analytics', label: 'Exam reports', icon: Icon.chart },
    { to: '/admin/reports', label: 'Email reports', icon: Icon.mail },
    { section: 'Proctoring' },
    { to: '/admin/proctoring', label: 'Violation monitoring', icon: Icon.shield, badge: 'reviews' },
    { to: '/admin/face', label: 'Face recognition', icon: Icon.user },
    { to: '/admin/camera-check', label: 'Camera check', icon: Icon.camera },
    { section: 'People' },
    { to: '/admin/candidates', label: 'Candidates', icon: Icon.users },
    { to: '/admin/academic', label: 'Academic structure', icon: Icon.building, allAccess: true },
  ],
  management: [
    { section: 'Overview' },
    { to: '/management/dashboard', label: 'Dashboard', icon: Icon.dashboard },
    { to: '/management/analytics', label: 'Institution analytics', icon: Icon.chartLine },
    { section: 'Faculty' },
    { to: '/management/approvals', label: 'Faculty approvals', icon: Icon.checkCircle, badge: 'faculty' },
    { to: '/management/faculty', label: 'Faculty accounts', icon: Icon.briefcase },
    { to: '/management/subjects', label: 'Subjects & faculty', icon: Icon.exams },
    { to: '/management/requests', label: 'Account requests', icon: Icon.inbox, badge: 'requests' },
    { section: 'Examinations' },
    { to: '/admin/exams', label: 'Examinations', icon: Icon.exams },
    { to: '/admin/results', label: 'Results', icon: Icon.results },
    { to: '/admin/proctoring', label: 'Violation monitoring', icon: Icon.shield, badge: 'reviews' },
    { to: '/admin/reports', label: 'Email reports', icon: Icon.mail },
    { section: 'Institution' },
    { to: '/admin/candidates', label: 'Students', icon: Icon.users },
    { to: '/admin/academic', label: 'Academic structure', icon: Icon.building },
    { to: '/management/announcements', label: 'Announcements', icon: Icon.megaphone },
    { to: '/management/audit', label: 'Audit log', icon: Icon.list },
  ],
};
const SUBTITLE = { student: 'Student Portal', admin: 'Faculty Console', management: 'Management Console' };

function useOutside(ref, onOut) {
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onOut(); };
    const k = (e) => e.key === 'Escape' && onOut();
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [ref, onOut]);
}

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

function Notifications() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ items: [], unread: 0 });
  const ref = useRef(null);
  const navigate = useNavigate();
  const close = useCallback(() => setOpen(false), []);
  useOutside(ref, close);
  const load = useCallback(() => api('/profile/notifications').then(setData).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  const readAll = async () => { await api('/profile/notifications/read', { method: 'POST', body: {} }).catch(() => {}); load(); };
  const openItem = async (n) => {
    if (!n.read) api('/profile/notifications/read', { method: 'POST', body: { ids: [n._id] } }).then(load).catch(() => {});
    setOpen(false);
    if (n.link && n.link.startsWith('/') && !n.link.startsWith('/login')) navigate(n.link);
  };
  return (
    <div className="dropdown-wrap" ref={ref}>
      <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label={`Notifications${data.unread ? ` (${data.unread} unread)` : ''}`} aria-expanded={open}>
        {Icon.bell}{data.unread > 0 && <span className="dot-badge">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
      {open && (
        <div className="dropdown wide" role="menu">
          <div className="dropdown-head row between"><strong>Notifications</strong>{data.unread > 0 && <button className="btn btn-ghost btn-sm" onClick={readAll}>Mark all read</button>}</div>
          <div className="notif-list">
            {data.items.length === 0 && <div className="empty small">You're all caught up.</div>}
            {data.items.map((n) => (
              <div key={n._id} className={`notif ${n.read ? '' : 'unread'}`} onClick={() => openItem(n)} role="menuitem" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && openItem(n)}>
                <span className="ndot" />
                <div><b>{n.title}</b>{n.body && <p>{n.body.length > 140 ? `${n.body.slice(0, 140)}…` : n.body}</p>}<time>{ago(n.createdAt)}</time></div>
              </div>
            ))}
          </div>
          <div className="dropdown-sep" />
          <Link className="dropdown-item" to="/notifications" onClick={() => setOpen(false)}>{Icon.inbox} View all · notification settings</Link>
        </div>
      )}
    </div>
  );
}

function ProfileMenu({ user, onLogout }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const { pref, setTheme } = useTheme();
  const close = useCallback(() => setOpen(false), []);
  useOutside(ref, close);
  const sub = user.role === 'student' ? user.studentId : user.designation || ROLE_LABEL[user.role];
  return (
    <div className="dropdown-wrap" ref={ref}>
      <button className="profile-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Avatar user={user} />
        <span className="who"><b>{user.name}</b><span>{sub}</span></span>
      </button>
      {open && (
        <div className="dropdown" role="menu">
          <div className="dropdown-head">
            <div className="person"><Avatar user={user} size="md" /><div style={{ minWidth: 0 }}><b style={{ display: 'block', color: 'var(--heading)' }}>{user.name}</b><span className="xs muted">{user.email || user.username}</span></div></div>
            <div className="mt-s"><span className="badge badge-violet">{ROLE_LABEL[user.role]}</span>{user.demo && <span className="badge badge-amber" style={{ marginLeft: 6 }}>Demo account</span>}</div>
          </div>
          <Link className="dropdown-item" to="/profile" onClick={close} role="menuitem">{Icon.user} My profile</Link>
          <Link className="dropdown-item" to="/settings" onClick={close} role="menuitem">{Icon.settings} Settings</Link>
          <Link className="dropdown-item" to="/settings?tab=security" onClick={close} role="menuitem">{Icon.key} Change password</Link>
          <div className="dropdown-sep" />
          <div className="xs muted" style={{ padding: '4px 12px' }}>Theme</div>
          <div className="theme-switch" role="group" aria-label="Theme">
            {[['light', 'Light', Icon.sun], ['dark', 'Dark', Icon.moon], ['system', 'System', Icon.monitor]].map(([k, l, ic]) => (
              <button key={k} className={pref === k ? 'on' : ''} onClick={() => setTheme(k)} aria-pressed={pref === k}>{ic}{l}</button>
            ))}
          </div>
          <div className="dropdown-sep" />
          <button className="dropdown-item danger" onClick={onLogout} role="menuitem">{Icon.logout} Log out</button>
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [storage, setStorage] = useState(null);
  const [badges, setBadges] = useState({});
  const staff = user.role !== 'student';

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!staff) return;
    fetch('/api/health').then((r) => r.json()).then((h) => setStorage(h.db)).catch(() => setStorage({ connected: false, warning: 'Cannot reach the server.' }));
    api('/analytics/overview').then((o) => setBadges((b) => ({ ...b, reviews: o.totals.pendingReviews || 0 }))).catch(() => {});
    if (user.role === 'management') {
      api('/management/faculty?status=pending').then((r) => setBadges((b) => ({ ...b, faculty: r.counts.pending || 0 }))).catch(() => {});
      api('/management/requests').then((r) => setBadges((b) => ({ ...b, requests: r.length || 0 }))).catch(() => {});
    }
  }, [staff, user.role, location.pathname]);

  const onLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };
  const items = NAV[user.role].filter((n) => !n.allAccess || user.access?.accessScope === 'all');
  const current = items.filter((n) => n.to && location.pathname.startsWith(n.to)).sort((a, b) => b.to.length - a.to.length)[0];
  const pageTitle = current?.label || { '/profile': 'My profile', '/settings': 'Settings', '/notifications': 'Notifications' }[location.pathname] || '';

  return (
    <div className="shell">
      <div className={`backdrop ${open ? 'open' : ''}`} onClick={() => setOpen(false)} />
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Sidebar">
        <Link to="/" className="brand">
          <div className="brand-mark">{Icon.logo}</div>
          <div>
            <div className="brand-name">ProctorExam</div>
            <div className="brand-sub">{SUBTITLE[user.role]}</div>
          </div>
        </Link>
        <nav className="nav" aria-label="Main">
          {items.map((n, i) => (n.section ? <div className="nav-section" key={`s${i}`}>{n.section}</div> : (
            <NavLink key={n.to} to={n.to} className={({ isActive }) => (isActive ? 'active' : '')}>
              {n.icon}<span>{n.label}</span>
              {n.badge && badges[n.badge] > 0 && <span className="count">{badges[n.badge]}</span>}
            </NavLink>
          )))}
        </nav>
        <div className="sidebar-foot">
          <div>{user.role === 'admin' ? (user.access?.accessScope === 'all' ? 'Access: all departments' : `Access: ${user.access?.assignments?.map((a) => `${a.departmentCode}${a.sectionName ? `-${a.sectionName}` : ''}`).join(', ') || 'no classes assigned'}`) : user.role === 'management' ? 'Institution-wide access' : user.academic ? `${user.academic.departmentCode}-${user.academic.sectionName} · ${user.academic.batchLabel || ''}` : ''}</div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen((o) => !o)} aria-label="Open menu">{Icon.menu}</button>
          <div>
            <div className="topbar-crumb">{SUBTITLE[user.role]}</div>
            <div className="topbar-title">{pageTitle}</div>
          </div>
          <div className="topbar-right">
            <Notifications />
            <ProfileMenu user={user} onLogout={onLogout} />
          </div>
        </header>
        {user.demo && <div className="demo-banner" role="status"><strong>Demo account</strong> — for demonstrations only. Data you create here is visible to anyone using the demo logins.</div>}
        {storage?.mode === 'json' && (
          <div className="storage-banner" role="status">
            <strong>Local demo mode:</strong> data is stored in a local file on the server, not in MySQL. Run <span className="mono">npm run setup</span> (or set the <span className="mono">MYSQL_*</span> values in <span className="mono">server/.env</span>) and restart to use MySQL.
          </div>
        )}
        {storage && storage.connected === false && (
          <div className="storage-banner error" role="alert"><strong>Database unavailable:</strong> {storage.warning}</div>
        )}
        <main className="content" key={location.pathname}><Outlet /></main>
        <ChatWidget />
      </div>
    </div>
  );
}
