<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import type {
  FileRecord,
  NativePluginTask,
  PluginAnalysisRequest,
  PluginFunctions,
  PluginList,
  PluginSystems,
} from '@contracts';
import { bridge, invoke } from '../../lib/bridge';
import UiCallout from '../../ui/UiCallout.vue';
import UiDataTable from '../../ui/UiDataTable.vue';
import UiDialog from '../../ui/UiDialog.vue';
import UiDisclosure from '../../ui/UiDisclosure.vue';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import { forensicsView } from './forensics-view';

const props = defineProps<{
  evidenceId: string;
  opened: boolean;
  locked: boolean;
  selectedFile?: FileRecord | null;
}>();

const packages = ref<PluginList>();
const functions = ref<PluginFunctions>([]);
const systems = ref<PluginSystems>([]);
const tasks = ref<NativePluginTask[]>();
const taskDetail = ref<NativePluginTask>();
const archive = ref('');
const analyzerId = ref('');
const systemId = ref('');
const options = ref('');
const postActions = ref('');
const busy = ref(false);
const destructive = ref<{ kind: 'uninstall' | 'remove'; id: string }>();
watch(
  () => [props.evidenceId, props.opened, props.locked],
  () => (destructive.value = undefined),
);

async function confirmDestructive() {
  const target = destructive.value;
  if (!target || busy.value) return;
  if (target.kind === 'uninstall') await packageAction('plugins.uninstall', target.id);
  else if (props.opened && !props.locked) await control('remove', target.id);
  if (destructive.value === target) destructive.value = undefined;
}
const error = ref('');
const notice = ref('');
const view = forensicsView();
const ledgerView = forensicsView();
let poll: ReturnType<typeof setTimeout> | undefined;
let ledgerPending: Promise<void> | undefined;
function scheduleLedger() {
  clearTimeout(poll);
  if (
    props.opened &&
    !busy.value &&
    tasks.value?.some((t) => ['created', 'queued', 'running'].includes(t.status) || t.cancelling)
  )
    poll = setTimeout(loadLedger, 500);
}
onScopeDispose(() => {
  view.close();
  ledgerView.close();
  clearTimeout(poll);
});
const available = computed(() => functions.value.filter((f) => !f.internal));
const analyzer = computed(() => available.value.find((f) => f.function === analyzerId.value));
const targets = computed(() =>
  systems.value.filter(
    (s) => !analyzer.value?.platforms.length || analyzer.value.platforms.includes(s.family),
  ),
);
const file = computed(() => (props.selectedFile?.kind === 'file' ? props.selectedFile : null));
const ready = computed(
  () =>
    analyzer.value &&
    (analyzer.value.scope === 'evidence' ||
      (analyzer.value.scope === 'system' && targets.value.some((s) => s.id === systemId.value)) ||
      (analyzer.value.scope === 'files' && file.value?.native?.nodeId)),
);
watch(analyzerId, () => {
  systemId.value = targets.value[0]?.id ?? '';
  options.value = '';
});
watch(targets, (value) => {
  if (!value.some((s) => s.id === systemId.value)) systemId.value = value[0]?.id ?? '';
});

