// Entry point: stock Bootstrap styles, the light/dark theme following the system, the shell and
// its pages, then reconnect to a logger the browser already has permission for.

import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.min.css';
import { Popover } from 'bootstrap';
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

const dark = window.matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => {
  document.documentElement.setAttribute('data-bs-theme', dark.matches ? 'dark' : 'light');
  applyThemeToAll();
};
applyTheme();
dark.addEventListener('change', applyTheme);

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
// ?demo starts Demo mode (a link for trying the page without a logger); otherwise reopen a
// logger the browser already has permission for.
if (new URLSearchParams(location.search).has('demo')) void shell.guard(shell.session.useDemo());
else void shell.guard(shell.session.resumeKnown());

// The ⓘ buttons next to panel titles: help in a popover, closed by clicking elsewhere.
document.querySelectorAll('[data-bs-toggle="popover"]').forEach((el) => new Popover(el));
