<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import {
  Activity,
  FileText,
  Fingerprint,
  Globe,
  HardDrive,
  Network,
  Radio,
  Server,
  UserRound,
  ZoomIn,
  ZoomOut,
} from '@lucide/vue';
import type { CorrelationResult } from '@contracts';

const props = defineProps<{ result: CorrelationResult; offset: number; selected: number | null }>();
const emit = defineEmits<{ select: [index: number | null] }>();
const kinds = {
  evidence: { title: '检材', icon: HardDrive },
  report: { title: 'WI 报告', icon: Server },
  note: { title: '人工记录', icon: FileText },
  file: { title: '文件', icon: FileText },
  hash: { title: '哈希', icon: Fingerprint },
  account: { title: '账户', icon: UserRound },
  ip: { title: 'IP', icon: Network },
  domain: { title: '域名', icon: Globe },
  port: { title: '端口', icon: Radio },
  process: { title: '进程线索', icon: Activity },
  memory: { title: '离线内存镜像', icon: HardDrive },
  event: { title: '时间簇', icon: Activity },
};
type Kind = keyof typeof kinds;
type Node = { id: string; x: number; y: number; title: string; kind: Kind; indices: number[] };
const maxGraph = 6;
const graph = computed(() => {
  const list = props.result.sources.slice(props.offset, props.offset + maxGraph);
  const center: Node = {
    id: 'result',
    x: 128,
    y: 146,
    kind: props.result.nodeKind,
    title: props.result.key,
    indices: [],
  };
  const sources: Node[] = [];
  const owners = new Map<string, Node>();
  const edges: { from: Node; to: Node; index: number }[] = [];
  list.forEach((source, i) => {
    const index = props.offset + i,
      y = 25 + i * 46 + (maxGraph - list.length) * 23;
    const node: Node = {
      id: 'ref-' + index,
      x: 372,
      y,
      title: source.original,
      kind: source.noteId
        ? 'note'
        : props.result.dimension === 'path' || props.result.dimension === 'hash'
          ? 'file'
          : props.result.nodeKind,
      indices: [index],
    };
    sources.push(node);
    const id = source.evidenceId ?? source.reportId ?? source.memoryImageId ?? 'note';
    let owner = owners.get(id);
    if (!owner) {
      owner = {
        id,
        x: 624,
        y,
        title: source.noteId ? '调查工作区' : source.label,
        kind: source.evidenceId
          ? 'evidence'
          : source.reportId
            ? 'report'
            : source.memoryImageId
              ? 'memory'
              : 'note',
        indices: [],
      };
      owners.set(id, owner);
    }
    owner.indices.push(index);
    edges.push({ from: center, to: node, index }, { from: node, to: owner, index });
  });
  return { nodes: [center, ...sources, ...owners.values()], edges };
});
const zoom = ref(1);
const pan = ref({ x: 0, y: 0 });
const active = ref<string>();
let drag: { id: number; x: number; y: number; original: { x: number; y: number } } | undefined;
watch(
  () => [props.result.id, props.offset],
  () => {
    active.value = undefined;
  },
);
function start(event: PointerEvent) {
  if (event.button !== 0 || (event.target as Element).closest('.graph-node')) return;
  const svg = event.currentTarget as SVGSVGElement;
  svg.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, original: pan.value };
}
function move(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return;
  const scale = (event.currentTarget as SVGSVGElement).getScreenCTM()?.a || 1;
  pan.value = {
    x: drag.original.x + (event.clientX - drag.x) / scale,
    y: drag.original.y + (event.clientY - drag.y) / scale,
  };
}
function stop(event: PointerEvent) {
  if (event.pointerId === drag?.id) drag = undefined;
}
function resize(value: number) {
  zoom.value = Math.max(0.65, Math.min(2.5, Math.round(value * 100) / 100));
}
function select(node: Node) {
  active.value = node.id;
  emit('select', node.indices[0] ?? null);
}
const highlight = (index: number) =>
  active.value === 'result' ||
  props.selected === index ||
  graph.value.nodes.find((n) => n.id === active.value)?.indices.includes(index);
const svg = ref<SVGSVGElement>();
const viewScale = ref(1);
let observer: ResizeObserver | undefined;
onMounted(() => {
  observer = new ResizeObserver(() => {
    viewScale.value = svg.value?.getScreenCTM()?.a || 1;
  });
  observer.observe(svg.value!);
});
onBeforeUnmount(() => observer?.disconnect());
const labelSize = computed(() => Math.max(13, 12.1 / (viewScale.value * zoom.value)));
function short(text: string) {
  let width = 0,
    prefix = '';
  for (const char of text) {
    width += char.charCodeAt(0) > 127 ? 1 : 0.72;
    if ((width + 1) * labelSize.value > 135) return prefix + '…';
    prefix += char;
  }
  return prefix;
}
const focusedTitle = computed(() => graph.value.nodes.find((n) => n.id === active.value)?.title);
</script>