const statuses = {
  created: '待调度',
  queued: '排队中',
  running: '运行中',
  success: '成功',
  failed: '失败',
  cancel: '已取消',
  pause: '已暂停',
  offline: '离线',
};
const controls = { cancel: '取消', start: '启动', restart: '重启', remove: '删除' } as const;
type Control = keyof typeof controls;
function supportedActions(task: NativePluginTask): Control[] {
  return task.actions.filter((a): a is Control => Object.hasOwn(controls, a));
}
function loadLedger() {
  clearTimeout(poll);
  if (!props.opened) return;
  if (!ledgerPending) ledgerPending = readLedger();
  return ledgerPending;
}
async function readLedger() {
  const current = ledgerView.begin();
  try {
    const data = await invoke({ evidenceId: props.evidenceId, operation: 'plugins.tasksList' });
    if (!current()) return;
    const finished = tasks.value?.some(
      (old) =>
        ['created', 'queued', 'running'].includes(old.status) &&
        data.some(
          (fresh) => fresh.id === old.id && ['success', 'failed', 'cancel'].includes(fresh.status),
        ),
    );
    tasks.value = data;
    if (finished && taskDetail.value)
      taskDetail.value = data.find((t) => t.id === taskDetail.value?.id);
  } catch (e) {
    if (current()) error.value = String(e);
  } finally {
    ledgerPending = undefined;
    if (current()) scheduleLedger();
  }
}
async function loadCatalog(current: () => boolean) {
  const p = await invoke({ evidenceId: props.evidenceId, operation: 'plugins.list' });
  if (!current()) return;
  packages.value = p;
  const f = await invoke({ evidenceId: props.evidenceId, operation: 'plugins.functions' });
  if (!current()) return;
  functions.value = f;
  if (!available.value.some((a) => a.function === analyzerId.value))
    analyzerId.value = available.value[0]?.function ?? '';
}
async function run(action: (current: () => boolean) => Promise<void>) {
  if (busy.value) return;
  const current = view.begin();
  busy.value = true;
  error.value = '';
  notice.value = '';
  clearTimeout(poll);
  try {
    await ledgerPending;
    if (current()) await action(current);
  } catch (e) {
    if (current()) error.value = String(e);
  } finally {
    if (current()) {
      busy.value = false;
      scheduleLedger();
    }
  }
}
function refresh() {
  return run(async (current) => {
    await loadCatalog(current);
    if (!current()) return;
    const data = await invoke({ evidenceId: props.evidenceId, operation: 'plugins.systems' });
    if (!current()) return;
    systems.value = data;
    await loadLedger();
  });
}
function chooseArchive() {
  return run(async (current) => {
    const chosen = await bridge.choosePluginArchive();
    if (current() && chosen) archive.value = chosen;
  });
}
function install() {
  return run(async (current) => {
    const result = await invoke({
      evidenceId: props.evidenceId,
      operation: 'plugins.install',
      archive: archive.value.trim(),
    });
    if (!current()) return;
    archive.value = '';
    notice.value = `已安装 ${result.pluginId} · ${result.version}`;
    await loadCatalog(current);
  });
}
function packageAction(operation: 'plugins.restart' | 'plugins.uninstall', pluginId: string) {
  return run(async (current) => {
    await invoke(
      operation === 'plugins.uninstall'
        ? { operation, pluginId, confirmed: true, evidenceId: props.evidenceId }
        : { operation, pluginId, evidenceId: props.evidenceId },
    );
    if (!current()) return;
    notice.value =
      operation === 'plugins.uninstall' ? '插件已卸载。' : '共享实例已重置，下次按需加载。';
    await loadCatalog(current);
  });
}
function createTask() {
  const selected = analyzer.value;
  const input = file.value;
  if (!selected || !ready.value) return;
  return run(async (current) => {
    const parsed: unknown = options.value.trim() ? JSON.parse(options.value) : undefined;
    if (parsed !== undefined && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)))
      throw new Error('分析器选项必须是 JSON 对象');
    const result = await invoke({
      evidenceId: props.evidenceId,
      operation: 'plugins.taskCreate',
      function: selected.function,
      ...(selected.scope === 'system' ? { systemId: systemId.value } : {}),
      ...(selected.scope === 'files'
        ? { nodeId: input?.native?.nodeId, fileName: input?.name }
        : {}),
      ...(parsed === undefined
        ? {}
        : {
            options: parsed as NonNullable<
              Extract<PluginAnalysisRequest, { operation: 'plugins.taskCreate' }>['options']
            >,
          }),
    });
    if (!current()) return;
    notice.value = result.created
      ? `已提交任务 #${result.task.id}，由原生调度器运行。`
      : `已有同目标任务 #${result.task.id}。`;
    await loadLedger();
  });
}
function control(action: Control, taskId: string) {
  return run(async (current) => {
    if (action === 'remove')
      await invoke({
        evidenceId: props.evidenceId,
        operation: 'plugins.taskDelete',
        confirmed: true,
        taskId,
      });
    else {
      const commands = {
        cancel: 'plugins.taskCancel',
        start: 'plugins.taskStart',
        restart: 'plugins.taskRestart',
      } as const;
      await invoke({ evidenceId: props.evidenceId, operation: commands[action], taskId });
    }
    if (!current()) return;
    taskDetail.value = undefined;
    await loadLedger();
  });
}
function inspectTask(taskId: string) {
  return run(async (current) => {
    const result = await invoke({
      evidenceId: props.evidenceId,
      operation: 'plugins.taskGet',
      taskId,
    });
    if (current()) taskDetail.value = result;
  });
}
function savePostActions() {
  return run(async (current) => {
    await invoke({
      evidenceId: props.evidenceId,
      operation: 'plugins.setPostActions',
      actionsJson: postActions.value.trim() || undefined,
    });
    if (current())
      notice.value = postActions.value.trim() ? '已保存后置动作。' : '已清除后置动作。';
  });
}
watch(
  () => props.opened,
  (opened) => {
    if (opened) void loadLedger();
  },
);
onMounted(refresh);
</script>

