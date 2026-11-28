<script setup lang="ts">
import { ref } from 'vue';
import type { WiResponseAuditRead } from '@contracts';
import { invoke } from '../lib/bridge';

const result = ref<WiResponseAuditRead>();
const error = ref('');
const busy = ref(false);
async function read() {
  busy.value = true;
  error.value = '';
  result.value = undefined;
  try {
    result.value = await invoke({ operation: 'response.readAudit' });
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="panel response-audit" aria-label="处置审计">
    <div class="page-heading">
      <h2>处置审计</h2>
      <button class="button" :disabled="busy" @click="read">读取处置审计</button>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="result">
      <p class="response-source">
        来源：<code>{{ result.source }}</code>
      </p>
      <p role="status">
        {{
          result.integrity === 'missing'
            ? '尚未生成审计文件'
            : `结构核验通过 · ${result.entries.length} 条记录`
        }}
      </p>
      <details v-for="entry in [...result.entries].reverse()" :key="entry.runId">
        <summary>
          {{ entry.receipt.executedAt }} · {{ entry.receipt.host.hostname }} ·
          {{ entry.receipt.action }}
        </summary>
        <p>{{ entry.receipt.host.machineId }} · {{ entry.receipt.host.userSid }}</p>
        <p>{{ entry.receipt.status }} · {{ entry.receipt.detail }}</p>
        <p>
          预检指纹 <code>{{ entry.snapshot.fingerprint }}</code>
        </p>
        <h3>预检状态</h3>
        <dl>
          <template v-for="(fact, index) in entry.snapshot.before" :key="index">
            <dt>{{ fact.name }}</dt>
            <dd>{{ fact.value }}</dd>
          </template>
        </dl>
        <template v-if="entry.receipt.after.length">
          <h3>执行后回读</h3>
          <dl>
            <template v-for="(fact, index) in entry.receipt.after" :key="index">
              <dt>{{ fact.name }}</dt>
              <dd>{{ fact.value }}</dd>
            </template>
          </dl>
        </template>
        <p v-for="backup in entry.receipt.backups" :key="backup.path">
          {{ backup.path }} · {{ backup.sha256 }}
        </p>
        <ul v-if="entry.receipt.residuals.length">
          <li v-for="(item, index) in entry.receipt.residuals" :key="index">{{ item }}</li>
        </ul>
      </details>
    </template>
  </section>
</template>

<style scoped>
.response-audit {
  padding: 18px;
  overflow-wrap: anywhere;
}
.response-source {
  margin-block: 10px;
}
details + details {
  margin-top: 10px;
}
.response-audit dl {
  display: grid;
  grid-template-columns: minmax(8rem, max-content) 1fr;
  gap: 6px 16px;
}
.response-audit dd {
  margin: 0;
  min-width: 0;
}
</style>
