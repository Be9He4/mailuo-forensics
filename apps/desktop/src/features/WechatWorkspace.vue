<script setup lang="ts">
import UiOperationError from '../ui/UiOperationError.vue';
import { computed, ref, shallowRef, watch } from 'vue';
import { ArrowLeft, Database, LockKeyhole, Search } from '@lucide/vue';
import type {
  SourceRef,
  WechatCandidate,
  WechatFilter,
  WechatKey,
  WechatPage,
  WechatRow,
  WechatRowTarget,
  WechatRun,
  WechatScan,
  WechatTable,
} from '@contracts';
import { invoke } from '../lib/bridge';
import UiDialog from '../ui/UiDialog.vue';

const props = defineProps<{
  caseId: string;
  evidenceId: string;
  evidenceName: string;
  landing?: { target: WechatRowTarget; row: WechatRow; run: WechatRun };
}>();
defineEmits<{ back: [] }>();
const scan = shallowRef<WechatScan>();
const candidatesOpen = ref(true);
const runs = shallowRef<WechatRun[]>([]);
const selected = shallowRef<WechatRun>();
const table = ref<WechatTable>('messages');
const rows = shallowRef<WechatRow[]>([]);
const sessions = shallowRef<WechatRow[]>([]);
const sessionDb = ref('');
const sessionPage = ref(0);
const sessionNext = ref(false);
const page = ref(0);
const hasNext = ref(false);
const filter = shallowRef<WechatFilter>({});
const keyword = ref(''),
  sender = ref(''),
  from = ref(''),
  to = ref('');
const conversation = ref('');
const checked = ref<string[]>([]);
const pinned = shallowRef<WechatRow>();
const busy = ref(false),
  error = ref<unknown>(''),
  notice = ref('');
