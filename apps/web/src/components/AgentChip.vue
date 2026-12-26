<script setup lang="ts">
import { computed } from 'vue';
import { avatarColor } from '@/status';

const props = withDefaults(defineProps<{ id: string; name: string; showName?: boolean }>(), {
  showName: true,
});
const color = computed(() => avatarColor(props.id));
</script>

<template>
  <span class="ag" :title="name">
    <i :style="{ background: color }">{{ name.slice(0, 1).toUpperCase() }}</i>
    <span v-if="showName" class="n">{{ name }}</span>
  </span>
</template>

<style scoped>
.ag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  white-space: nowrap;
  min-width: 0;
}
.ag i {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  color: #fff;
  font-style: normal;
  font-size: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.n {
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
