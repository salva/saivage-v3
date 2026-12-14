import { createRouter, createWebHistory, type Router, type RouterHistory, type RouteRecordRaw } from 'vue-router';
import { effectiveFileRoot, isSourcePreview, rootForPath } from './router/files-route';

const Cockpit = () => import('./views/CockpitView.vue').then((module) => module.default);
const Files = () => import('./views/FilesView.vue').then((module) => module.default);
const System = () => import('./views/SystemView.vue').then((module) => module.default);
const NotFound = () => import('./views/NotFound.vue').then((module) => module.default);

const operatorRoutes: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: Cockpit },
  { path: '/cards', name: 'cards', component: Cockpit },
  { path: '/cards/:id', name: 'card-detail', component: Cockpit },
  { path: '/agents/:id', name: 'agent-detail', component: Cockpit },
  { path: '/files', name: 'files', component: Files },
  { path: '/system', name: 'system', component: System },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: NotFound },
];

export function createOperatorRouter(history: RouterHistory = createWebHistory()): Router {
  const router = createRouter({
    history,
    routes: operatorRoutes,
  });
  router.beforeEach((to) => {
    if (to.name !== 'files' || isSourcePreview(to.query)) return;
    const { path } = to.query;
    if (typeof path !== 'string' || path.length === 0) return;
    const pathRoot = rootForPath(path);
    if (pathRoot && pathRoot !== effectiveFileRoot(to.query)) {
      return { name: 'files', query: { root: pathRoot, path } };
    }
  });
  return router;
}
