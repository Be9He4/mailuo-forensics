<script setup lang="ts">
import UiOperationError from '../ui/UiOperationError.vue';
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  assistantLabels,
  providerLabels,
  type AssistantBatch,
  type AssistantConfig,
  type AssistantDocument,
  type AssistantKind,
  type AssistantPreview,
  type AssistantRow,
} from '@contracts';
import { invoke } from '../lib/bridge';
import UiDialog from '../ui/UiDialog.vue';
const props = defineProps<{ caseId: string; readOnly: boolean }>();
const emit = defineEmits<{ adopted: []; locate: [id: string]; workflows: [] }>();
const config = shallowRef<AssistantConfig>(),
  rows = shallowRef<AssistantRow[]>([]),
  batches = shallowRef<AssistantBatch[]>([]);
const selected = ref<string[]>([]),
  kind = ref<AssistantKind>('candidates'),
  redact = ref(false),
  preview = shallowRef<AssistantPreview>(),
  confirm = ref(false),
  rejectId = ref(''),
  cancelId = ref('');
const busy = ref(false),
  error = ref<unknown>(''),
  message = ref(''),
  running = ref(''),
  edits = ref<Record<string, string>>({}),
  batchId = ref('');
const batch = computed(() => batches.value.find((b) => b.id === batchId.value));
let active = true;
async function act(f: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    await f();
  } catch (e) {
    if (active) error.value = e;
  } finally {
    busy.value = false;
  }
}
function load() {
  return act(async () => {
    const data = await invoke<{
      config: AssistantConfig;
      rows: AssistantRow[];
      batches: AssistantBatch[];
    }>({ operation: 'assistant.get', caseId: props.caseId });
    config.value = data.config;
    redact.value = data.config.provider === 'remote-openai-optin';
    rows.value = data.rows;
    batches.value = data.batches;
    batchId.value = data.batches[0]?.id ?? '';
  });
}
onMounted(load);
function invalidate() {
  preview.value = undefined;
  confirm.value = false;
}
watch([selected, kind, redact], invalidate, { deep: true });
function prepare() {
  return act(async () => {
    invalidate();
    preview.value = await invoke({
      operation: 'assistant.preview',
      caseId: props.caseId,
      kind: kind.value,
      keys: [...selected.value],
      redact: redact.value,
    });
  });
}
async function cancel() {
  const id = running.value || preview.value?.id;
  if (id) await invoke({ operation: 'assistant.cancel', caseId: props.caseId, previewId: id });
}
onBeforeUnmount(() => {
  active = false;
  void cancel().catch(() => {});
});
function generate() {
  const p = preview.value;
  if (!p) return;
  return act(async () => {
    confirm.value = false;
    running.value = p.id;
    try {
      const token =
        p.provider === 'remote-openai-optin'
          ? (
              await invoke<{ token: string }>({
                operation: 'assistant.confirm',
                caseId: props.caseId,
                previewId: p.id,
                sha256: p.sha256,
              })
            ).token
          : undefined;
      if (!active) return;
      const next = await invoke<AssistantBatch>({
        operation: 'assistant.generate',
        caseId: props.caseId,
        previewId: p.id,
        token,
      });
      batches.value = [next, ...batches.value];
      batchId.value = next.id;
      message.value = '草稿已保存，请逐条核对引用与正文。';
    } finally {
      cancelId.value = '';
      running.value = '';
      invalidate();
    }
  });
}
async function stopGeneration() {
  const id = cancelId.value;
  cancelId.value = '';
  if (!id || id !== running.value) return;
  try { await invoke({ operation: 'assistant.cancel', caseId: props.caseId, previewId: id }); }
  catch (cause) { if (active) error.value = cause; }
}
function review(id: string, decision: 'accepted' | 'rejected') {
  const item = batch.value?.items.find((i) => i.id === id);
  if (!item) return;
  return act(async () => {
    const doc = await invoke<AssistantDocument>({
      operation: 'assistant.review',
      caseId: props.caseId,
      draftId: id,
      decision,
      text:
        decision === 'rejected'
          ? edits.value[id]?.trim() || item.text
          : (edits.value[id] ?? item.text),
    });
    batches.value = doc.batches;
    delete edits.value[id];
    message.value = decision === 'accepted' ? '已写入调查笔记。' : '已拒绝，未写入调查笔记。';
    if (decision === 'accepted') emit('adopted');
  });
}
const categories = { basket: '调查篮', correlation: '关联', note: '笔记', report: '报告' };
</script>
<template>
  <section class="assistant" aria-label="智能辅助工作台">
    <header>
      <div>
        <h2>智能辅助</h2>
        <p class="muted">选定材料，生成带引用的 AI 草稿，逐条人工复核后再采纳。</p>
      </div>
      <span v-if="config" class="badge">{{ providerLabels[config.provider] }}</span>
    </header>
    <UiOperationError v-if="error" :cause="error" />
    <button v-if="error && !config" class="button" @click="load">重新读取智能辅助</button>
    <fieldset v-if="config" :disabled="busy || readOnly">
      <legend>1 · 选择输入摘要</legend>
      <p v-if="!rows.length" class="muted">先将原记录或综合研判关联加入调查篮。</p>
      <div class="sources">
        <label v-for="r in rows" :key="r.key"
          ><input
            type="checkbox"
            v-model="selected"
            :value="r.key"
            :disabled="
              r.itemIds.length > 48 || (!selected.includes(r.key) && selected.length >= 24)
            "
          /><span
            ><small>{{ categories[r.category] }}</small> {{ r.label
            }}<small v-if="r.itemIds.length > 48"> · 超过 48 条引用，请改选调查篮条目</small></span
          ></label
        >
      </div>
      <div class="actions">
        <label
          >辅助任务
          <select v-model="kind" class="input">
            <option v-for="(label, k) in assistantLabels" :key="k" :value="k">{{ label }}</option>
          </select></label
        >
        <label><input type="checkbox" v-model="redact" />脱敏：隐藏标题与正文</label
        ><button class="button" :disabled="!selected.length" @click="prepare">
          预览所选摘要（{{ selected.length }}）
        </button>
      </div>
    </fieldset>
    <section v-if="preview" class="preview">
      <h3>2 · 核对处理范围</h3>
      <ul>
        <li v-for="r in preview.rows" :key="r.key">{{ r.label }} · {{ r.snippet }}</li>
      </ul>
      <p>{{ preview.endpoint || '本机规则 · 不发送网络请求' }} · {{ preview.bytes }} 字节</p>
      <details>
        <summary>查看确切载荷与 SHA-256</summary>
        <code>{{ preview.sha256 }}</code>
        <pre tabindex="0" aria-label="待核对的载荷">{{ preview.payload }}</pre>
      </details>
      <button
        class="button primary"
        :disabled="busy || readOnly"
        @click="preview.provider === 'remote-openai-optin' ? (confirm = true) : generate()"
      >
        {{ preview.provider === 'remote-openai-optin' ? '复核外发载荷' : '生成草稿' }}
      </button>
      <button v-if="running" class="button" @click="cancelId = running">
        取消生成
      </button>
    </section>
    <p v-if="message" role="status">{{ message }}</p>
    <section v-if="batch" class="review">
      <label
        >草稿历史<select class="input" v-model="batchId">
          <option v-for="b in batches" :key="b.id" :value="b.id">
            {{ assistantLabels[b.kind] }} · {{ b.createdAt }}
          </option>
        </select></label
      >
      <article v-for="item in batch.items" :key="item.id">
        <small
          >{{
            item.status === 'draft'
              ? 'AI 草稿 · 待人工复核'
              : item.status === 'accepted'
                ? '已采纳为调查笔记'
                : '已拒绝'
          }}
          · {{ batch.model }}</small
        >
        <h3>{{ item.title }}</h3>
        <p :class="item.grounding === 'grounded' ? 'anchored' : 'warning'">
          {{ item.grounding === 'grounded' ? '已锚定引用' : '未锚定证据 · 禁止采纳'
          }}<span v-for="key in item.sourceRefs" :key="key">
            · {{ batch.rows.find((r) => r.key === key)?.label ?? '快照外引用' }}</span
          >
        </p>
        <details>
          <summary>核对固定输入与引用</summary>
          <p v-for="r in batch.rows.filter((r) => item.sourceRefs.includes(r.key))" :key="r.key">
            {{ r.label }}：{{ r.snippet }} {{ r.caveat }}
          </p>
          <code
            >调查篮 ID：{{ item.evidenceItemIds.join('、') || '无' }}<br />快照 SHA-256：{{
              batch.snapshotDigest
            }}</code
          >
        </details>
        <template v-if="item.status === 'draft'"
          ><label
            >复核正文<textarea
              class="input"
              rows="4"
              maxlength="8192"
              :disabled="readOnly || busy"
              :value="edits[item.id] ?? item.text"
              @input="edits[item.id] = ($event.target as HTMLTextAreaElement).value"
            />
          </label>
          <div class="actions">
            <button
              class="button primary"
              :disabled="
                readOnly ||
                busy ||
                item.grounding !== 'grounded' ||
                !(edits[item.id] ?? item.text).trim()
              "
              @click="review(item.id, 'accepted')"
            >
              采纳为调查笔记</button
            ><button
              class="button"
              :disabled="readOnly || busy"
              @click="rejectId = item.id"
            >
              拒绝草稿
            </button>
          </div> </template
        ><template v-else
          ><p class="body">{{ item.reviewedText }}</p>
          <div v-if="item.status === 'accepted'" class="actions">
            <button
              v-for="id in item.evidenceItemIds"
              :key="id"
              class="button small"
              :disabled="readOnly"
              @click="emit('locate', id)"
            >
              回到原记录 · {{ rows.find((r) => r.key === 'item:' + id)?.label ?? id }}
            </button>
            <button
              v-if="batch.kind === 'tasks'"
              class="button small"
              :disabled="readOnly"
              @click="emit('workflows')"
            >
              选择调查工作流
            </button>
          </div></template
        >
      </article>
    </section>
    <UiDialog v-if="cancelId" title="取消本次生成？" danger confirm-label="确认取消" @dismiss="cancelId = ''" @confirm="stopGeneration">
      <template #description>请求将停止；已发送的内容不能撤回。已保存的草稿保持不变。</template>
    </UiDialog>
    <UiDialog v-if="rejectId" title="拒绝这条草稿？" danger confirm-label="确认拒绝"
      @dismiss="rejectId = ''" @confirm="review(rejectId, 'rejected'); rejectId = ''">
      <template #description>草稿将标为已拒绝，不能再采纳为调查笔记。原记录保持不变。</template>
    </UiDialog>
    <UiDialog
      v-if="confirm && preview"
      title="确认本次外发"
      confirm-label="确认发送并生成"
      @dismiss="confirm = false"
      @confirm="generate"
    >
      <p>接收端：{{ preview.endpoint }}</p>
      <p>
        {{ preview.bytes }} 字节 · SHA-256 <code>{{ preview.sha256 }}</code>
      </p>
      <pre tabindex="0" aria-label="待核对的载荷">{{ preview.payload }}</pre>
    </UiDialog>
  </section>
