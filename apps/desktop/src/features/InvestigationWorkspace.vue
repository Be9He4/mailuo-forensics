<script setup lang="ts">
import UiOperationError from '../ui/UiOperationError.vue';
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import { ArrowUpRight, FileText, FolderOutput, Plus } from '@lucide/vue';
import {
  caseTagCategories,
  caseTagLabels,
  investigationReportSectionLabels,
  investigationTab,
  reportFormats,
  reportTemplates,
  reportTemplateLabels,
  templateSections,
  type CaseTag,
  type InvestigationChange,
  type InvestigationDocument,
  type InvestigationItem,
  type InvestigationLanding,
  type InvestigationNote,
  type ReportExportReceipt,
  type ReportExportRequest,
} from '@contracts';
import { bridge, invoke } from '../lib/bridge';
import AssistantWorkspace from './AssistantWorkspace.vue';
import UiDataTable from '../ui/UiDataTable.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiTabs from '../ui/UiTabs.vue';
import { tabPanel } from '../ui/tab-panel';

const props = defineProps<{ caseId: string; readOnly: boolean; noteId?: string }>();
const emit = defineEmits<{ locate: [landing: InvestigationLanding]; noteOpened: []; workflows: [] }>();
const doc = shallowRef<InvestigationDocument>();
const loading = ref(true);
const busy = ref(false);
const error = ref<unknown>('');
const message = ref('');
const tab = ref<InvestigationDocument['view']['tab']>('basket');
const types = {
  file: '检材文件',
  'search-hit': '搜索命中',
  'timeline-event': '时间线事件',
  'wi-record': 'WI 报告记录',
  'wechat-record': '微信数据库记录',
  'memory-artifact': '离线内存分析记录',
  bookmark: '案件书签',
  synthesis: '综合研判快照',
};
const formats = { all: 'HTML + Markdown + JSON', html: 'HTML', markdown: 'Markdown', json: 'JSON' };
const tabs = computed(() => [
  { id: 'basket', label: '调查篮', count: doc.value?.items.length },
  { id: 'notes', label: '调查笔记', count: doc.value?.notes.length },
  { id: 'tags', label: '标签管理', count: doc.value?.tags.length },
  { id: 'reports', label: '报告生成与历史' },
  { id: 'assistant', label: '智能辅助' },
]);
const sections = Object.keys(investigationReportSectionLabels) as NonNullable<
  ReportExportRequest['sections']
>;
const dialog = ref<'note' | 'tag' | 'item' | 'remove'>();
const editing = ref('');
const note = ref({ title: '', markdown: '', itemIds: [] as string[], tagIds: [] as string[] });
const tag = ref<Omit<CaseTag, 'id'>>({ name: '', category: 'custom', description: '' });
const itemTags = ref<string[]>([]);
const deletion = shallowRef<{ change: InvestigationChange; title: string }>();
const template = ref<ReportExportRequest['template']>('standard-case');
const format = ref<ReportExportRequest['format']>('all');
const selectedSections = ref<NonNullable<ReportExportRequest['sections']>>([
  ...templateSections['standard-case'],
]);
const selectedItems = ref<string[]>([]);
const useSubset = ref(false);
const destination = ref('');
const citation = ref('');
const selectedReport = ref<string>();
const itemMap = computed(
  () =>
    new Map(
      doc.value
        ? [...doc.value.items, ...doc.value.retiredItems].map((item) => [item.id, item])
        : [],
    ),
);
const tagMap = computed(() => new Map(doc.value?.tags.map((tag) => [tag.id, tag.name])));
const history = computed(() =>
  doc.value?.reports.find((receipt) => receipt.id === selectedReport.value),
);
const noteFields = { title: '标题', markdown: '正文', itemIds: '引用', tagIds: '标签' };
const labels = (tags: string[]) =>
  tags
    .map((id) => tagMap.value.get(id))
    .filter(Boolean)
    .join('、');
watch(template, (value) => {
  selectedSections.value = [...templateSections[value]];
});

