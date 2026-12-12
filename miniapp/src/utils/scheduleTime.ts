/**
 * Helpers for System Player schedule end time formatting and post-midnight extension (+1h to +5h past 24:00).
 */

export const SCHEDULE_EXTENSION_HOURS = [0, 1, 2, 3, 4, 5] as const;

export function normalizeScheduleEndClient(raw?: string | null): string {
  const s = String(raw || '24:00').trim();
  if (!s || s === '00:00' || s === '23:59') return '24:00';

  const plusMatch = s.match(/^\+(\d+)$/);
  if (plusMatch) {
    const extra = Math.max(0, Math.min(5, parseInt(plusMatch[1], 10) || 0));
    return `${24 + extra}:00`;
  }

  const [hPart] = s.split(':');
  let h = parseInt(hPart, 10);
  if (isNaN(h)) return '24:00';

  if (h === 0) h = 24;
  else if (h >= 1 && h <= 5) h += 24;

  if (h < 6) return '06:00';
  if (h > 29) return '29:00';

  return `${h.toString().padStart(2, '0')}:00`;
}

export function getScheduleExtraHours(scheduleEnd: string): number {
  const h = parseInt((scheduleEnd || '24:00').split(':')[0], 10);
  if (isNaN(h) || h <= 24) return 0;
  return Math.min(5, h - 24);
}

export function formatScheduleEndLabel(scheduleEnd: string): string {
  const extra = getScheduleExtraHours(scheduleEnd);
  if (extra > 0) {
    return `0${extra}:00 AM (24:00 +${extra}h)`;
  }
  return scheduleEnd || '24:00';
}
