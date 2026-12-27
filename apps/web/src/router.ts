import { createRouter, createWebHistory } from 'vue-router';
import AgentsPage from './pages/AgentsPage.vue';
import BoardPage from './pages/BoardPage.vue';
import ConnectPage from './pages/ConnectPage.vue';
import LoginPage from './pages/LoginPage.vue';
import OverviewPage from './pages/OverviewPage.vue';
import ProjectsPage from './pages/ProjectsPage.vue';
import QuestionsPage from './pages/QuestionsPage.vue';
import ReviewPage from './pages/ReviewPage.vue';

export const routes = [
  { path: '/login', component: LoginPage },
  { path: '/', component: OverviewPage },
  { path: '/p/:id', component: BoardPage },
  { path: '/questions', component: QuestionsPage },
  { path: '/review', component: ReviewPage },
  { path: '/agents', component: AgentsPage },
  { path: '/projects', component: ProjectsPage },
  { path: '/connect', component: ConnectPage },
  { path: '/:rest(.*)', redirect: '/' },
];

export const router = createRouter({ history: createWebHistory(), routes });
