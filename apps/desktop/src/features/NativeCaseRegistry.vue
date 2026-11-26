<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type {
  AppRequest,
  CaseRuntime,
  NativeCaseRegistryItem,
  NativeLedgerSource,
  SessionImage,
} from '@contracts';
import { invoke } from '../lib/bridge';
import UiDialog from '../ui/UiDialog.vue';
import UiDisclosure from '../ui/UiDisclosure.vue';
import UiPresentedError from '../ui/UiPresentedError.vue';
import UiStatus from '../ui/UiStatus.vue';
import { useWorkspace } from '../stores/workspace';
import { createNativeCaseScope } from './native-case-scope';

const props = defineProps<{ runtime: CaseRuntime }>();
const emit = defineEmits<{ changed: [] }>();
const workspace = useWorkspace();
const active = ref(false);
const picked = ref('');
const current = computed(
  () =>
    props.runtime.native.find((item) => item.evidenceId === picked.value) ??
    props.runtime.native[0],
);
const scopeKey = () =>
  JSON.stringify([
    props.runtime.caseId,
    props.runtime.generation,
    current.value?.evidenceId,
    current.value?.generation,
    current.value?.state,
    current.value?.locked,
  ]);
const scope = createNativeCaseScope(scopeKey);
let readRequest = 0;

const registry = ref<NativeCaseRegistryItem[]>();
const images = ref<SessionImage[]>();
const ledger = ref<NativeLedgerSource[]>();
const errors = ref<Record<string, string>>({});
const pending = ref(false);
const busy = ref(false);
const feedback = ref('');
const dialog = ref<
  { kind: 'rename' | 'case'; name: string } | { kind: 'evidence'; name: string; imageId: string }
>();
const draft = ref('');
const registered = computed(() =>
  registry.value?.find((item) => item.dir === current.value?.directory),
);
const editable = computed(
  () => current.value?.state === 'loaded' && current.value.locked === false,
);
const title = computed(
  () =>
    ({ rename: '重命名原生案件', case: '移除原生案件登记', evidence: '移除原生检材登记' })[
      dialog.value?.kind ?? 'case'
    ],
);
const sourceLabels = { present: '源存在', missing: '源缺失', unverified: '源未核验' };
function displayName(id: string) {
  return workspace.workspace?.evidence.find((item) => item.id === id)?.name ?? id;
}

function clearSession() {
  scope.invalidate();
  images.value = undefined;
  ledger.value = undefined;
  errors.value = {};
  pending.value = false;
  busy.value = false;
  dialog.value = undefined;
}

async function refresh() {
  const currentScope = scope.capture();
  const serial = ++readRequest;
  const valid = () => currentScope() && serial === readRequest;
  pending.value = true;
  registry.value = undefined;
  errors.value = {};
  const selected = current.value;
  async function fetch<T>(key: string, request: AppRequest, accept: (data: T) => void) {
    try {
      const data = await invoke<T>(request);
      if (valid()) accept(data);
    } catch (error) {
      if (valid()) errors.value[key] = String(error);
    }
  }
  await Promise.all([
    fetch<NativeCaseRegistryItem[]>(
      'registry',
      { operation: 'cases.nativeList' },
      (r) => (registry.value = r),
    ),
    selected &&
      fetch<SessionImage[]>(
        'images',
        { operation: 'evidence.nativeImages', evidenceId: selected.evidenceId },
        (r) => (images.value = r),
      ),
    selected?.state === 'loaded' &&
      fetch<NativeLedgerSource[]>(
        'ledger',
        { operation: 'cases.nativeEvidenceList', evidenceId: selected.evidenceId },
        (r) => (ledger.value = r),
      ),
  ]);
  if (valid()) pending.value = false;
}

function toggle(event: Event) {
  const open = (event.currentTarget as HTMLDetailsElement).open;
  if (open === active.value) return;
  active.value = open;
  if (open) void refresh();
  else clearSession();
}

watch(
  scopeKey,
  () => {
    clearSession();
    feedback.value = '';
    if (active.value) void refresh();
  },
  { flush: 'sync' },
);
onBeforeUnmount(clearSession);

