import { useEffect, useState } from 'react';
import { BLUEPRINT_LIMITS, PunctualityStatus, clampString } from './blueprint';

export interface PcClockSnapshot {
  date: Date;
  epochMs: number;
  iso: string;
  dateKey: string;
  timeDisplay: string;
  time24: string;
  dateDisplay: string;
  shortDateDisplay: string;
  timezone: string;
  timezoneShort: string;
  utcOffsetLabel: string;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function getPcClockSnapshot(now: Date = new Date()): PcClockSnapshot {
  const year = now.getFullYear();
  const month = pad2(now.getMonth() + 1);
  const day = pad2(now.getDate());
  const hours24 = now.getHours();
  const minutes = pad2(now.getMinutes());
  const seconds = pad2(now.getSeconds());

  const offsetMinutes = -now.getTimezoneOffset();
  const offsetSign = offsetMinutes >= 0 ? '+' : '-';
  const absOffset = Math.abs(offsetMinutes);
  const offsetH = pad2(Math.floor(absOffset / 60));
  const offsetM = pad2(absOffset % 60);
  const utcOffsetLabel = `UTC${offsetSign}${offsetH}:${offsetM}`;

  const dateKey = `${year}-${month}-${day}`;
  const time24 = `${pad2(hours24)}:${minutes}:${seconds}`;
  const iso = clampString(
    `${dateKey}T${time24}${offsetSign}${offsetH}:${offsetM}`,
    BLUEPRINT_LIMITS.PC_ISO_MAX
  );

  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  const timeDisplay = clampString(
    `${pad2(hours12)}:${minutes}:${seconds} ${period}`,
    BLUEPRINT_LIMITS.PC_DISPLAY_MAX
  );

  const dateDisplay = now.toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const shortDateDisplay = now.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const ianaZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local PC';
  const tzParts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(now);
  const timezoneShort =
    tzParts.find((part) => part.type === 'timeZoneName')?.value || utcOffsetLabel;
  const timezone = clampString(`${ianaZone} (${utcOffsetLabel})`, BLUEPRINT_LIMITS.PC_TIMEZONE_MAX);

  return {
    date: now,
    epochMs: now.getTime(),
    iso,
    dateKey,
    timeDisplay,
    time24,
    dateDisplay,
    shortDateDisplay,
    timezone,
    timezoneShort,
    utcOffsetLabel,
  };
}

export function usePcClock(): PcClockSnapshot {
  const [snapshot, setSnapshot] = useState<PcClockSnapshot>(() => getPcClockSnapshot());

  useEffect(() => {
    let timerId: number | undefined;

    const scheduleNextTick = () => {
      const now = new Date();
      setSnapshot(getPcClockSnapshot(now));
      const msUntilNextSecond = 1000 - now.getMilliseconds() + 8;
      timerId = window.setTimeout(scheduleNextTick, msUntilNextSecond);
    };

    const msToFirstBoundary = 1000 - new Date().getMilliseconds() + 8;
    timerId = window.setTimeout(scheduleNextTick, msToFirstBoundary);

    return () => {
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  return snapshot;
}

export function computePunctuality(
  now: Date,
  shiftStart: string,
  graceMinutes: number
): PunctualityStatus {
  const match = BLUEPRINT_LIMITS.SHIFT_START_PATTERN.exec(shiftStart);
  if (!match) return 'on_time';
  const shiftHours = Number(match[1]);
  const shiftMins = Number(shiftStart.split(':')[1]);
  const currentTotalMinutes = now.getHours() * 60 + now.getMinutes();
  const allowedMinutes = shiftHours * 60 + shiftMins + Math.max(0, graceMinutes);
  return currentTotalMinutes > allowedMinutes ? 'late' : 'on_time';
}

export function formatDurationMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs === 0) return `${mins}m`;
  return `${hrs}h ${pad2(mins)}m`;
}

export function formatLiveElapsed(startMs: number, nowMs: number): string {
  const diffSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const hrs = Math.floor(diffSeconds / 3600);
  const mins = Math.floor((diffSeconds % 3600) / 60);
  const secs = diffSeconds % 60;
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
}

export function parseTimeDisplayToMinutes(value: string): number | null {
  const trimmed = value.trim().toUpperCase();
  if (!trimmed) return null;

  const amPmMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/.exec(trimmed);
  if (amPmMatch) {
    let hours = Number(amPmMatch[1]);
    const mins = Number(amPmMatch[2]);
    const period = amPmMatch[4];
    if (hours < 1 || hours > 12 || mins < 0 || mins > 59) return null;
    if (period === 'AM') {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
    return hours * 60 + mins;
  }

  const h24Match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (h24Match) {
    const hours = Number(h24Match[1]);
    const mins = Number(h24Match[2]);
    if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null;
    return hours * 60 + mins;
  }

  return null;
}

export function computeDurationFromDisplays(timeIn: string, timeOut: string): number | null {
  const inMins = parseTimeDisplayToMinutes(timeIn);
  const outMins = parseTimeDisplayToMinutes(timeOut);
  if (inMins === null || outMins === null) return null;
  let diff = outMins - inMins;
  if (diff < 0) {
    // Handle overnight shift crossing midnight
    diff += 24 * 60;
  }
  return Math.min(BLUEPRINT_LIMITS.DURATION_MAX, Math.max(0, diff));
}

export function format24hToPcDisplay(hhmm: string): string {
  const trimmed = hhmm.trim();
  if (!BLUEPRINT_LIMITS.SHIFT_START_PATTERN.test(trimmed)) return '';
  const [hStr, mStr] = trimmed.split(':');
  const hours24 = Number(hStr);
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  return clampString(
    `${pad2(hours12)}:${mStr}:00 ${period}`,
    BLUEPRINT_LIMITS.PC_DISPLAY_MAX,
    ''
  );
}

export function formatPcDisplayTo24h(display: string): string {
  const mins = parseTimeDisplayToMinutes(display);
  if (mins === null) return '';
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function computeMinutesBetween24h(
  startTime: string,
  endTime: string,
  maxMinutes: number = BLUEPRINT_LIMITS.TIME_CORRECTION_MINUTES_MAX
): number {
  if (
    !BLUEPRINT_LIMITS.SHIFT_START_PATTERN.test(startTime.trim()) ||
    !BLUEPRINT_LIMITS.SHIFT_START_PATTERN.test(endTime.trim())
  ) {
    return 0;
  }
  const [sh, sm] = startTime.trim().split(':').map(Number);
  const [eh, em] = endTime.trim().split(':').map(Number);
  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff <= 0) {
    diff += 24 * 60;
  }
  return Math.min(maxMinutes, Math.max(0, diff));
}

export function computePunctualityFrom24h(
  time24: string,
  shiftStart: string,
  graceMinutes: number
): PunctualityStatus {
  if (
    !BLUEPRINT_LIMITS.SHIFT_START_PATTERN.test(time24.trim()) ||
    !BLUEPRINT_LIMITS.SHIFT_START_PATTERN.test(shiftStart.trim())
  ) {
    return 'on_time';
  }
  const [th, tm] = time24.trim().split(':').map(Number);
  const [sh, sm] = shiftStart.trim().split(':').map(Number);
  const inMins = th * 60 + tm;
  const allowedMins = sh * 60 + sm + Math.max(0, graceMinutes);
  return inMins > allowedMins ? 'late' : 'on_time';
}

export function buildEpochMsForDateAnd24h(dateKey: string, hhmm: string): number {
  if (
    !BLUEPRINT_LIMITS.DATE_KEY_PATTERN.test(dateKey.trim()) ||
    !BLUEPRINT_LIMITS.SHIFT_START_PATTERN.test(hhmm.trim())
  ) {
    return Date.now();
  }
  const parsed = Date.parse(`${dateKey.trim()}T${hhmm.trim()}:00`);
  return Number.isFinite(parsed) ? parsed : Date.now();
}
