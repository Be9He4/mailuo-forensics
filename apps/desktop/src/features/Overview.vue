<script setup lang="ts">
import { computed, ref } from 'vue';
import { Activity, Database, FileSearch, Folder, FolderPlus, Plus } from '@lucide/vue';
import WorkflowPanel from './WorkflowPanel.vue';
import DeliveryPanel from './DeliveryPanel.vue';
import BookmarkPanel from './BookmarkPanel.vue';
import CaseRuntimePanel from './CaseRuntimePanel.vue';
import UiCallout from '../ui/UiCallout.vue';
import UiDisclosure from '../ui/UiDisclosure.vue';
import UiDataTable, { type DataTableColumn } from '../ui/UiDataTable.vue';
import UiStatus from '../ui/UiStatus.vue';
import { useWorkspace } from '../stores/workspace';
import { formatDisplayTime, formatRecentTaskTime } from '../lib/format';
import { taskStateText } from '../lib/task-state';

defineEmits<{ create: [event: MouseEvent] }>();
const store = useWorkspace();
const archiveTarget = ref<string>();
const confirmingArchive = computed(() => archiveTarget.value === store.activeCaseId);

const caseRuntime = computed(() => store.workspace?.caseStates?.[store.activeCaseId]);
const recentTasks = computed(() =>
  (store.workspace?.tasks ?? [])
    .filter((t) => !t.caseId || t.caseId === store.activeCaseId)
    .slice(0, 6),
);

const evidenceColumns: DataTableColumn[] = [
  { key: 'name', label: '名称', width: '180px' },
  { key: 'kind', label: '类型', width: '80px' },
  { key: 'path', label: '源路径' },
  { key: 'action', label: '操作', width: '72px' },
];

async function archive() {
  if (!confirmingArchive.value) return;
  const result = await store.run({ operation: 'cases.archive', caseId: store.activeCaseId });
  if (result) archiveTarget.value = undefined;
}
</script>

