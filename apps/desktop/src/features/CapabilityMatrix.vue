<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { Code2, GitCommitHorizontal, RefreshCw, Search, ShieldCheck } from '@lucide/vue';
import { recognitionBuild, type EngineModules } from '@contracts';
import {
  capabilityById,
  capabilityLabels,
  e6cCapabilities,
  e6cVerification,
  recognitionFeatureLabel,
} from '../lib/capability-status';
import { moduleSummaries } from '../lib/native-summary';
import OpenSourceNotices from './OpenSourceNotices.vue';
import ControlledPaths from './ControlledPaths.vue';
import UiDisclosure from '../ui/UiDisclosure.vue';
import { invoke } from '../lib/bridge';
import { useScopedAction } from './evidence/useScopedAction';
import { useWorkspace } from '../stores/workspace';
import UiCallout from '../ui/UiCallout.vue';
import UiDataTable, { type DataTableColumn } from '../ui/UiDataTable.vue';
import UiStatus from '../ui/UiStatus.vue';

const matrixColumns: DataTableColumn[] = [
  { key: 'id', label: '编号 / 模块', width: '132px' },
  { key: 'summary', label: '能力与后端入口' },
  { key: 'cli', label: 'CLI 映射' },
  { key: 'status', label: '接入与验证', width: '174px' },
];

const store = useWorkspace();
const query = ref('');
const domain = ref('');
const page = ref(0);

const modules = shallowRef<EngineModules>();
const { act, pending, error: moduleError, isActive } = useScopedAction();
function refreshModules() {
  return act(async () => {
    modules.value = undefined;
    const result = await invoke<EngineModules>({ operation: 'engines.modules' });
    if (!isActive()) return;
    modules.value = result;
    await store.refresh();
  });
}
onMounted(refreshModules);

function optionalBuild(descriptor: unknown) {
  const parsed = recognitionBuild.safeParse(descriptor);
  const build = parsed.success ? parsed.data : undefined;
  return `二维码${recognitionFeatureLabel(build?.qrcode)} · OCR${recognitionFeatureLabel(build?.ocr)}`;
}

const counts = computed(
  () => store.workspace?.baseline.counts as Record<string, number> | undefined,
);
const sources = computed(
  () =>
    (store.workspace?.baseline.sources ?? []) as {
      name: string;
      commit: string;
      license: string;
    }[],
);
const domains = computed(() => [
  ...new Set(store.workspace?.capabilities.map((item) => item.domain) ?? []),
]);
const connected = computed(
  () => store.workspace?.capabilities.filter(({ id }) => capabilityById.has(id)).length ?? 0,
);
const filtered = computed(
  () =>
    store.workspace?.capabilities.filter(
      (item) =>
        (!domain.value || item.domain === domain.value) &&
        `${item.id} ${item.symbol} ${item.summary} ${item.commands.join(' ')} ${capabilityById.get(item.id)?.entry ?? ''}`
          .toLowerCase()
          .includes(query.value.toLowerCase()),
    ) ?? [],
);
const visibleRows = computed(() =>
  filtered.value
    .slice(page.value * 30, (page.value + 1) * 30)
    .map((item) => ({ item, capability: capabilityById.get(item.id) })),
);
watch([query, domain], () => (page.value = 0));

const domainCounts = computed(() => {
  const groups: Record<string, number> = {};
  for (const entry of store.workspace?.capabilities ?? [])
    groups[entry.domain] = (groups[entry.domain] ?? 0) + 1;
  return Object.entries(groups).sort((a, b) => b[1] - a[1]);
});
</script>

