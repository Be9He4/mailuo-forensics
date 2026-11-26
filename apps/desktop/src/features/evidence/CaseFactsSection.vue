<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import {
  digestAlgorithms,
  nativeFileTags,
  type FileIdentification,
  type FileRecord,
  type NativeOption,
  type StoredDigest,
} from '@contracts';
import { presentError } from '../../lib/error-present';
import { knownNodeNames } from '../../lib/evidence-display';
import UiPresentedError from '../../ui/UiPresentedError.vue';
import UiDialog from '../../ui/UiDialog.vue';
import NativeCaseGuide from './NativeCaseGuide.vue';
import { invoke } from '../../lib/bridge';
import UiDataTable from '../../ui/UiDataTable.vue';
import { useScopedAction } from './useScopedAction';

const props = defineProps<{
  section: 'digests' | 'types' | 'tags' | 'options';
  evidenceId: string;
  caseId: string;
  directoryEntries: FileRecord[];
  selectedFile?: FileRecord | null;
  busy: boolean;
}>();
const emit = defineEmits<{ caseOpened: []; tagsSaved: [] }>();
const { act, error, isActive, pending } = useScopedAction();
const disabled = computed(() => props.busy || pending.value);
const loaded = ref(false);
const nodeFilter = ref('');
const prefix = ref('');
const optionKey = ref('');
const optionValue = ref('');
const tagNode = ref('');
const tagLabel = ref('');
const digests = shallowRef<Record<string, StoredDigest>>({});
const types = shallowRef<Record<string, FileIdentification>>({});
const tags = shallowRef<Record<string, string>>({});
const options = shallowRef<NativeOption[]>([]);
const notice = ref('');
const draft = ref<string>();
const replacement = shallowRef<Record<string, string>>();
const dialogOpener = shallowRef<HTMLElement>();
const initialQuery = ref(true);
const needsCase = computed(() => presentError(error.value).code === 'CASE_NOT_OPEN');
const nodeNames = computed(() => knownNodeNames(props.directoryEntries, props.selectedFile));

const count = computed(() =>
  props.section === 'options'
    ? options.value.length
    : Object.keys({ digests: digests.value, types: types.value, tags: tags.value }[props.section])
        .length,
);

async function load() {
  const evidenceId = props.evidenceId;
  const id = nodeFilter.value;
  const byNode = { evidenceId, nodeIds: [id] };
  loaded.value = false;
  switch (props.section) {
    case 'digests': {
      const data = await invoke<Record<string, StoredDigest>>(
        id
          ? { operation: 'evidence.digestsGet', ...byNode }
          : { operation: 'evidence.digestsList', evidenceId },
      );
      if (isActive()) digests.value = data;
      break;
    }
    case 'types': {
      const data = await invoke<Record<string, FileIdentification>>(
        id
          ? { operation: 'evidence.fileTypesGet', ...byNode }
          : { operation: 'evidence.fileTypesList', evidenceId },
      );
      if (isActive()) types.value = data;
      break;
    }
    case 'tags': {
      const data = await invoke<Record<string, string>>({
        operation: 'evidence.tagsList',
        evidenceId,
      });
      if (isActive()) tags.value = data;
      break;
    }
    case 'options': {
      const data = await invoke<NativeOption[]>({
        operation: 'cases.nativeOptionsList',
        evidenceId,
        prefix: prefix.value,
      });
      if (isActive()) options.value = data;
      break;
    }
  }
  if (isActive()) loaded.value = true;
}

