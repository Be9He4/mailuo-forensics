<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import type {
  AcquisitionRecord,
  WiOfflineFormat,
  WiOfflineResult,
} from '../../../../packages/contracts/src/index';
import { bridge, invoke } from '../lib/bridge';
import UiDialog from '../ui/UiDialog.vue';

let mounted = true;
onBeforeUnmount(() => {
  mounted = false;
});
const props = defineProps<{ record: AcquisitionRecord }>();
const mode = ref<'analyze' | 'export'>();
const result = shallowRef<WiOfflineResult>();
const busy = ref(false);
const error = ref('');
const includeCaseMarks = ref(false);
const format = ref<WiOfflineFormat>('all');
const reference = ref('');
const category = ref<'findings' | 'timeline'>('findings');
const page = ref(0);
const pageSize = 25;
const rows = computed(() =>
  result.value?.kind === 'analyze' ? result.value.analysis[category.value] : [],
);
const visible = computed(() =>
  rows.value.slice(page.value * pageSize, (page.value + 1) * pageSize),
);
const originalClock = computed(() => props.record.finished ?? props.record.started);
const requestRef = computed(() => reference.value.trim());

function show(kind: 'analyze' | 'export') {
  mode.value = kind;
  error.value = '';
  if (result.value?.kind !== kind) result.value = undefined;
}

async function run() {
  if (busy.value || !mode.value) return;
  error.value = '';
  busy.value = true;
  const { caseId, id: reportId } = props.record;
  try {
    if (mode.value === 'analyze') {
      result.value = await invoke<WiOfflineResult>({
        operation: 'acquisition.analyzeOffline',
        caseId,
        reportId,
        ...(requestRef.value ? { referenceTime: requestRef.value } : {}),
      });
      page.value = 0;
      category.value = 'findings';
    } else {
      const destination = await bridge.chooseDirectory();
      if (!destination || !mounted) return;
      result.value = await invoke<WiOfflineResult>({
        operation: 'acquisition.exportSnapshot',
        caseId,
        reportId,
        destination,
        format: format.value,
        ...(includeCaseMarks.value ? { includeCaseMarks: true } : {}),
      });
    }
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    busy.value = false;
  }
}

function pickCategory(value: typeof category.value) {
  category.value = value;
  page.value = 0;
}
</script>