async function load() {
  if (!props.caseId) {
    loading.value = false;
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    doc.value = await invoke<InvestigationDocument>({
      operation: 'investigation.get',
      caseId: props.caseId,
    });
    tab.value = props.noteId ? 'notes' : doc.value.view.tab;
    if (props.noteId) {
      const id = props.noteId;
      await nextTick();
      const record = document.getElementById('investigation-note-' + id);
      record?.focus();
      record?.scrollIntoView({ block: 'nearest' });
      if (record) emit('noteOpened');
    }
  } catch (reason) {
    error.value = reason;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

async function run<T>(action: () => Promise<T>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    return await action();
  } catch (reason) {
    error.value = reason;
  } finally {
    busy.value = false;
  }
}
async function mutate(change: InvestigationChange, feedback?: string) {
  const next = await invoke<InvestigationDocument>({
    operation: 'investigation.change',
    caseId: props.caseId,
    change,
  });
  doc.value = next;
  if (feedback) message.value = feedback;
  return next;
}
function chooseTab(value: string) {
  if (busy.value || !investigationTab.safeParse(value).success) return;
  tab.value = value as typeof tab.value;
  if (!props.readOnly) void run(() => mutate({ kind: 'view', view: { tab: tab.value } }));
}
async function refreshNotes() {
  await run(async () => {
    doc.value = await invoke<InvestigationDocument>({ operation: 'investigation.get', caseId: props.caseId });
  });
}
function editNote(value?: InvestigationNote) {
  error.value = '';
  editing.value = value?.id ?? '';
  note.value = {
    title: value?.title ?? '',
    markdown: value?.markdown ?? '',
    itemIds: [...(value?.itemIds ?? [])],
    tagIds: [...(value?.tagIds ?? [])],
  };
  dialog.value = 'note';
}
function editTag(value?: CaseTag) {
  error.value = '';
  editing.value = value?.id ?? '';
  tag.value = {
    name: value?.name ?? '',
    description: value?.description ?? '',
    category: value?.category ?? 'custom',
  };
  dialog.value = 'tag';
}
function editItem(value: InvestigationItem) {
  error.value = '';
  editing.value = value.id;
  itemTags.value = [...value.tagIds];
  dialog.value = 'item';
}
function askRemove(change: InvestigationChange, title: string) {
  error.value = '';
  deletion.value = { change, title };
  dialog.value = 'remove';
}
async function saveDialog() {
  const change: InvestigationChange =
    dialog.value === 'note'
      ? {
          kind: 'save-note',
          id: editing.value || undefined,
          note: { ...note.value, itemIds: [...note.value.itemIds], tagIds: [...note.value.tagIds] },
        }
      : dialog.value === 'tag'
        ? { kind: 'save-tag', id: editing.value || undefined, tag: { ...tag.value } }
        : dialog.value === 'item'
          ? { kind: 'item-tags', id: editing.value, tagIds: [...itemTags.value] }
          : deletion.value!.change;
  if (await run(() => mutate(change, dialog.value === 'remove' ? '已移除。' : '已保存。')))
    dialog.value = undefined;
}
async function locate(id: string) {
  const result = await run(() =>
    invoke<InvestigationLanding>({
      operation: 'investigation.locate',
      caseId: props.caseId,
      itemId: id,
    }),
  );
  if (result) emit('locate', result);
}
function locateCode() {
  const match = /^mailuo-ref:([0-9a-f-]{36})\/([0-9a-f-]{36})$/i.exec(citation.value.trim());
  if (!match || match[1] !== props.caseId) {
    error.value = '定位码格式不符，或不属于当前案件。';
    return;
  }
  void locate(match[2]);
}
function pickDirectory() {
  void run(async () => {
    const path = await bridge.chooseDirectory();
    if (path) destination.value = path;
  });
}
function exportReport() {
  void run(async () => {
    const receipt = await invoke<ReportExportReceipt>({
      operation: 'reports.export',
      caseId: props.caseId,
      destination: destination.value.trim(),
      template: template.value,
      format: format.value,
      sections: [...selectedSections.value],
      itemIds: useSubset.value ? [...selectedItems.value] : undefined,
    });
    doc.value = { ...doc.value!, reports: [receipt, ...doc.value!.reports].slice(0, 250) };
    selectedReport.value = receipt.id;
    message.value = `已生成 ${receipt.files.length} 份报告与 SHA-256 清单。`;
  });
}
// Render note headings and paragraphs with Vue text nodes; source HTML stays literal.
function noteLines(markdown: string) {
  return markdown.split(/\r?\n/).map((line) => {
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    return { heading: Boolean(heading), text: heading?.[1] ?? line };
  });
}
const columns = [
  { key: 'reference', label: '来源与引用' },
  { key: 'action', label: '操作' },
];
const dialogTitle = computed(() =>
  dialog.value === 'note'
    ? editing.value
      ? '编辑调查笔记'
      : '撰写调查笔记'
    : dialog.value === 'tag'
      ? editing.value
        ? '编辑案件标签'
        : '新建案件标签'
      : dialog.value === 'item'
        ? '设置引用标签'
        : '确认移除',
);
</script>

<template>
  <section class="page investigation-page" aria-label="调查与报告">
    <header class="investigation-heading">
      <div>
        <p class="investigation-kicker"><FileText :size="15" /> 案件工作区</p>
        <h1>调查与报告</h1>
        <p class="muted">原记录只读。将调查篮中的引用写入笔记，再生成离线报告。</p>
      </div>
      <button v-if="doc && !readOnly" class="button primary" :disabled="busy" @click="editNote()">
        <Plus :size="16" />撰写笔记
      </button>
    </header>

    <UiOperationError v-if="error && !dialog" :cause="error" />
    <p v-if="message" class="investigation-message" role="status">{{ message }}</p>
    <p v-if="!caseId" class="muted">先创建或打开案件，即可收集引用。</p>
    <p v-else-if="loading" class="muted">正在读取调查工作区…</p>
    <button v-else-if="!doc" class="button" @click="load">重新读取</button>

    <div v-else class="investigation-layout">
      <UiTabs
        :tabs="tabs"
        :model-value="tab"
        group="investigation"
        variant="rail"
        aria-label="调查与报告分区"
        @update:model-value="chooseTab"
      />
      <div v-bind="tabPanel('investigation', tab)" class="investigation-content">
        <AssistantWorkspace
          v-if="tab === 'assistant'"
          :case-id="caseId"
          :read-only="readOnly"
          @locate="locate"
          @adopted="refreshNotes"
          @workflows="emit('workflows')"
        />
        <template v-else-if="tab === 'basket'">
          <h2>调查篮</h2>
          <p v-if="!doc.items.length" class="investigation-empty">
            在文件检视器、时间线、内存分析、WI 报告等记录详情中选择「加入调查篮」。
          </p>
          <UiDataTable
            v-else
            :columns="columns"
            :resizable="false"
            table-class="investigation-table"
          >
            <tr v-for="item in doc.items" :key="item.id">
              <td>
                <span class="badge">{{ types[item.target.kind] }}</span>
                <strong class="reference-title">{{ item.title }}</strong>
                <small class="muted"
                  >{{ item.evidenceLabel
                  }}<template v-if="item.volumeLabel || item.volumeId">
                    · {{ item.volumeLabel || item.volumeId }}</template
                  ></small
                >
                <small v-if="item.summary !== item.title" class="mono reference-path">{{
                  item.summary
                }}</small>
                <small v-if="labels(item.tagIds)" class="reference-tags"
                  >标签 · {{ labels(item.tagIds) }}</small
                >
                <small v-if="doc.notes.some((n) => n.itemIds.includes(item.id))" class="muted">
                  关联笔记 ·
                  {{
                    doc.notes
                      .filter((n) => n.itemIds.includes(item.id))
                      .map((n) => n.title)
                      .join('、')
                  }}
                </small>
              </td>
              <td>
                <div class="investigation-actions">
                  <button
                    class="button small"
                    :disabled="readOnly || busy"
                    @click="locate(item.id)"
                  >
                    <ArrowUpRight :size="14" />回跳原记录
                  </button>
                  <button class="button small" :disabled="readOnly || busy" @click="editItem(item)">
                    设置标签
                  </button>
                  <button
                    class="button small"
                    :disabled="readOnly || busy"
                    @click="askRemove({ kind: 'remove-item', id: item.id }, item.title)"
                  >
                    移除
                  </button>
                </div>
              </td>
            </tr>
          </UiDataTable>
        </template>

        <template v-else-if="tab === 'notes'">
          <h2>调查笔记</h2>
          <p v-if="!doc.notes.length" class="investigation-empty">
            还没有调查笔记。撰写第一篇笔记，并选择调查篮里的原记录作为引用。
          </p>
          <article v-for="entry in doc.notes" :key="entry.id" :id="'investigation-note-' + entry.id" tabindex="-1" class="investigation-record">
            <div class="investigation-row">
              <h3>{{ entry.title }}</h3>
              <div class="investigation-actions">
                <button class="button small" :disabled="readOnly || busy" @click="editNote(entry)">
                  编辑
                </button>
                <button
                  class="button small"
                  :disabled="readOnly || busy"
                  @click="askRemove({ kind: 'remove-note', id: entry.id }, entry.title)"
                >
                  删除
                </button>
              </div>
            </div>
            <small v-if="entry.assistant" class="muted">智能辅助 · 人工已复核 · {{entry.assistant.model}} · {{entry.assistant.reviewedAt}}</small>
            <div v-if="entry.markdown" class="note-body">
              <template v-for="(line, index) in noteLines(entry.markdown)" :key="index">
                <h4 v-if="line.heading">{{ line.text }}</h4>
                <div v-else-if="line.text">{{ line.text }}</div>
                <br v-else />
              </template>
            </div>
            <p class="muted">
              更新于 <time :datetime="entry.updatedAt">{{ entry.updatedAt }}</time
              ><template v-if="labels(entry.tagIds)"> · {{ labels(entry.tagIds) }}</template>
            </p>
            <div v-if="entry.itemIds.length" class="reference-links" aria-label="笔记引用">
              <button
                v-for="id in entry.itemIds"
                :key="id"
                class="button small"
                :disabled="readOnly || busy"
                @click="locate(id)"
              >
                <ArrowUpRight :size="14" />{{ itemMap.get(id)?.title }}
              </button>
            </div>
            <details v-if="entry.history.length" class="muted">
              <summary>修改历史（{{ entry.history.length }}）</summary>
              <ul>
                <li v-for="(revision, index) in entry.history" :key="index">
                  {{ revision.at }} · {{ revision.fields.map((f) => noteFields[f]).join('、') }}
                </li>
              </ul>
            </details>
          </article>
          <details
            v-if="doc.notes.some((entry) => entry.itemIds.length)"
            class="investigation-record"
          >
            <summary>笔记引用关系</summary>
            <ul class="relationship-list">
              <li v-for="entry in doc.notes.filter((n) => n.itemIds.length)" :key="entry.id">
                <strong>{{ entry.title }}</strong>
                <ul>
                  <li v-for="id in entry.itemIds" :key="id">
                    <button class="button small" :disabled="readOnly || busy" @click="locate(id)">
                      {{ itemMap.get(id)?.title }} <ArrowUpRight :size="14" />
                    </button>
                  </li>
                </ul>
              </li>
            </ul>
          </details>
        </template>

        <template v-else-if="tab === 'tags'">
          <div class="investigation-row">
            <h2>案件标签</h2>
            <button class="button" :disabled="readOnly || busy" @click="editTag()">
              <Plus :size="15" />新建标签
            </button>
          </div>
          <p v-if="!doc.tags.length" class="investigation-empty">
            没有案件标签。标签可同时用于调查篮条目和调查笔记。
          </p>
          <article
            v-for="entry in doc.tags"
            :key="entry.id"
            class="investigation-record investigation-row"
          >
            <div>
              <h3>
                {{ entry.name }} <small class="badge">{{ caseTagLabels[entry.category] }}</small>
              </h3>
              <p v-if="entry.description">{{ entry.description }}</p>
            </div>
            <div class="investigation-actions">
              <button class="button small" :disabled="readOnly || busy" @click="editTag(entry)">
                编辑
              </button>
              <button
                class="button small"
                :disabled="readOnly || busy"
                @click="askRemove({ kind: 'remove-tag', id: entry.id }, entry.name)"
              >
                删除
              </button>
            </div>
          </article>
        </template>

        <template v-else>
          <h2>生成离线报告</h2>
          <form class="investigation-form" @submit.prevent="exportReport">
            <div class="report-options">
              <label
                >模板<select v-model="template" class="input" :disabled="busy || readOnly">
                  <option v-for="value in reportTemplates" :key="value" :value="value">
                    {{ reportTemplateLabels[value] }}
                  </option>
                </select></label
              >
              <label
                >格式<select v-model="format" class="input" :disabled="busy || readOnly">
                  <option v-for="value in reportFormats" :key="value" :value="value">
                    {{ formats[value] }}
                  </option>
                </select></label
              >
            </div>
            <fieldset :disabled="busy || readOnly">
              <legend>报告章节</legend>
              <div class="check-list">
                <label v-for="value in sections" :key="value"
                  ><input v-model="selectedSections" type="checkbox" :value="value" />
                  {{ investigationReportSectionLabels[value] }}</label
                >
              </div>
              <small
                v-if="
                  selectedSections.includes('notes') && !selectedSections.includes('references')
                "
                class="muted"
                >笔记选入的引用仍会附在报告中。</small
              >
            </fieldset>
            <fieldset :disabled="busy || readOnly">
              <legend>调查篮范围</legend>
              <label class="inline-check"
                ><input v-model="useSubset" type="checkbox" />只导出勾选条目</label
              >
              <div v-if="useSubset" class="check-list scrolling-checks">
                <label v-for="item in doc.items" :key="item.id"
                  ><input v-model="selectedItems" type="checkbox" :value="item.id" />
                  {{ item.title }}</label
                >
              </div>
            </fieldset>
            <label for="investigation-destination">输出目录</label>
            <div class="investigation-actions destination-control">
              <input
                id="investigation-destination"
                v-model="destination"
                class="input mono"
                placeholder="选择或输入绝对路径"
                maxlength="4096"
                required
                :disabled="busy || readOnly"
              />
              <button
                class="button"
                type="button"
                :disabled="busy || readOnly"
                @click="pickDirectory"
              >
                选择目录
              </button>
            </div>
            <p class="muted">将在选定目录下新建报告子目录，不覆盖已有文件。</p>
            <div>
              <button
                class="button primary"
                :disabled="
                  busy ||
                  readOnly ||
                  !destination.trim() ||
                  !selectedSections.length ||
                  (useSubset && !selectedItems.length)
                "
              >
                <FolderOutput :size="16" />{{ busy ? '正在处理…' : '导出报告' }}
              </button>
            </div>
          </form>

          <section class="investigation-record">
            <h2>报告历史</h2>
            <form class="investigation-form" @submit.prevent="locateCode">
              <label for="investigation-citation">从离线报告回跳</label>
              <div class="investigation-actions destination-control">
                <input
                  id="investigation-citation"
                  v-model="citation"
                  class="input mono"
                  placeholder="粘贴报告中的 mailuo-ref 定位码"
                  maxlength="90"
                />
                <button class="button" :disabled="busy || readOnly || !citation.trim()">
                  定位原记录
                </button>
              </div>
            </form>
            <p v-if="!doc.reports.length" class="muted">本案尚未导出调查报告。</p>
            <label v-else class="history-select"
              >导出批次
              <select v-model="selectedReport" class="input">
                <option :value="undefined">选择导出批次</option>
                <option v-for="receipt in doc.reports" :key="receipt.id" :value="receipt.id">
                  {{ receipt.generatedAt }} · {{ reportTemplateLabels[receipt.template] }}
                </option>
              </select>
            </label>
            <div v-if="history" aria-label="报告回执" class="investigation-receipt">
              <p class="mono">{{ history.directory }}</p>
              <ul>
                <li v-for="file in [...history.files, history.manifest]" :key="file.name">
                  <strong>{{ file.name }}</strong> · {{ file.bytes }} 字节
                  <code>{{ file.sha256 }}</code>
                </li>
              </ul>
              <div v-if="history.itemIds.length" class="reference-links" aria-label="报告引用">
                <button
                  v-for="id in history.itemIds"
                  :key="id"
                  class="button small"
                  :disabled="busy || readOnly || !itemMap.has(id)"
                  @click="locate(id)"
                >
                  <ArrowUpRight :size="14" />{{ itemMap.get(id)?.title ?? '引用已从调查篮移除' }}
                </button>
              </div>
            </div>
          </section>
        </template>
      </div>
    </div>
    <UiDialog v-if="dialog" :title="dialogTitle" :busy="busy" @dismiss="dialog = undefined">
      <template #default="{ dismiss }">
        <form class="investigation-form" @submit.prevent="saveDialog">
          <template v-if="dialog === 'note'">
            <label
              >标题<input v-model="note.title" class="input" maxlength="200" required autofocus
            /></label>
            <label
              >Markdown 正文<textarea
                v-model="note.markdown"
                class="input"
                rows="6"
                maxlength="65536"
                placeholder="记录研判、待核查问题与依据…"
              />
            </label>
            <fieldset>
              <legend>引用调查篮条目</legend>
              <p v-if="!doc?.items.length" class="muted">
                调查篮为空。可以先保存笔记，稍后添加引用。
              </p>
              <div class="check-list scrolling-checks">
                <label v-for="item in doc?.items" :key="item.id"
                  ><input v-model="note.itemIds" type="checkbox" :value="item.id" />
                  {{ item.title }} · {{ types[item.target.kind] }}</label
                >
              </div>
            </fieldset>
          </template>
          <template v-if="dialog === 'tag'">
            <label
              >标签名称<input v-model="tag.name" class="input" required maxlength="80" autofocus
            /></label>
            <label
              >分类<select v-model="tag.category" class="input">
                <option v-for="category in caseTagCategories" :key="category" :value="category">
                  {{ caseTagLabels[category] }}
                </option>
              </select></label
            >
            <label
              >说明<textarea v-model="tag.description" class="input" rows="3" maxlength="512" />
            </label>
          </template>
          <fieldset v-if="dialog === 'note' || dialog === 'item'">
            <legend>案件标签</legend>
            <p v-if="!doc?.tags.length" class="muted">可在「标签管理」创建标签。</p>
            <div class="check-list scrolling-checks">
              <label v-for="entry in doc?.tags" :key="entry.id"
                ><input
                  v-model="note.tagIds"
                  v-if="dialog === 'note'"
                  type="checkbox"
                  :value="entry.id"
                /><input v-else v-model="itemTags" type="checkbox" :value="entry.id" />
                {{ entry.name }}</label
              >
            </div>
          </fieldset>
          <p v-if="dialog === 'remove'">移除「{{ deletion?.title }}」？原记录及报告引用保留。</p>
          <UiOperationError v-if="error" :cause="error" />
          <div class="modal-actions">
            <button class="button" type="button" :disabled="busy" @click="dismiss">取消</button>
            <button
              class="button" :class="dialog === 'remove' ? 'danger' : 'primary'"
              :disabled="
                busy ||
                (dialog === 'note' && !note.title.trim()) ||
                (dialog === 'tag' && !tag.name.trim())
              "
            >
              {{ dialog === 'remove' ? '确认移除' : '保存' }}
            </button>
          </div>
        </form>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.investigation-page {
  max-width: 1260px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.investigation-heading,
.investigation-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  justify-content: space-between;
  align-items: center;
}
.investigation-heading {
  padding-block: 4px 18px;
  border-bottom: 1px solid var(--line);
}
.investigation-heading h1 {
  font-size: calc(var(--fs-xl) * 1.35);
  margin: 5px 0 6px;
}
.investigation-heading p,
.investigation-row h2,
.investigation-row h3 {
  margin: 0;
}
.investigation-kicker {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--text-2);
}
.investigation-layout {
  display: grid;
  grid-template-columns: minmax(150px, 180px) minmax(0, 1fr);
  gap: 20px;
  margin-block: 18px;
  align-items: start;
}
.investigation-content {
  min-width: 0;
}
.investigation-content h2 {
  margin: 0 0 12px;
}
.investigation-empty {
  border: 1px dashed var(--line);
  padding: 20px;
  color: var(--text-2);
  border-radius: var(--radius-sm);
}
.investigation-record {
  border-top: 1px solid var(--line);
  padding-block: 16px;
}
.investigation-record p {
  margin-block: 8px;
}
.investigation-actions,
.reference-links {
  display: flex;
  gap: 8px;
  align-items: start;
  flex-wrap: wrap;
  min-width: 0;
}
.reference-links {
  margin-block: 10px;
}
.reference-links .button {
  white-space: normal;
  text-align: start;
  max-width: 100%;
}
.reference-title,
.reference-path,
.reference-tags,
td small {
  display: block;
  margin-block: 4px;
  white-space: pre-wrap;
}
.investigation-content :deep(.investigation-table) {
  table-layout: fixed;
  min-width: 0;
}
.investigation-content :deep(.investigation-table td) {
  vertical-align: top;
  white-space: normal;
}
.note-body {
  max-width: 75ch;
  white-space: pre-wrap;
  font-size: var(--fs-lg);
  line-height: 1.55;
}
.note-body h4 {
  font-size: inherit;
  margin-block: 8px 3px;
}
.investigation-message {
  color: var(--text);
  margin-block: 12px;
  border-inline-start: 3px solid var(--ok);
  padding-inline: 10px;
}
.investigation-form {
  display: grid;
  gap: 9px;
  min-width: 0;
}
.investigation-form p {
  margin: 0;
}
.investigation-form > label,
.report-options > label,
.history-select {
  display: grid;
  gap: 5px;
  color: var(--text);
  min-width: 0;
}
.investigation-form .input {
  min-width: 0;
  width: 100%;
}
.investigation-form textarea {
  resize: vertical;
}
.report-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  gap: 12px;
}
fieldset {
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  padding: 8px 10px;
  min-width: 0;
  color: var(--text);
}
fieldset legend {
  padding-inline: 4px;
}
.check-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 14px;
}
.check-list label,
.inline-check {
  display: inline-flex;
  gap: 6px;
  align-items: baseline;
}
.check-list input,
.inline-check input {
  flex: none;
  accent-color: var(--accent);
}
.scrolling-checks {
  max-height: 10rem;
  overflow: auto;
}
.destination-control .input {
  flex: 1 1 190px;
}
.investigation-form + .investigation-record {
  margin-top: 22px;
}
.investigation-receipt code {
  display: block;
  color: var(--text-2);
}
.relationship-list,
.relationship-list ul {
  list-style: none;
  padding-inline-start: 0;
}
.relationship-list > li {
  margin-block: 8px;
}
.relationship-list ul {
  margin: 5px 0 12px 8px;
  padding-inline-start: 16px;
  border-inline-start: 1px solid var(--line);
}
.relationship-list ul > li {
  margin-block: 4px;
  position: relative;
}
.relationship-list ul > li::before {
  content: '';
  position: absolute;
  inset-inline-start: -16px;
  top: 50%;
  width: 12px;
  border-block-start: 1px solid var(--line);
}
.relationship-list .button {
  white-space: normal;
  text-align: start;
}
.history-select {
  margin-top: 12px;
}
@media (max-width: 760px) {
  .investigation-layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .investigation-layout > :deep(.ui-tabs) {
    flex-wrap: wrap;
  }
}
</style>
