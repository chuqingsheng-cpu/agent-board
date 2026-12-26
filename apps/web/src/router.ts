import { createRouter, createWebHistory } from 'vue-router';
import BoardPage from './pages/BoardPage.vue';
import LoginPage from './pages/LoginPage.vue';
import OverviewPage from './pages/OverviewPage.vue';
import PlaceholderPage from './pages/PlaceholderPage.vue';

export const routes = [
  { path: '/login', component: LoginPage },
  { path: '/', component: OverviewPage },
  { path: '/p/:id', component: BoardPage },
  { path: '/review', component: PlaceholderPage, props: { title: '审核队列', step: '8' } },
  { path: '/agents', component: PlaceholderPage, props: { title: 'Agents', step: '8' } },
  { path: '/projects', component: PlaceholderPage, props: { title: '项目管理', step: '8' } },
  { path: '/connect', component: PlaceholderPage, props: { title: '接入说明', step: '9' } },
  { path: '/:rest(.*)', redirect: '/' },
];

export const router = createRouter({ history: createWebHistory(), routes });
