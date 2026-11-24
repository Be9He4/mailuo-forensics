<script setup lang="ts">
import { ref, shallowRef } from 'vue';
import { FolderOpen } from '@lucide/vue';
import type { EvidenceRecord } from '../../../../../packages/contracts/src/index';
import { bridge } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';

import UiDialog from '../../ui/UiDialog.vue';

const emit = defineEmits<{ added: [record: EvidenceRecord] }>();

const store = useWorkspace();
const addOpen = ref(false);
const dialogOpener = shallowRef<HTMLElement>();
const sourcePath = ref('');
const nativeMode = ref(false);

async function open(native: boolean, event: MouseEvent) {
  dialogOpener.value = event.currentTarget as HTMLElement;
  store.error = '';
  nativeMode.value = native;
  sourcePath.value = '';
  const value = native ? await bridge.chooseEvidenceFile() : await bridge.chooseDirectory();
  if (value) sourcePath.value = value;
  addOpen.value = true;
}

async function chooseNativeDirectory() {
  const value = await bridge.chooseDirectory();
  if (value) sourcePath.value = value;
}

async function submit() {
  if (store.loading) return;
  const record = await store.run<EvidenceRecord>({
    operation: nativeMode.value ? 'evidence.addNative' : 'evidence.addDirectory',
    caseId: store.activeCaseId,
    path: sourcePath.value,
  });
  if (record) {
    addOpen.value = false;
    emit('added', record);
  }
}

defineExpose({ open });
</script>

<template>
  <UiDialog
    v-if="addOpen"
    :title="nativeMode ? '打开原生检材' : '登记文件夹检材'"
    :busy="store.loading"
    :return-focus="dialogOpener"
    @dismiss="addOpen = false"
  >
    <template #icon><FolderOpen :size="22" /></template>
    <template #description
      >登记源位置，不复制或修改原文件。工作目录与检材目录不能相互包含。</template
    >
    <template #default="{ dismiss }">
      <form @submit.prevent="submit">
        <label for="evidence-path">本机绝对路径</label>
        <input
          id="evidence-path"
          v-model="sourcePath"
          required
          autofocus
          class="input mono"
          placeholder="选择或输入源文件夹路径"
        />
        <small class="muted">
          路径指向运行应用服务的机器。原生入口允许普通镜像文件或逻辑目录。
        </small>
        <button
          v-if="nativeMode"
          :disabled="store.loading"
          type="button"
          class="button small"
          style="margin-top: 8px"
          @click="chooseNativeDirectory"
        >
          选择逻辑目录
        </button>
        <p v-if="store.error" class="inline-error" role="alert">{{ store.error }}</p>
        <div class="modal-actions">
          <button type="button" class="button" @click="dismiss" :disabled="store.loading">
            取消
          </button>
          <button class="button primary" :disabled="store.loading || !sourcePath.trim()">
            登记检材
          </button>
        </div>
      </form>
    </template>
  </UiDialog>
</template>
