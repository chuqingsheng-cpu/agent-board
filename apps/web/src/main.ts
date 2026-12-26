import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/dist/index.css';
import { createApp } from 'vue';
import App from './App.vue';
import { setUnauthorizedHandler } from './api/http';
import { router } from './router';
import { disconnectStream } from './store';
import './theme.css';

setUnauthorizedHandler(() => {
  disconnectStream();
  const back = router.currentRoute.value.fullPath;
  if (!back.startsWith('/login')) void router.push({ path: '/login', query: { back } });
});

createApp(App).use(ElementPlus, { locale: zhCn }).use(router).mount('#app');
