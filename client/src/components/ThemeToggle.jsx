// Compact Light / Dark / System toggle for public pages (signed-in users also have it in the
// profile menu and on the Settings page).
import { useTheme } from '../theme.jsx';
import { Icon } from './ui.jsx';

const NEXT = { light: 'dark', dark: 'system', system: 'light' };
const LABEL = { light: 'Light theme', dark: 'Dark theme', system: 'System theme' };

export default function ThemeToggle() {
  const { pref, setTheme } = useTheme();
  const icon = pref === 'light' ? Icon.sun : pref === 'dark' ? Icon.moon : Icon.monitor;
  return (
    <button type="button" className="icon-btn" onClick={() => setTheme(NEXT[pref])} title={`${LABEL[pref]} — click to change`} aria-label={`${LABEL[pref]}. Change theme`}>{icon}</button>
  );
}