function query(id?: string) {
  initialQuery.value = false;
  if (id !== undefined) nodeFilter.value = id;
  notice.value = '';
  return act(load);
}
function openCase() {
  initialQuery.value = false;
  return act(async () => {
    await invoke({
      operation: 'cases.nativeOpen',
      caseId: props.caseId,
      evidenceId: props.evidenceId,
    });
    if (isActive()) emit('caseOpened');
  });
}
function saveOption() {
  return act(async () => {
    notice.value = '';
    await invoke({
      operation: 'cases.nativeOptionsSave',
      evidenceId: props.evidenceId,
      entries: [{ key: optionKey.value, value: optionValue.value }],
    });
    if (!isActive()) return;
    notice.value = `已保存 ${optionKey.value}`;
    await load();
  });
}
function editTag(remove: boolean) {
  return act(async () => {
    notice.value = '';
    const id = tagNode.value;
    await invoke({
      operation: 'evidence.tagsEdit',
      evidenceId: props.evidenceId,
      upserts: remove ? {} : { [id]: tagLabel.value },
      deleteNodeIds: remove ? [id] : [],
    });
    if (!isActive()) return;
    notice.value = remove ? '已移除原生标签' : '已保存原生标签';
    emit('tagsSaved');
    if (remove) tagLabel.value = '';
    await load();
  });
}
function selectTag(id: string) {
  tagNode.value = id;
  tagLabel.value = Object.hasOwn(tags.value, id) ? tags.value[id]! : '';
}
function reviewReplacement(event: SubmitEvent) {
  dialogOpener.value = event.submitter ?? undefined;
  return act(async () => {
    let raw: unknown;
    try {
      raw = JSON.parse(draft.value ?? '');
    } catch {
      throw new Error('请输入有效的 JSON 对象：键为节点 ID，值为标签文本。');
    }
    const parsed = nativeFileTags.safeParse(raw);
    if (!parsed.success) throw new Error('标签表须为 JSON 对象：键为节点 ID，值为标签文本。');
    replacement.value = parsed.data;
  });
}
function applyReplacement() {
  const entries = replacement.value;
  replacement.value = undefined;
  if (!entries) return;
  return act(async () => {
    notice.value = '';
    await invoke({
      operation: 'evidence.tagsReplace',
      evidenceId: props.evidenceId,
      entries,
      confirmed: true,
    });
    if (!isActive()) return;
    draft.value = undefined;
    notice.value = '已替换此检材的全部原生标签';
    emit('tagsSaved');
    await load();
  });
}
onMounted(() => void act(load));
</script>

