<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import {
  digestAlgorithms,
  type SmartText,
  type ContentStat,
  stringsWindowBytes,
  type FileIdentification,
  type FileMultiDigest,
  type FileStrings,
  type StoredDigest,
} from '@contracts';
import { invoke } from '../../lib/bridge';
import UiDataTable from '../../ui/UiDataTable.vue';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import { useScopedAction } from './useScopedAction';

const props = defineProps<{
  evidenceId: string;
  nodeId: string;
  mode: 'identify' | 'strings' | 'multiHash' | 'tags' | 'textPreview' | 'contentStat';
  busy: boolean;
}>();
const emit = defineEmits<{ saved: [] }>();
const { pending, error, isActive, act } = useScopedAction();
const hash = ref<FileMultiDigest>();
const algos = ref<(typeof digestAlgorithms)[number][]>([...digestAlgorithms]);
const algoLabels = { md5: 'MD5', sha1: 'SHA-1', sha256: 'SHA-256', sm3: 'SM3' };
const tag = ref('');
const tagLoaded = ref(false);
const tagExists = ref(false);
const feedback = ref('');
const smart = shallowRef<SmartText>();
const probe = shallowRef<ContentStat>();
const tools = {
  identify: ['内容类型识别', '运行 Magika'],
  strings: ['可打印字符串', '提取字符串'],
  multiHash: ['多算法哈希', '计算哈希'],
  tags: ['原生标签', '读取原生标签'],
  textPreview: ['智能文本', '读取智能文本'],
  contentStat: ['内容探针', '读取内容属性'],
} as const;
const report = shallowRef<FileIdentification>();
const results = ref<FileStrings>();
const encoding = ref<FileStrings['encoding']>('ascii');
const minLength = ref(4);
const offset = ref('0');
const length = ref(stringsWindowBytes);
const limit = ref(200);
const encodings = ['ascii', 'utf-8', 'utf-16le', 'utf-16be'] as const;

function read() {
  return act(async () => {
    const { evidenceId, nodeId } = props;
    feedback.value = '';
    if (props.mode === 'textPreview') {
      smart.value = undefined;
      const value = await invoke<SmartText>({
        operation: 'files.textPreview',
        evidenceId,
        nodeId,
        maxBytes: 262144,
      });
      if (isActive()) smart.value = value;
    } else if (props.mode === 'contentStat') {
      probe.value = undefined;
      const value = await invoke<ContentStat>({
        operation: 'files.contentStat',
        evidenceId,
        nodeId,
      });
      if (isActive()) probe.value = value;
    } else if (props.mode === 'multiHash') {
      hash.value = undefined;
      const value = await invoke<FileMultiDigest>({
        operation: 'files.multiHash',
        evidenceId,
        nodeId,
        algos: [...algos.value],
      });
      if (isActive()) hash.value = value;
    } else if (props.mode === 'identify') {
      report.value = undefined;
      const value = await invoke<FileIdentification>({
        operation: 'files.identify',
        evidenceId,
        nodeId,
      });
      if (isActive()) report.value = value;
    } else {
      results.value = undefined;
      const value = await invoke<FileStrings>({
        operation: 'files.strings',
        evidenceId,
        nodeId,
        encoding: encoding.value,
        minLength: minLength.value,
        offset: offset.value,
        length: length.value,
        limit: limit.value,
      });
      if (isActive()) results.value = value;
    }
  });
}

