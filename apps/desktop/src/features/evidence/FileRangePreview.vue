<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { sourceU64, type Preview } from '@contracts';
import { invoke } from '../../lib/bridge';
import UiPresentedError from '../../ui/UiPresentedError.vue';
import { useScopedAction } from './useScopedAction';

const props = defineProps<{ evidenceId: string; nodeId: string; busy: boolean }>();
const offset = ref('0');
const length = ref(4096);
const result = shallowRef<Preview>();
const { act, pending, error, isActive } = useScopedAction();
const valid = computed(() => sourceU64.safeParse(offset.value).success);
const next = computed(() =>
  result.value ? BigInt(result.value.offset) + BigInt(result.value.bytesRead) : 0n,
);
const formatted = computed(() => {
  const data = result.value;
  if (!data) return '';
  const start = BigInt(data.offset);
  return (data.hex.match(/.{1,32}/g) ?? [])
    .map(
      (row, i) =>
        `${(start + BigInt(i * 16)).toString(16).padStart(8, '0')}  ${row.match(/../g)!.join(' ')}`,
    )
    .join('\n');
});

function read(at = offset.value) {
  return act(async () => {
    result.value = undefined;
    offset.value = at;
    const value = await invoke<Preview>({
      operation: 'files.preview',
      evidenceId: props.evidenceId,
      path: props.nodeId,
      offset: at,
      length: length.value,
    });
    if (isActive()) result.value = value;
  });
}
</script>

<template>
  <section class="file-range" aria-label="文件范围读取">
    <form @submit.prevent="read()">
      <label
        >起始字节<input
          v-model="offset"
          class="input mono"
          inputmode="numeric"
          maxlength="20"
          required
      /></label>
      <label
        >读取字节数<input
          v-model.number="length"
          class="input"
          type="number"
          min="1"
          max="65536"
          required
      /></label>
      <button class="button small primary" :disabled="busy || pending || !valid">读取范围</button>
    </form>
    <p v-if="!valid" class="inline-warn">请输入无符号 64 位十进制偏移。</p>
    <p v-if="pending" role="status">正在读取范围…</p>
    <UiPresentedError v-if="error" :error="error" />
    <template v-if="result">
      <p role="status">
        偏移 {{ result.offset }} · 已读 {{ result.bytesRead }} 字节
        <span v-if="!result.truncated"> · 已到文件末尾</span>
      </p>
      <button
        v-if="result.truncated"
        class="button small"
        :disabled="busy || pending"
        @click="read(next.toString())"
      >
        读下一段
      </button>
      <pre v-if="formatted" class="range-hex mono" aria-label="范围字节（十六进制）">{{
        formatted
      }}</pre>
    </template>
  </section>
</template>

<style scoped>
.file-range {
  display: grid;
  gap: 10px;
  padding: 12px;
  justify-items: start;
  min-width: 0;
}
.file-range form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 8px;
}
.file-range label {
  display: grid;
  gap: 4px;
}
.file-range input {
  width: 10em;
}
.file-range p,
.range-hex {
  margin: 0;
}
.range-hex {
  max-width: 100%;
  overflow: auto;
  font-size: var(--fs-xs);
  line-height: 1.6;
}
</style>
