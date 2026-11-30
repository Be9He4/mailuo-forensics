<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import type { WiLiveRequest, WiLiveResult } from '../../../../packages/contracts/src/index';
import { invoke } from '../lib/bridge';

const emit = defineEmits<{ activate: []; leave: [] }>();
const props = defineProps<{ active: boolean; windows: boolean }>();
const status = shallowRef<Extract<WiLiveResult, { kind: 'probe' }>>();
const files = shallowRef<Extract<WiLiveResult, { kind: 'fs-roots' | 'fs-list' | 'fs-search' }>>();
const preview = shallowRef<Extract<WiLiveResult, { kind: 'fs-preview' }>>();
const modules = shallowRef<Extract<WiLiveResult, { kind: 'process-modules' }>>();
const requestedPath = ref('');
const currentDirectory = ref('');
const name = ref('');
const hidden = ref(false);
const pid = ref<number>();
const startTime = ref('');
const confirm = ref(false);
const busy = ref(false);
const error = ref('');
const tab = ref<'files' | 'modules'>('files');
let epoch = 0;
const hex = computed(
  () =>
    preview.value?.hex
      .match(/.{1,32}/g)
      ?.map(
        (row, index) =>
          (index * 16).toString(16).padStart(8, '0') + '  ' + row.match(/../g)!.join(' '),
      )
      .join('\n') ?? '',
);
const peStates = {
  parsed: '已解析',
  'not-pe': '不是 PE',
  invalid: '无法解析 PE',
  'size-limit': '超过 8 MiB PE 解析上限',
};

function reset() {
  epoch++;
  status.value = undefined;
  files.value = undefined;
  preview.value = undefined;
  modules.value = undefined;
  busy.value = false;
  error.value = '';
  confirm.value = false;
  requestedPath.value = '';
  currentDirectory.value = '';
  name.value = '';
  pid.value = undefined;
  startTime.value = '';
}
defineExpose({ reset });
onBeforeUnmount(reset);

async function run(request: WiLiveRequest) {
  if (busy.value || !props.active) return;
  const owner = ++epoch;
  error.value = '';
  busy.value = true;
  if (request.kind === 'probe') {
    status.value = undefined;
    confirm.value = false;
  }
  if (request.kind === 'process-modules') modules.value = undefined;
  if (request.kind === 'fs-preview') preview.value = undefined;
  if (request.kind === 'fs-list' || request.kind === 'fs-search' || request.kind === 'fs-roots') {
    files.value = undefined;
    preview.value = undefined;
  }
  try {
    const result = await invoke<WiLiveResult>({ operation: 'acquisition.liveInspect', request });
    if (owner !== epoch) return;
    switch (result.kind) {
      case 'probe':
        status.value = result;
        break;
      case 'process-modules':
        modules.value = result;
        confirm.value = false;
        break;
      case 'fs-preview':
        preview.value = result;
        break;
      default:
        files.value = result;
        if (request.kind === 'fs-list' || request.kind === 'fs-search')
          currentDirectory.value = request.kind === 'fs-list' ? request.dir : request.root;
        else currentDirectory.value = '';
    }
  } catch (reason) {
    if (owner === epoch) error.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    if (owner === epoch) busy.value = false;
  }
}

function list(dir: string) {
  requestedPath.value = dir;
  return run({ kind: 'fs-list', dir, showHidden: hidden.value });
}

function search() {
  return run({
    kind: 'fs-search',
    root: requestedPath.value.trim(),
    showHidden: hidden.value,
    name: name.value,
  });
}

function inspectProcess() {
  if (!status.value?.host || !confirm.value || !pid.value) return;
  return run({
    kind: 'process-modules',
    host: status.value.host,
    pid: pid.value,
    startTime: startTime.value.trim(),
  });
}

function up() {
  const parent = currentDirectory.value.replace(/[\\/]+$/, '').replace(/[^\\/]+$/, '');
  if (parent && parent !== currentDirectory.value && /^[a-z]:[\\/]/i.test(parent))
    void list(parent);
  else void run({ kind: 'fs-roots' });
}
</script>