function saveResult() {
  return act(async () => {
    feedback.value = '';
    const { evidenceId, nodeId } = props;
    if (props.mode === 'multiHash' && hash.value) {
      const entry: StoredDigest = {};
      for (const algo of digestAlgorithms) {
        const value = hash.value[algo];
        if (value !== null) entry[algo] = value;
      }
      await invoke({ operation: 'evidence.digestsSave', evidenceId, entries: { [nodeId]: entry } });
    } else if (report.value) {
      await invoke({
        operation: 'evidence.fileTypesSave',
        evidenceId,
        entries: { [nodeId]: report.value },
      });
    } else return;
    if (isActive()) {
      feedback.value = '已保存到原生案件';
      emit('saved');
    }
  });
}
function readTag() {
  return act(async () => {
    feedback.value = '';
    tagLoaded.value = false;
    const { evidenceId, nodeId } = props;
    const tags = await invoke<Record<string, string>>({
      operation: 'evidence.tagsGet',
      evidenceId,
      nodeIds: [nodeId],
    });
    if (!isActive()) return;
    tagExists.value = Object.hasOwn(tags, nodeId);
    tag.value = tagExists.value ? tags[nodeId]! : '';
    tagLoaded.value = true;
  });
}
function editTag(remove: boolean) {
  return act(async () => {
    feedback.value = '';
    const { evidenceId, nodeId } = props;
    await invoke({
      operation: 'evidence.tagsEdit',
      evidenceId,
      upserts: remove ? {} : { [nodeId]: tag.value },
      deleteNodeIds: remove ? [nodeId] : [],
    });
    if (!isActive()) return;
    tagExists.value = !remove;
    if (remove) tag.value = '';
    feedback.value = remove ? '已移除原生标签' : '已保存原生标签';
    emit('saved');
  });
}
let started = false;
watch(
  () => props.busy,
  (busy) => {
    if (busy || started) return;
    started = true;
    if (props.mode === 'tags') void readTag();
    else if (props.mode === 'textPreview' || props.mode === 'contentStat') void read();
  },
  { immediate: true },
);
</script>

