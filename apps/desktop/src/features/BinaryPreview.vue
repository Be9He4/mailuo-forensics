<script setup lang="ts">
import { computed, ref } from 'vue';
import type { BinaryPreview } from '@contracts';
import UiKeyValue from '../ui/UiKeyValue.vue';
import StructuredPreviewRows from './StructuredPreviewRows.vue';

const props = defineProps<{ data: BinaryPreview }>();
const inspectRaw = ref(false);
const yesNo = (v: boolean) => (v ? '是' : '否');
const details = computed(() => {
  const d = props.data;
  const common = [
    ['格式', d.format],
    ['文件大小（字节）', d.fileSize],
  ];
  switch (d.kind) {
    case 'elf':
      return [
        ...common,
        ['架构', d.machineLabel],
        ['类型', d.elfType],
        ['字节序', d.endianness],
        ['虚拟入口地址', d.entry],
        ['解释器', d.interpreter],
        ['依赖库', d.needed.join('、')],
        ['安全标记', d.securityFlags.join('、')],
      ];
    case 'pe':
      return [
        ...common,
        ['架构', d.machineLabel],
        ['子系统', d.subsystemLabel],
        ['入口 RVA', d.entryPoint],
        ['映像基址', d.imageBase],
        ['头部时间（UTC）', d.timestampUtc],
        ['签名结构存在', yesNo(d.isSigned)],
      ];
    case 'macho':
      return [
        ...common,
        ['架构', d.cpuLabel],
        ['类型', d.filetypeLabel],
        ['入口地址（原生报告）', d.entry],
        ['最低系统版本', d.minOs],
        ['签名结构存在', yesNo(d.codeSignature)],
        ['加密标记', yesNo(d.encrypted)],
      ];
    case 'archive':
      return [...common, ['成员', d.memberCount], ['符号', d.totalSymbols]];
    default:
      throw new Error('未知的结构化预览类型');
  }
});
const tables = computed(() => {
  const d = props.data;
  switch (d.kind) {
    case 'elf':
      return [
        {
          title: '程序头',
          columns: ['类型', '权限', '文件偏移', '文件大小', '内存大小'],
          rows: d.programHeaders.map((s) => [s.ptype, s.perms, s.offset, s.filesz, s.memsz]),
        },
        {
          title: '节',
          columns: ['名称', '类型', '文件偏移', '字节', '熵'],
          rows: d.sections.map((s) => [s.name, s.shType, s.offset, s.size, s.entropy]),
        },
      ];
    case 'pe':
      return [
        {
          title: '节',
          columns: ['名称', '权限', '文件偏移', '字节', '熵'],
          rows: d.sections.map((s) => [s.name, s.perms, s.rawOffset, s.rawSize, s.entropy]),
        },
        {
          title: '导入',
          columns: ['库', '延迟加载', '函数数'],
          rows: d.imports.map((s) => [s.dll, yesNo(s.delayed), s.total]),
        },
        {
          title: '导出',
          columns: ['序号', '名称', 'RVA', '转发'],
          rows: d.exports?.entries.map((s) => [s.ordinal, s.name, s.rva, s.forwarder]) ?? [],
        },
      ];
    case 'macho':
      return [
        {
          title: '架构切片',
          columns: ['架构', '文件偏移', '字节'],
          rows: d.arches.map((s) => [s.cpuLabel, s.offset, s.size]),
        },
        {
          title: '段',
          columns: ['名称', '文件偏移', '文件大小', '内存大小'],
          rows: d.segments.map((s) => [s.name, s.fileoff, s.filesize, s.vmsize]),
        },
        {
          title: '加载命令',
          columns: ['命令', '数量'],
          rows: d.loadCommands.map((s) => [s.name, s.count]),
        },
      ];
    case 'archive':
      return [
        {
          title: 'ar 成员',
          columns: ['名称', '格式', '文件偏移', '字节'],
          rows: d.members.map((s) => [s.name, s.memberFormat, s.dataOffset, s.size]),
        },
      ];
    default:
      throw new Error('未知的结构化预览类型');
  }
});
</script>

<template>
  <UiKeyValue :rows="details.map(([label, value]) => ({ label: label!, value }))" />
  <StructuredPreviewRows v-for="table in tables" :key="table.title" v-bind="table" />
  <details @toggle="inspectRaw = ($event.currentTarget as HTMLDetailsElement).open">
    <summary>完整结构报告（JSON）</summary>
    <pre v-if="inspectRaw" class="structured-code">{{ JSON.stringify(data, null, 2) }}</pre>
  </details>
</template>
