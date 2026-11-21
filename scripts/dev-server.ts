import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { createApplication } from '@application';

const token = process.env.MAILUO_DEV_TOKEN;
if (!token || token.length < 32)
  throw new Error('The local development bridge requires a generated token');
const application = await createApplication({
  dataRoot: resolve(process.env.MAILUO_DATA_ROOT ?? '.mailuo'),
  repoRoot: process.cwd(),
});
const server = createServer(async (request, response) => {
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  if (request.headers['x-mailuo-token'] !== token) {
    response.writeHead(403);
    response.end('{"error":"forbidden"}');
    return;
  }
  if (request.url === '/api/health' && request.method === 'GET') {
    response.end('{"ok":true}');
    return;
  }
  if (request.url !== '/api/invoke' || request.method !== 'POST') {
    response.writeHead(404);
    response.end('{"error":"not found"}');
    return;
  }
  const origin = request.headers.origin;
  if (origin && origin !== 'http://127.0.0.1:5173' && origin !== 'http://localhost:5173') {
    response.writeHead(403);
    response.end('{"error":"origin"}');
    return;
  }
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      const buffer = Buffer.from(chunk);
      size += buffer.length;
      if (size > 1024 * 1024) {
        response.writeHead(413);
        response.end('{"error":"request too large"}');
        return;
      }
      chunks.push(buffer);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      response.writeHead(400);
      response.end('{"error":"invalid JSON"}');
      return;
    }
    response.end(JSON.stringify(await application.invoke(raw)));
  } catch (error) {
    console.error(error);
    if (!response.headersSent) response.writeHead(500);
    response.end('{"error":"bridge error"}');
  }
});
server.listen(4318, '127.0.0.1', () => console.log('Local application bridge: 127.0.0.1:4318'));
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  server.close();
  await application.close();
}
process.on('SIGTERM', () => void close());
process.on('SIGINT', () => void close());
