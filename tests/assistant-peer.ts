// Synthetic OpenAI-compatible protocol peer. Never imported by production.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as secureServer, type ServerOptions } from 'node:https';
import type { AddressInfo } from 'node:net';
import { assistantFocus, type AssistantKind, type AssistantRow } from '@contracts';
export async function assistantPeer(tls?: ServerOptions) {
  const requests: { body: string; authorized: boolean; path: string }[] = [];
  const control = { mode: 'ok' };
  const accept = async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    requests.push({ body, authorized: Boolean(req.headers.authorization), path: req.url ?? '' });
    if (control.mode === 'slow') return;
    if (control.mode === 'redirect') {
      res.writeHead(307, { location: '/other' });
      res.end();
      return;
    }
    if (control.mode === 'large') {
      res.end('x'.repeat(300_000));
      return;
    }
    if (control.mode === 'invalid-envelope') {
      res.end('not JSON');
      return;
    }
    const { kind, rows } = JSON.parse(JSON.parse(body).messages[1].content) as {
      kind: AssistantKind;
      rows: AssistantRow[];
    };
    const r = rows[0];
    const unit = {
      focus: assistantFocus[kind][0],
      sourceRefs: [r.key],
      evidenceItemIds: [...r.itemIds],
    };
    if (control.mode === 'hallucination') unit.evidenceItemIds.push('unselected-item');
    if (control.mode === 'wrong-source') unit.sourceRefs.push('absent-reference');
    if (control.mode === 'action') Object.assign(unit, { action: 'response.execute' });
    const content =
      control.mode === 'malformed' ? 'bad JSON' : JSON.stringify({ kind, items: [unit] });
    res.end(JSON.stringify({ model: 'synthetic-peer/1', choices: [{ message: { content } }] }));
  };
  const server = tls ? secureServer(tls, accept) : createServer(accept);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    control,
    requests,
    endpoint:
      (tls ? 'https' : 'http') + '://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1',
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((e) => (e ? reject(e) : resolve()));
        server.closeAllConnections();
      }),
  };
}
