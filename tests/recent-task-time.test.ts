import { expect, it } from 'vitest';
import { formatDisplayTime, formatRecentTaskTime } from '../apps/desktop/src/lib/format';

it('shows local time today and retains the date for tasks on other days', () => {
  const now = new Date(2026, 10, 24, 0, 2);
  const today = new Date(2026, 10, 24, 0, 1, 45).toISOString();
  const yesterday = new Date(2026, 10, 23, 23, 59, 12).toISOString();
  expect(formatRecentTaskTime(today, now)).toBe('00:01:45');
  expect(formatRecentTaskTime(yesterday, now)).toBe(formatDisplayTime(yesterday));
  expect(formatRecentTaskTime('不明', now)).toBe('不明');
});
