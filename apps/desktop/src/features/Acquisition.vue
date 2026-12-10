<script setup lang="ts">
import { computed, ref, watch, nextTick, onBeforeUnmount, shallowRef } from 'vue';
import { FileJson, Monitor, MonitorDown, Upload } from '@lucide/vue';
import { useWorkspace } from '../stores/workspace';
import { bridge, invoke } from '../lib/bridge';
import ReportBrowser from './ReportBrowser.vue';
import BundleBrowser from './BundleBrowser.vue';
import LiveInspectPanel from './LiveInspectPanel.vue';
import Collector from './Collector.vue';
import ResponseAudit from './ResponseAudit.vue';
import UiStatus from '../ui/UiStatus.vue';
import UiDisclosure from '../ui/UiDisclosure.vue';

import UiDialog from '../ui/UiDialog.vue';

const store = useWorkspace();
const isWindows = computed(() => store.workspace?.environment.platform === 'win32');
const collector = computed(() =>
  store.workspace?.engines.find(({ id }) => id === 'wininspect-worker' || id === 'wininspect'),
);
const dialogOpener = shallowRef<HTMLElement>();
const importOpen = ref(false);
const sourcePath = ref('');
const importMode = ref<'report' | 'bundle'>('report');
const pending = store.investigationLanding;
const landing =
  pending?.kind === 'wi-record' || pending?.kind === 'wi-derived' ? pending : undefined;
if (landing) store.investigationLanding = undefined;
const selected = ref(landing?.reportId ?? '');
const liveInspect = ref(false);
const modeBusy = ref(false);
const livePanel = ref<InstanceType<typeof LiveInspectPanel>>();
let scope = 0;

async function changeMode(mode: 'read-only-case' | 'live-collection') {
  if (modeBusy.value) return false;
  const owner = scope;
  modeBusy.value = true;
  try {
    await invoke({ operation: 'wiMode.select', mode });
    return owner === scope;
  } catch (error) {
    store.error = String(error);
    return false;
  } finally {
    modeBusy.value = false;
  }
}

async function activateLive() {
  if (!(await changeMode('live-collection'))) return;
  selected.value = '';
  liveInspect.value = true;
}

async function leaveLive() {
  if (!(await changeMode('read-only-case'))) return;
  liveInspect.value = false;
  livePanel.value?.reset();
}

watch(
  () => store.activeCaseId,
  () => {
    scope++;
    liveInspect.value = false;
    livePanel.value?.reset();
    selected.value = '';
    importOpen.value = false;
  },
);

onBeforeUnmount(() => {
  scope++;
});

async function choose(event: MouseEvent) {
  dialogOpener.value = event.currentTarget as HTMLElement;
  store.error = '';
  importMode.value = 'report';
  const path = await bridge.chooseReport();
  if (path) sourcePath.value = path;
  importOpen.value = true;
}

async function chooseBundle(event: MouseEvent) {
  dialogOpener.value = event.currentTarget as HTMLElement;
  store.error = '';
  const owner = store.activeCaseId;
  const path = await bridge.chooseDirectory();
  if (owner !== store.activeCaseId) return;
  importMode.value = 'bundle';
  sourcePath.value = path ?? '';
  importOpen.value = true;
}

async function importReport() {
  if (store.loading) return;
  if (
    await store.run({
      operation: importMode.value === 'bundle' ? 'acquisition.importBundle' : 'acquisition.import',
      caseId: store.activeCaseId,
      path: sourcePath.value,
    })
  ) {
    importOpen.value = false;
    sourcePath.value = '';
  }
}

async function open(id: string) {
  if (!(await changeMode('read-only-case'))) return;
  liveInspect.value = false;
  livePanel.value?.reset();
  selected.value = id;
  void nextTick(() =>
    document.querySelector('.report-browser')?.scrollIntoView({ block: 'start' }),
  );
}
</script>