<template>
  <section class="network-graph" aria-label="关联关系图">
    <header class="graph-tools">
      <span>关联键 → 记录 → 来源</span>
      <div>
        <button
          class="icon-button"
          aria-label="缩小"
          :disabled="zoom <= 0.65"
          @click="resize(zoom - 0.2)"
        >
          <ZoomOut :size="16" />
        </button>
        <button
          class="icon-button"
          aria-label="放大"
          :disabled="zoom >= 2.5"
          @click="resize(zoom + 0.2)"
        >
          <ZoomIn :size="16" />
        </button>
        <button
          class="button small"
          @click="
            zoom = 1;
            pan = { x: 0, y: 0 };
          "
        >
          重置 · {{ Math.round(zoom * 100) }}%
        </button>
      </div>
    </header>
    <svg
      ref="svg"
      viewBox="0 0 752 292"
      aria-label="拖动空白平移；选择节点查看关联来源"
      @pointerdown="start"
      @pointermove="move"
      @pointerup="stop"
      @pointercancel="stop"
      @lostpointercapture="stop"
    >
      <g
        :transform="`translate(${pan.x} ${pan.y}) translate(376 146) scale(${zoom}) translate(-376 -146)`"
      >
        <path
          v-for="edge in graph.edges"
          :key="edge.from.id + edge.to.id"
          class="graph-edge"
          :class="{ lit: highlight(edge.index), conflict: result.conflict }"
          :d="`M ${edge.from.x + 86},${edge.from.y} C ${edge.from.x + 145},${edge.from.y} ${edge.to.x - 145},${edge.to.y} ${edge.to.x - 86},${edge.to.y}`"
        />
        <g
          v-for="node in graph.nodes"
          :key="node.id"
          class="graph-node"
          :data-kind="node.kind"
          :class="{
            chosen: active === node.id || (selected !== null && node.indices.includes(selected)),
          }"
          :transform="`translate(${node.x - 86} ${node.y - 17})`"
          role="button"
          tabindex="0"
          :aria-label="kinds[node.kind].title + '：' + node.title"
          @click="select(node)"
          @keydown.enter.prevent="select(node)"
          @keydown.space.prevent="select(node)"
        >
          <title>{{ node.title }}</title>
          <rect width="172" height="34" rx="5" />
          <component :is="kinds[node.kind].icon" :size="15" x="9" y="10" />
          <text x="31" y="22" :style="{ fontSize: labelSize + 'px' }">{{ short(node.title) }}</text>
        </g>
      </g>
    </svg>
    <p v-if="focusedTitle" class="graph-foot" role="status">所选节点：{{ focusedTitle }}</p>
    <p class="graph-foot">
      点选节点查看来源 · 拖动空白平移
      <span v-if="result.conflict">· 虚线表示冲突，来源保持分离</span>
    </p>
  </section>
</template>

<style scoped>
.network-graph {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--pane);
}
.graph-tools {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  background: var(--pane-2);
  color: var(--text-2);
}
.graph-tools div {
  display: flex;
  align-items: center;
  gap: 5px;
}
.network-graph > svg {
  display: block;
  width: 100%;
  min-height: 165px;
  max-height: 340px;
  touch-action: none;
  cursor: grab;
  background: radial-gradient(circle, var(--line) 1px, transparent 1px) 0 0 / 16px 16px;
}
.network-graph > svg:active {
  cursor: grabbing;
}
.graph-edge {
  stroke: var(--text-3);
  opacity: 0.45;
  fill: none;
  stroke-width: 1.4;
}
.graph-edge.lit {
  opacity: 1;
  stroke: var(--accent);
  stroke-width: 3;
}
.graph-edge.conflict {
  stroke-dasharray: 5 4;
  stroke: var(--error);
}
.graph-node {
  color: var(--accent);
  cursor: pointer;
  outline: none;
}
.graph-node[data-kind='account'],
.graph-node[data-kind='note'],
.graph-node[data-kind='port'] {
  color: var(--warn);
}
.graph-node[data-kind='ip'],
.graph-node[data-kind='domain'],
.graph-node[data-kind='hash'] {
  color: var(--ok);
}
.graph-node[data-kind='evidence'],
.graph-node[data-kind='report'] {
  color: var(--text-2);
}
.graph-node rect {
  fill: var(--pane);
  stroke: currentColor;
}
.graph-node:focus-visible rect,
.graph-node.chosen rect {
  stroke-width: 2.5;
  fill: var(--selected);
}
.graph-node text {
  font-size: 13px;
  fill: var(--text);
}
.graph-foot {
  overflow-wrap: anywhere;
  padding: 6px 12px;
  margin: 0;
  color: var(--text-2);
}
</style>
