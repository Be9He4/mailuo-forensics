<script setup lang="ts">
import { ref } from 'vue';
import { FolderOpen } from '@lucide/vue';
import type { EvidenceRecord } from '../../../../../packages/contracts/src/index';
import { bridge } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';

const emit = defineEmits<{ added: [record: EvidenceRecord] }>();

const store = useWorkspace();
const addOpen = ref(false);
const sourcePath = ref('');
const nativeMode = ref(false);

async function open(native = false) {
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
  <div v-if="addOpen" class="modal-backdrop" @click.self="addOpen = false">
    <form class="modal" @submit.prevent="submit">
      <div class="modal-icon"><FolderOpen :size="22" /></div>
      <h2>{{ nativeMode ? '打开原生检材' : '登记文件夹检材' }}</h2>
      <p>登记源位置，不复制或修改原文件。工作目录与检材目录不能相互包含。</p>
      <label for="evidence-path">本机绝对路径</label>
      <input
        id="evidence-path"
        v-model="sourcePath"
        required
        class="input mono"
        placeholder="选择或输入源文件夹路径"
      />
      <small class="muted">
        路径指向运行应用服务的机器。原生入口允许普通镜像文件或逻辑目录。
      </small>
      <button
        v-if="nativeMode"
        type="button"
        class="button small"
        style="margin-top: 8px"
        @click="chooseNativeDirectory"
      >
        选择逻辑目录
      </button>
      <div class="modal-actions">
        <button type="button" class="button" @click="addOpen = false">取消</button>
        <button class="button primary" :disabled="store.loading || !sourcePath.trim()">
          登记检材
        </button>
      </div>
    </form>
  </div>
</template>
