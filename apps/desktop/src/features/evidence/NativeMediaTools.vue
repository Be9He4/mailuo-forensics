<script setup lang="ts">
import { onMounted, onScopeDispose, shallowRef, ref } from 'vue';
import type { NativeMediaLease, OcrScanResult, QrScanResult, RecognitionBuild } from '@contracts';
import { BridgeError, invoke } from '../../lib/bridge';
import { presentError } from '../../lib/error-present';
import { recognitionFeatureLabel } from '../../lib/capability-status';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import UiPresentedError from '../../ui/UiPresentedError.vue';
import { useScopedAction } from './useScopedAction';

const { evidenceId, nodeId, name } = defineProps<{
  evidenceId: string;
  nodeId: string;
  name: string;
  busy: boolean;
}>();
const { act, pending, isActive } = useScopedAction();
const lease = shallowRef<NativeMediaLease>();
const released = ref(false);
const build = shallowRef<RecognitionBuild>();
const buildError = shallowRef<ReturnType<typeof presentError>>();
const mediaError = shallowRef<ReturnType<typeof presentError>>();
const scanError = shallowRef<ReturnType<typeof presentError>>();
const result = shallowRef<
  { kind: 'qr'; data: QrScanResult } | { kind: 'ocr'; data: OcrScanResult }
>();

function presented(cause: unknown) {
  const error = presentError(cause);
  return cause instanceof BridgeError
    ? { ...error, code: cause.response.code, raw: cause.response.message }
    : error;
}
onMounted(async () => {
  try {
    const response = await invoke<RecognitionBuild>({
      operation: 'files.recognitionBuild',
      evidenceId,
    });
    if (isActive()) build.value = response;
  } catch (cause) {
    if (isActive()) buildError.value = presented(cause);
  }
});
const drop = (leaseId: string) =>
  invoke<null>({ operation: 'files.nativeMediaRelease', evidenceId, leaseId });
function dropUnobserved(leaseId: string) {
  void drop(leaseId).catch((cause) => {
    if (
      cause instanceof BridgeError &&
      ['MEDIA_LEASE_NOT_FOUND', 'ENGINE_SESSION_CLOSED', 'WORKSPACE_CLOSED'].includes(
        cause.response.code,
      )
    )
      return; // The evidence/case lifecycle is already retiring the session.
    console.error('原生媒体租约清理失败', cause);
  });
}
onScopeDispose(() => {
  if (lease.value) dropUnobserved(lease.value.leaseId);
});
function prepare() {
  return act(async () => {
    released.value = false;
    mediaError.value = undefined;
    try {
      const ext = /\.([a-zA-Z0-9]{1,5})$/.exec(name)?.[1];
      const receipt = await invoke<NativeMediaLease>({
        operation: 'files.nativeMediaCreate',
        evidenceId,
        nodeId,
        ext,
      });
      if (isActive()) lease.value = receipt;
      else dropUnobserved(receipt.leaseId);
    } catch (cause) {
      if (isActive()) mediaError.value = presented(cause);
    }
  });
}
function release() {
  return act(async () => {
    mediaError.value = undefined;
    if (!lease.value) return;
    try {
      await drop(lease.value.leaseId);
      if (isActive()) {
        lease.value = undefined;
        released.value = true;
      }
    } catch (cause) {
      if (isActive()) mediaError.value = presented(cause);
    }
  });
}
function recognize(kind: 'qr' | 'ocr') {
  return act(async () => {
    result.value = undefined;
    scanError.value = undefined;
    try {
      const next =
        kind === 'qr'
          ? {
              kind,
              data: await invoke<QrScanResult>({
                operation: 'files.qrScan',
                evidenceId,
                nodeId,
                expectedCount: 1,
              }),
            }
          : {
              kind,
              data: await invoke<OcrScanResult>({ operation: 'files.ocrScan', evidenceId, nodeId }),
            };
      if (isActive()) result.value = next;
    } catch (cause) {
      if (isActive()) scanError.value = presented(cause);
    }
  });
}
</script>

<template>
  <div class="media-tools">
    <section aria-label="原生媒体临时文件">
      <h3>原生媒体临时文件</h3>
      <p class="muted">供外部播放器读取的临时副本。切换文件时自动释放，不影响「原类型」预览。</p>
      <button v-if="!lease" class="button small" :disabled="busy || pending" @click="prepare">
        准备原生媒体临时文件
      </button>
      <template v-else>
        <UiKeyValue
          :rows="[
            { label: '临时路径', value: lease.path, mono: true },
            { label: '租约 ID', value: lease.leaseId, mono: true },
            { label: '字节数', value: lease.size, mono: true },
          ]"
        />
        <button class="button small" :disabled="busy || pending" @click="release">
          释放原生媒体租约
        </button>
      </template>
      <p v-if="released" role="status">已释放租约并删除临时文件。</p>
      <UiPresentedError v-if="mediaError" :error="mediaError" />
    </section>
    <section aria-label="图片识别">
      <h3>图片识别</h3>
      <p class="muted">
        当前构建：二维码{{ recognitionFeatureLabel(build?.qrcode) }} · OCR{{
          recognitionFeatureLabel(build?.ocr)
        }}
      </p>
      <UiPresentedError v-if="buildError" :error="buildError" />
      <div class="media-actions">
        <button class="button small" :disabled="busy || pending" @click="recognize('qr')">
          二维码识别
        </button>
        <button class="button small" :disabled="busy || pending" @click="recognize('ocr')">
          文字识别（OCR）
        </button>
      </div>
      <UiPresentedError v-if="scanError" :error="scanError" />
      <template v-if="result?.kind === 'qr'">
        <p role="status">
          {{ result.data.codes.length }} 个二维码 · {{ result.data.detector }} ·
          {{ result.data.attempts }} 次尝试<span v-if="result.data.cancelled">
            · 已取消，结果不完整</span
          >
        </p>
        <ol v-if="result.data.codes.length">
          <li v-for="(hit, i) in result.data.codes" :key="i">{{ hit.text }}</li>
        </ol>
        <UiKeyValue :rows="[]" :raw="result.data" raw-label="二维码原生回执" />
      </template>
      <template v-if="result?.kind === 'ocr'">
        <p role="status">{{ result.data.count }} 个文字区域</p>
        <ol v-if="result.data.regions.length">
          <li v-for="(hit, i) in result.data.regions" :key="i">
            {{ hit.text }} <small class="muted">({{ hit.confidence.toFixed(3) }})</small>
          </li>
        </ol>
        <UiKeyValue :rows="[]" :raw="result.data" raw-label="OCR 原生回执" />
      </template>
    </section>
    <p v-if="pending" role="status">正在处理…</p>
  </div>
</template>

<style scoped>
.media-tools {
  padding: 12px;
  display: grid;
  gap: 16px;
  overflow-wrap: anywhere;
}
.media-tools section {
  display: grid;
  justify-items: start;
  gap: 8px;
  min-width: 0;
}
.media-tools h3,
.media-tools p {
  margin: 0;
}
.media-tools :deep(.ui-kv-grid) {
  grid-template-columns: 76px minmax(0, 1fr);
}
.media-tools section + section {
  border-top: 1px solid var(--border);
  padding-top: 14px;
}
.media-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