<template>
  <section class="plugin-manager" aria-label="插件与任务">
    <UiCallout v-if="error" tone="error" role="alert">{{ error }}</UiCallout>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <div class="section-heading">
      <h2>插件包</h2>
      <button class="button small" :disabled="busy" @click="refresh">刷新插件与任务</button>
    </div>
    <form class="plugin-form" @submit.prevent="install">
      <label
        >插件包路径 <input class="input" v-model="archive" placeholder="/path/to/plugin.lcpkg"
      /></label>
      <button class="button small" type="button" :disabled="busy" @click="chooseArchive">
        选择插件包
      </button>
      <button class="button small primary" :disabled="busy || !archive.trim()">安装插件包</button>
    </form>
    <p class="muted">插件会执行本机代码，只安装可信来源的包。同 ID 的已安装版本会被替换。</p>
    <UiDisclosure v-if="packages" :title="`已发现插件（${packages.packages.length}）`" open>
      <p class="muted plugin-path">安装目录：{{ packages.installDirectory ?? '原生引擎未提供' }}</p>
      <p v-if="!packages.packages.length" class="muted">未发现插件包。</p>
      <UiDisclosure v-for="p in packages.packages" :key="p.id" :title="p.name + ' · ' + p.version">
        <UiKeyValue
          compact
          :rows="[
            { label: '标识', value: p.id },
            { label: '来源', value: p.directory },
            { label: '共享实例', value: p.state + (p.libraryPresent ? '' : ' · 缺少本机库') },
            { label: '权限', value: p.permissions.join('、') || '无声明' },
            { label: '分析器', value: p.analyzers.length },
            { label: '内存上限（字节）', value: p.memoryLimit },
            { label: '指纹', value: p.fingerprint, mono: true },
          ]"
        />
        <UiCallout v-if="p.error" tone="warn">{{ p.error }}</UiCallout>
        <div class="plugin-toolbar">
          <button
            class="button small"
            :disabled="busy"
            @click="packageAction('plugins.restart', p.id)"
          >
            重启共享实例
          </button>
          <button
            v-if="p.removable"
            class="button small danger"
            :disabled="busy"
            @click="destructive = { kind: 'uninstall', id: p.id }"
          >
            卸载插件
          </button>
        </div>
      </UiDisclosure>
      <UiCallout v-for="entry in packages.rejected" :key="entry.directory" tone="warn">
        拒绝 {{ entry.directory }}：{{ entry.error }}
      </UiCallout>
    </UiDisclosure>

    <template v-if="opened">
      <div class="section-heading"><h2>原生插件任务</h2></div>
      <form v-if="available.length" class="plugin-form" @submit.prevent="createTask">
        <label
          >分析器
          <select class="input" v-model="analyzerId">
            <option v-for="a in available" :key="a.function" :value="a.function">
              {{ a.displayName }}
            </option>
          </select></label
        >
        <label v-if="analyzer?.scope === 'system'"
          >目标系统
          <select class="input" v-model="systemId">
            <option v-if="!targets.length" value="">无适用系统</option>
            <option v-for="s in targets" :key="s.id" :value="s.id">{{ s.label }}</option>
          </select></label
        >
        <span v-if="analyzer?.scope === 'files'"
          >目标：{{ file?.name ?? '请在文件列表中选中文件' }}</span
        >
        <button class="button small primary" :disabled="!ready || busy || locked">
          创建分析任务
        </button>
        <UiDisclosure v-if="analyzer?.options.length" title="分析器选项">
          <p v-for="o in analyzer.options" :key="o.id" class="muted">
            {{ o.label }}（{{ o.id }}）：{{ o.choices.map((c) => c.id).join('、') || o.kind }}
          </p>
          <label
            >选项 JSON
            <textarea class="input" v-model="options" rows="2" placeholder="留空使用分析器默认值" />
          </label>
        </UiDisclosure>
      </form>
      <p v-if="!tasks?.length" class="muted">
        {{ tasks ? '此检材暂无原生插件任务。' : '正在读取原生任务…' }}
      </p>
      <UiDataTable
        v-else
        :columns="[
          { key: 'task', label: '任务' },
          { key: 'state', label: '状态' },
          { key: 'actions', label: '操作' },
        ]"
        max-height="225px"
      >
        <tr v-for="task in tasks" :key="task.id">
          <td>
            <button class="button small" :disabled="busy" @click="inspectTask(task.job.id)">
              #{{ task.job.id }} · {{ task.job.displayName }}
            </button>
          </td>
          <td>
            {{ task.cancelling ? '取消中' : statuses[task.status]
            }}<span v-if="task.progress?.unit === 'percent'"> · {{ task.progress.done }}%</span>
            <small v-if="task.error" class="task-error">{{ task.error }}</small>
          </td>
          <td>
            <div class="plugin-toolbar">
              <button
                v-for="action in supportedActions(task)"
                :key="action"
                class="button small"
                :disabled="busy || locked"
                @click="
                  action === 'remove'
                    ? (destructive = { kind: 'remove', id: task.job.id })
                    : control(action, task.job.id)
                "
              >
                {{ controls[action] }}
              </button>
            </div>
          </td>
        </tr>
      </UiDataTable>
      <UiDisclosure v-if="taskDetail" :title="'任务详情 #' + taskDetail.job.id" open>
        <UiKeyValue
          :rows="[
            { label: '状态', value: statuses[taskDetail.status] },
            { label: '错误', value: taskDetail.error },
          ]"
          :raw="taskDetail"
        />
      </UiDisclosure>
      <UiDisclosure title="自动后置动作">
        <form class="plugin-form" @submit.prevent="savePostActions">
          <label
            >后置动作 JSON
            <textarea
              class="input"
              v-model="postActions"
              rows="2"
              placeholder="例如 []；留空清除当前配置"
            />
          </label>
          <button class="button small" :disabled="busy || locked">保存后置动作</button>
        </form>
      </UiDisclosure>
    </template>
    <UiDialog
      v-if="destructive"
      :title="destructive.kind === 'uninstall' ? '卸载插件' : '删除原生任务'"
      :confirm-label="destructive.kind === 'uninstall' ? '确认卸载' : '确认删除'"
      :busy="busy"
      danger
      @confirm="confirmDestructive"
      @dismiss="destructive = undefined"
    >
      <template #description>
        {{
          destructive.kind === 'uninstall'
            ? `卸载 ${destructive.id}？已发布的分析结果会保留。`
            : `删除原生任务 #${destructive.id} 及其分析结果？`
        }}
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.plugin-manager {
  display: grid;
  min-width: 0;
  gap: 9px;
}
.plugin-toolbar,
.plugin-form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: end;
}
.plugin-toolbar label,
.plugin-form label {
  display: grid;
  gap: 4px;
  min-width: 180px;
}
.plugin-form :deep(details) {
  flex-basis: 100%;
}
.plugin-path,
.task-error {
  overflow-wrap: anywhere;
}
.task-error {
  display: block;
  color: var(--danger);
}
.notice {
  margin: 0;
  color: var(--text-2);
}
</style>
