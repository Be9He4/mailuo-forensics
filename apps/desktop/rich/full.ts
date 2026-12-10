import { setDefaultFullAssetBaseUrl, type FileViewerOptions } from '@file-viewer/vue3-full';
export { FileViewer } from '@file-viewer/vue3-full';
setDefaultFullAssetBaseUrl('mailuo-preview://app/file-viewer/');
export const viewerOptions = (options: FileViewerOptions) => options;
