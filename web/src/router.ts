// The pages, one route each, in the hash (#/overview, …) so the single-file page works anywhere.
// Each route's meta gives the navigation its title and icon, and says when the page is usable.

import { createRouter, createWebHashHistory, type RouteRecordRaw, type Router } from 'vue-router';
import { useShell } from './composables/shell';
import DataPage from './pages/DataPage.vue';
import DevicePage from './pages/DevicePage.vue';
import LivePage from './pages/LivePage.vue';
import OverviewPage from './pages/OverviewPage.vue';
import RecordingPage from './pages/RecordingPage.vue';
import ServicePage from './pages/ServicePage.vue';

declare module 'vue-router' {
  interface RouteMeta {
    title: string;
    /** Bootstrap Icons name, e.g. "speedometer2". */
    icon: string;
    /** Usable without a working connection, once a logger or Demo was chosen (link test, CSV). */
    worksDisconnected?: boolean;
    /** Usable with no logger chosen at all (Data: open and save CSV files). */
    worksWithoutLogger?: boolean;
  }
}

export const pageRoutes: RouteRecordRaw[] = [
  { path: '/overview', name: 'overview', component: OverviewPage, meta: { title: 'Overview', icon: 'speedometer2' } },
  { path: '/live', name: 'live', component: LivePage, meta: { title: 'Live', icon: 'thermometer-half' } },
  { path: '/recording', name: 'recording', component: RecordingPage, meta: { title: 'Recording', icon: 'record-circle' } },
  {
    path: '/data',
    name: 'data',
    component: DataPage,
    meta: { title: 'Data', icon: 'graph-up', worksDisconnected: true, worksWithoutLogger: true },
  },
  { path: '/device', name: 'device', component: DevicePage, meta: { title: 'Device', icon: 'cpu' } },
  {
    path: '/service',
    name: 'service',
    component: ServicePage,
    meta: { title: 'Service', icon: 'tools', worksDisconnected: true, worksWithoutLogger: true },
  },
];

/** Links from before the rewrite used #live; the router's form is #/live. */
export function upgradeOldHash(loc: Location = location) {
  if (/^#[a-z]+$/.test(loc.hash)) history.replaceState(null, '', `${loc.pathname}${loc.search}#/${loc.hash.slice(1)}`);
}

export function createAppRouter(history = createWebHashHistory()): Router {
  const router = createRouter({
    history,
    routes: [...pageRoutes, { path: '/:other(.*)*', redirect: '/overview' }],
  });
  // Leaving a page with unsaved edits asks first.
  router.beforeEach((_to, from) => (from.meta.title ? useShell().confirmLeave(from.meta.title) : true));
  return router;
}
