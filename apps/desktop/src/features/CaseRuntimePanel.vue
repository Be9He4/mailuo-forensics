<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import type { CaseRuntime, AppRequest, NativeCaseRuntime } from '@contracts';
import { activityRefresh } from '../lib/activity-refresh';
import { onEvent, invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';
import UiPresentedError from '../ui/UiPresentedError.vue';
import UiDisclosure from '../ui/UiDisclosure.vue';
import UiKeyValue from '../ui/UiKeyValue.vue';
import UiStatus from '../ui/UiStatus.vue';
import NativeCaseRegistry from './NativeCaseRegistry.vue';

const props = defineProps<{ caseId: string }>();
const store = useWorkspace();
const runtime = ref<CaseRuntime>();
const error = ref('');
const busy = ref(false);

const nativeLabels = {
  'not-created': '尚未创建',
  unloaded: '尚未打开',
  loaded: '已打开',
  error: '读取失败',
} satisfies Record<NativeCaseRuntime['state'], string>;

const labels = {
  open: '已开放',
  closing: '正在关闭',
  closed: '已关闭',
  'close-failed': '关闭未完成',
};

let generation = 0;

async function refresh() {
  const g = generation;
  const id = props.caseId;
  try {
    const r = await invoke({ operation: 'cases.runtime', caseId: id });
    if (g === generation && id === props.caseId) runtime.value = r;
  } catch (e) {
    if (g === generation) error.value = String(e);
  }
}

async function run(request: AppRequest) {
  const g = generation;
  busy.value = true;
  error.value = '';
  try {
    await invoke(request);
    if (g === generation) {
      await store.refresh();
      updates.invalidate();
    }
  } catch (e) {
    if (g === generation) error.value = String(e);
  } finally {
    if (g === generation) busy.value = false;
  }
}

const updates = activityRefresh(refresh, () => runtime.value?.state === 'closing', 700);
const unsubscribe = onEvent((kind) => {
  if (kind === 'case.runtimeChanged') updates.invalidate();
});
watch(
  () => store.workspace?.caseStates?.[props.caseId]?.state,
  () => updates.invalidate(),
);
watch(
  () => props.caseId,
  () => {
    generation++;
    runtime.value = undefined;
    error.value = '';
    updates.invalidate();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  generation++;
  updates.stop();
  unsubscribe();
});
</script>

<template>
  <section
    :class="['panel', 'case-runtime', { 'is-alert': runtime && runtime.state !== 'open' }]"
    aria-label="案件运行态"
  >
    <div class="section-heading">
      <h2>
        工作区案件会话
        <UiStatus
          v-if="runtime"
          class="case-state"
          :tone="
            runtime.state === 'open' ? 'ok' : runtime.state === 'close-failed' ? 'error' : 'warn'
          "
        >
          {{ labels[runtime.state] }}
        </UiStatus>
      </h2>
      <template v-if="runtime">
        <button
          v-if="runtime.state === 'closed'"
          class="button small primary"
          :disabled="busy"
          @click="run({ operation: 'cases.open', caseId })"
        >
          打开案件
        </button>
        <button
          v-else
          class="button small"
          :disabled="busy || runtime.state === 'closing'"
          @click="run({ operation: 'cases.close', caseId })"
        >
          {{ runtime.state === 'close-failed' ? '重试关闭' : '关闭案件' }}
        </button>
      </template>
    </div>

    <UiPresentedError v-if="error" :error="error" />

    <template v-if="runtime">
      <ul v-if="runtime.resources.length" class="runtime-resources">
        <li v-for="r in runtime.resources" :key="r.resource">
          <span class="mono">{{ r.resource }}</span> ·
          <span :style="{ color: r.released ? 'var(--ok)' : 'var(--error)' }">
            {{ r.released ? '已释放' : '未释放' }}
          </span>
          <UiPresentedError v-if="r.error" :error="r.error" />
        </li>
      </ul>

      <h3 v-if="runtime.native.length">各检材的原生分析库</h3>
      <p v-if="runtime.native.length" class="muted">
        文件标签、已保存的多算法哈希和类型结果存入对应检材的原生分析库。
      </p>
      <div
        v-for="n in runtime.native"
        :key="n.evidenceId"
        class="native-case"
        :data-evidence-id="n.evidenceId"
      >
        <div class="native-case-head">
          <strong>{{
            store.workspace?.evidence.find((e) => e.id === n.evidenceId)?.name ?? n.evidenceId
          }}</strong>
          <div class="native-case-actions">
            <button
              class="button small"
              :disabled="busy || runtime.state !== 'open'"
              @click="run({ operation: 'cases.nativeOpen', caseId, evidenceId: n.evidenceId })"
            >
              打开原生派生案件
            </button>
            <button
              class="button small"
              :disabled="
                busy || runtime.state !== 'open' || n.state !== 'loaded' || n.locked === null
              "
              @click="
                run({
                  operation: 'cases.nativeLock',
                  caseId,
                  evidenceId: n.evidenceId,
                  locked: !n.locked,
                })
              "
            >
              {{ n.locked ? '解锁原生案件' : '锁定原生案件' }}
            </button>
          </div>
        </div>
        <div class="native-case-meta muted">
          <span>
            {{ nativeLabels[n.state] }} · 逻辑锁
            {{ n.locked === null ? '未知' : n.locked ? '已锁定' : '未锁定' }}
          </span>
        </div>
        <UiPresentedError v-if="n.error" :error="n.error" />
        <UiDisclosure title="检材分析库详情">
          <dl class="runtime-technical">
            <dt>检材编号</dt>
            <dd class="mono">{{ n.evidenceId }}</dd>
            <dt>原生案件编号</dt>
            <dd class="mono">{{ n.nativeCaseId ?? '未读取' }}</dd>
            <dt>库目录</dt>
            <dd class="mono">{{ n.directory }}</dd>
          </dl>
          <UiKeyValue v-if="n.record" :rows="[]" :raw="n.record" raw-label="原生案件元数据" />
        </UiDisclosure>
      </div>
      <NativeCaseRegistry
        v-if="runtime.state === 'open'"
        :key="runtime.caseId"
        :runtime="runtime"
        @changed="updates.invalidate"
      />
    </template>

    <UiDisclosure title="会话详情与锁说明">
      <dl class="runtime-technical">
        <dt>工作区案件编号</dt>
        <dd class="mono">{{ caseId }}</dd>
        <dt>工作目录</dt>
        <dd class="mono">{{ store.workspace?.environment.dataRoot }}</dd>
        <template v-if="runtime?.native.length"
          ><dt>原生分析库文件</dt>
          <dd class="mono">case.db / facts.db</dd></template
        >
      </dl>
      <p class="muted">
        切换案件保留后台任务；关闭会取消本案件任务并等待资源释放。原生锁仅属于对应检材的派生案件。逻辑锁会限制原生案件编辑及索引重建；固定引擎仍允许设置写入，不等于整案只读。未加载时，案件身份和时间为本次运行最近读数；锁状态显示为未知。
      </p>
    </UiDisclosure>
  </section>
</template>

<style scoped>
.case-runtime.is-alert {
  border-color: var(--warn);
  background: var(--warn-wash);
}
.runtime-resources {
  margin: 0 0 10px;
  padding-left: 18px;
  font-size: var(--fs-sm);
  color: var(--text-2);
}
.native-case {
  border-top: 1px solid var(--line-soft);
  padding: 10px 0 4px;
}
.native-case-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.native-case-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.native-case-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin-top: 4px;
  font-size: var(--fs-xs);
}
.runtime-technical dd {
  margin: 4px 0 8px;
  font-size: var(--fs-sm);
  color: var(--text-2);
  overflow-wrap: anywhere;
}
</style>