<template>
  <section class="content-tools" :aria-label="tools[mode][0]">
    <template v-if="mode === 'tags'">
      <div>
        <button class="button small" :disabled="busy || pending" @click="readTag">
          读取原生标签
        </button>
      </div>
      <form v-if="tagLoaded" @submit.prevent="editTag(false)">
        <label
          >文件标签<input v-model="tag" class="input" :disabled="busy || pending" required
        /></label>
        <button class="button small primary" :disabled="busy || pending">保存标签</button>
        <button
          type="button"
          class="button small"
          :disabled="busy || pending || !tagExists"
          @click="editTag(true)"
        >
          移除标签
        </button>
      </form>
    </template>
    <form v-else @submit.prevent="read">
      <fieldset v-if="mode === 'multiHash'" :disabled="busy || pending">
        <legend>哈希算法</legend>
        <label v-for="algo in digestAlgorithms" :key="algo">
          <input v-model="algos" type="checkbox" :value="algo" />{{ algoLabels[algo] }}
        </label>
      </fieldset>
      <template v-if="mode === 'strings'">
        <label
          >编码<select v-model="encoding" class="input">
            <option v-for="name in encodings" :key="name" :value="name">{{ name }}</option>
          </select></label
        >
        <label
          >最少字符<input
            v-model.number="minLength"
            class="input"
            type="number"
            min="1"
            max="4096"
            required
        /></label>
        <label
          >起始字节<input
            v-model="offset"
            class="input mono"
            inputmode="numeric"
            pattern="[0-9]+"
            maxlength="20"
            required
        /></label>
        <label
          >扫描字节数<input
            v-model="length"
            class="input mono"
            inputmode="numeric"
            pattern="[0-9]+"
            maxlength="7"
            required
        /></label>
        <label
          >命中上限<input
            v-model.number="limit"
            class="input"
            type="number"
            min="1"
            max="10000"
            required
        /></label>
      </template>
      <button
        class="button small primary"
        :disabled="busy || pending || (mode === 'multiHash' && !algos.length)"
      >
        {{ tools[mode][1] }}
      </button>
      <button
        v-if="hash || report"
        type="button"
        class="button small"
        :disabled="busy || pending"
        @click="saveResult"
      >
        保存到原生案件
      </button>
    </form>
    <p v-if="pending" role="status">正在处理…</p>
    <p v-if="feedback" role="status">{{ feedback }}</p>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    <template v-if="hash">
      <p>已计算 {{ hash.bytesHashed }} 字节</p>
      <p v-if="hash.truncated || hash.readFaultsDetected" class="inline-warn" role="status">
        {{ hash.truncated ? '读取已截断。' : '' }}
        <span v-if="hash.readFaultsDetected"
          >涉及 {{ hash.badRegions.length }} 处坏区，共 {{ hash.syntheticBytes }} 字节补零。</span
        >
        原生哈希清单只保存算法值。
      </p>
      <UiKeyValue
        class="hash-result"
        :rows="
          digestAlgorithms
            .filter((algo) => hash?.[algo] != null)
            .map((algo) => ({ label: algoLabels[algo], value: hash![algo]!, mono: true }))
        "
        :raw="hash"
        raw-label="原生哈希回执"
      />
    </template>
    <UiKeyValue
      v-if="report"
      :rows="[
        { label: '识别标签', value: report.label },
        { label: 'MIME', value: report.mimeType, mono: true },
        { label: '分组', value: report.group },
        { label: '置信度（0–1）', value: String(report.score) },
        { label: '识别来源', value: report.inferred ? 'Magika 模型推断' : '规则判定' },
        { label: '说明', value: report.description },
        { label: '常见扩展名', value: report.extensions.join('、') || '—' },
        { label: '文本', value: report.isText ? '是' : '否' },
        { label: '原生文件长度', value: report.fileLen + ' 字节', mono: true },
      ]"
      :raw="report"
      raw-label="原生识别回执"
    />
    <template v-if="smart">
      <p role="status">
        <strong class="mono">{{ smart.encoding }}</strong> ·
        {{ smart.fromBom ? 'BOM 声明' : '自动识别' }}
      </p>
      <p v-if="smart.truncated" class="inline-warn">已截断：只读取文件开头 256 KiB。</p>
      <p v-if="smart.hadErrors" class="inline-warn">有无法解码的字节，原生引擎已用替换字符标示。</p>
      <pre class="smart-text">{{ smart.text }}</pre>
    </template>
    <UiKeyValue
      v-if="probe"
      :rows="[
        { label: 'MIME', value: probe.mime, mono: true },
        { label: '魔数（十六进制）', value: probe.magicHex, mono: true },
        { label: '大小', value: probe.size + ' 字节', mono: true },
        { label: 'inode', value: probe.inode, mono: true },
        { label: '模式（八进制）', value: probe.mode?.toString(8), mono: true },
        { label: '采样熵', value: probe.entropy },
        { label: '数据运行段', value: probe.dataRuns.length },
      ]"
      :raw="probe"
      raw-label="原生属性与字节范围"
    />
    <template v-if="results">
      <p role="status">
        {{ results.strings.length }} 条命中 · 从 {{ results.offset }} 字节起读取
        {{ results.bytesRead }} / {{ results.size }} 字节（文件总长）
      </p>
      <p v-if="results.truncated" class="inline-warn" role="status">
        结果不完整：扫描范围、命中数或单条文本达到上限。
      </p>
      <p v-if="results.readFaults.readFaultsDetected" class="inline-warn" role="status">
        读取涉及 {{ results.readFaults.badRegions.length }} 处坏区，共
        {{ results.readFaults.syntheticBytes }} 字节补零。
      </p>
      <UiDataTable
        v-if="results.strings.length"
        :columns="[
          { key: 'offset', label: '字节偏移', align: 'right', width: '112px' },
          { key: 'text', label: '文本' },
        ]"
        table-class="strings-table"
      >
        <tr v-for="hit in results.strings" :key="hit.offset">
          <td class="num">{{ hit.offset }}</td>
          <td class="mono">{{ hit.text }}<small v-if="hit.truncated">（已截断）</small></td>
        </tr>
      </UiDataTable>
    </template>
  </section>
</template>

<style scoped>
.content-tools {
  display: grid;
  gap: 10px;
  padding: 12px;
}
.content-tools form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: end;
}
.content-tools label {
  display: grid;
  gap: 4px;
}
.content-tools input {
  width: 9em;
}
.content-tools fieldset {
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
}
.content-tools fieldset label {
  display: flex;
  align-items: center;
}
.content-tools input[type='checkbox'] {
  width: auto;
}
.hash-result :deep(.ui-kv-grid) {
  grid-template-columns: 64px minmax(0, 1fr);
}
.smart-text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
:deep(.strings-table td:last-child) {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
