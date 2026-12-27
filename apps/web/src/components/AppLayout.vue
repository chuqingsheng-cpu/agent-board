<script setup lang="ts">
import { ElMessageBox } from 'element-plus';
import { computed, onMounted, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/api/http';
import { PROJECT_STATE } from '@/status';
import {
  board,
  connectStream,
  disconnectStream,
  live,
  realtimeMode,
  loadOverview,
  newTask,
  openNewTask,
  setToasts,
  toastsOn,
} from '@/store';
import TaskForm from './TaskForm.vue';

/** 整体框架：左侧导航（含项目列表和状态点）+ 顶栏；手机上左侧栏变底部标签栏（设计稿第 1、10 节）。 */
defineProps<{ title: string }>();
const route = useRoute();
const router = useRouter();

onMounted(() => {
  void loadOverview();
  connectStream();
});
onUnmounted(disconnectStream);

const reviewCount = computed(() => board.overview?.totals.review ?? 0);
const askCount = computed(() => board.overview?.totals.asking ?? 0);
const badgeOf = (key?: 'review' | 'ask') =>
  key === 'review' ? reviewCount.value : key === 'ask' ? askCount.value : 0;
const projects = computed(() => board.overview?.projects ?? []);

function projectHint(p: (typeof projects.value)[number]) {
  if (p.state === 'paused') return '暂停';
  if (p.counts.blocked) return `${p.counts.blocked} 受阻`;
  if (p.counts.review) return `${p.counts.review} 待审`;
  if (p.counts.inProgress) return `${p.counts.inProgress} 进行中`;
  return '';
}

const NAV = [
  { to: '/', label: '项目总览', icon: '▦' },
  { to: '/questions', label: '等你确认', icon: '❓', badge: 'ask' as const },
  { to: '/review', label: '审核队列', icon: '✓', badge: 'review' as const },
  { to: '/agents', label: 'Agents', icon: '◎' },
];
const NAV_BOTTOM = [
  { to: '/projects', label: '项目管理', icon: '⚙' },
  { to: '/connect', label: '接入说明', icon: '⌘' },
];
const isOn = (to: string) => (to === '/' ? route.path === '/' : route.path.startsWith(to));

async function logout() {
  await api('/api/admin/logout', { body: {} });
  disconnectStream();
  void router.push('/login');
}
async function toggleToasts() {
  setToasts(!toastsOn.value);
  await ElMessageBox.alert(
    toastsOn.value ? 'agent 领取、完成任务时会弹提示' : '不再弹 agent 动作提示',
    '提示设置',
    {
      confirmButtonText: '好',
    },
  );
}
</script>

<template>
  <div class="app">
    <aside class="side">
      <div class="logo"><span class="mk">AB</span>Agent 公告板</div>
      <router-link v-for="n in NAV" :key="n.to" :to="n.to" class="nav" :class="{ on: isOn(n.to) }">
        <span class="ic">{{ n.icon }}</span>{{ n.label }}
        <span v-if="badgeOf(n.badge)" class="cnt" :class="n.badge">{{ badgeOf(n.badge) }}</span>
      </router-link>
      <div class="sg">项目</div>
      <router-link
        v-for="p in projects"
        :key="p.id"
        :to="`/p/${p.id}`"
        class="pnav"
        :class="{ on: route.params.id === p.id, muted: p.state === 'paused' }"
        data-test="side-project"
      >
        <span class="dot" :style="{ background: PROJECT_STATE[p.state].color }" />
        <span class="pn">{{ p.name }}</span><span class="cnt">{{ projectHint(p) }}</span>
      </router-link>
      <div v-if="!projects.length && !board.loading" class="muted small empty">还没有项目</div>
      <div class="grow" />
      <router-link
        v-for="n in NAV_BOTTOM"
        :key="n.to"
        :to="n.to"
        class="nav"
        :class="{ on: isOn(n.to) }"
      >
        <span class="ic">{{ n.icon }}</span>{{ n.label }}
      </router-link>
    </aside>

    <div class="main">
      <header class="top">
        <h3>{{ title }}</h3>
        <slot name="top" />
        <el-button
          type="primary"
          class="new"
          data-test="new-task"
          @click="openNewTask((route.params.id as string) || null)"
        >
          ＋ 新建任务
        </el-button>
        <span
          class="live"
          :class="{ off: !live }"
          :title="
            live
              ? realtimeMode === 'poll'
                ? '每 10 秒自动刷新'
                : '实时连接正常'
              : '连接断开，正在重连'
          "
        >
          <span class="dot" />{{
            live ? (realtimeMode === 'poll' ? '自动刷新' : '实时') : '重连中'
          }}
        </span>
        <el-dropdown trigger="click">
          <span class="avatar">我</span>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item @click="toggleToasts"
                >agent 动作提示：{{ toastsOn ? '开' : '关' }}</el-dropdown-item
              >
              <el-dropdown-item divided @click="logout">退出登录</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </header>
      <div v-if="!live && board.overview" class="banner">
        ⚠ 实时连接断开，正在重连… 页面上的数据可能不是最新的
      </div>
      <main class="body"><slot /></main>
    </div>

    <TaskForm v-model="newTask.open" :project-id="newTask.projectId" />

    <nav class="tabbar">
      <router-link to="/" :class="{ on: isOn('/') }">▦<br />总览</router-link>
      <router-link to="/questions" :class="{ on: isOn('/questions') }"
        >❓<br />确认 {{ askCount || '' }}</router-link
      >
      <router-link to="/review" :class="{ on: isOn('/review') }"
        >✓<br />审核 {{ reviewCount || '' }}</router-link
      >
      <router-link to="/agents" :class="{ on: isOn('/agents') }">◎<br />Agents</router-link>
      <router-link to="/projects" :class="{ on: isOn('/projects') }">⋯<br />更多</router-link>
    </nav>
  </div>
</template>

<style scoped>
.app {
  display: grid;
  grid-template-columns: 208px 1fr;
  min-height: 100vh;
}
.side {
  background: #fff;
  border-right: 1px solid var(--ab-line);
  padding: 14px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  position: sticky;
  top: 0;
  height: 100vh;
  overflow: auto;
}
.logo {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  padding: 2px 8px 14px;
}
.mk {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: var(--ab-brand);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
}
.nav,
.pnav {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 7px;
  color: var(--ab-sub);
  font-size: 13px;
}
.nav.on {
  background: var(--ab-brand-weak);
  color: #2f4ac0;
  font-weight: 600;
}
.nav .cnt {
  margin-left: auto;
  font-size: 11px;
  background: var(--ab-s-review);
  color: #fff;
  border-radius: 9px;
  padding: 0 6px;
  line-height: 17px;
}
.ic {
  width: 16px;
  text-align: center;
  opacity: 0.8;
}
.sg {
  font-size: 11px;
  color: var(--ab-muted);
  margin: 14px 10px 4px;
}
.pnav {
  color: var(--ab-ink);
  padding: 6px 10px;
}
.pnav.on {
  background: var(--ab-line2);
}
.pnav.muted {
  color: var(--ab-muted);
}
.pn {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pnav .cnt {
  margin-left: auto;
  font-size: 11px;
  color: var(--ab-muted);
  white-space: nowrap;
}
.empty {
  padding: 4px 10px;
}
.grow {
  flex: 1;
  min-height: 12px;
}
.main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.top {
  height: 52px;
  background: #fff;
  border-bottom: 1px solid var(--ab-line);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 18px;
  position: sticky;
  top: 0;
  z-index: 5;
}
.top h3 {
  margin: 0;
  font-size: 15px;
  white-space: nowrap;
}
.new {
  margin-left: auto;
}
.live {
  font-size: 12px;
  color: var(--ab-s-done);
  display: flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.live .dot {
  background: currentColor;
}
.live.off {
  color: var(--ab-s-review);
}
.avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: #dee2e6;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--ab-sub);
  cursor: pointer;
}
.banner {
  margin: 12px 18px 0;
  background: #fff4e6;
  border: 1px solid #ffd8a8;
  color: #a14b00;
  border-radius: 8px;
  padding: 8px 12px;
  font-size: 13px;
}
.body {
  padding: 18px;
  min-width: 0;
}
.tabbar {
  display: none;
}
@media (max-width: 767px) {
  .app {
    grid-template-columns: 1fr;
    padding-bottom: 64px;
  }
  .side {
    display: none;
  }
  .body {
    padding: 12px;
  }
  .tabbar {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    background: #fff;
    border-top: 1px solid var(--ab-line);
    text-align: center;
    font-size: 11px;
    padding: 8px 0 14px;
    z-index: 10;
  }
  .tabbar a {
    color: var(--ab-muted);
  }
  .tabbar a.on {
    color: var(--ab-brand);
    font-weight: 600;
  }
}
</style>
