import { resolve, relative, isAbsolute, extname } from 'node:path';
import { realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Application } from '@application';

export function allowedOfflineRequest(input: string) {
  try {
    const url = new URL(input);
    return (
      ['file:', 'blob:', 'data:', 'about:'].includes(url.protocol) ||
      (url.protocol === 'mailuo-preview:' && ['app', 'content'].includes(url.host))
    );
  } catch {
    return false;
  }
}

export function previewHandler(
  assetRoot: string,
  richAsset: Application['richAsset'],
  fetchFile: (url: string) => Promise<Response>,
  parentSource: string,
) {
  return async (request: Request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname === 'content') {
        const id = url.pathname.split('/')[1];
        if (!/^[a-f0-9-]{36}$/i.test(id)) return new Response(null, { status: 404 });
        const asset = await richAsset(id, request.headers.get('range'), request.method);
        return new Response(asset.body as BodyInit | null, {
          status: asset.status,
          headers: asset.headers,
        });
      }
      if (url.hostname !== 'app' || (request.method !== 'GET' && request.method !== 'HEAD'))
        return new Response(null, { status: 404 });
      const path = await realpath(resolve(assetRoot, '.' + decodeURIComponent(url.pathname))),
        rel = relative(assetRoot, path);
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('..\\') || rel.startsWith('../'))
        return new Response(null, { status: 404 });
      const file = await fetchFile(pathToFileURL(path).href),
        headers = new Headers(file.headers);
      headers.set('Access-Control-Allow-Origin', 'mailuo-preview://app');
      headers.set(
        'Content-Security-Policy',
        `frame-ancestors ${parentSource} mailuo-preview://app`,
      );
      const types: Record<string, string> = {
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
        '.html': 'text/html',
        '.css': 'text/css',
        '.wasm': 'application/wasm',
        '.json': 'application/json',
        '.svg': 'image/svg+xml',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
        '.ttf': 'font/ttf',
      };
      if (types[extname(path)]) headers.set('Content-Type', types[extname(path)]);
      return new Response(request.method === 'HEAD' ? null : file.body, {
        status: file.status,
        headers,
      });
    } catch (error) {
      return new Response('预览资源不可用', {
        status: (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 404 : 500,
        headers: {
          'content-type': 'text/plain',
          'access-control-allow-origin': 'mailuo-preview://app',
        },
      });
    }
  };
}
