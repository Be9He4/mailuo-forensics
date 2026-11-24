/** Display formatting helpers that keep exact raw values available for tooltips and inspection. */

export function formatDisplayTime(raw?: string | null): string {
  if (!raw) return '未知';
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return raw;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatRecentTaskTime(raw: string, now = new Date()): string {
  const timestamp = Date.parse(raw);
  if (Number.isNaN(timestamp)) return formatDisplayTime(raw);
  const date = new Date(timestamp);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay ? date.toLocaleTimeString('zh-CN', { hour12: false }) : formatDisplayTime(raw);
}

export function formatBytesDisplay(value?: string | number | null): string {
  if (value === undefined || value === null || value === '') return '—';
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return text;
  const bytes = Number(text);
  if (!Number.isFinite(bytes)) return `${text} B`;
  if (bytes < 1024) return `${text} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(1)} KiB`;
  const mib = kib / 1024;
  if (mib < 1024) return `${mib.toFixed(1)} MiB`;
  const gib = mib / 1024;
  if (gib < 1024) return `${gib.toFixed(2)} GiB`;
  return `${(gib / 1024).toFixed(2)} TiB`;
}

export function formatExactBytes(value?: string | number | null): string {
  if (value === undefined || value === null || value === '') return '—';
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return text;
  return text.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' bytes';
}

export function localTimeZoneLabel(): string {
  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  return mins ? `UTC${sign}${hours}:${String(mins).padStart(2, '0')}` : `UTC${sign}${hours}`;
}
