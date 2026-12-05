import './styles/index.css';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { startAppBootstrap } from './composables/useAppBootstrap';
import { createOperatorRouter } from './router';
import { useWorkspaceRouteStore } from './stores/workspaceRoute';

async function startOperatorApp(): Promise<void> {
  const router = createOperatorRouter();

  // Expose router for browser smoke inspection.
  (window as unknown as Record<string, unknown>).__vueRouter = router;

  const app = createApp(App);
  const pinia = createPinia();

  app.use(pinia);
  app.use(router);
  await router.isReady();
  useWorkspaceRouteStore().registerRouterListener(router);
  startAppBootstrap();
  app.mount('#app');
}

void startOperatorApp();
