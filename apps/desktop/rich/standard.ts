import standard, { mergeFullAssetOptions } from '@file-viewer/preset-standard';
import type { FileViewerOptions } from '@file-viewer/core';
import '@file-viewer/capability-rtf';
import '@file-viewer/capability-streaming-media';
import '@file-viewer/capability-midi';
import '@file-viewer/capability-text-tools';
export { FileViewer } from '@file-viewer/vue3';

export function viewerOptions(options: FileViewerOptions): FileViewerOptions {
  return {
    ...mergeFullAssetOptions(options, 'mailuo-preview://app/file-viewer/'),
    preset: standard,
    rendererMode: 'replace',
    autoRenderers: false,
  };
}
