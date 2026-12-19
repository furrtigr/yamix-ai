// Yamix Tools API — 2. DateTime Tool
// Uses server clock (ctx.now()) and handles IANA timezones separately.
// Supports: current date, current time, weekday, difference between two dates.

const DEFAULT_TZ = 'Europe/Minsk';

function safeTimeZone(tz) {
  const candidate = typeof tz === 'string' && tz.trim() ? tz.trim() : DEFAULT_TZ;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

function parseDateInput(value) {
  const s = String(value || '').trim();
  if (!s) return null;
  // Handle DD.MM.YYYY format cleanly
  const ruMatch = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (ruMatch) {
    const [, dd, mm, yyyy] = ruMatch;
    const d = new Date(Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd)));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const dateTimeTool = {
  name: 'datetime',
  description:
    'Get accurate server date, time, weekday in a specific IANA timezone, or compute the exact difference between two dates.',
  version: '1.0.0',
  permissions: ['time'],
  timeoutMs: 1000,
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['now', 'diff'],
        description: '"now" for current date/time/weekday, "diff" for difference between fromDate and toDate.',
      },
      timezone: {
        type: 'string',
        maxLength: 64,
        description: 'IANA timezone name, e.g. "Europe/Minsk", "Europe/Moscow", "UTC", "America/New_York".',
      },
      fromDate: {
        type: 'string',
        maxLength: 64,
        description: 'Start date (ISO YYYY-MM-DD or DD.MM.YYYY) for "diff". Defaults to server now.',
      },
      toDate: {
        type: 'string',
        maxLength: 64,
        description: 'End date (ISO YYYY-MM-DD or DD.MM.YYYY) for "diff".',
      },
    },
    additionalProperties: false,
  },
  execute(args, ctx) {
    const nowMs = ctx?.now ? ctx.now() : Date.now();
    const tz = safeTimeZone(args.timezone);
    const action = args.action || (args.toDate ? 'diff' : 'now');

    if (action === 'diff') {
      const start = args.fromDate ? parseDateInput(args.fromDate) : new Date(nowMs);
      const end = parseDateInput(args.toDate);
      if (!start) throw new Error('Invalid fromDate');
      if (!end) throw new Error('Invalid or missing toDate');

      const diffMs = end.getTime() - start.getTime();
      const absMs = Math.abs(diffMs);
      const totalDays = Math.floor(absMs / 86_400_000);
      const totalHours = Math.floor(absMs / 3_600_000);
      const totalMinutes = Math.floor(absMs / 60_000);
      const totalSeconds = Math.floor(absMs / 1000);
      const direction = diffMs >= 0 ? 'future' : 'past';

      return {
        action: 'diff',
        from: start.toISOString(),
        to: end.toISOString(),
        direction,
        days: totalDays,
        hours: totalHours,
        minutes: totalMinutes,
        seconds: totalSeconds,
        summary: `${totalDays} days (${direction})`,
      };
    }

    const now = new Date(nowMs);
    const dateFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const timeFmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(now);
    const weekdayRu = new Intl.DateTimeFormat('ru-RU', {
      timeZone: tz,
      weekday: 'long',
    }).format(now);
    const weekdayEn = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'long',
    }).format(now);

    return {
      action: 'now',
      timezone: tz,
      date: dateFmt,
      time: timeFmt,
      weekdayRu,
      weekdayEn,
      isoUtc: now.toISOString(),
      unixMs: nowMs,
      summary: `${dateFmt} ${timeFmt} (${tz}, ${weekdayRu})`,
    };
  },
};
