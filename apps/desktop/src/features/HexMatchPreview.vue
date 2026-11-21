<script setup lang="ts">
import { computed } from 'vue';
import type { Preview } from '../../../../packages/contracts/src/index';
const props = defineProps<{ preview: Preview; offset: string; length: string }>();
const rows = computed(() =>
  (props.preview.hex.match(/.{1,32}/g) ?? []).map((hex, row) => ({
    address: (BigInt(props.preview.offset) + BigInt(row * 16)).toString(16).padStart(8, '0'),
    bytes: (hex.match(/.{2}/g) ?? []).map((text, column) => {
      const at = BigInt(props.preview.offset) + BigInt(row * 16 + column);
      return {
        text,
        matched: at >= BigInt(props.offset) && at < BigInt(props.offset) + BigInt(props.length),
      };
    }),
  })),
);
</script>
<template>
  <pre
    aria-label="命中字节窗口"
  ><template v-for="row in rows" :key="row.address">{{row.address}}  <template v-for="(byte,index) in row.bytes" :key="index"><mark v-if="byte.matched">{{byte.text}}</mark><template v-else>{{byte.text}}</template> </template>{{'\n'}}</template></pre>
</template>
