import { createRouter, createWebHistory } from 'vue-router';
import AgentsPage from './pages/AgentsPage.vue';
import BoardPage from './pages/BoardPage.vue';
import LoginPage from './pages/LoginPage.vue';
import OverviewPage from './pages/OverviewPage.vue';
import PlaceholderPage from './pages/PlaceholderPage.vue';
import ProjectsPage from './pages/ProjectsPage.vue';
import ReviewPage from './pages/ReviewPage.vue';

export const routes = [
  { path: '/login', component: LoginPage },
  { path: '/', component: OverviewPage },
  { path: '/p/:id', component: BoardPage },
  { path: '/review', component: ReviewPage },
  { path: '/agents', component: AgentsPage },
  { path: '/projects', component: ProjectsPage },
  { path: '/connect', component: PlaceholderPage, props: { title: '接入说明', step: '9' } },
  { path: '/:rest(.*)', redirect: '/' },
];

export const router = createRouter({ history: createWebHistory(), routes });
