<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { Bookmark } from '@lucide/vue';
import type { AppRequest, CaseBookmark } from '@contracts';
import { invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';

type Target = Extract<AppRequest, { operation: 'bookmarks.save' }>['target'];
const props = defineProps<{
  evidenceId: string;
  target: Target;
  disabled?: boolean;
  compact?: boolean;
}>();
const store = useWorkspace();
const editing = ref(false);
const note = ref('');
const pending = ref(false);
const status = ref('');
const error = ref('');
let generation = 0;
function reset() {
  generation++;
  editing.value = false;
  note.value = '';
  pending.value = false;
  status.value = '';
  error.value = '';
}
watch(
  [
    () => store.activeCaseId,
    () => props.evidenceId,
    () => props.target.kind,
    () => (props.target.kind === 'file' ? props.target.nodeId : props.target.searchId),
    () => (props.target.kind === 'searchHit' ? props.target.hit : ''),
  ],
  reset,
  { flush: 'sync' },
);
onBeforeUnmount(reset);
async function save() {
  if (props.disabled || pending.value) return;
  const current = generation;
  pending.value = true;
  error.value = '';
  try {
    await invoke<CaseBookmark>({
      operation: 'bookmarks.save',
      caseId: store.activeCaseId,
      evidenceId: props.evidenceId,
      target: props.target,
      note: note.value,
    });
    if (current !== generation) return;
    editing.value = false;
    note.value = '';
    status.value = '已收藏 · 到案件概览查看';
  } catch (reason) {
    if (current === generation)
      error.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    if (current === generation) pending.value = false;
  }
}
</script>

<template>
  <div class="bookmark-control" @click.stop>
    <button
      v-if="!editing"
      type="button"
      class="button small"
      :disabled="disabled"
      aria-label="添加书签"
      @click="
        editing = true;
        status = '';
      "
    >
      <Bookmark v-if="!compact" :size="12" />{{ compact ? '书签' : '添加书签' }}
    </button>
    <form v-else @submit.prevent="save">
      <input
        v-model="note"
        class="input"
        aria-label="书签备注"
        placeholder="写一条备注（可留空）"
        maxlength="500"
        :disabled="pending"
      />
      <button class="button small primary" :disabled="pending || disabled">保存书签</button>
      <button type="button" class="button small" :disabled="pending" @click="reset">取消</button>
    </form>
    <span v-if="status" class="muted" role="status">{{ status }}</span>
    <button
      v-if="status"
      type="button"
      class="text-button"
      @click="store.page = 'overview'"
    >
      前往案件书签
    </button>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.bookmark-control,
form {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}
.bookmark-control button {
  white-space: nowrap;
}
form input {
  height: 26px;
  width: min(100%, 13rem);
  min-width: 110px;
}
</style>