<template>
  <div class="page">
    <div class="page-heading">
      <div>
        <h1>现场采集</h1>
        <div class="page-heading-meta">
          <span
            >保留现场状态、原始报告与明确采集时间；当前支持 ScanReport JSON
            导入、结构化浏览与目录附件包核验</span
          >
        </div>
      </div>
      <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
        <button class="button" :disabled="!store.activeCase" @click="chooseBundle">
          导入附件包
        </button>
        <button class="button primary" :disabled="!store.activeCase" @click="choose">
          <Upload :size="15" />导入采集报告
        </button>
      </div>
    </div>

    <div v-if="isWindows" class="acquisition-banner panel">
      <div class="acquisition-icon"><MonitorDown :size="22" :stroke-width="1.5" /></div>
      <div>
        <h2>Windows 现场采集器</h2>
        <p>{{ collector?.name }} · 使用当前权限读取现场，不执行处置。</p>
      </div>
      <UiStatus v-if="collector?.state === 'available'" tone="ok">探测通过</UiStatus>
      <UiStatus v-else-if="collector?.state === 'unsupported'">当前架构不支持</UiStatus>
    </div>

    <Collector
      v-if="isWindows && store.activeCaseId"
      :case-id="store.activeCaseId"
      @open-report="open"
    />

    <LiveInspectPanel
      ref="livePanel"
      :windows="isWindows"
      :active="liveInspect"
      @activate="activateLive"
      @leave="leaveLive"
    />

    <div class="section-heading">
      <h2>
        已导入报告 <span>{{ store.acquisitions.length }}</span>
      </h2>
      <span class="muted">保存源文件 SHA-256 · 原采集窗口不变</span>
    </div>

    <div v-if="!store.acquisitions.length" class="panel large-empty">
      <FileJson :size="32" :stroke-width="1.3" />
      <h2>{{ store.activeCase ? '还没有采集报告' : '请先创建或选择案件' }}</h2>
      <p>导入采集器生成的 JSON，查看真实现场数据。</p>
    </div>

    <div v-else class="report-grid">
      <button
        v-for="report in store.acquisitions"
        :key="report.id"
        :class="['panel report-card', { active: selected === report.id }]"
        @click="open(report.id)"
      >
        <div class="section-heading">
          <Monitor :size="18" />
          <span class="badge">离线报告</span>
        </div>
        <h3>{{ report.hostname }}</h3>
        <p>{{ report.tool }}</p>
        <div class="report-stats">
          <span
            ><strong>{{ report.processCount }}</strong
            >进程</span
          >
          <span
            ><strong>{{ report.findingCount }}</strong
            >发现</span
          >
          <span
            ><strong>{{ report.errorCount + report.logGaps }}</strong
            >缺口 / 错误</span
          >
        </div>
        <small>采集结束 {{ report.finished ?? '未知' }}</small>
        <code class="mono">{{ report.sha256 }}</code>
      </button>
    </div>

    <BundleBrowser
      v-if="store.activeCaseId"
      :case-id="store.activeCaseId"
      :report-id="selected || undefined"
    />

    <ReportBrowser
      v-if="selected"
      :case-id="store.activeCaseId"
      :report-id="selected"
      :landing="
        landing?.kind === 'wi-record' && landing.reportId === selected ? landing : undefined
      "
      :derived-landing="
        landing?.kind === 'wi-derived' && landing.reportId === selected ? landing : undefined
      "
      :key="store.activeCaseId + selected"
    />

    <UiDisclosure v-if="store.workspace && !isWindows" title="查看本机现场采集">
      <template #meta><UiStatus tone="warn">需要 Windows</UiStatus></template>
      <Collector v-if="store.activeCaseId" :case-id="store.activeCaseId" @open-report="open" />
      <p v-else class="muted">本机采集仅在 Windows 上可用。可在当前平台导入已有报告。</p>
    </UiDisclosure>

    <ResponseAudit />

    <UiDialog
      v-if="importOpen"
      :title="importMode === 'bundle' ? '导入原生目录附件包' : '导入 ScanReport'"
      :busy="store.loading"
      :return-focus="dialogOpener"
      @dismiss="importOpen = false"
    >
      <template #icon><FileJson :size="22" /></template>
      <template #description>校验固定版本顶层结构，保留完整原始 JSON 和源文件哈希。</template>
      <template #default="{ dismiss }">
        <form @submit.prevent="importReport">
          <label for="report-path">{{
            importMode === 'bundle' ? '附件包绝对路径' : '报告绝对路径'
          }}</label>
          <input
            id="report-path"
            v-model="sourcePath"
            class="input mono"
            required
            autofocus
            placeholder="选择或输入 result.json 路径"
          />
          <small class="muted">
            JSON 上限 32 MiB。附件选择包含 report.json 与原生清单的目录，不解压 ZIP。
          </small>
          <p v-if="store.error" class="inline-error" role="alert">{{ store.error }}</p>
          <div class="modal-actions">
            <button type="button" class="button" @click="dismiss" :disabled="store.loading">
              取消
            </button>
            <button class="button primary" :disabled="store.loading || !sourcePath.trim()">
              {{ importMode === 'bundle' ? '开始导入附件包' : '导入报告' }}
            </button>
          </div>
        </form>
      </template>
    </UiDialog>
  </div>
</template>