<template>
  <div class="page">
    <div class="page-heading">
      <div>
        <h1>能力矩阵与引擎基线</h1>
        <div class="page-heading-meta">
          <span>固定上游源码注册表，源码盘点与功能验收分别记录</span>
          <span v-if="counts" class="mono">
            后端入口 {{ counts.lcRegistered ?? '—' }} · CLI 目录 {{ counts.lcCliEntries ?? '—' }}
          </span>
        </div>
      </div>
      <UiStatus tone="ok"> <GitCommitHorizontal :size="13" />基线已锁定 </UiStatus>
    </div>

    <div class="baseline-grid">
      <div v-for="(source, index) in sources" :key="source.name" class="panel baseline-card">
        <Code2 v-if="index === 0" :size="18" />
        <ShieldCheck v-else :size="18" />
        <div>
          <strong>{{ source.name }}</strong>
          <code>{{ source.commit }}</code>
        </div>
        <span class="badge">{{ source.license }}</span>
      </div>
    </div>

    <OpenSourceNotices :sources="sources" />
    <ControlledPaths />

    <section class="panel" style="margin-bottom: 16px">
      <div class="section-heading">
        <h2>引擎运行环境</h2>
        <button
          class="button small"
          :disabled="store.loading"
          @click="store.run({ operation: 'engines.probe' })"
        >
          <RefreshCw :size="13" />探测引擎
        </button>
      </div>
      <div class="engine-list">
        <div v-for="engine in store.workspace?.engines" :key="engine.id" class="engine-item">
          <div>
            <strong>{{ engine.name }}</strong>
            <small class="muted">{{
              engine.id === 'logical-directory'
                ? '目录浏览 / 范围预览 / 校验'
                : engine.state === 'unsupported'
                  ? '需要 Windows 环境验证'
                  : engine.detail
            }}</small>
            <small v-if="engine.id === 'lovelycarve'" class="muted">
              {{ optionalBuild(engine.descriptor) }}
            </small>
          </div>
          <UiStatus
            :tone="
              engine.state === 'available'
                ? 'ok'
                : engine.state === 'unsupported'
                  ? 'warn'
                  : 'error'
            "
          >
            {{
              engine.state === 'available'
                ? '可用'
                : engine.state === 'unsupported'
                  ? '平台受限'
                  : '未连接'
            }}
          </UiStatus>
        </div>
      </div>
      <p class="muted" style="margin-top: 8px">
        状态来自实际环境探测，未连接能力不会生成模拟结果。
        <span v-if="store.workspace?.environment" class="mono">
          {{ store.workspace.environment.platform }} / Node {{ store.workspace.environment.node }}
        </span>
      </p>
    </section>

    <section class="panel" style="margin-bottom: 16px" aria-label="引擎功能模块">
      <div class="section-heading">
        <h2>引擎功能模块</h2>
        <button class="button small" :disabled="pending" @click="refreshModules">
          刷新模块清单
        </button>
      </div>
      <p v-if="pending" role="status">正在读取固定 CLI 模块清单…</p>
      <p v-if="moduleError" class="inline-error" role="alert">{{ moduleError }}</p>
      <UiDataTable
        v-if="modules"
        :bordered="false"
        :columns="[
          { key: 'module', label: '模块' },
          { key: 'status', label: '上游状态' },
          { key: 'build', label: '前端 / 后端' },
          { key: 'detail', label: '功能摘要' },
        ]"
      >
        <tr v-for="item in modules" :key="item.key">
          <td>
            {{ item.label }} <code>{{ item.key }}</code>
          </td>
          <td>{{ item.status === 'ready' ? '就绪' : '计划中' }}</td>
          <td>{{ item.frontend ? '是' : '否' }} / {{ item.backend ? '是' : '否' }}</td>
          <td>
            {{ moduleSummaries[item.key] ?? '此模块请查看上游原文。' }}
            <UiDisclosure title="上游原文"
              ><p class="mono">{{ item.detail }}</p></UiDisclosure
            >
          </td>
        </tr>
      </UiDataTable>
    </section>

    <UiCallout tone="info" style="margin-bottom: 16px">
      下表区分源码盘点、桌面接入与平台验证。已验状态只覆盖开发状态文档（STATUS.md）所列样本和流程。
      <strong v-if="store.workspace"
        >{{ connected }}/{{ store.workspace.capabilities.length }} 项已接入</strong
      >
      <template #actions>
        <span v-for="[name, count] in domainCounts.slice(0, 4)" :key="name" class="badge mono">
          {{ name }} {{ count }}
        </span>
      </template>
    </UiCallout>

    <div class="panel">
      <div class="matrix-toolbar">
        <div class="table-search">
          <Search :size="14" />
          <input v-model="query" placeholder="搜索能力、入口或 CLI 命令" aria-label="搜索能力" />
        </div>
        <select class="input" v-model="domain" aria-label="能力模块">
          <option value="">全部模块</option>
          <option v-for="item in domains" :key="item" :value="item">{{ item }}</option>
        </select>
        <span class="muted mono">{{ filtered.length }} 项能力</span>
      </div>
      <UiDataTable
        :columns="matrixColumns"
        :bordered="false"
        max-height="540px"
        wrap-class="matrix-table-wrap"
        table-class="matrix-table"
      >
        <template #body>
          <tr v-for="{ item, capability } in visibleRows" :key="item.id">
            <td>
              <strong class="mono">{{ item.id }}</strong>
              <small>{{ item.domain }}</small>
            </td>
            <td>
              <strong>{{ item.summary }}</strong>
              <small class="mono">{{ item.symbol }}</small>
              <small v-if="capability">{{ capability.entry }}</small>
            </td>
            <td>
              <code v-for="command in item.commands" :key="command">{{ command }}</code>
            </td>
            <td>
              <template v-if="capability">
                <UiStatus :tone="capability.verification === 'both' ? 'ok' : 'neutral'"
                  >已接入</UiStatus
                >
                <small v-if="e6cCapabilities.has(item.id)">limited · {{ e6cVerification }}</small>
                <small v-else>{{ capabilityLabels[capability.verification] }}</small>
              </template>
              <UiStatus v-else tone="unverified">已盘点（待接入）</UiStatus>
            </td>
          </tr>
        </template>
      </UiDataTable>
      <div class="table-footer">
        <span>第 {{ page + 1 }} / {{ Math.max(1, Math.ceil(filtered.length / 30)) }} 页</span>
        <div class="table-footer-actions">
          <button class="button small" :disabled="!page" @click="page--">上一页</button>
          <button
            class="button small"
            :disabled="(page + 1) * 30 >= filtered.length"
            @click="page++"
          >
            下一页
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.engine-list > .engine-item + .engine-item {
  border-block-start: 1px solid var(--line-soft);
}
.engine-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
  flex-wrap: wrap;
}
.engine-item strong {
  display: block;
  font-size: var(--fs-sm);
  font-weight: 600;
}
.engine-item small {
  display: block;
}
</style>