const unlock = shallowRef<WechatCandidate>();
const credential = ref('');
const keyMode = ref<WechatKey['kind']>('raw');
const preset = ref<3 | 4>(4);
const attachmentFor = ref('');
const attachment = shallowRef<{ size: string; image?: string; sourceRef: SourceRef }>();
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const names = { contacts: '联系人', sessions: '会话', messages: '聊天记录' };
const labels = computed(() => selected.value?.tables ?? []);
const groups = computed(() => {
  const grouped = new Map<string, WechatCandidate[]>();
  for (const item of scan.value?.candidates ?? []) {
    const list = grouped.get(item.account) ?? [];
    list.push(item);
    grouped.set(item.account, list);
  }
  return [...grouped.entries()];
});
const rowKey = (r: WechatRow) => r.sourceRef.table + ':' + r.rowId;
function target(row: WechatRow, run = selected.value!, kind = table.value): WechatRowTarget {
  return {
    kind: 'wechat-record',
    evidenceId: props.evidenceId,
    runId: run.id,
    table: kind,
    sourceTable: row.sourceRef.table!,
    rowId: row.rowId,
  };
}
function displayTime(row: WechatRow) {
  if (!row.time || row.time.unit === 'unknown') return '—';
  const ms = Number(row.time.original) * (row.time.unit === 'seconds' ? 1000 : 1);
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', { timeZone }) : '—';
}
async function action(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  notice.value = '';
  error.value = '';
  try {
    await work();
  } catch (e) {
    error.value = e;
  } finally {
    busy.value = false;
  }
}
async function query(p = 0, applied = filter.value) {
  if (!selected.value) return;
  const result = await invoke<WechatPage>({
    operation: 'wechat.page',
    evidenceId: props.evidenceId,
    runId: selected.value.id,
    table: table.value,
    page: p,
    filter: table.value === 'messages' ? applied : undefined,
  });
  rows.value = result.rows;
  hasNext.value = result.hasNext;
  page.value = p;
  checked.value = [];
  attachment.value = undefined;
}
async function getSessions(p = 0) {
  if (!sessionDb.value) {
    sessions.value = [];
    return;
  }
  const result = await invoke<WechatPage>({
    operation: 'wechat.page',
    evidenceId: props.evidenceId,
    runId: sessionDb.value,
    table: 'sessions',
    page: p,
  });
  sessions.value = result.rows;
  sessionPage.value = p;
  sessionNext.value = result.hasNext;
}
async function select(run: WechatRun, preferred?: WechatTable) {
  selected.value = run;
  pinned.value = undefined;
  table.value = preferred ?? (run.tables.includes('messages') ? 'messages' : run.tables[0]!);
  conversation.value = '';
  filter.value = {};
  keyword.value = sender.value = from.value = to.value = '';
  rows.value = [];
  sessionDb.value =
    (run.tables.includes('sessions')
      ? run
      : runs.value.find(
          (item) =>
            item.database.account === run.database.account && item.tables.includes('sessions'),
        )
    )?.id ?? '';
  await getSessions();
  await query();
}
async function refreshRuns() {
  runs.value = await invoke<WechatRun[]>({
    operation: 'wechat.runs',
    evidenceId: props.evidenceId,
  });
}
async function load() {
  await refreshRuns();
  if (props.landing) {
    await select(props.landing.run, props.landing.target.table);
    pinned.value = props.landing.row;
  } else if (runs.value[0]) await select(runs.value[0]);
}
watch(
  () => props.landing,
  () => void action(load),
  { immediate: true },
);
async function discover() {
  await action(async () => {
    candidatesOpen.value = true;
    scan.value = await invoke<WechatScan>({
      operation: 'wechat.scan',
      evidenceId: props.evidenceId,
    });
    if (!scan.value.candidates.length) notice.value = '扫描范围内没有找到微信数据库候选。';
  });
}
async function prepare(item: WechatCandidate, key?: WechatKey) {
  const scanId = scan.value?.id;
  if (!scanId) return;
  await action(async () => {
    const run = await invoke<WechatRun>({
      operation: 'wechat.prepare',
      evidenceId: props.evidenceId,
      scanId,
      nodeId: item.nodeId,
      key,
    });
    await refreshRuns();
    await select(run);
    candidatesOpen.value = false;
    notice.value = '已生成独立只读分析副本。';
  });
}
function openDb(item: WechatCandidate) {
  if (item.cipher === 'plaintext') void prepare(item);
  else {
    credential.value = '';
    unlock.value = item;
  }
}
function submitKey() {
  const item = unlock.value;
  const value = credential.value;
  if (!item || !value || (keyMode.value === 'raw' && !/^[\da-f]{64}$/i.test(value))) return;
  const key = { kind: keyMode.value, value, preset: preset.value };
  credential.value = '';
  unlock.value = undefined;
  void prepare(item, key);
}
function apply() {
  return action(async () => {
    pinned.value = undefined;
    const next: WechatFilter = {
      keyword: keyword.value || undefined,
      sender: sender.value || undefined,
      session: conversation.value || undefined,
      from: from.value ? new Date(from.value).toISOString() : undefined,
      to: to.value ? new Date(to.value).toISOString() : undefined,
    };
    await query(0, next);
    filter.value = next;
  });
}
function chooseSession(value: string) {
  if (!selected.value?.tables.includes('messages')) {
    const msg = runs.value.find(
      (item) =>
        item.database.account === selected.value?.database.account &&
        item.tables.includes('messages'),
    );
    if (!msg) {
      error.value = '请先准备此账号的聊天数据库。';
      return;
    }
    selected.value = msg;
  }
  table.value = 'messages';
  conversation.value = value;
  void apply();
}
async function add(items: WechatRow[]) {
  await action(async () => {
    await invoke({
      operation: 'wechat.add',
      caseId: props.caseId,
      targets: items.map((row) => target(row)),
    });
    checked.value = [];
    notice.value = `已将 ${items.length} 条记录提交到调查篮。`;
  });
}
async function preview(row: WechatRow) {
  await action(async () => {
    attachment.value = undefined;
    attachmentFor.value = rowKey(row);
    attachment.value = await invoke({
      operation: 'wechat.attachment',
      evidenceId: props.evidenceId,
      runId: selected.value!.id,
      rowId: row.rowId,
      sourceTable: row.sourceRef.table!,
    });
  });
}
async function exportRows(format: 'csv' | 'json') {
  await action(async () => {
    const output = await invoke<{ path: string; count: number }>({
      operation: 'wechat.export',
      evidenceId: props.evidenceId,
      runId: selected.value!.id,
      table: table.value,
      filter: table.value === 'messages' ? filter.value : undefined,
      format,
    });
    notice.value = `已导出 ${output.count} 条：${output.path}`;
  });
}
</script>