<template>
  <div class="facts-section">
    <div><span class="badge" title="case.db / facts.db">原生分析库</span></div>
    <NativeCaseGuide
      v-if="initialQuery && needsCase"
      :disabled="disabled"
      :raw="error"
      @open="openCase"
    />
    <UiPresentedError v-else-if="error" :error="error">
      <template v-if="needsCase" #actions>
        <button class="button small primary" :disabled="disabled" @click="openCase">
          打开原生案件
        </button>
      </template>
    </UiPresentedError>
    <form class="facts-bar" @submit.prevent="query()">
      <template v-if="section === 'digests' || section === 'types'">
        <input
          v-model="nodeFilter"
          class="input mono"
          aria-label="节点 ID 查询"
          placeholder="节点 ID（留空列出全部）"
          :disabled="disabled"
        />
        <button class="button small" :disabled="disabled">查询</button>
        <button
          v-if="selectedFile?.kind === 'file'"
          type="button"
          class="button small"
          :disabled="disabled"
          @click="query(selectedFile.path)"
        >
          查询所选文件
        </button>
      </template>
      <template v-else-if="section === 'options'">
        <input
          v-model="prefix"
          class="input mono"
          aria-label="选项键前缀"
          placeholder="键前缀（留空列出全部）"
          :disabled="disabled"
        />
        <button class="button small" :disabled="disabled">按前缀查询</button>
        <span class="muted">写入此检材的原生案件，与工作区设置分开。</span>
      </template>
      <button v-else class="button small" :disabled="disabled">刷新标签表</button>
    </form>

    <p v-if="pending" role="status">正在处理原生案件请求…</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <template v-if="loaded">
      <p v-if="!count" class="muted" role="status">没有匹配的原生记录。</p>
      <UiDataTable
        v-if="section === 'digests' && count"
        :columns="[
          { key: 'node', label: '节点 ID' },
          { key: 'name', label: '文件名／路径' },
          { key: 'hash', label: '已保存算法与摘要' },
        ]"
      >
        <tr v-for="(row, id) in digests" :key="id">
          <td class="mono">{{ id }}</td>
          <td>{{ nodeNames.get(id) ?? '未解析路径' }}</td>
          <td>
            <div
              v-for="algo in digestAlgorithms.filter((key) => row[key])"
              :key="algo"
              class="mono"
            >
              {{ algo.replace(/^sha/, 'sha-').toUpperCase() }} · {{ row[algo] }}
            </div>
          </td>
        </tr>
      </UiDataTable>
      <UiDataTable
        v-if="section === 'types' && count"
        :columns="[
          { key: 'node', label: '节点 ID' },
          { key: 'name', label: '文件名／路径' },
          { key: 'type', label: '类型 / MIME' },
          { key: 'confidence', label: '置信度 / 来源' },
        ]"
      >
        <tr v-for="(row, id) in types" :key="id">
          <td class="mono">{{ id }}</td>
          <td>{{ nodeNames.get(id) ?? '未解析路径' }}</td>
          <td>{{ row.label }} · {{ row.mimeType }}</td>
          <td>{{ row.score }} · {{ row.inferred ? 'Magika 模型' : '规则' }}</td>
        </tr>
      </UiDataTable>
      <template v-if="section === 'tags'">
        <form class="facts-bar" @submit.prevent="editTag(false)">
          <input
            v-model="tagNode"
            class="input mono"
            aria-label="标签节点 ID"
            placeholder="节点 ID"
            :disabled="disabled"
            required
          />
          <button
            v-if="selectedFile?.kind === 'file'"
            type="button"
            class="button small"
            :disabled="disabled"
            @click="selectTag(selectedFile.path)"
          >
            使用所选文件
          </button>
          <input
            v-model="tagLabel"
            class="input"
            aria-label="原生标签文本"
            placeholder="标签文本"
            :disabled="disabled"
            required
          />
          <button class="button small primary" :disabled="disabled">保存单条标签</button>
          <button
            type="button"
            class="button small"
            :disabled="disabled || !tagNode"
            @click="editTag(true)"
          >
            删除单条标签
          </button>
        </form>
        <UiDataTable
          v-if="count"
          :columns="[
            { key: 'node', label: '节点 ID' },
            { key: 'name', label: '文件名／路径' },
            { key: 'tag', label: '标签' },
          ]"
        >
          <tr v-for="(tag, id) in tags" :key="id">
            <td>
              <button class="button small mono" :disabled="disabled" @click="selectTag(id)">
                {{ id }}
              </button>
            </td>
            <td>{{ nodeNames.get(id) ?? '未解析路径' }}</td>
            <td>{{ tag }}</td>
          </tr>
        </UiDataTable>
        <div v-if="draft === undefined">
          <button
            class="button small"
            :disabled="disabled"
            @click="draft = JSON.stringify(tags, null, 2)"
          >
            准备整表替换
          </button>
        </div>
        <form v-else class="replacement-draft" @submit.prevent="reviewReplacement">
          <label for="tag-replacement">替换草稿 · 节点 ID → 标签（JSON）</label>
          <textarea
            id="tag-replacement"
            v-model="draft"
            rows="5"
            class="input mono"
            :disabled="disabled"
            required
          />
          <div class="facts-bar">
            <button class="button small" :disabled="disabled">检查并确认替换</button>
            <button
              type="button"
              class="button small"
              :disabled="disabled"
              @click="draft = undefined"
            >
              放弃草稿
            </button>
          </div>
        </form>
      </template>
      <template v-if="section === 'options'">
        <form class="facts-bar" @submit.prevent="saveOption">
          <input
            v-model="optionKey"
            class="input mono"
            aria-label="选项键"
            placeholder="选项键"
            :disabled="disabled"
            maxlength="4096"
            required
          />
          <input
            v-model="optionValue"
            class="input"
            aria-label="选项值"
            placeholder="值（可空）"
            :disabled="disabled"
          />
          <button class="button small primary" :disabled="disabled">保存案件选项</button>
        </form>
        <UiDataTable
          v-if="count"
          :columns="[
            { key: 'key', label: '键' },
            { key: 'value', label: '值' },
          ]"
        >
          <tr v-for="entry in options" :key="entry.key">
            <td>
              <button
                class="button small mono"
                :disabled="disabled"
                @click="
                  optionKey = entry.key;
                  optionValue = entry.value;
                "
              >
                {{ entry.key }}
              </button>
            </td>
            <td class="mono">{{ entry.value }}</td>
          </tr>
        </UiDataTable>
      </template>
    </template>
    <UiDialog
      v-if="replacement"
      title="替换此检材的全部原生标签？"
      confirm-label="确认覆盖标签"
      danger
      :busy="disabled"
      :return-focus="dialogOpener"
      @dismiss="replacement = undefined"
      @confirm="applyReplacement"
    >
      <template #description>
        当前 {{ count }} 条标签将由草稿中的
        {{ Object.keys(replacement).length }} 条替代。未列入草稿的标签将被删除。
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
.facts-section,
.replacement-draft {
  display: grid;
  gap: 10px;
  padding-block: 10px;
}
.facts-section p {
  margin: 0;
}
.facts-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.facts-bar .input {
  width: min(22rem, 100%);
}
.facts-section td {
  overflow-wrap: anywhere;
}
.replacement-draft textarea {
  min-height: 6rem;
  resize: vertical;
}
</style>
