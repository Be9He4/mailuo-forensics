/** Isolated renderer entry: no application bridge or Node imports. */
import { matchesParent } from './parent-origin';
import { createApp, h, shallowRef, ref, watch } from 'vue';
import { FileViewer, viewerOptions } from '@rich-profile';
import type { FileViewerOptions } from '@file-viewer/core';
import '@file-viewer/vue3/dist/file-viewer3.css';
const source = shallowRef<string>(),
  nonce = decodeURIComponent(location.hash.slice(1));
const size = ref('0'),
  mediaKind = ref<'video' | 'audio'>(),
  compatibility = ref(false),
  mediaError = ref(''),
  archiveNotice = ref('');
let feedback: MessagePort | undefined;
const theme = ref<'dark' | 'light'>('dark');
function applyTheme(value: unknown) {
  if (value !== 'light' && value !== 'dark') return;
  theme.value = value;
  document.documentElement.style.colorScheme = value;
}
function message(text: string) {
  feedback?.postMessage(text);
}
watch(source, () => {
  compatibility.value = false;
  mediaError.value = '';
  archiveNotice.value = '';
});
const options: FileViewerOptions = {
  locale: 'zh-CN',
  i18n: { locale: 'zh-CN' },
  styleIsolation: 'auto',
  pdf: { streaming: true },
  archive: {
    maxArchiveSize: 64 * 1024 * 1024,
    maxEntryPreviewSize: 64 * 1024 * 1024,
    cache: false,
    entryActions: { download: false },
  },
  presentation: { pptCache: false },
  toolbar: {
    theme: false,
    download: false,
    exportHtml: false,
    permissions: { download: false, 'export-html': false },
  },
};
createApp({
  setup: () => () => {
    if (!source.value) return h('p', '等待案件预览内容…');
    if (!mediaKind.value || compatibility.value)
      return h('div', { class: 'sdk-frame' }, [
        archiveNotice.value
          ? h('p', { role: 'status', class: 'archive-notice' }, archiveNotice.value)
          : null,
        h(FileViewer, {
          url: source.value,
          options: viewerOptions({ ...options, theme: theme.value }),
        }),
      ]);
    return h('section', { class: 'mailuo-media' }, [
      h(mediaKind.value, {
        key: source.value,
        src: source.value,
        controls: true,
        controlsList: 'nodownload noremoteplayback',
        disableRemotePlayback: true,
        preload: 'metadata',
        crossorigin: 'anonymous',
        'aria-label': mediaKind.value === 'video' ? '文件视频预览' : '文件音频预览',
        onError: (event: Event) => {
          const code = (event.target as HTMLMediaElement).error?.code ?? 0;
          mediaError.value =
            code === 2
              ? '媒体读取失败，请重新准备预览。'
              : code === 1
                ? '媒体读取已取消。'
                : code === 0
                  ? '媒体预览失败，播放器未提供具体原因。'
                  : `当前播放器无法解码该文件（媒体错误 ${code}）。`;
          message(mediaError.value);
        },
      }),
      mediaError.value ? h('p', { role: 'alert' }, mediaError.value) : null,
      h('p', '使用已核验副本播放；定位按实际媒体索引读取。'),
      BigInt(size.value) <= 67108864n
        ? h(
            'button',
            {
              type: 'button',
              onClick: () => {
                compatibility.value = true;
                mediaError.value = '';
                message('');
              },
            },
            '使用兼容预览',
          )
        : h('p', '兼容预览最多支持 64 MiB。'),
    ]);
  },
}).mount('#rich-viewer');
function passwordAction(event: Event) {
  const path = event.composedPath();
  const cancelled =
    event.type === 'click'
      ? path.some((e) => e instanceof Element && e.matches('.archive-password-cancel'))
      : (event as KeyboardEvent).key === 'Escape' &&
        path.some((e) => e instanceof Element && e.matches('.archive-password-dialog'));
  if (cancelled) {
    archiveNotice.value = '已取消密码输入；归档预览未完成。';
    message(archiveNotice.value);
  } else if (
    event.type === 'click' &&
    path.some((e) => e instanceof Element && e.matches('.archive-password-submit'))
  ) {
    archiveNotice.value = '';
    message('');
  }
}
document.addEventListener('click', passwordAction, true);
document.addEventListener('keydown', passwordAction, true);
window.addEventListener('message', (event) => {
  if (
    parent === window ||
    event.source !== parent ||
    feedback ||
    !event.ports[0] ||
    !matchesParent(event.origin, location.ancestorOrigins[0]) ||
    event.data?.nonce !== nonce ||
    event.data?.kind !== 'mailuo-rich-open'
  )
    return;
  try {
    feedback = event.ports[0];
    feedback.onmessage = (event) => applyTheme(event.data);
    applyTheme(event.data.theme);
    const url = new URL(event.data.url);
    if (url.protocol !== 'mailuo-preview:' || url.hostname !== 'content')
      throw new Error('Invalid preview source');
    if (typeof event.data.size !== 'string' || !/^\d+$/.test(event.data.size))
      throw new Error('Invalid size');
    size.value = event.data.size;
    const extension = decodeURIComponent(url.pathname).split('.').pop()?.toLowerCase() ?? '';
    mediaKind.value = ['mp4', 'webm', 'mov', 'mkv', 'avi', 'mpeg', 'mpg'].includes(extension)
      ? 'video'
      : ['wav', 'mp3', 'ogg', 'm4a', 'flac', 'aac'].includes(extension)
        ? 'audio'
        : undefined;
    source.value = url.href;
  } catch {
    message('预览来源无效');
  }
});
window.addEventListener('pagehide', () => feedback?.close(), { once: true });
document.documentElement.style.cssText = 'height:100%;background:Canvas;color:CanvasText';
document.body.style.cssText = 'height:100%;margin:0';
const style = document.createElement('style');
style.textContent =
  '#rich-viewer{height:100%;min-height:500px}#rich-viewer>div{height:100%}.mailuo-media{box-sizing:border-box;padding:24px;min-height:100%;font:16px system-ui}.mailuo-media video{display:block;width:100%;max-height:600px;background:#05070a}.mailuo-media audio{width:100%;margin:40px 0}.mailuo-media button{padding:10px 16px;font:inherit}.mailuo-media [role=alert]{color:#ffb4ac}';
document.head.append(style);
