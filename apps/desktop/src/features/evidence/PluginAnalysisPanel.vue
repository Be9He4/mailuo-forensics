<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue';
import type {
  CaseRuntime,
  DetectedOs,
  DetectedPlatform,
  FileRecord,
  NativeCaseRuntime,
  PluginSystems,
} from '@contracts';
import { invoke } from '../../lib/bridge';
import UiPresentedError from '../../ui/UiPresentedError.vue';
import NativeCaseGuide from './NativeCaseGuide.vue';
import { tabPanel } from '../../ui/tab-panel';
import UiTabs from '../../ui/UiTabs.vue';
import UiCallout from '../../ui/UiCallout.vue';
import UiDisclosure from '../../ui/UiDisclosure.vue';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import AnalysisResultsSection from './AnalysisResultsSection.vue';
import PluginManagerSection from './PluginManagerSection.vue';
import { forensicsView } from './forensics-view';

const emit = defineEmits<{ nativeCaseOpened: [] }>();
const props = defineProps<{
  caseId: string;
  evidenceId: string;
  selectedFile?: FileRecord | null;
}>();
const runtime = ref<NativeCaseRuntime>();
const selection = ref('identify');
const systems = ref<PluginSystems>();
const os = ref<DetectedOs>();
const platform = ref<DetectedPlatform>();
const busy = ref(false);
const error = ref('');
const view = forensicsView();
onScopeDispose(view.close);
const opened = computed(() => runtime.value?.state === 'loaded');
const locked = computed(() => runtime.value?.locked === true);
const tabs = [
  { id: 'identify', label: '系统识别' },
  { id: 'plugins', label: '插件与任务' },
  { id: 'results', label: '分析结果' },
];

async function run(action: 'runtime' | 'open' | 'evidence.detectOs' | 'evidence.detectPlatform') {
  const current = view.begin();
  const base = { evidenceId: props.evidenceId };
  busy.value = true;
  error.value = '';
  try {
    if (action === 'runtime') {
      const r = await invoke<CaseRuntime>({ operation: 'cases.runtime', caseId: props.caseId });
      if (!current()) return;
      runtime.value = r.native.find((item) => item.evidenceId === base.evidenceId);
      if (!runtime.value) throw new Error('未找到此检材的原生案件状态。');
    } else if (action === 'open') {
      const r = await invoke<NativeCaseRuntime>({
        operation: 'cases.nativeOpen',
        caseId: props.caseId,
        ...base,
      });
      if (current()) {
        runtime.value = r;
        emit('nativeCaseOpened');
      }
    } else {
      if (action === 'evidence.detectOs') {
        const r = await invoke<DetectedOs>({ operation: action, ...base });
        if (!current()) return;
        os.value = r;
      } else {
        const r = await invoke<DetectedPlatform>({ operation: action, ...base });
        if (!current()) return;
        platform.value = r;
      }
      const r = await invoke<PluginSystems>({ operation: 'plugins.systems', ...base });
      if (current()) systems.value = r;
    }
  } catch (reason) {
    if (current()) error.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    if (current()) busy.value = false;
  }
}
function changeTab(tab: string) {
  if (selection.value === tab) return;
  selection.value = tab;
  void run('runtime');
}
onMounted(() => run('runtime'));
</script>

<template>
  <section class="plugin-analysis" aria-label="分析与插件">
    <UiTabs
      group="plugin"
      variant="subpill"
      class="analysis-tabs"
      :tabs="tabs"
      :model-value="selection"
      aria-label="原生分析工具"
      @update:model-value="changeTab"
    />
    <div v-bind="tabPanel('plugin', selection)">
      <UiPresentedError
        v-if="error || runtime?.state === 'error'"
        :error="error || runtime?.error || '无法读取原生案件。'"
      >
        <template v-if="!opened" #actions>
          <button class="button small" :disabled="busy" @click="run('open')">打开原生案件</button>
        </template>
      </UiPresentedError>
      <NativeCaseGuide v-else-if="runtime && !opened" :disabled="busy" @open="run('open')" />
      <UiCallout v-if="locked" tone="warn"
        >原生案件已锁定。可查看任务与结果；请在案件运行态解锁后再修改。</UiCallout
      >

      <section v-if="selection === 'identify'" aria-label="系统识别">
        <div class="analysis-toolbar">
          <button class="button small primary" :disabled="busy" @click="run('evidence.detectOs')">
            OS 识别
          </button>
          <button
            class="button small"
            :disabled="busy || locked"
            @click="run('evidence.detectPlatform')"
          >
            平台识别
          </button>
          <span v-if="busy" role="status">正在读取…</span>
        </div>
        <template v-if="systems">
          <p v-if="!systems.length" class="muted">固定引擎未识别出可用于分析的系统。</p>
          <UiDisclosure v-for="s in systems" :key="s.id" :title="s.label" open>
            <UiKeyValue
              compact
              :rows="[
                { label: '版本', value: s.version ?? '未识别' },
                { label: '系统卷', value: s.root },
                ...s.mounts.map((m) => ({ label: '/' + m.path, value: m.root + ' · ' + m.source })),
              ]"
            />
          </UiDisclosure>
        </template>
        <UiDisclosure v-if="os" title="操作系统识别报告">
          <UiKeyValue
            :rows="
              os.partitions.flatMap((part) =>
                part.detections.length
                  ? part.detections.map((x) => ({
                      label: part.partitionLabel,
                      value: [x.productName, x.version].filter(Boolean).join(' '),
                    }))
                  : [{ label: part.partitionLabel, value: part.error ?? '未识别' }],
              )
            "
            :raw="os"
          />
        </UiDisclosure>
        <UiDisclosure
          v-if="platform"
          :title="'平台：' + (platform.displayPlatformName || platform.platform || '未识别')"
          open
        >
          <UiKeyValue
            :rows="
              platform.partitions.map((p) => ({
                label: p.label,
                value:
                  [...p.nativeMarkers, ...p.goMarkers]
                    .filter((m) => m.present)
                    .map((m) => m.path)
                    .filter((x, i, a) => a.indexOf(x) === i)
                    .join('、') || '未命中标志路径',
              }))
            "
            :raw="platform"
            raw-label="平台识别原始报告"
          />
        </UiDisclosure>
      </section>

      <PluginManagerSection
        v-else-if="selection === 'plugins'"
        :evidence-id="evidenceId"
        :opened="opened"
        :locked="locked"
        :selected-file="selectedFile"
      />
      <AnalysisResultsSection v-else-if="opened" :evidence-id="evidenceId" />
    </div>
  </section>
</template>

<style scoped>
.plugin-analysis {
  display: grid;
  gap: 10px;
  padding: 0 12px 14px;
  min-width: 0;
}
.analysis-tabs {
  position: sticky;
  top: 0;
  z-index: 3;
  background: var(--pane);
  padding-block: 3px;
  border-bottom: 1px solid var(--line);
}
.analysis-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}
</style>
