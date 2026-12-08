// Entry point: stock Bootstrap styles, the auto/light/dark theme, the shell and
// its pages, then reconnect to a logger the browser already has permission for.

import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.min.css';
import { Popover } from 'bootstrap';
import { createApp } from 'vue';
import App from './App.vue';
import { applyThemeToAll } from './ui/charts';
import { DataPage } from './ui/data';
import { DevicePage } from './ui/device';
import { LivePage } from './ui/live';
import { OverviewPage } from './ui/overview';
import { RecordingPage } from './ui/recording';
import { ServicePage } from './ui/service';
import { Shell } from './ui/shell';

// The version in the top bar, linking to the commit this page was built from.
if (__APP_VERSION__) {
  const v = document.getElementById('app-version') as HTMLAnchorElement;
  v.textContent = __APP_VERSION__.version;
  v.href = `https://github.com/Kusnierz-Maciej/termio-log/tree/${__APP_VERSION__.commit}`;
  const { ahead, commit } = __APP_VERSION__;
  v.title = ahead
    ? `${ahead} commit${ahead === 1 ? '' : 's'} after the ${__APP_VERSION__.version.split('+')[0]} release (commit ${commit})`
    : `Release build (commit ${commit})`;
  v.classList.remove('d-none');
}

// Theme: auto (follows the system), light or dark, chosen with the top-bar button and kept in
// localStorage. Each click moves to the next choice.
type ThemeChoice = 'auto' | 'light' | 'dark';
const THEMES: Record<ThemeChoice, { icon: string; label: string }> = {
  auto: { icon: 'bi-circle-half', label: 'Auto (follows the system)' },
  light: { icon: 'bi-sun-fill', label: 'Light' },
  dark: { icon: 'bi-moon-stars-fill', label: 'Dark' },
};
const ORDER: ThemeChoice[] = ['auto', 'light', 'dark'];
const saved = localStorage.getItem('termiolog.theme');
let theme: ThemeChoice = ORDER.includes(saved as ThemeChoice) ? (saved as ThemeChoice) : 'auto';
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const themeBtn = document.getElementById('btn-theme') as HTMLButtonElement;
const applyTheme = () => {
  const effective = theme === 'auto' ? (dark.matches ? 'dark' : 'light') : theme;
  document.documentElement.setAttribute('data-bs-theme', effective);
  const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
  themeBtn.innerHTML = `<i class="bi ${THEMES[theme].icon}"></i>`;
  themeBtn.title = `Theme: ${THEMES[theme].label}. Click for ${THEMES[next].label.toLowerCase()}.`;
  themeBtn.setAttribute('aria-label', themeBtn.title);
  applyThemeToAll();
};
applyTheme();
dark.addEventListener('change', applyTheme);
themeBtn.addEventListener('click', () => {
  theme = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
  if (theme === 'auto') localStorage.removeItem('termiolog.theme');
  else localStorage.setItem('termiolog.theme', theme);
  applyTheme();
});

const shell = new Shell();
shell.register([
  new OverviewPage(shell),
  new LivePage(shell),
  new RecordingPage(shell),
  new DataPage(shell),
  new DevicePage(shell),
  new ServicePage(shell),
]);
void shell.navigate(location.hash.slice(1) || 'overview');
// ?demo starts Demo mode (a link for trying the page without a logger): temperature + humidity,
// or ?demo=temp for the temperature-only model. Otherwise reopen a logger the browser already has
// permission for.
const demo = new URLSearchParams(location.search).get('demo');
if (demo !== null) void shell.guard(shell.session.useDemo(demo === 'temp' ? 'temp' : 'temp-hum'));
else void shell.guard(shell.session.resumeKnown());

// The ⓘ buttons next to panel titles: help in a popover, closed by clicking elsewhere.
document.querySelectorAll('[data-bs-toggle="popover"]').forEach((el) => new Popover(el));

// Vue rewrite, phase 1 spike: one component mounted next to the old UI (docs/vue-rewrite-plan.md).
createApp(App, { label: 'Vue' }).mount('#vue-app');
