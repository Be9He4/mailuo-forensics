<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { TimelineBuckets, TimelineFilter, TimelineRange, TimelineTypes } from '@contracts';
import { timelineSpan, timelineSummary } from '../lib/timeline-summary';
import { invoke } from '../lib/bridge';
import { useScopedAction } from './evidence/useScopedAction';

const props = defineProps<{ evidenceId: string; filter: TimelineFilter }>();
const { act, isActive, pending, error } = useScopedAction();
const range = ref<TimelineRange>();
const types = ref<TimelineTypes>();
const buckets = ref<TimelineBuckets>();
const expanded = ref(false);
const summary = computed(() => types.value && timelineSummary(types.value));
const span = computed(
  () => range.value && timelineSpan(range.value.startTime, range.value.endTime),
);
const bucketError = ref('');
const loadingBuckets = ref(false);
const unit = ref<'minute' | 'hour' | 'day' | 'month' | 'year'>('day');
const pageSize = 20;
const offset = ref(0);

onMounted(() =>
  act(async () => {
    const evidenceId = props.evidenceId;
    const [span, groups] = await Promise.all([
      invoke<TimelineRange>({ operation: 'timeline.range', evidenceId }),
      invoke<TimelineTypes>({ operation: 'timeline.types', evidenceId }),
    ]);
    if (isActive()) {
      range.value = span;
      types.value = groups;
    }
  }),
);

watch(
  [() => props.filter, unit],
  () => {
    offset.value = 0;
  },
  { flush: 'sync' },
);
watch(
  [expanded, () => props.filter, unit, offset],
  async ([open, filter, selectedUnit, start], _, onCleanup) => {
    if (!open) return;
    let current = true;
    onCleanup(() => {
      current = false;
    });
    loadingBuckets.value = true;
    bucketError.value = '';
    buckets.value = undefined;
    try {
      const result = await invoke<TimelineBuckets>({
        operation: 'timeline.buckets',
        evidenceId: props.evidenceId,
        filter: { ...filter },
        unit: selectedUnit,
        offset: start,
        limit: pageSize,
      });
      if (current && isActive()) buckets.value = result;
    } catch (cause) {
      if (current && isActive())
        bucketError.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (current && isActive()) loadingBuckets.value = false;
    }
  },
);
</script>

<template>
  <section class="timeline-statistics" :class="{ expanded }" aria-label="时间线统计">
    <header>
      <strong>统计</strong>
      <span v-if="summary">{{ summary.eventCount }} 条事件 · {{ summary.typeCount }} 类</span>
      <span v-if="span" class="mono" :title="'Unix 秒：' + span.raw"
        >源时间跨度：{{ span.display }}</span
      >
      <span v-else-if="range === null" class="muted">无源时间记录</span>
      <span v-if="pending" role="status" class="muted">正在查询类型与范围…</span>
      <button
        class="button small"
        :aria-expanded="expanded"
        aria-controls="timeline-bucket-details"
        @click="expanded = !expanded"
      >
        {{ expanded ? '收起日桶分布' : '展开日桶分布' }}
      </button>
    </header>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    <div v-show="expanded" id="timeline-bucket-details">
      <p v-if="span" class="mono">源时间原值（Unix 秒）：{{ span.raw }}</p>
      <ul v-if="types?.length" class="timeline-type-list" aria-label="原生事件类型（全部时间线）">
        <li v-for="group in types" :key="group.fromApp">
          <span v-for="type in group.types" :key="type.dataType" class="badge">
            {{ group.fromApp }} · {{ type.dataTypeName }} · {{ type.count }}
          </span>
        </li>
      </ul>
      <strong>时间桶 · 当前筛选</strong>
      <div class="bucket-controls">
        <label
          >分桶粒度
          <select v-model="unit" class="input">
            <option value="minute">分钟</option>
            <option value="hour">小时</option>
            <option value="day">日</option>
            <option value="month">月</option>
            <option value="year">年</option>
          </select>
        </label>
        <button
          class="button small"
          :disabled="loadingBuckets || offset === 0"
          @click="offset -= pageSize"
        >
          上一组
        </button>
        <button
          class="button small"
          :disabled="loadingBuckets || buckets?.length !== pageSize || offset >= 10000000"
          @click="offset += pageSize"
        >
          下一组
        </button>
      </div>
      <p v-if="loadingBuckets" role="status" class="muted">正在聚合…</p>
      <p v-if="bucketError" class="inline-error" role="alert">{{ bucketError }}</p>
      <p v-if="buckets?.length === 0" role="status">本组无匹配时间桶。</p>
      <ul v-if="buckets?.length" class="timeline-buckets" aria-label="桶与事件数">
        <li v-for="bucket in buckets" :key="bucket.dateStr">
          <span class="mono">{{ bucket.dateStr }}</span>
          <span class="mono">{{ bucket.count }} 条</span>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.timeline-statistics {
  display: grid;
  gap: 4px;
  flex: 1 1 auto;
}
.timeline-statistics.expanded {
  flex-basis: 100%;
}
.timeline-statistics header,
.bucket-controls,
.timeline-type-list,
.timeline-type-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.timeline-statistics ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
#timeline-bucket-details > * + * {
  margin-top: 6px;
}
.timeline-buckets {
  max-height: 12rem;
  overflow: auto;
}
.timeline-buckets li {
  display: grid;
  grid-template-columns: minmax(9em, 1fr) minmax(5em, auto);
  max-width: 26rem;
  padding: 4px 0;
}
</style>
