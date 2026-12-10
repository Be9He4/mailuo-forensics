// The protocol's frame-ancestors policy pins the allowed parent. Electron reports
// file:// in ancestorOrigins but serializes that document's message origin as "null".
export function matchesParent(origin: string, ancestor: string | undefined) {
  if (ancestor === 'file://') return origin === 'null' || origin === 'file://';
  return ancestor === origin && /^https?:\/\//.test(origin);
}