function ask(kind: 'rename' | 'case' | 'evidence', item?: NativeLedgerSource) {
  if (kind === 'evidence' && item) {
    dialog.value = { kind, name: item.path, imageId: item.imageId };
  } else if (kind !== 'evidence' && registered.value) {
    draft.value = registered.value.name;
    dialog.value = { kind, name: registered.value.name };
  }
}

async function mutate(request: AppRequest, message: string, invalidateBefore = false) {
  if (invalidateBefore) clearSession();
  const valid = scope.capture();
  busy.value = true;
  feedback.value = '';
  delete errors.value.action;
  try {
    await invoke(request);
    if (!valid()) return;
    dialog.value = undefined;
    feedback.value = message;
    emit('changed');
    await refresh();
  } catch (error) {
    if (valid()) errors.value.action = String(error);
  } finally {
    // A scope change has already reset the busy state for the new selection.
    if (valid()) busy.value = false;
  }
}

async function confirm() {
  const action = dialog.value;
  const evidenceId = current.value?.evidenceId;
  if (!action || !evidenceId || busy.value) return;
  switch (action.kind) {
    case 'rename':
      if (!draft.value.trim()) return;
      await mutate(
        { operation: 'cases.nativeRename', evidenceId, name: draft.value },
        '原生案件名称已更新。',
      );
      break;
    case 'case':
      await mutate(
        { operation: 'cases.nativeRemove', evidenceId, confirmed: true },
        '原生案件登记和派生数据已移除。',
      );
      break;
    case 'evidence':
      await mutate(
        {
          operation: 'cases.nativeEvidenceRemove',
          evidenceId,
          imageId: action.imageId,
          confirmed: true,
        },
        '原生检材登记已移除；工作区登记和原始检材保留。',
      );
      break;
  }
}

function releaseSession() {
  const evidenceId = current.value?.evidenceId;
  if (!evidenceId || busy.value) return;
  void mutate({ operation: 'evidence.closeNative', evidenceId }, '原生会话已释放。', true);
}
</script>

