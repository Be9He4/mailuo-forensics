<script setup lang="ts">
import { computed } from 'vue';
import { BridgeError } from '../lib/bridge';
import UiCallout from './UiCallout.vue';

const props = defineProps<{ cause: unknown }>();
const failure = computed(() =>
  props.cause instanceof BridgeError ? props.cause.response : undefined,
);
const message = computed(
  () =>
    failure.value?.message ??
    (props.cause instanceof Error ? props.cause.message : String(props.cause)),
);
</script>

<template>
  <UiCallout tone="error" role="alert">
    {{ message }}
    <details v-if="failure">
      <summary>查看诊断代码</summary>
      <code>{{ failure.code }}</code>
    </details>
  </UiCallout>
</template>
