<script setup lang="ts">
import { ref } from 'vue';
import type { ControlledPathResult } from '@contracts';
import { invoke } from '../lib/bridge';
import UiPresentedError from '../ui/UiPresentedError.vue';
import UiDisclosure from '../ui/UiDisclosure.vue';
import { useScopedAction } from './evidence/useScopedAction';
import { useWorkspace } from '../stores/workspace';

const store = useWorkspace();
const path = ref('');
const observed = ref<ControlledPathResult>();
const feedback = ref('');
const { pending, error, isActive, act } = useScopedAction();

function inspect() {
  return act(async () => {
    observed.value = undefined;
    feedback.value = '';
    const result = await invoke<ControlledPathResult>({
      operation: 'system.pathsGet',
      path: path.value,
    });
    if (isActive()) observed.value = result;
  });
}
function reveal() {
  return act(async () => {
    feedback.value = '';
    await invoke({ operation: 'system.pathsReveal', target: 'workspace' });
    if (isActive()) feedback.value = '已向系统文件管理器提交定位请求。';
  });
}
</script>

<template>
  <section class="panel controlled-paths" aria-label="受控工作区路径">
    <UiDisclosure title="受控工作区路径">
      <p class="muted">
        只读查询工作区内的路径。定位按钮只接受工作区根目录，不打开检材或报告中的路径。
      </p>
      <form class="path-actions" @submit.prevent="inspect">
        <label
          >工作区相对路径 <input v-model="path" placeholder="留空查询工作区根目录" maxlength="4096"
        /></label>
        <button type="submit" class="button small" :disabled="pending">查询路径</button>
        <button type="button" class="button small" :disabled="pending" @click="reveal">
          定位工作区目录
        </button>
      </form>
      <p v-if="store.workspace?.environment.platform !== 'win32'" class="muted">
        此平台的固定引擎不能报告文件管理器是否打开；可复制下方的工作区路径。
      </p>
      <code v-if="observed?.path !== store.workspace?.environment.dataRoot" class="path-result">{{
        store.workspace?.environment.dataRoot
      }}</code>
      <p v-if="observed" role="status">
        {{
          !observed.exists
            ? '路径不存在'
            : observed.isSymlink
              ? '符号链接（未跟随）'
              : observed.isDirectory
                ? '目录'
                : observed.isFile
                  ? '普通文件'
                  : '其他路径类型'
        }}
        <code class="path-result">{{ observed.path }}</code>
      </p>
      <p v-if="feedback" role="status">{{ feedback }}</p>
      <UiPresentedError v-if="error" :error="error" technical-details />
    </UiDisclosure>
  </section>
</template>

<style scoped>
.controlled-paths {
  margin-bottom: 16px;
}
.path-actions,
.path-actions label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.path-result {
  display: block;
  overflow-wrap: anywhere;
}
</style>