<template>
  <section class="panel live-panel" aria-label="本机只读检视">
    <div class="section-heading">
      <h2>本机只读检视</h2>
      <span class="badge">{{ active ? '现场采集模式' : '与离线报告隔离' }}</span>
    </div>
    <p class="muted">按需查询本机进程模块、文件与 PE。报告中的 PID 和路径不会带入此处。</p>
    <div class="live-tools">
      <button v-if="!active" class="button" @click="emit('activate')">进入本机检视</button>
      <template v-else>
        <button class="button" :disabled="busy" @click="run({ kind: 'probe' })">
          探测本机检视能力
        </button>
        <button class="button" @click="emit('leave')">返回只读案件</button>
      </template>
    </div>
    <p v-if="!windows && !status?.available" class="muted">
      本机检视正式运行需要 Windows x64 和支持此功能的锁定 Worker。
    </p>
    <p v-if="active && status" role="status" class="muted">
      {{ status.detail }}<strong v-if="status.host"> 主机：{{ status.host }}</strong>
    </p>
    <template v-if="active && status?.available">
      <div class="live-tools">
        <button class="button small" :aria-pressed="tab === 'files'" @click="tab = 'files'">
          文件与 PE
        </button>
        <button class="button small" :aria-pressed="tab === 'modules'" @click="tab = 'modules'">
          进程模块
        </button>
      </div>
      <template v-if="tab === 'files'">
        <div class="live-tools">
          <button class="button small" :disabled="busy" @click="run({ kind: 'fs-roots' })">
            驱动器与快捷位置
          </button>
          <button v-if="currentDirectory" class="button small" :disabled="busy" @click="up">
            上一级
          </button>
          <label><input v-model="hidden" type="checkbox" /> 显示隐藏与系统项</label>
        </div>
        <form class="live-fields file-fields" @submit.prevent="list(requestedPath.trim())">
          <label
            >本机绝对路径<input
              v-model="requestedPath"
              class="input mono"
              maxlength="4096"
              placeholder="C:\Users\…"
              required
          /></label>
          <label
            >搜索文件名<input
              v-model="name"
              class="input"
              maxlength="128"
              placeholder="名称片段或 *.exe"
              @keydown.enter.prevent="name.trim() && requestedPath.trim() && search()"
          /></label>
          <div class="live-tools">
            <button class="button small" :disabled="busy || !requestedPath.trim()">浏览目录</button>
            <button
              type="button"
              class="button small"
              :disabled="busy || !requestedPath.trim()"
              @click="run({ kind: 'fs-preview', path: requestedPath.trim() })"
            >
              预览文件
            </button>
          </div>
          <button
            type="button"
            class="button small"
            :disabled="busy || !name.trim() || !requestedPath.trim()"
            @click="search"
          >
            限额搜索
          </button>
        </form>
        <div v-if="files || preview" :class="['file-output', { paired: files && preview }]">
          <div v-if="files" class="live-file-list">
            <p class="muted">
              {{ files.entries.length }} 项<span v-if="files.limitReached">
                · 已达数量或时间上限</span
              ><span v-if="files.skipped">
                · 跳过 {{ files.skipped }} 个受保护、非普通或不可读项</span
              >
            </p>
            <ul class="live-list">
              <li v-for="row in files.entries" :key="row.label + row.path">
                <button
                  class="button small"
                  :disabled="busy"
                  @click="
                    row.directory ? list(row.path) : run({ kind: 'fs-preview', path: row.path })
                  "
                >
                  {{ row.label || row.name }}
                </button>
                <span class="muted mono"
                  >{{ row.path }} · {{ row.directory ? '目录' : row.sizeBytes + ' B' }} · 属性
                  {{ row.attributes.toString(16) }}</span
                >
              </li>
            </ul>
          </div>
          <section v-if="preview" class="live-result" aria-label="只读预览">
            <h3>{{ preview.path }}</h3>
            <p>
              {{ preview.sizeBytes }} B · {{ peStates[preview.peStatus]
              }}<span v-if="preview.truncated"> · 部分预览</span>
            </p>
            <template v-if="preview.pe">
              <p>
                {{ preview.pe.machine }} · {{ preview.pe.subsystem }} ·
                {{ preview.pe.is64 ? '64' : '32' }} 位<span v-if="preview.pe.dll"> · DLL</span
                ><span v-if="preview.pe.driver"> · 驱动</span
                ><span v-if="preview.pe.dotnet"> · .NET</span>
              </p>
              <p>
                基址 {{ preview.pe.imageBase }} · 入口 RVA {{ preview.pe.entryPoint }} · Overlay
                {{ preview.pe.overlayBytes }} B · 时间 {{ preview.pe.timestamp ?? '无' }}
              </p>
              <p>{{ preview.pe.hasSignatureBlob ? '有签名数据（未验证）' : '没有签名数据' }}</p>
              <p>
                敏感导入：{{ preview.pe.sensitiveImports.join('、') || '未在预览范围内发现'
                }}<span v-if="preview.pe.importsTruncated">（导入表已截断）</span>
              </p>
              <p>
                高熵节：{{
                  preview.pe.highEntropySections.map((row) => row.name).join('、') || '未发现'
                }}
              </p>
              <details>
                <summary>节表（{{ preview.pe.sections.length }}）</summary>
                <ul class="live-list">
                  <li v-for="(row, index) in preview.pe.sections" :key="index">
                    {{ row.name }} · 熵 {{ row.entropy.toFixed(3) }} · 原始 {{ row.rawBytes }} B /
                    虚拟 {{ row.virtualBytes }} B<span v-if="row.executable"> · 可执行</span
                    ><span v-if="row.writable"> · 可写</span>
                  </li>
                </ul>
              </details>
              <details>
                <summary>导入表（{{ preview.pe.imports.length }}）</summary>
                <ul class="live-list">
                  <li v-for="(row, index) in preview.pe.imports" :key="index">
                    {{ row.library }}：{{ row.functions.join('、') }}
                  </li>
                </ul>
              </details>
            </template>
            <details v-if="preview.text !== null" open>
              <summary>文本</summary>
              <pre>{{ preview.text }}</pre>
            </details>
            <details :open="preview.text === null && !preview.pe">
              <summary>十六进制（前 4 KiB）</summary>
              <pre>{{ hex || '空文件' }}</pre>
            </details>
          </section>
        </div>
      </template>
      <template v-else>
        <form class="live-fields" @submit.prevent="inspectProcess">
          <label
            >本机 PID<input
              v-model.number="pid"
              class="input mono"
              type="number"
              min="5"
              max="4294967295"
              required
              @input="confirm = false"
          /></label>
          <label
            >本机进程启动时间（RFC3339）<input
              v-model="startTime"
              class="input mono"
              placeholder="2026-11-30T09:00:00.1234567+08:00"
              maxlength="40"
              required
              @input="confirm = false"
          /></label>
          <label class="live-confirm"
            ><input v-model="confirm" type="checkbox" /> 我已核对目标位于 {{ status.host }}，且 PID
            和启动时间来自当前本机。</label
          >
          <button class="button primary" :disabled="busy || !confirm">查询进程模块</button>
        </form>
        <div v-if="modules">
          <p class="muted">
            {{ modules.host }} · PID {{ modules.pid }} · {{ modules.startTime }} ·
            {{ modules.modules.length }} 个模块<span v-if="modules.limitReached">（已达上限）</span>
          </p>
          <ul class="live-list mono">
            <li v-for="row in modules.modules" :key="row.baseAddress">
              <strong>{{ row.path }}</strong>
              <span
                >基址 {{ row.baseAddress }} · 映像 {{ row.imageBytes }} B · 文件
                {{ row.fileBytes === null ? '未读取' : row.fileBytes + ' B' }}</span
              >
            </li>
          </ul>
        </div>
      </template>
    </template>
    <p v-if="busy" role="status">正在读取…</p>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.live-panel {
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 16px;
  overflow-wrap: anywhere;
}
.live-panel :is(h2, h3, p) {
  margin: 0;
}
.live-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.live-tools [aria-pressed='true'] {
  background: var(--selected);
}
.live-fields {
  display: grid;
  gap: 8px;
  justify-items: start;
}
.live-fields label:not(.live-confirm) {
  width: min(100%, 32rem);
  display: grid;
  gap: 4px;
}
.live-fields input:not([type='checkbox']) {
  width: 100%;
  min-width: 0;
}
.live-list {
  display: grid;
  padding: 0;
  list-style: none;
  max-height: 24rem;
  overflow: auto;
}
.live-list li {
  display: grid;
  justify-items: start;
  gap: 4px;
  padding: 7px 0;
  border-bottom: 1px solid var(--line-soft);
}
.live-list button {
  white-space: normal;
  text-align: left;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.live-result {
  border-top: 1px solid var(--line);
  padding-top: 10px;
  min-width: 0;
  display: grid;
  gap: 6px;
}
@media (min-width: 1000px) {
  .file-fields {
    grid-template-columns: minmax(0, 32rem) minmax(0, 22rem);
  }
  .file-fields label {
    width: 100%;
  }
  .file-output.paired {
    display: grid;
    grid-template-columns: minmax(12rem, 32%) minmax(0, 1fr);
    gap: 16px;
  }
  .paired .live-result {
    border-top: 0;
    border-left: 1px solid var(--line);
    padding: 0 0 0 16px;
  }
}
@media (max-width: 999px) {
  .file-fields .live-tools {
    grid-row: 2;
  }
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 22rem;
  overflow: auto;
}
</style>
