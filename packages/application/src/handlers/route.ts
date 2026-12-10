import type { ParsedRequest } from '../composition';

export function operationGroup<const K extends ParsedRequest['operation']>(...operations: K[]) {
  const names = new Set<string>(operations);
  return (request: ParsedRequest): request is Extract<ParsedRequest, { operation: K }> =>
    names.has(request.operation);
}
export type GroupRequest<G> = G extends ((
  request: ParsedRequest,
) => request is infer R extends ParsedRequest)
  ? R
  : never;
