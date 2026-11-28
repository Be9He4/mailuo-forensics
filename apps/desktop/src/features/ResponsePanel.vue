<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import type {
  WiResponseExecution,
  WiResponseHost,
  WiResponsePreflight,
  WiResponseTarget,
  WiResponseTargetInventory,
} from '@contracts';
import { invoke } from '../lib/bridge';
import UiDialog from '../ui/UiDialog.vue';
import ResponseAudit from './ResponseAudit.vue';

const available = ref(false);
const host = shallowRef<WiResponseHost>();
const session = ref('');
const targets = ref<WiResponseTarget[]>([]);
const targetWarnings = ref<string[]>([]);
const filePickerAvailable = ref(false);
const targetRef = ref('');
const filter = ref('');
const selected = computed(() => targets.value.find((item) => item.targetRef === targetRef.value));
const matchingTargets = computed(() => {
  const query = filter.value.trim().toLocaleLowerCase();
  return query
    ? targets.value.filter((item) => item.label.toLocaleLowerCase().includes(query))
    : targets.value;
});
const visibleTargets = computed(() =>
  selected.value && !matchingTargets.value.includes(selected.value)
    ? [selected.value, ...matchingTargets.value]
    : matchingTargets.value,
);
const action = ref<WiResponseTarget['actions'][number]>();
const snapshot = ref<WiResponsePreflight>();
const result = ref<WiResponseExecution>();
const confirm = ref(false);
const busy = ref(false);
const error = ref('');
const labels: Record<WiResponseTarget['actions'][number], string> = {
  kill_process: '结束进程',
  clear_hidden: '清除隐藏／系统属性',
  disable_run_key: '禁用 Run 项',
  disable_service: '禁用服务启动',
  stop_service: '停止服务',
  enable_service: '设为手动启动',
  disable_task: '禁用计划任务',
  enable_task: '启用计划任务',
  delete_task: '备份并删除任务',
  block_ip: '封禁 IP',
  unblock_ip: '解除 IP 封禁',
  quarantine_file: '隔离文件',
  restore_quarantine: '还原文件',
  reveal_in_explorer: '在资源管理器中定位',
  open_regedit: '在 Regedit 中定位',
};
const statuses = {
  no_change: '无变化',
  requested: '已请求',
  succeeded: '成功',
  partial: '部分成功',
  failed: '失败',
  unconfirmed: '无法确认',
};

async function run(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await fn();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}
onMounted(() =>
  run(async () => {
    const mode = await invoke<{ responseAvailable: boolean; responseFilePickerAvailable: boolean }>(
      {
        operation: 'wiMode.get',
      },
    );
    available.value = mode.responseAvailable;
    filePickerAvailable.value = mode.responseFilePickerAvailable;
  }),
);
function inspect() {
  return run(async () => {
    host.value = await invoke({ operation: 'wiMode.inspect' });
  });
}
function enter() {
  const confirmed = host.value;
  if (!confirmed) return;
  return run(async () => {
    const entry = await invoke<{ sessionId: string }>({ operation: 'wiMode.enter', confirmed });
    session.value = entry.sessionId;
    await loadTargets();
  });
}
async function loadTargets() {
  targets.value = [];
  targetWarnings.value = [];
  filter.value = '';
  targetRef.value = '';
  action.value = undefined;
  snapshot.value = undefined;
  const inventory = await invoke<WiResponseTargetInventory>({
    operation: 'response.targets',
    sessionId: session.value,
    includeWarnings: true,
  });
  targets.value = inventory.targets;
  targetWarnings.value = inventory.warnings;
}
function pickFile() {
  return run(async () => {
    snapshot.value = undefined;
    const target = await invoke<WiResponseTarget | null>({
      operation: 'response.pickFile',
      sessionId: session.value,
    });
    if (!target) return;
    targets.value.unshift(target);
    filter.value = '';
    targetRef.value = target.targetRef;
    action.value = undefined;
  });
}
function leave() {
  return run(async () => {
    await invoke({ operation: 'wiMode.select', mode: 'read-only-case' });
    session.value = '';
    host.value = undefined;
    result.value = undefined;
    targets.value = [];
    targetWarnings.value = [];
    targetRef.value = '';
    action.value = undefined;
    snapshot.value = undefined;
  });
}
function preflight() {
  const selectedAction = action.value;
  if (!selectedAction || !selected.value?.actions.includes(selectedAction)) return;
  return run(async () => {
    snapshot.value = undefined;
    result.value = undefined;
    snapshot.value = await invoke({
      operation: 'response.preflight',
      sessionId: session.value,
      targetRef: targetRef.value,
      action: selectedAction,
    });
  });
}
function execute() {
  const prepared = snapshot.value;
  if (!prepared) return;
  return run(async () => {
    snapshot.value = undefined;
    try {
      result.value = await invoke({
        operation: 'response.execute',
        sessionId: session.value,
        snapshotId: prepared.snapshotId,
        fingerprint: prepared.fingerprint,
      });
    } finally {
      confirm.value = false;
    }
  });
}
</script>

