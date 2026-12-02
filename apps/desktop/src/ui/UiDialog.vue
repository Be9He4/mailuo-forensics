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
    const parent = opener?.closest('dialog');
    if (
      opener?.isConnected &&
      (!document.querySelector('dialog:modal') || parent?.matches(':modal'))
    )
      opener.focus();
  });
});

// Native modal inertness keeps the background inactive. Keep Tab inside the
// content even when Chromium would give keyboard focus back to window chrome.
function wrapTab(event: KeyboardEvent) {
  const box = dialog.value;
  if (!box || event.defaultPrevented || (event.target as Element)?.closest('dialog') !== box)
    return;
  const stops = [
    ...box.querySelectorAll<HTMLElement>(
      'button,input,select,textarea,a[href],summary,[tabindex],[contenteditable="true"]',
    ),
  ].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(':disabled') &&
      el.checkVisibility({ visibilityProperty: true }) &&
      !el.closest('[inert]'),
  );
  const first = stops[0],
    last = stops.at(-1);
  if (first && last && document.activeElement === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}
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
    @keydown.tab="wrapTab"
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