</template>
<style scoped>
.assistant {
  display: grid;
  gap: 16px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.assistant header,
.actions {
  display: flex;
  align-items: center;
  gap: 10px 16px;
  flex-wrap: wrap;
}
.assistant header {
  justify-content: space-between;
}
.assistant h2,
.assistant h3,
.assistant p {
  margin: 0;
}
.assistant header p {
  margin-top: 4px;
}
.assistant fieldset {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  padding: 12px;
}
.sources {
  display: grid;
  gap: 7px;
  max-height: 13rem;
  overflow: auto;
  margin-bottom: 14px;
}
.sources label {
  display: flex;
  gap: 8px;
  align-items: baseline;
}
.sources small,
article > small {
  color: var(--text-2);
}
input {
  accent-color: var(--accent);
}
.assistant select,
.assistant textarea {
  min-width: 0;
  max-width: 100%;
}
.review > label,
.review article label {
  display: grid;
  gap: 5px;
}
.preview,
.review article {
  display: grid;
  gap: 10px;
  border-top: 1px solid var(--line);
  padding-block: 14px;
}
.preview button {
  justify-self: start;
}
.assistant pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 14rem;
  overflow: auto;
  font-size: var(--fs-sm);
  background: var(--surface-raised);
  padding: 8px;
}
.assistant code {
  overflow-wrap: anywhere;
}
.anchored {
  color: var(--ok);
}
.warning {
  color: var(--warn);
}
.assistant ul {
  padding-inline-start: 20px;
  margin: 0;
}
.body {
  white-space: pre-wrap;
}
.actions button {
  max-width: 100%;
  white-space: normal;
}
.review {
  min-width: 0;
}
.assistant textarea {
  resize: vertical;
  width: 100%;
}
</style>
