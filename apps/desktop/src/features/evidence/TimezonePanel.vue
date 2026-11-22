<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { TimezoneScope, TimezoneState } from '../../../../../packages/contracts/src/index';
import { timezoneLabel } from '../file-time';
import UiCallout from '../../ui/UiCallout.vue';
import UiDisclosure from '../../ui/UiDisclosure.vue';

const props = defineProps<{ state: TimezoneState | null; busy: boolean; error: string }>();
const emit = defineEmits<{
  save: [zone: string, scope: TimezoneScope];
  openCase: [];
  refresh: [];
}>();

const zone = ref('auto');
const scope = ref<TimezoneScope>('session');
const presets = ['auto', 'evidence', 'case', 'UTC', 'Asia/Shanghai', 'America/New_York', '+08:00'];
const allowed = computed(() =>
  scope.value === 'session' ? presets : presets.filter((x) => x !== 'case' && x !== 'evidence'),
);
const warnings = computed(() => props.state?.warnings ?? []);
watch(
  () => props.state?.policy,
  (policy) => {
    if (scope.value === 'session' && policy) zone.value = policy;
  },
  { immediate: true },
);
watch(scope, (value) => {
  if (value !== 'session' && ['case', 'evidence'].includes(zone.value)) zone.value = 'auto';
});

function save() {
  emit('save', zone.value, scope.value);
}
</script>

<template>
  <section class="timezone-panel" aria-label="原生检材显示时区">
    <UiDisclosure title="显示时区">
      <template #meta>
        <span class="timezone-summary muted">{{
          state ? timezoneLabel(state.effective) : '未读取'
        }}</span>
        <span v-if="warnings.length" class="timezone-warning">{{ warnings.length }} 条提示</span>
      </template>
      <div class="timezone-body">
        <p v-if="state" class="timezone-effective">
          <strong>当前生效</strong> {{ timezoneLabel(state.effective) }}
          <span v-if="state.effective.configuration" class="muted">
            · {{ state.effective.configuration }}</span
          >
        </p>
        <UiCallout v-if="warnings.length" tone="warn">
          <ul>
            <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
          </ul>
        </UiCallout>
        <UiCallout v-if="error" tone="error" role="alert">{{ error }}</UiCallout>
        <form class="timezone-form" @submit.prevent="save">
          <div class="timezone-field">
            <label for="lc20-timezone-scope">作用域</label>
            <select id="lc20-timezone-scope" v-model="scope" class="input" :disabled="busy">
              <option value="session">仅当前会话</option>
              <option value="image">当前检材（持久）</option>
              <option value="case">原生案件（持久）</option>
            </select>
          </div>
          <div class="timezone-field">
            <label for="lc20-timezone-input">时区或策略</label>
            <input
              id="lc20-timezone-input"
              v-model.trim="zone"
              class="input"
              list="lc20-timezone-presets"
              placeholder="例如 Asia/Shanghai"
              required
              :disabled="busy"
            />
            <datalist id="lc20-timezone-presets">
              <option v-for="preset in allowed" :key="preset" :value="preset" />
            </datalist>
          </div>
          <button class="button small" type="submit" :disabled="busy || !zone">保存时区</button>
          <button
            v-if="!state"
            class="button small"
            type="button"
            :disabled="busy"
            @click="emit('refresh')"
          >
            重读时区
          </button>
        </form>
        <template v-if="scope !== 'session'">
          <p class="muted">
            持久设置写入此检材绑定的原生案件库，不同步其他检材。未加载时请先打开原生案件。
          </p>
          <p v-if="state && state.policy !== 'auto'" class="muted">
            当前会话策略优先；将会话设为 auto 后按持久设置显示。
          </p>
          <button class="button small" type="button" :disabled="busy" @click="emit('openCase')">
            打开原生案件
          </button>
        </template>
        <UiDisclosure v-if="state" title="自动检测依据">
          <ul v-if="state.candidates.length">
            <li v-for="(item, index) in state.candidates" :key="index">
              {{ timezoneLabel(item, true) }}
              <span v-if="item.configuration" class="muted"> · {{ item.configuration }}</span>
              <span v-if="item.volumeKey" class="muted"> · 卷 {{ item.volumeKey }}</span>
              <ul v-if="item.warnings.length">
                <li v-for="warning in item.warnings" :key="warning">{{ warning }}</li>
              </ul>
            </li>
          </ul>
          <p v-else class="muted">当前策略未返回自动检测候选。</p>
          <p v-if="state.unresolvedVolumes.length">
            未解析卷：{{ state.unresolvedVolumes.join('、') }}
          </p>
          <p class="muted">
            当前策略：{{ state.policy }} · 会话默认：{{ state.sessionDefault ?? 'auto' }}
          </p>
        </UiDisclosure>
      </div>
    </UiDisclosure>
  </section>
</template>

<style scoped>
.timezone-panel {
  padding: 0 12px;
  border-bottom: 1px solid var(--line-soft);
  overflow-wrap: anywhere;
  font-size: var(--fs-sm);
}
.timezone-body {
  display: grid;
  gap: 8px;
  max-height: min(42vh, 360px);
  overflow: auto;
}
.timezone-body p,
.timezone-body ul {
  margin: 0;
}
.timezone-body ul {
  padding-inline-start: 18px;
}
.timezone-summary {
  font-weight: 400;
}
.timezone-warning {
  color: var(--warn);
}
.timezone-form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 8px;
}
.timezone-field {
  display: grid;
  gap: 4px;
}
.timezone-form input {
  width: 22ch;
}
.timezone-body > button {
  justify-self: start;
}
</style>