<template>
  <div class="offline-toolbar" aria-label="报告离线工具">
    <button class="button small" @click="show('analyze')">离线派生研判</button>
    <button class="button small" @click="show('export')">只读重导出（CSV / HTML / JSON）</button>
  </div>
  <UiDialog
    v-if="mode"
    class="offline-dialog"
    :title="mode === 'analyze' ? '离线派生研判' : '只读重导出'"
    :busy="busy"
    @dismiss="mode = undefined"
  >
    <div class="offline-content">
      <template v-if="mode === 'analyze'">
        <p class="muted">只使用已导入的快照。原报告的发现和时间线保持不变。</p>
        <p>
          默认参考时钟：<code>{{ originalClock ?? '报告未保存采集时刻' }}</code>
        </p>
        <details :open="!originalClock">
          <summary>指定参考时钟</summary>
          <label class="offline-field">
            RFC3339 时间（含时区）
            <input
              v-model="reference"
              class="input"
              type="text"
              :disabled="busy"
              maxlength="40"
              placeholder="2024-02-03T08:30:00+08:00"
            />
          </label>
        </details>
        <section v-if="result?.kind === 'analyze'" class="offline-result" aria-label="派生研判结果">
          <h3>派生结果</h3>
          <dl class="offline-meta">
            <dt>参考时钟</dt>
            <dd>
              <code>{{ result.analysis.referenceTime }}</code>
            </dd>
            <dt>规则版本</dt>
            <dd>
              <code>{{ result.analysis.ruleVersion }}</code>
            </dd>
            <dt>源报告 SHA-256</dt>
            <dd>
              <code>{{ result.sourceReportSha256 }}</code>
            </dd>
            <dt>派生 SHA-256</dt>
            <dd>
              <code>{{ result.artifacts[0]?.sha256 }}</code>
            </dd>
            <dt>保存位置</dt>
            <dd>
              <code>{{ result.artifactPath }}</code>
            </dd>
          </dl>
          <p v-if="result.analysis.summary.logGaps.length" class="muted">
            日志缺口：{{ result.analysis.summary.logGaps.join('；') }}
          </p>
          <div class="offline-buttons" aria-label="派生分类">
            <button
              class="button small"
              :aria-pressed="category === 'findings'"
              @click="pickCategory('findings')"
            >
              派生发现 {{ result.analysis.summary.findings }}（高危及以上
              {{ result.analysis.summary.highOrCritical }}）
            </button>
            <button
              class="button small"
              :aria-pressed="category === 'timeline'"
              @click="pickCategory('timeline')"
            >
              派生时间线 {{ result.analysis.summary.timeline }}
            </button>
          </div>
          <p v-if="!rows.length" class="muted">本次未生成此类条目。</p>
          <div v-else class="offline-list">
            <details v-for="(row, index) in visible" :key="category + ':' + page + ':' + index">
              <summary>
                {{ row.title || ('object' in row ? row.object : row.source) }} · {{ row.severity }}
              </summary>
              <p v-if="row.time">
                <code>{{ row.time }}</code>
              </p>
              <p v-if="'object' in row">
                {{ row.category }} · {{ row.object
                }}<template v-if="row.technique"> · {{ row.technique }}</template>
              </p>
              <p v-else>{{ row.source }}</p>
              <p class="offline-detail">{{ row.detail }}</p>
              <p v-if="'target' in row && row.target">目标：{{ row.target }}</p>
              <p v-if="'advice' in row && row.advice">规则建议：{{ row.advice }}</p>
            </details>
          </div>
          <div v-if="rows.length > pageSize" class="offline-buttons">
            <button class="button small" :disabled="!page" @click="page--">上一页</button>
            <span>{{ page + 1 }} / {{ Math.ceil(rows.length / pageSize) }}</span>
            <button
              class="button small"
              :disabled="(page + 1) * pageSize >= rows.length"
              @click="page++"
            >
              下一页
            </button>
          </div>
        </section>
      </template>
      <template v-else>
        <p class="muted">在选定目录新建 <code>snapshot-export</code>，不覆盖已有产物。</p>
        <label class="offline-field">
          导出内容
          <select
            v-model="includeCaseMarks"
            aria-label="导出内容"
            class="input"
            :disabled="busy"
            @change="result = undefined"
          >
            <option :value="false">纯原始快照导出</option>
            <option :value="true">含本案标注的派生导出</option>
          </select>
        </label>
        <label class="offline-field">
          重导出格式
          <select v-model="format" class="input" :disabled="busy">
            <option value="all">全部（CSV / HTML / JSON）</option>
            <option value="csv">
              {{ includeCaseMarks ? 'CSV（另附本案标注表）' : 'CSV（13 张表）' }}
            </option>
            <option value="html">HTML</option>
            <option value="json">JSON</option>
          </select>
        </label>
        <section v-if="result?.kind === 'export'" class="offline-result" aria-label="重导出产物">
          <h3>已发布 {{ result.artifacts.length }} 个文件</h3>
          <dl class="offline-meta">
            <dt>输出目录</dt>
            <dd>
              <code>{{ result.outputDirectory }}</code>
            </dd>
            <dt>源报告 SHA-256</dt>
            <dd>
              <code>{{ result.sourceReportSha256 }}</code>
            </dd>
            <template v-if="result.marksSha256">
              <dt>本案标注 SHA-256</dt>
              <dd>
                <code>{{ result.marksSha256 }}</code>
              </dd>
            </template>
          </dl>
          <ul class="offline-artifacts">
            <li v-for="file in result.artifacts" :key="file.relativePath">
              <strong>{{ file.relativePath }}</strong
              ><span class="muted"> · {{ file.sizeBytes }} B</span>
              <code>{{ file.sha256 }}</code>
            </li>
          </ul>
        </section>
      </template>
      <p v-if="busy" role="status">
        {{ mode === 'analyze' ? '正在运行离线规则…' : '正在选择目录或发布快照…' }}
      </p>
      <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    </div>
    <div class="modal-actions">
      <button class="button" :disabled="busy" @click="mode = undefined">返回原报告</button>
      <button
        class="button primary"
        :disabled="busy || (mode === 'analyze' && !originalClock && !requestRef)"
        @click="run"
      >
        {{ mode === 'analyze' ? '运行研判' : '选择目录并导出' }}
      </button>
    </div>
  </UiDialog>
</template>

<style scoped>
.offline-toolbar,
.offline-buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.offline-toolbar {
  margin-bottom: 10px;
  flex-shrink: 0;
}
.offline-dialog {
  width: min(680px, calc(100% - 32px));
}
.offline-content {
  max-height: 62vh;
  overflow: auto;
}
.offline-content p {
  margin: 8px 0;
}
.offline-field {
  display: grid;
  gap: 6px;
  margin-block: 10px;
}
.offline-field input,
.offline-field select {
  width: 100%;
}
.offline-result {
  border-top: 1px solid var(--line);
  padding-top: 12px;
  margin-top: 14px;
}
.offline-result h3 {
  margin: 0 0 8px;
}
.offline-meta {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 4px 12px;
}
.offline-meta dt {
  color: var(--text-2);
}
.offline-meta dd {
  margin: 0;
}
.offline-content code,
.offline-detail {
  overflow-wrap: anywhere;
}
.offline-detail {
  white-space: pre-wrap;
}
.offline-list {
  margin: 8px 0;
}
.offline-list details,
.offline-artifacts li {
  border-top: 1px solid var(--line-soft);
  padding: 7px 0;
}
.offline-content summary {
  cursor: pointer;
}
.offline-artifacts {
  list-style: none;
  padding: 0;
}
.offline-artifacts code {
  display: block;
}
.offline-buttons [aria-pressed='true'] {
  background: var(--selected);
}
</style>