<template>
  <section class="wechat-workspace" aria-label="微信专项分析">
    <header class="wechat-heading">
      <div>
        <button class="button small" @click="$emit('back')">
          <ArrowLeft :size="14" />返回检材
        </button>
        <h2>微信专项分析</h2>
        <p>{{ evidenceName }} · 原始检材只读，解析仅在独立副本上进行</p>
      </div>
      <button class="button primary" :disabled="busy" @click="discover">
        <Search :size="15" />扫描微信目录
      </button>
    </header>
    <p class="muted scope">
      支持已列明的 PC 微信 3.x／4.x SQLite 表布局及 SQLCipher 3／4
      预设。未知文件头不等于已确认加密。不从运行中的进程提取密钥。
    </p>
    <p v-if="busy" role="status">正在读取，请稍候…</p>
    <UiOperationError v-if="error" :cause="error" />
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-for="note in scan?.limitations" :key="note" class="notice warn">{{ note }}</p>
    <details
      v-if="groups.length"
      class="panel wechat-candidates"
      :open="candidatesOpen"
      @toggle="candidatesOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary>候选账号与数据库 · {{ scan?.candidates.length }} 份</summary>
      <section v-for="[account, databases] in groups" :key="account">
        <h3>{{ account }}</h3>
        <div v-for="db in databases" :key="db.nodeId" class="candidate">
          <span
            ><b>{{ db.name }}</b
            ><small
              >{{ db.path }} · {{ db.source.volumeKey === 'directory' ? '目录检材' : db.source.volumeKey }} ·
              {{ db.cipher === 'plaintext' ? 'SQLite 文件头' : '格式未知' }}</small
            ><small v-if="db.sidecars.length">有非空旁车日志 · 不支持直接解析</small></span
          >
          <button class="button small" :disabled="busy || !!db.sidecars.length" @click="openDb(db)">
            <LockKeyhole v-if="db.cipher !== 'plaintext'" :size="14" />
            {{ db.cipher === 'plaintext' ? '建立分析副本' : '输入密钥并解密' }}
          </button>
        </div>
      </section>
    </details>
    <div v-if="runs.length" class="wechat-body">
      <aside class="panel wechat-sidebar">
        <h3><Database :size="15" />分析副本</h3>
        <label
          >已保存数据库
          <select class="input"
            :value="selected?.id"
            :disabled="busy"
            @change="
              action(() =>
                select(runs.find((r) => r.id === ($event.target as HTMLSelectElement).value)!),
              )
            "
          >
            <option v-for="run in runs" :key="run.id" :value="run.id">
              {{ run.database.account }} / {{ run.database.name }} · {{ run.createdAt }}
            </option>
          </select>
        </label>
        <div v-if="sessionDb">
          <h3>会话列表</h3>
          <button type="button" class="button small" :disabled="busy" @click="chooseSession('')">
            所有会话
          </button>
          <button
            v-for="item in sessions"
            :key="rowKey(item)"
            type="button"
            class="conversation"
            :aria-pressed="item.session === conversation"
            :disabled="busy"
            @click="chooseSession(item.session ?? '')"
          >
            <strong>{{ item.session || '无会话标识' }}</strong
            ><small>{{ item.text }}</small>
          </button>
          <div class="actions" v-if="sessionPage || sessionNext">
            <button
              class="button small"
              :disabled="busy || !sessionPage"
              @click="action(() => getSessions(sessionPage - 1))"
            >
              上一页会话
            </button>
            <button
              class="button small"
              :disabled="busy || !sessionNext"
              @click="action(() => getSessions(sessionPage + 1))"
            >
              下一页会话
            </button>
          </div>
        </div>
      </aside>
      <section v-if="selected" class="panel wechat-records">
        <div class="actions">
          <button
            v-for="kind in labels"
            :key="kind"
            :class="['button small', kind === table && 'primary']"
            :aria-pressed="kind === table"
            :disabled="busy"
            @click="
              action(async () => {
                table = kind;
                pinned = undefined;
                await query();
              })
            "
          >
            {{ names[kind] }}
          </button>
        </div>
        <form v-if="table === 'messages'" class="wechat-filter" @submit.prevent="apply">
          <label>关键词<input class="input" v-model="keyword" maxlength="256" /></label>
          <label>发送者标识<input class="input" v-model="sender" maxlength="256" /></label>
          <label>起始时间<input class="input" v-model="from" type="datetime-local" /></label>
          <label>结束时间<input class="input" v-model="to" type="datetime-local" /></label>
          <button class="button small" :disabled="busy">应用筛选</button>
          <small>显示时区：{{ timeZone }}</small>
        </form>
        <div class="actions">
          <button
            class="button small"
            :disabled="busy || !checked.length"
            @click="add(rows.filter((row) => checked.includes(rowKey(row))))"
          >
            选中入篮（{{ checked.length }}）
          </button>
          <button class="button small" :disabled="busy" @click="exportRows('csv')">导出 CSV</button>
          <button class="button small" :disabled="busy" @click="exportRows('json')">
            导出 JSON
          </button>
        </div>
        <article v-if="pinned" class="pinned">
          <strong>调查引用 · {{ pinned.sourceRef.table }} / rowid {{ pinned.rowId }}</strong>
          <p>{{ pinned.text || '无明文内容' }}</p>
          <small
            >{{ pinned.sourceRef.displayPath }} · {{ pinned.sourceRef.volumeKey === 'directory' ? '目录检材' : pinned.sourceRef.volumeKey }} ·
            {{ displayTime(pinned) }}</small
          >
        </article>
        <p v-if="!rows.length" class="muted">当前查询没有记录。</p>
        <article
          v-for="row in rows"
          :key="rowKey(row)"
          class="wechat-row"
          :class="{ outgoing: row.outgoing }"
        >
          <div class="actions">
            <label
              ><input v-model="checked" type="checkbox" :value="rowKey(row)" />选择
              {{ row.rowId }}</label
            ><strong>{{
              row.sender || (row.outgoing === true ? '本账号发出' : row.session || names[table])
            }}</strong>
          </div>
          <p>
            {{
              row.text ??
              (row.textStatus === 'binary' ? '源内容为二进制，本视图未解码' : '无明文内容')
            }}
          </p>
          <small v-if="row.textStatus === 'truncated'">超过显示上限，保留前 65,536 个字符。</small>
          <small v-if="row.time"
            >{{ displayTime(row) }} · 原值 {{ row.time.original }}（{{
              { seconds: '秒', milliseconds: '毫秒', unknown: '单位未知' }[row.time.unit]
            }}）</small
          >
          <small
            >{{ row.sourceRef.displayPath }} · {{ row.sourceRef.volumeKey === 'directory' ? '目录检材' : row.sourceRef.volumeKey }} ·
            {{ row.sourceRef.table }} / rowid {{ row.rowId
            }}<template v-if="row.localId"> · localId {{ row.localId }}</template
            ><template v-if="row.msgSvrId"> · MsgSvrID {{ row.msgSvrId }}</template></small
          >
          <div class="actions">
            <button class="button small" :disabled="busy" @click="add([row])">加入调查篮</button>
            <button
              v-if="row.attachment && table === 'messages'"
              class="button small"
              :disabled="busy"
              :title="row.attachment"
              @click="preview(row)"
            >
              定位附件
            </button>
          </div>
          <section
            v-if="attachment && attachmentFor === rowKey(row)"
            class="pinned"
            aria-label="附件预览"
          >
            <strong>原始附件 · {{ attachment.sourceRef.displayPath }}</strong>
            <p>{{ attachment.sourceRef.volumeKey }} · {{ attachment.size }} B</p>
            <img v-if="attachment.image" :src="attachment.image" alt="检材原始附件预览" />
            <p v-else class="muted">已定位；仅预览不超过 512 KiB 的 PNG／JPEG／GIF。</p>
          </section>
        </article>
        <div class="actions">
          <button
            class="button small"
            :disabled="busy || page === 0"
            @click="action(() => query(page - 1))"
          >
            上一页
          </button>
          <span>第 {{ page + 1 }} 页</span>
          <button
            class="button small"
            :disabled="busy || !hasNext"
            @click="action(() => query(page + 1))"
          >
            下一页
          </button>
        </div>
      </section>
    </div>
    <UiDialog
      v-if="unlock"
      title="解密微信数据库副本"
      @dismiss="
        credential = '';
        unlock = undefined;
      "
    >
      <template #description>{{ unlock.name }} · 密钥仅用于本次内存处理，不写入记录。</template>
      <form class="wechat-key" @submit.prevent="submitKey">
        <label
          >密钥类型<select class="input" v-model="keyMode">
            <option value="raw">原始密钥（64 位十六进制）</option>
            <option value="passphrase">SQLCipher 口令</option>
          </select></label
        >
        <label
          >兼容预设<select class="input" v-model="preset">
            <option :value="4">SQLCipher 4</option>
            <option :value="3">SQLCipher 3</option>
          </select></label
        >
        <label
          >数据库密钥<input class="input"
            v-model="credential"
            type="password"
            autocomplete="off"
            :maxlength="keyMode === 'raw' ? 64 : 1024"
        /></label>
        <div class="actions">
          <button
            type="button"
            class="button"
            @click="
              credential = '';
              unlock = undefined;
            "
          >
            取消
          </button>
          <button
            class="button primary"
            :disabled="!credential || (keyMode === 'raw' && !/^[\da-f]{64}$/i.test(credential))"
          >
            解密副本
          </button>
        </div>
      </form>
    </UiDialog>
  </section>
