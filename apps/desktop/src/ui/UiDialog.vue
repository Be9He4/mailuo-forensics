<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { dialogBackdrop } from './dialog-backdrop';

const props = defineProps<{
  title: string;
  busy?: boolean;
  danger?: boolean;
  confirmLabel?: string;
  returnFocus?: HTMLElement | null;
}>();
const emit = defineEmits<{ dismiss: []; confirm: [] }>();
const dialog = ref<HTMLDialogElement>();
const titleId = useId();
const descriptionId = useId();
let opener: HTMLElement | null;
const backdrop = dialogBackdrop(() => dialog.value, dismiss);

onMounted(() => {
  opener = props.returnFocus ?? (document.activeElement as HTMLElement | null);
  dialog.value!.showModal();
});

onBeforeUnmount(() => {
  dialog.value?.close();
  void nextTick(() => {
    if (opener?.isConnected && !document.querySelector('dialog:modal')) opener.focus();
  });
});

function dismiss() {
  if (!props.busy) emit('dismiss');
}
</script>

<template>
  <dialog
    ref="dialog"
    class="modal"
    :aria-labelledby="titleId"
    :aria-describedby="$slots.description ? descriptionId : undefined"
    :aria-busy="busy || undefined"
    @cancel.prevent="dismiss"
    @pointerdown="backdrop.pointerDown"
    @pointercancel="backdrop.reset"
    @click="backdrop.click"
  >
    <div v-if="$slots.icon" class="modal-icon" aria-hidden="true"><slot name="icon" /></div>
    <h2 :id="titleId">{{ title }}</h2>
    <p v-if="$slots.description" :id="descriptionId"><slot name="description" /></p>
    <slot :dismiss="dismiss" />
    <div v-if="confirmLabel" class="modal-actions">
      <button type="button" class="button" autofocus :disabled="busy" @click="dismiss">取消</button>
      <button
        type="button"
        :class="['button', danger ? 'danger' : 'primary']"
        :disabled="busy"
        @click="!busy && emit('confirm')"
      >
        {{ confirmLabel }}
      </button>
    </div>
  </dialog>
</template>
