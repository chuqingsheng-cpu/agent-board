<script setup lang="ts">
import AppLayout from '@/components/AppLayout.vue';

/** 还没做的页面先占位：看板和任务详情在 S7，审核、agents、项目管理在 S8，接入说明在 S9。 */
defineProps<{ title: string; step: string }>();
</script>

<template>
  <AppLayout :title="title">
    <el-empty :description="`${title}在实现计划第 ${step} 步做`" />
  </AppLayout>
</template>
