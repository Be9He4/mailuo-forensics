<script setup lang="ts">
import license from '../../../../LICENSE?raw';
import notices from '../../../../THIRD_PARTY_NOTICES.md?raw';
import fontLicense from '../assets/fonts/OFL.txt?raw';
import UiDisclosure from '../ui/UiDisclosure.vue';

defineProps<{ sources: { name: string; commit: string; license: string }[] }>();
</script>

<template>
  <section class="panel notices" aria-label="开源许可">
    <UiDisclosure title="第三方开源许可与署名">
      <ul>
        <li>脉络智证 · AGPL-3.0-only（本应用；下列为两个上游的锁定提交）</li>
        <li v-for="source in sources" :key="source.name">
          {{ source.name }} · {{ source.license }} · <code class="mono">{{ source.commit }}</code>
        </li>
        <li>Noto Sans CJK SC（Noto 项目）· SIL OFL 1.1</li>
        <li>Vue、Pinia、Zod · MIT；Lucide · ISC</li>
        <li>Electron · MIT（随附 Chromium 等组件采用各自的许可）</li>
        <li>@file-viewer/vue3、@file-viewer/vue3-full · Apache-2.0</li>
      </ul>
      <p class="muted">
        预览渲染随附 PDF.js、draw.io、OpenCascade 及设计格式的 Worker、WASM 和字体资源。
        各自许可和署名随离线资源保存于 <code class="mono">file-viewer/</code>， 详见其中的
        <code class="mono">flyfish-viewer-assets.json</code> 和各资源目录的许可文件。
      </p>
      <UiDisclosure title="应用许可证原文">
        <pre>{{ license }}</pre>
      </UiDisclosure>
      <UiDisclosure title="上游与第三方来源声明">
        <pre>{{ notices }}</pre>
      </UiDisclosure>
      <UiDisclosure title="字体许可证原文">
        <pre>{{ fontLicense }}</pre>
      </UiDisclosure>
    </UiDisclosure>
  </section>
</template>

<style scoped>
.notices {
  margin-bottom: 16px;
}
.notices > :deep(details) {
  border-top: 0;
}
.notices li,
.notices pre {
  overflow-wrap: anywhere;
}
.notices pre {
  white-space: pre-wrap;
}
</style>
