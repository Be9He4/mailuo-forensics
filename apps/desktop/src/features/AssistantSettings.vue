<script setup lang="ts">
import UiOperationError from '../ui/UiOperationError.vue';
import { onMounted, ref } from 'vue';
import { providerLabels, type AssistantConfig } from '@contracts';
import { invoke } from '../lib/bridge';
import UiDisclosure from '../ui/UiDisclosure.vue';
const active = ref<AssistantConfig>(),
  mode = ref<AssistantConfig['provider']>('offline-deterministic');
const endpoint = ref('http://127.0.0.1:11434/v1'),
  model = ref(''),
  key = ref(''),
  optIn = ref(false),
  busy = ref(false),
  error = ref<unknown>(''),
  message = ref('');
function bind(c: AssistantConfig) {
  active.value = c;
  mode.value = c.provider;
  if ('endpoint' in c) {
    endpoint.value = c.endpoint;
    model.value = c.model;
  }
  optIn.value = c.provider === 'remote-openai-optin';
}
onMounted(async () => {
  try {
    bind(await invoke({ operation: 'assistant.settings' }));
  } catch (e) {
    error.value = e;
  }
});
function changeMode() {
  optIn.value = false;
  key.value = '';
  endpoint.value = mode.value === 'local-loopback-openai' ? 'http://127.0.0.1:11434/v1' : '';
  message.value = '';
}
async function save() {
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    const provider = mode.value;
    if (provider === 'remote-openai-optin' && !optIn.value) return;
    const config: AssistantConfig =
      provider === 'offline-deterministic'
        ? { provider }
        : provider === 'local-loopback-openai'
          ? { provider, endpoint: endpoint.value, model: model.value }
          : { provider, endpoint: endpoint.value, model: model.value, remoteEnabled: true };
    bind(
      await invoke({ operation: 'assistant.configure', config, apiKey: key.value || undefined }),
    );
    key.value = '';
    message.value = '本次应用会话已应用此设置。';
  } catch (e) {
    error.value = e;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="panel assistant-settings" aria-label="智能辅助提供方">
    <UiDisclosure title="智能辅助提供方"
      ><template #meta
        ><span class="badge">{{
          active ? providerLabels[active.provider] : '读取中'
        }}</span></template
      >
      <form @submit.prevent="save">
        <label
          >处理方式<select class="input" v-model="mode" @change="changeMode">
            <option v-for="(label, id) in providerLabels" :key="id" :value="id">{{ label }}</option>
          </select></label
        >
        <template v-if="mode !== 'offline-deterministic'"
          ><label
            >模型服务地址<input
              v-model.trim="endpoint"
              class="input"
              type="url"
              required
              placeholder="https://…/v1" /></label
          ><label
            >模型标识<input class="input" v-model.trim="model" required maxlength="180" /></label
          ><label
            >API Key（可选，仅本次会话）<input
              class="input"
              type="password"
              autocomplete="off"
              v-model="key" /></label
        ></template>
        <label v-if="mode === 'remote-openai-optin'" class="opt"
          ><input type="checkbox" v-model="optIn" />启用外部端点，每次发送前单独确认</label
        >
        <p class="muted">重启后恢复完全离线。保存设置不会连接模型。</p>
        <div>
          <button
            class="button"
            :disabled="busy || !active || (mode === 'remote-openai-optin' && !optIn)"
          >
            应用提供方设置
          </button>
        </div>
        <UiOperationError v-if="error" :cause="error" />
        <p v-if="message" role="status">{{ message }}</p>
      </form>
    </UiDisclosure>
  </section>
</template>
<style scoped>
.assistant-settings {
  margin-bottom: 16px;
}
.assistant-settings form,
.assistant-settings label:not(.opt) {
  display: grid;
  gap: 5px;
}
.assistant-settings form {
  gap: 12px;
  max-width: 38rem;
}
.assistant-settings p {
  margin: 0;
}
.assistant-settings .input {
  width: 100%;
  min-width: 0;
}
</style>