<template>
  <div class="page response-page">
    <header class="page-heading">
      <div>
        <h1>现场处置</h1>
        <div class="page-heading-meta">
          {{ session ? '现场处置会话已开启' : '只读案件模式 · 处置未开启' }}
        </div>
      </div>
      <button v-if="session" class="button" :disabled="busy" @click="leave">退出处置会话</button>
    </header>
    <p v-if="error" class="notice warn" role="alert">{{ error }}</p>
    <section class="panel" aria-labelledby="host-check">
      <h2 id="host-check">核对本机身份</h2>
      <p v-if="!available">当前构建仅允许核对主机信息，未启用现场动作。</p>
      <p v-else>确认以下信息属于要处置的主机。离线报告不会提供处置目标。</p>
      <button v-if="!session" class="button" :disabled="busy" @click="inspect">
        读取主机与令牌
      </button>
      <dl v-if="host">
        <dt>主机</dt>
        <dd>{{ host.hostname }} · {{ host.machineId }}</dd>
        <dt>令牌</dt>
        <dd>
          {{ host.userSid }} · 完整性 {{ host.integrityRid }} ·
          {{ host.elevated ? '已提升' : '未提升' }}
        </dd>
        <dt>锁定程序 SHA-256</dt>
        <dd>
          <code>{{ host.executableSha256 }}</code>
        </dd>
      </dl>
      <button
        v-if="host && available && !session"
        class="button primary"
        :disabled="busy"
        @click="enter"
      >
        确认主机并进入处置
      </button>
    </section>

    <section v-if="session" class="panel">
      <div class="page-heading">
        <h2>本机目标</h2>
        <div class="response-choices">
          <button class="button" :disabled="busy" @click="run(loadTargets)">刷新目标</button>
          <button v-if="filePickerAvailable" class="button" :disabled="busy" @click="pickFile">
            选择本机文件
          </button>
        </div>
      </div>
      <details v-if="targetWarnings.length" class="notice warn">
        <summary>部分目标无法读取（{{ targetWarnings.length }}）</summary>
        <ul>
          <li v-for="(item, i) in targetWarnings" :key="i">{{ item }}</li>
        </ul>
      </details>
      <p v-if="!targets.length">{{ busy ? '正在读取目标…' : '当前没有可选目标。' }}</p>
      <div v-else class="response-choices response-form">
        <label class="response-query">
          按名称查找
          <input
            class="input"
            v-model="filter"
            type="search"
            :disabled="busy"
            placeholder="名称、PID 或 IP"
          />
        </label>
        <label class="response-target"
          >目标
          <select
            class="input"
            aria-label="目标"
            v-model="targetRef"
            :disabled="busy"
            @change="
              action = undefined;
              snapshot = undefined;
            "
          >
            <option value="" disabled>选择本机目标</option>
            <option
              v-for="target in visibleTargets"
              :key="target.targetRef"
              :value="target.targetRef"
            >
              {{ target.label }}
            </option>
          </select>
        </label>
        <label
          >动作
          <select
            class="input"
            aria-label="动作"
            v-model="action"
            :disabled="!selected || busy"
            @change="snapshot = undefined"
          >
            <option :value="undefined" disabled>选择动作</option>
            <option v-for="option in selected?.actions" :key="option" :value="option">
              {{ labels[option] }}
            </option>
          </select>
        </label>
        <button class="button primary" :disabled="!action || busy" @click="preflight">
          运行无写预检
        </button>
      </div>
      <p v-if="targets.length && filter.trim()" role="status" class="page-heading-meta">
        {{
          matchingTargets.length
            ? `匹配 ${matchingTargets.length} / ${targets.length} 项`
            : '没有匹配的目标，试试其他名称。'
        }}
      </p>
    </section>
    <section v-if="snapshot" class="panel">
      <h2>预检 · {{ labels[snapshot.action] }}</h2>
      <dl>
        <dt>影响</dt>
        <dd>{{ snapshot.impact }}</dd>
        <dt>权限</dt>
        <dd>{{ snapshot.permissions.join('、') || '无额外权限要求' }}</dd>
        <dt>可逆性</dt>
        <dd>{{ snapshot.reversibility }}</dd>
        <dt>计划备份</dt>
        <dd>{{ snapshot.plannedBackups.join('、') || '无' }}</dd>
        <dt>有效期至</dt>
        <dd>{{ snapshot.expiresAt }}</dd>
        <template v-for="(fact, index) in snapshot.before" :key="index"
          ><dt>{{ fact.name }}</dt>
          <dd>{{ fact.value }}</dd></template
        >
      </dl>
      <button class="button danger" :disabled="busy" @click="confirm = true">核对并确认执行</button>
    </section>
    <section v-if="result" class="panel" aria-label="处置结果">
      <h2 aria-live="polite">{{ statuses[result.receipt.status] }}</h2>
      <p>{{ result.receipt.detail }}</p>
      <p>
        运行 ID：<code>{{ result.receipt.runId }}</code>
      </p>
      <p v-if="!result.auditPersisted" class="notice warn" role="alert">
        审计未落盘（auditPersisted: false）：{{ result.auditError }}
      </p>
      <p v-else>审计已落盘</p>
      <dl v-if="result.receipt.after.length">
        <template v-for="(fact, index) in result.receipt.after" :key="index"
          ><dt>{{ fact.name }}</dt>
          <dd>{{ fact.value }}</dd></template
        >
      </dl>
      <p v-for="backup in result.receipt.backups" :key="backup.path">
        {{ backup.path }} · {{ backup.sha256 }}
      </p>
      <ul v-if="result.receipt.residuals.length" aria-label="残留项">
        <li v-for="(residual, index) in result.receipt.residuals" :key="index">{{ residual }}</li>
      </ul>
    </section>
    <ResponseAudit v-if="session" />
    <UiDialog
      v-if="confirm && (snapshot || busy)"
      title="二次确认处置"
      danger
      confirm-label="确认执行"
      :busy="busy"
      @confirm="execute"
      @dismiss="confirm = false"
    >
      <template #description>确认沿用本次无写预检。若目标已变化，必须重新预检。</template>
      <p>
        <strong>{{ snapshot && labels[snapshot.action] }}</strong>
      </p>
      <p v-if="selected">{{ selected.label }}</p>
      <p>
        预检指纹
        <code class="response-fingerprint"
          ><span>{{ snapshot?.fingerprint.slice(0, 32) }}</span
          ><span>{{ snapshot?.fingerprint.slice(32) }}</span></code
        >
      </p>
    </UiDialog>
  </div>
</template>

<style scoped>
.response-page {
  max-width: 1120px;
}
.response-page > .panel {
  margin-bottom: 14px;
  padding: 18px;
  overflow-wrap: anywhere;
}
.response-page h2 {
  margin: 0 0 10px;
}
.response-page dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 7px 16px;
}
.response-page dt {
  font-weight: 600;
}
.response-page dd {
  margin: 0;
  min-width: 0;
}
.response-choices {
  display: flex;
  gap: 12px;
  align-items: end;
  flex-wrap: wrap;
}
.response-choices label {
  display: grid;
  gap: 5px;
  min-width: 0;
}
.response-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content max-content;
}
.response-query {
  grid-column: 1 / -1;
  width: min(100%, 32ch);
}
.response-target select {
  text-overflow: ellipsis;
}
dialog p {
  overflow-wrap: anywhere;
}
.response-fingerprint,
.response-fingerprint span {
  display: block;
}
.response-fingerprint {
  margin-top: 4px;
}
</style>