</template>

<style scoped>
.wechat-workspace {
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: clamp(12px, 2vw, 26px);
  display: grid;
  align-content: start;
  gap: 12px;
  overflow-wrap: anywhere;
}
.wechat-heading {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: end;
  gap: 12px;
}
.wechat-heading h2 {
  margin: 8px 0 2px;
  font-size: 23px;
}
.wechat-heading p,
.scope {
  margin: 0;
}
.wechat-body {
  display: grid;
  grid-template-columns: minmax(180px, 24%) minmax(0, 1fr);
  gap: 12px;
}
.wechat-sidebar,
.wechat-records,
.wechat-candidates {
  min-width: 0;
  padding: 12px;
}
.wechat-sidebar {
  align-self: start;
}
.wechat-sidebar h3 {
  display: flex;
  gap: 6px;
  align-items: center;
}
.wechat-candidates summary {
  cursor: pointer;
  font-weight: 650;
}
.wechat-records,
.wechat-key {
  display: grid;
  gap: 10px;
}
.candidate,
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.candidate {
  justify-content: space-between;
  padding: 7px 0;
  border-bottom: 1px solid var(--border);
}
small {
  display: block;
  color: var(--muted);
}
.wechat-workspace select,
.wechat-workspace input:not([type='checkbox']),
.wechat-key input,
.wechat-key select {
  min-width: 0;
  width: 100%;
  max-width: 100%;
}
.wechat-workspace label,
.wechat-key label {
  display: grid;
  gap: 4px;
}
.wechat-workspace .actions label {
  display: inline-flex;
  align-items: center;
}
.wechat-workspace select,
.wechat-workspace input:not([type='checkbox']),
.wechat-key input,
.wechat-key select {
  max-inline-size: 100%;
}
.wechat-filter {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(155px, 100%), 1fr));
  gap: 8px;
  align-items: end;
}
.conversation {
  display: grid;
  text-align: left;
  gap: 3px;
  width: 100%;
  background: transparent;
  color: inherit;
  border: 0;
  border-bottom: 1px solid var(--border);
  padding: 8px;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.conversation[aria-pressed='true'] {
  color: var(--accent);
}
.wechat-row,
.pinned {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px;
  min-width: 0;
}
.wechat-row p,
.pinned p {
  white-space: pre-wrap;
  margin: 5px 0;
}
.wechat-row.outgoing {
  border-inline-start: 3px solid var(--accent);
}
.wechat-row > .actions:last-child {
  margin-top: 6px;
}
.pinned img {
  max-width: 100%;
  max-height: 320px;
}
@media (max-width: 1050px) {
  .wechat-body {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
