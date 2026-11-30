<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import {
  wiMarkTags,
  type AcquisitionRecord,
  type ReportSection,
  type WiMark,
  type WiMarksAction,
  type WiMarksDocument,
} from '../../../../packages/contracts/src/index';
import { invoke } from '../lib/bridge';
import UiDialog from '../ui/UiDialog.vue';

type Target = { section: ReportSection; index: number };
const props = defineProps<{ record: AcquisitionRecord }>();
const labels: Record<NonNullable<WiMark['tag']>, string> = {
  Malicious: '确认恶意',
  Suspicious: '可疑待查',
  FalsePositive: '误报',
  Handled: '已处理',
};
const open = ref(false);
const busy = ref(false);
const rows = ref<WiMark[]>();
const editing = ref<Target>();
const note = ref('');
const tag = ref<WiMark['tag'] | ''>('');
const query = ref('');
const filter = ref<WiMark['tag'] | '' | 'note'>('');
const error = ref('');
const removing = ref<WiMark>();
let generation = 0;
const visible = computed(() =>
  (rows.value ?? []).filter(
    (row) =>
      (!filter.value || (filter.value === 'note' ? row.tag === null : row.tag === filter.value)) &&
      [row.category, row.object, row.note].some((field) =>
        field.toLowerCase().includes(query.value.trim().toLowerCase()),
      ),
  ),
);
onBeforeUnmount(() => {
  generation++;
});

async function request(action: WiMarksAction) {
  if (busy.value) return false;
  const owner = ++generation;
  busy.value = true;
  error.value = '';
  try {
    const doc = await invoke<WiMarksDocument>({
      operation: 'acquisition.marks',
      caseId: props.record.caseId,
      reportId: props.record.id,
      action,
    });
    if (owner !== generation) return false;
    rows.value = doc.marks;
    return true;
  } catch (reason) {
    if (owner === generation)
      error.value = reason instanceof Error ? reason.message : String(reason);
    return false;
  } finally {
    if (owner === generation) busy.value = false;
  }
}
function edit(target: Target) {
  editing.value = target;
  const row = rows.value?.find((row) => row.key === 'case:' + target.section + ':' + target.index);
  note.value = row?.note ?? '';
  tag.value = row?.tag ?? '';
}
function editSaved(row: WiMark) {
  const [, section, index] = row.key.split(':');
  edit({ section: section as ReportSection, index: Number(index) });
}
async function show(target?: Target) {
  if (open.value) return;
  open.value = true;
  rows.value = undefined;
  editing.value = undefined;
  removing.value = undefined;
  filter.value = '';
  query.value = '';
  if ((await request({ kind: 'list' })) && target) edit(target);
}
defineExpose({ show });

async function save() {
  if (!editing.value) return;
  if (await request({ kind: 'save', ...editing.value, tag: tag.value || null, note: note.value }))
    editing.value = undefined;
}
async function remove() {
  if (removing.value && (await request({ kind: 'delete', key: removing.value.key })))
    removing.value = undefined;
}
</script>

<template>
  <button class="button small" @click="show()">本案研判标注</button>
  <UiDialog v-if="open" title="本案研判标注" :busy="busy" @dismiss="open = false">
    <div class="marks-content">
      <p class="muted">本案人工标注与原始报告分开保存。选择报告条目后，可从条目详情添加标注。</p>
      <p v-if="busy" role="status">正在读取或保存标注…</p>
      <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
      <form v-if="editing" class="marks-form" @submit.prevent="save">
        <h3>标注原始条目 #{{ editing.index + 1 }}</h3>
        <label
          >研判标签
          <select v-model="tag" class="input" :disabled="busy">
            <option value="">无标签</option>
            <option v-for="value in wiMarkTags" :key="value" :value="value">
              {{ labels[value] }}
            </option>
          </select>
        </label>
        <label
          >研判备注<textarea
            v-model="note"
            class="input"
            maxlength="2000"
            rows="4"
            :disabled="busy"
          />
        </label>
        <div class="marks-tools">
          <button type="button" class="button" :disabled="busy" @click="editing = undefined">
            取消编辑
          </button>
          <button class="button primary" :disabled="busy || (!tag && !note.trim())">
            保存本案标注
          </button>
        </div>
      </form>
      <div v-else-if="removing" class="marks-form">
        <p>删除「{{ removing.object }}」的本案标注？</p>
        <div class="marks-tools">
          <button class="button" :disabled="busy" @click="removing = undefined">取消删除</button>
          <button class="button primary" :disabled="busy" @click="remove">确认删除</button>
        </div>
      </div>
      <template v-else-if="rows">
        <div class="marks-form">
          <label
            >搜索本案标注<input
              v-model="query"
              class="input"
              maxlength="256"
              placeholder="模块、对象、备注"
          /></label>
          <label
            >筛选标签
            <select v-model="filter" class="input">
              <option value="">全部标签</option>
              <option value="note">仅备注</option>
              <option v-for="value in wiMarkTags" :key="value" :value="value">
                {{ labels[value] }}
              </option>
            </select>
          </label>
        </div>
        <p class="muted">{{ visible.length }} / {{ rows.length }} 条本案标注</p>
        <ul v-if="visible.length" class="marks-list">
          <li v-for="row in visible" :key="row.key">
            <strong>{{ row.category }} · {{ row.object }}</strong>
            <p>
              {{ row.tag ? labels[row.tag] : '仅备注' }} ·
              <time :datetime="row.time">{{ row.time }}</time>
            </p>
            <p class="note">{{ row.note }}</p>
            <div class="marks-tools">
              <button class="button small" :disabled="busy" @click="editSaved(row)">
                编辑标注
              </button>
              <button class="button small" :disabled="busy" @click="removing = row">
                删除标注
              </button>
            </div>
          </li>
        </ul>
      </template>
    </div>
    <div class="modal-actions">
      <button class="button" :disabled="busy" @click="open = false">返回报告</button>
    </div>
  </UiDialog>
</template>

<style scoped>
.marks-content {
  max-height: 62vh;
  overflow: auto;
  overflow-wrap: anywhere;
}
.marks-form,
.marks-form label {
  display: grid;
  gap: 6px;
}
.marks-form :is(input, select, textarea) {
  box-sizing: border-box;
  min-width: 0;
  width: 100%;
}
.marks-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.marks-list {
  list-style: none;
  padding: 0;
}
.marks-list li {
  border-top: 1px solid var(--line-soft);
  padding: 10px 0;
}
.marks-content :is(p, h3) {
  margin: 6px 0;
}
.note {
  white-space: pre-wrap;
}
</style>
