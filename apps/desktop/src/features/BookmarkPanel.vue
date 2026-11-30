<script setup lang="ts">
import InvestigationAdd from './InvestigationAdd.vue';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { AppRequest, BookmarkExportResult, BookmarkLocation, CaseBookmark } from '@contracts';
import { bridge, invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';
import UiCallout from '../ui/UiCallout.vue';
import UiStatus from '../ui/UiStatus.vue';

const store = useWorkspace();
const caseId = store.activeCaseId;
const items = ref<CaseBookmark[] | null>(null);
const error = ref('');
const pending = ref(false);
const editing = ref('');
const removing = ref('');
const note = ref('');
const selected = ref<string[]>([]);
const exported = ref<BookmarkExportResult>();
let mounted = true;
const current = () => mounted && store.activeCaseId === caseId && store.page === 'overview';
const readOnly = computed(() => {
  const state = store.workspace?.caseStates?.[caseId]?.state;
  return Boolean(store.activeCase?.archivedAt || (state && state !== 'open'));
});
onBeforeUnmount(() => {
  mounted = false;
});

async function load() {
  const result = await invoke<CaseBookmark[]>({ operation: 'bookmarks.list', caseId });
  if (current()) {
    items.value = result;
    const available = new Set(result.map((item) => item.id));
    selected.value = selected.value.filter((id) => available.has(id));
  }
}
async function action(run: () => Promise<void>) {
  pending.value = true;
  error.value = '';
  try {
    await run();
  } catch (reason) {
    if (current()) error.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    if (current()) pending.value = false;
  }
}
function mutate(request: AppRequest) {
  return action(async () => {
    await invoke(request);
    await load();
    if (current()) {
      editing.value = '';
      removing.value = '';
    }
  });
}
function exportSelected() {
  if (!current() || readOnly.value || pending.value || !selected.value.length) return;
  const bookmarkIds = [...selected.value];
  exported.value = undefined;
  return action(async () => {
    const destination = await bridge.chooseExportFile('mailuo-bookmarks.html');
    if (!destination || !current() || readOnly.value) return;
    try {
      const result = await invoke<BookmarkExportResult>({
        operation: 'bookmarks.export',
        caseId,
        bookmarkIds,
        destination,
      });
      if (current()) exported.value = result;
    } catch (reason) {
      if (
        current() &&
        reason instanceof Error &&
        reason.message.startsWith('BOOKMARK_SELECTION_CHANGED ·')
      ) {
        await load();
      }
      throw reason;
    }
  });
}
function locate(item: CaseBookmark) {
  return action(async () => {
    const location = await invoke<BookmarkLocation>({
      operation: 'bookmarks.locate',
      caseId,
      bookmarkId: item.id,
      evidenceId: item.evidenceId,
    });
    if (!current() || readOnly.value) return;
    store.bookmarkLocation = location;
    store.page = 'evidence';
  });
}
onMounted(() => action(load));
</script>

<template>
  <section class="panel case-bookmarks" aria-label="案件书签">
    <div class="section-heading">
      <h2>
        案件书签
        <span>{{ items?.length ?? 0 }}</span>
      </h2>
      <div v-if="items?.length && !readOnly" class="bookmark-actions">
        <span class="muted">已选 {{ selected.length }} 项</span>
        <button
          class="button small"
          :disabled="pending || !selected.length"
          @click="exportSelected"
        >
          导出所选书签
        </button>
      </div>
    </div>

    <UiCallout v-if="exported" tone="ok" class="export-result" role="status">
      已导出 {{ exported.count }} 项 · {{ exported.path }}
    </UiCallout>
    <p v-if="readOnly" class="muted">案件当前只读，打开案件后可编辑或定位。</p>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    <p><span class="badge">工作区记录 · 可单独导出书签</span></p>
    <p v-if="items?.length === 0" class="muted">还没有书签。可从文件预览或搜索命中添加。</p>

    <ul v-if="items?.length">
      <li v-for="item in items" :key="item.id">
        <div class="bookmark-selection">
          <input
            v-if="!readOnly"
            v-model="selected"
            type="checkbox"
            :value="item.id"
            :disabled="pending"
            :aria-label="`选择书签：${item.file.displayPath}`"
          />
          <div class="bookmark-details">
            <div class="bookmark-title-line">
              <strong>{{ item.file.name }}</strong>
              <UiStatus v-if="item.detached" tone="warn"
                >检材已移除登记 · 恢复原登记后可定位</UiStatus
              >
            </div>
            <small class="muted mono">{{ item.evidenceName }} · {{ item.file.displayPath }}</small>
            <p v-if="item.note && editing !== item.id" class="bookmark-note">{{ item.note }}</p>
          </div>
        </div>
        <form
          v-if="editing === item.id"
          class="bookmark-actions"
          @submit.prevent="
            mutate({ operation: 'bookmarks.note', caseId, bookmarkId: item.id, note })
          "
        >
          <input v-model="note" class="input" aria-label="编辑书签备注" maxlength="500" />
          <button class="button small primary" :disabled="pending || readOnly">保存备注</button>
          <button type="button" class="button small" @click="editing = ''">取消</button>
        </form>
        <div v-else-if="removing === item.id" class="bookmark-actions">
          <button
            class="button small danger"
            :disabled="pending || readOnly"
            @click="mutate({ operation: 'bookmarks.remove', caseId, bookmarkId: item.id })"
          >
            确认移除书签
          </button>
          <button class="button small" @click="removing = ''">取消</button>
        </div>
        <div v-else class="bookmark-actions">
          <InvestigationAdd
            :target="{ kind: 'bookmark', evidenceId: item.evidenceId, bookmarkId: item.id }"
            :disabled="pending || readOnly || item.detached"
          />
          <button
            class="button small"
            :disabled="pending || readOnly || item.detached"
            @click="locate(item)"
          >
            定位原文件
          </button>
          <button
            class="button small"
            :disabled="pending || readOnly"
            @click="
              editing = item.id;
              removing = '';
              note = item.note;
            "
          >
            编辑备注
          </button>
          <button
            class="button small"
            :disabled="pending || readOnly"
            @click="
              removing = item.id;
              editing = '';
            "
          >
            移除书签
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.bookmark-selection {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  overflow-wrap: anywhere;
  flex: 1;
}
.bookmark-selection input[type='checkbox'] {
  margin-top: 3px;
  accent-color: var(--accent);
}
.export-result {
  margin-bottom: 8px;
  overflow-wrap: anywhere;
}
ul {
  padding: 0;
  margin: 0;
  list-style: none;
}
li {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 0;
  border-top: 1px solid var(--line-soft);
}
.bookmark-details {
  min-width: 0;
  overflow-wrap: anywhere;
  flex: 1;
}
.bookmark-title-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.bookmark-details strong {
  font-size: var(--fs-md);
  font-weight: 600;
}
.bookmark-details small {
  display: block;
  margin-top: 2px;
  font-size: var(--fs-sm);
}
.bookmark-note {
  white-space: pre-wrap;
  margin-top: 4px;
  font-size: var(--fs-sm);
  color: var(--text);
  background: var(--bg);
  padding: 4px 8px;
  border-radius: var(--radius-sm);
}
.bookmark-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.bookmark-actions .input {
  height: 26px;
  width: 200px;
}
</style>