<template>
  <div class="page overview-page">
    <!-- No active case: centered workspace launcher -->
    <div v-if="!store.activeCase" class="overview-empty-wrap">
      <section class="panel overview-empty-card">
        <Database :size="28" :stroke-width="1.5" style="color: var(--accent)" />
        <h1>未打开案件</h1>
        <p>建立独立案件记录以登记只读检材、保留搜索与书签上下文。</p>
        <button class="button primary" @click="$emit('create', $event)">
          <FolderPlus :size="15" />创建案件
        </button>
      </section>

      <section v-if="store.workspace?.cases.length" class="panel overview-recent-cases">
        <div class="section-heading">
          <h2>
            已有案件 <span>{{ store.workspace.cases.length }}</span>
          </h2>
        </div>
        <button
          v-for="item in store.workspace.cases.slice(0, 6)"
          :key="item.id"
          class="case-row"
          @click="
            store.activeCaseId = item.id;
            if (!item.archivedAt) store.page = 'evidence';
          "
        >
          <span class="case-row-icon"><Folder :size="15" /></span>
          <span class="case-row-info">
            <strong>{{ item.name }}</strong>
            <small :title="item.createdAt">{{ formatDisplayTime(item.createdAt) }}</small>
          </span>
          <UiStatus v-if="item.archivedAt" tone="warn">已归档</UiStatus>
          <span v-else class="badge">
            {{
              store.workspace?.evidence.filter((e) => e.caseId === item.id && !e.detachedAt).length
            }}
            份检材
          </span>
        </button>
      </section>
    </div>

    <!-- Active case workspace overview -->
    <template v-else>
      <div class="page-heading">
        <div>
          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap">
            <h1>{{ store.activeCase.name }}</h1>
            <UiStatus v-if="store.activeCase.archivedAt" tone="warn">已归档</UiStatus>
            <UiStatus v-else tone="ok">活动案件</UiStatus>
          </div>
          <div class="page-heading-meta">
            <span :title="store.activeCase.createdAt"
              >创建于 {{ formatDisplayTime(store.activeCase.createdAt) }}</span
            >
          </div>
        </div>
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
          <button
            v-if="!store.activeCase.archivedAt"
            class="button primary"
            @click="store.page = 'evidence'"
          >
            <FileSearch :size="15" />进入检材分析
          </button>
          <button
            v-if="store.activeCase.archivedAt"
            class="button small"
            :disabled="store.loading"
            @click="store.run({ operation: 'cases.restore', caseId: store.activeCaseId })"
          >
            恢复活动案件
          </button>
          <template v-else-if="confirmingArchive">
            <span class="muted">关案并归档，记录保留</span>
            <button class="button small danger" :disabled="store.loading" @click="archive">
              确认归档
            </button>
            <button
              class="button small"
              :disabled="store.loading"
              @click="archiveTarget = undefined"
            >
              取消
            </button>
          </template>
          <button
            v-else
            class="button small"
            :disabled="store.loading"
            @click="archiveTarget = store.activeCaseId"
          >
            归档案件
          </button>
        </div>
      </div>

      <UiCallout v-if="store.activeCase.archivedAt" tone="warn">
        <strong>已归档 · 只读摘要模式</strong>：检材分析与现场采集已停用，恢复案件后可继续操作。
        <UiDisclosure title="案件详情">
          <p>
            工作区案件编号 <code class="mono">{{ store.activeCase.id }}</code>
          </p>
        </UiDisclosure>
      </UiCallout>

      <WorkflowPanel
        :key="store.activeCaseId"
        :case-id="store.activeCaseId"
        :evidence="store.evidence"
        :reports="store.acquisitions"
        :disabled="
          Boolean(store.activeCase.archivedAt || (caseRuntime && caseRuntime.state !== 'open'))
        "
      />
      <CaseRuntimePanel
        v-if="!store.activeCase.archivedAt && caseRuntime && caseRuntime.state !== 'open'"
        :case-id="store.activeCaseId"
      />

      <div class="overview-columns">
        <div class="overview-col">
          <section class="panel">
            <div class="section-heading">
              <h2>
                检材清单 <span>{{ store.evidence.length }}</span>
              </h2>
              <button
                v-if="!store.activeCase.archivedAt"
                class="button small"
                @click="store.page = 'evidence'"
              >
                <Plus :size="13" />管理检材
              </button>
            </div>
            <p v-if="!store.evidence.length" class="muted">
              当前案件尚未登记检材。前往“检材分析”登记本地文件夹或原生镜像。
            </p>
            <UiDataTable
              v-else
              :columns="evidenceColumns"
              :bordered="false"
              wrap-class="overview-evidence-table-wrap"
            >
              <template #body>
                <tr v-for="item in store.evidence" :key="item.id">
                  <td>
                    <strong>{{ item.name }}</strong>
                  </td>
                  <td>
                    <span class="badge">{{ item.kind === 'native' ? '原生' : '目录' }}</span>
                  </td>
                  <td class="mono" :title="item.sourcePath">{{ item.sourcePath }}</td>
                  <td>
                    <button
                      v-if="!store.activeCase.archivedAt"
                      class="text-button"
                      @click="store.openEvidence(item.id)"
                    >
                      浏览
                    </button>
                    <span v-else class="muted">只读</span>
                  </td>
                </tr>
              </template>
            </UiDataTable>
          </section>

          <DeliveryPanel />
        </div>

        <div class="overview-col">
          <section class="panel">
            <div class="section-heading">
              <h2>
                最近任务 <span>{{ recentTasks.length }}</span>
              </h2>
            </div>
            <p v-if="!recentTasks.length" class="muted">当前案件暂无任务记录。</p>
            <div v-for="t in recentTasks" :key="t.id" class="overview-task-row">
              <Activity :size="14" style="color: var(--text-3); flex-shrink: 0" />
              <span class="overview-task-title" :title="t.title">{{ t.title }}</span>
              <UiStatus
                :tone="
                  t.state === 'succeeded'
                    ? 'ok'
                    : t.state === 'failed' || t.state === 'interrupted'
                      ? 'error'
                      : t.state === 'partial' || t.state === 'running'
                        ? 'warn'
                        : 'neutral'
                "
              >
                {{ taskStateText(t) }}
              </UiStatus>
              <span class="overview-task-meta" :title="t.startedAt">{{
                formatRecentTaskTime(t.startedAt)
              }}</span>
            </div>
          </section>

          <BookmarkPanel />

          <CaseRuntimePanel
            v-if="!store.activeCase.archivedAt && (!caseRuntime || caseRuntime.state === 'open')"
            :case-id="store.activeCaseId"
          />
        </div>
      </div>
    </template>
  </div>
</template>