<template>
  <UiDisclosure class="native-case-registry" title="原生会话检材与原生案件台账" @toggle="toggle">
    <p class="muted">
      会话只列当前原生进程已加载的检材；下方台账由 LovelyCarve 保存，与工作区登记分开。
    </p>
    <div class="registry-actions">
      <label v-if="runtime.native.length">
        查看原生检材
        <select
          :value="current?.evidenceId"
          @change="picked = ($event.target as HTMLSelectElement).value"
        >
          <option v-for="item in runtime.native" :key="item.evidenceId" :value="item.evidenceId">
            {{ displayName(item.evidenceId) }}
          </option>
        </select>
      </label>
      <button type="button" class="button small" :disabled="pending || busy" @click="refresh">
        刷新原生记录
      </button>
      <button
        v-if="current && (current.state === 'loaded' || images?.length)"
        type="button"
        class="button small"
        :disabled="busy"
        @click="releaseSession"
      >
        释放原生会话
      </button>
    </div>
    <p v-if="pending" class="muted" role="status">正在读取原生记录…</p>
    <p v-if="feedback" role="status">{{ feedback }}</p>
    <UiPresentedError v-if="errors.action && !dialog" :error="errors.action" technical-details />
    <div class="registry-section">
      <h3>当前会话已加载的检材</h3>
      <UiPresentedError v-if="errors.images" :error="errors.images" technical-details />
      <p v-else-if="images && !images.length" class="muted">此会话未加载检材。</p>
      <p v-else-if="!current" class="muted">工作区案件还没有原生检材可选。</p>
      <ul v-else-if="images" class="registry-list" aria-label="已加载检材">
        <li v-for="item in images" :key="item.id">
          <div>
            <strong>{{ item.sourceFormat }} · {{ item.sizeBytes }} 字节</strong
            ><code>{{ item.path }}</code>
          </div>
        </li>
      </ul>
    </div>
    <div class="registry-section">
      <h3>原生案件登记簿</h3>
      <UiPresentedError v-if="errors.registry" :error="errors.registry" technical-details />
      <p v-else-if="registry && !registry.length" class="muted">未登记原生案件。</p>
      <ul v-else-if="registry" class="registry-list" aria-label="原生案件登记">
        <li v-for="item in registry" :key="item.dir">
          <div>
            <strong>{{ item.name }}</strong
            ><code>{{ item.dir }}</code>
          </div>
          <UiStatus :tone="item.locked || item.missing ? 'warn' : 'neutral'">
            {{ item.missing ? '台账不可读' : item.locked ? '已锁定' : '未锁定' }}
          </UiStatus>
          <div v-if="item.dir === registered?.dir" class="registry-actions">
            <button
              type="button"
              class="button small"
              :disabled="busy || !editable"
              @click="ask('rename')"
            >
              重命名
            </button>
            <button
              type="button"
              class="button small"
              :disabled="busy || item.locked"
              @click="ask('case')"
            >
              移除原生案件登记…
            </button>
          </div>
        </li>
      </ul>
    </div>
    <div class="registry-section">
      <h3>当前原生案件的检材台账</h3>
      <UiPresentedError v-if="errors.ledger" :error="errors.ledger" technical-details />
      <p v-else-if="current?.state !== 'loaded'" class="muted">
        打开对应的原生派生案件后可读取此台账。
      </p>
      <p v-else-if="ledger && !ledger.length" class="muted">当前原生案件没有检材登记。</p>
      <ul v-else-if="ledger" class="registry-list" aria-label="原生案件检材台账">
        <li v-for="item in ledger" :key="item.imageId">
          <div>
            <strong>{{ item.sourceFormat }} · {{ item.sizeBytes }} 字节</strong
            ><code>{{ item.path }}</code>
          </div>
          <UiStatus :tone="item.sourceState === 'missing' ? 'warn' : 'neutral'">{{
            sourceLabels[item.sourceState]
          }}</UiStatus>
          <button
            type="button"
            class="button small"
            :disabled="busy || !editable || !images?.some((im) => im.id === item.imageId)"
            @click="ask('evidence', item)"
          >
            移除原生检材登记…
          </button>
        </li>
      </ul>
    </div>

    <UiDialog
      v-if="dialog"
      :title="title"
      :busy="busy"
      :danger="dialog.kind !== 'rename'"
      :confirm-label="dialog.kind === 'rename' ? '保存名称' : '确认移除'"
      @dismiss="
        dialog = undefined;
        delete errors.action;
      "
      @confirm="confirm"
    >
      <template #description>
        <template v-if="dialog.kind === 'case'">
          移除「{{
            dialog.name
          }}」会清理原生案件台账、派生索引和暂存数据。此操作不删除原始检材文件，也不改变工作区登记。
        </template>
        <template v-else-if="dialog.kind === 'evidence'">
          移除「{{ dialog.name }}」在原生案件中的登记和派生数据。原始检材文件和工作区登记会保留。
        </template>
        <template v-else>只修改 LovelyCarve 中的案件名称。</template>
      </template>
      <label v-if="dialog.kind === 'rename'"
        >原生案件名称 <input v-model="draft" maxlength="256" @keydown.enter.prevent="confirm"
      /></label>
      <UiPresentedError v-if="errors.action" :error="errors.action" technical-details />
    </UiDialog>
  </UiDisclosure>
</template>

<style scoped>
.registry-section {
  border-top: 1px solid var(--line-soft);
  margin-top: 12px;
  padding-top: 8px;
}
.registry-section h3 {
  margin: 0 0 4px;
}
.registry-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.registry-actions label {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.registry-actions select {
  max-width: 100%;
}
.registry-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.registry-list li {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
  padding: 8px 0;
}
.registry-list li + li {
  border-top: 1px solid var(--line-soft);
}
.registry-list li > div:first-child {
  flex: 1 1 46%;
  min-width: 0;
}
.registry-list code {
  display: block;
  color: var(--text-2);
  overflow-wrap: anywhere;
}
</style>
