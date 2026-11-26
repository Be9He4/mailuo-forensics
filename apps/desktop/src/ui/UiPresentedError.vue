<script setup lang="ts">
import { computed } from 'vue';
import { presentError } from '../lib/error-present';
import UiCallout from './UiCallout.vue';

const props = defineProps<{ error: string }>();
const message = computed(() => presentError(props.error));
</script>

<template>
  <UiCallout tone="error" role="alert">
    <strong>{{ message.title }}</strong>
    <code v-if="message.code" class="badge mono">{{ message.code }}</code>
    <div v-if="message.detail">{{ message.detail }}</div>
    <div class="mono error-raw">{{ message.raw }}</div>
    <template v-if="$slots.actions" #actions><slot name="actions" /></template>
  </UiCallout>
</template>

<style scoped>
.error-raw {
  white-space: pre-wrap;
}
.badge {
  margin-inline-start: 8px;
}
</style>
