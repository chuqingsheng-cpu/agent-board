<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/api/http';

/** 登录页（设计稿第 11 节）。 */
const router = useRouter();
const route = useRoute();
const form = reactive({ username: 'admin', password: '' });
const error = ref('');
const busy = ref(false);

async function submit() {
  busy.value = true;
  error.value = '';
  try {
    await api('/api/admin/login', { body: form });
    const back =
      typeof route.query.back === 'string' && route.query.back.startsWith('/')
        ? route.query.back
        : '/';
    void router.replace(back);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wrap">
    <form class="ab-card box" @submit.prevent="submit">
      <div class="logo"><span class="mk">AB</span>Agent 公告板</div>
      <label>账号</label>
      <el-input v-model="form.username" autocomplete="username" />
      <label>密码</label>
      <el-input
        v-model="form.password"
        type="password"
        autocomplete="current-password"
        show-password
      />
      <div v-if="error" class="err">{{ error }}</div>
      <el-button type="primary" native-type="submit" :loading="busy" class="btn">登录</el-button>
      <div class="muted small">连续输错 5 次锁 15 分钟</div>
    </form>
  </div>
</template>

<style scoped>
.wrap {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(160deg, #eef1ff, #f4f6f9);
  padding: 16px;
}
.box {
  width: 320px;
  padding: 24px;
}
.logo {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  margin-bottom: 14px;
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
label {
  display: block;
  font-size: 12px;
  color: var(--ab-sub);
  margin: 10px 0 4px;
}
.err {
  color: var(--ab-s-blocked);
  font-size: 13px;
  margin-top: 10px;
}
.btn {
  width: 100%;
  margin: 14px 0 10px;
}
</style>
