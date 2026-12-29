// Lưu trữ dữ liệu localStorage, tính công/OT/lương ước tính, xuất CSV UTF-8 BOM & sao lưu JSON

import { getPeriodDates, toDateKey, formatDMY, formatDM, WEEKDAY_NAMES_FULL } from './period.js';
import { getLunarLabel, getHolidayName } from './lunar.js';

export const STORAGE_KEY = 'cham_cong_vn_v1';

export const STATUS_META = {
  full: {
    code: 'full',
    short: '1.0',
    label: 'Đủ công',
    credits: 1.0,
    paid: true,
    colorClass: 'st-full',
  },
  half: {
    code: 'half',
    short: '0.5',
    label: 'Nửa công',
    credits: 0.5,
    paid: true,
    colorClass: 'st-half',
  },
  leave: {
    code: 'leave',
    short: 'P',
    label: 'Nghỉ phép',
    credits: 1.0,
    paid: true,
    colorClass: 'st-leave',
  },
  holiday: {
    code: 'holiday',
    short: 'L',
    label: 'Nghỉ lễ',
    credits: 1.0,
    paid: true,
    colorClass: 'st-holiday',
  },
  unpaid: {
    code: 'unpaid',
    short: 'K',
    label: 'Nghỉ KL',
    credits: 0.0,
    paid: false,
    colorClass: 'st-unpaid',
  },
  off: {
    code: 'off',
    short: 'N',
    label: 'Ngày nghỉ',
    credits: 0.0,
    paid: false,
    colorClass: 'st-off',
  },
};

export const DEFAULT_SETTINGS = {
  employeeName: '',
  department: '',
  cutoffDay: 25,           // Chốt công 26 -> 25
  workMode: 'mon-sat',     // 'mon-fri' | 'mon-sat'
  standardDays: 26,
  hoursPerDay: 8,
  baseSalary: 12000000,
  fixedAllowance: 0,
  deductions: 0,
  otRateNormal: 1.5,
  otRateWeekend: 2.0,
  otRateHoliday: 3.0,
  theme: 'auto',           // 'auto' | 'light' | 'dark'
  hideMoney: false,
};

function createEmptyStore() {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    records: {}, // { 'YYYY-MM-DD': { status, checkIn, checkOut, otHours, otRate, allowance, note, updatedAt } }
  };
}

function safeStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // ignore
  }
  return null;
}

export function loadStore() {
  const ls = safeStorage();
  if (!ls) return createEmptyStore();
  try {
    const raw = ls.getItem(STORAGE_KEY);
    if (!raw) return createEmptyStore();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return createEmptyStore();
    return {
      version: 1,
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
    };
  } catch {
    return createEmptyStore();
  }
}

export function saveStore(store) {
  const ls = safeStorage();
  if (!ls) return false;
  try {
    ls.setItem(STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function normalizeRecord(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const status = STATUS_META[rec.status] ? rec.status : null;
  const otHours = Math.max(0, Number(rec.otHours) || 0);
  const otRate = Number(rec.otRate) || 1.5;
  const allowance = Math.max(0, Number(rec.allowance) || 0);
  const checkIn = typeof rec.checkIn === 'string' ? rec.checkIn.trim() : '';
  const checkOut = typeof rec.checkOut === 'string' ? rec.checkOut.trim() : '';
  const note = typeof rec.note === 'string' ? rec.note.trim() : '';
  if (!status && otHours === 0 && allowance === 0 && !checkIn && !checkOut && !note) {
    return null;
  }
  return {
    status,
    checkIn,
    checkOut,
    otHours: Math.round(otHours * 100) / 100,
    otRate,
    allowance: Math.round(allowance),
    note,
    updatedAt: rec.updatedAt || new Date().toISOString(),
  };
}

export function computeHoursBetween(checkIn, checkOut) {
  if (!checkIn || !checkOut) return 0;
  const m1 = /^(\d{1,2}):(\d{2})$/.exec(checkIn);
  const m2 = /^(\d{1,2}):(\d{2})$/.exec(checkOut);
  if (!m1 || !m2) return 0;
  let mins1 = Number(m1[1]) * 60 + Number(m1[2]);
  let mins2 = Number(m2[1]) * 60 + Number(m2[2]);
  if (mins2 < mins1) mins2 += 24 * 60; // ca đêm qua ngày
  const diff = (mins2 - mins1) / 60;
  return Math.round(diff * 100) / 100;
}

export function isWorkingDay(date, workMode = 'mon-sat') {
  const wd = date.getDay(); // 0=Sun..6=Sat
  if (wd === 0) return false;
  if (workMode === 'mon-fri' && wd === 6) return false;
  return true;
}

export function suggestOtRate(date, settings, isHoliday = false) {
  if (isHoliday) return Number(settings.otRateHoliday) || 3.0;
  const wd = date.getDay();
  if (wd === 0 || (settings.workMode === 'mon-fri' && wd === 6)) {
    return Number(settings.otRateWeekend) || 2.0;
  }
  return Number(settings.otRateNormal) || 1.5;
}

export function computePeriodStats(store, year, month) {
  const s = store.settings;
  const dates = getPeriodDates(year, month, s.cutoffDay);
  const stats = {
    year,
    month,
    totalCalendarDays: dates.length,
    workableDays: 0,
    fullDays: 0,
    halfDays: 0,
    leaveDays: 0,
    holidayDays: 0,
    unpaidDays: 0,
    offDays: 0,
    unmarkedDays: 0,
    workedCredits: 0,       // full + 0.5*half
    paidCredits: 0,         // full + 0.5*half + leave + holiday
    otHoursTotal: 0,
    otHoursWeighted: 0,
    otByRate: {},           // { '1.5': 4, '2': 2, ... }
    dailyAllowanceTotal: 0,
    noteCount: 0,
    baseEarned: 0,
    otEarned: 0,
    totalIncome: 0,
    hourlyRate: 0,
    dailyRate: 0,
  };

  for (const d of dates) {
    if (isWorkingDay(d, s.workMode)) stats.workableDays += 1;
    const key = toDateKey(d);
    const rec = normalizeRecord(store.records[key]);
    if (!rec) {
      stats.unmarkedDays += 1;
      continue;
    }
    if (rec.status === 'full') {
      stats.fullDays += 1;
      stats.workedCredits += 1;
      stats.paidCredits += 1;
    } else if (rec.status === 'half') {
      stats.halfDays += 1;
      stats.workedCredits += 0.5;
      stats.paidCredits += 0.5;
    } else if (rec.status === 'leave') {
      stats.leaveDays += 1;
      stats.paidCredits += 1;
    } else if (rec.status === 'holiday') {
      stats.holidayDays += 1;
      stats.paidCredits += 1;
    } else if (rec.status === 'unpaid') {
      stats.unpaidDays += 1;
    } else if (rec.status === 'off') {
      stats.offDays += 1;
    } else {
      stats.unmarkedDays += 1;
    }

    if (rec.otHours > 0) {
      stats.otHoursTotal += rec.otHours;
      const rateKey = String(rec.otRate || 1.5);
      stats.otByRate[rateKey] = Math.round(((stats.otByRate[rateKey] || 0) + rec.otHours) * 100) / 100;
      stats.otHoursWeighted += rec.otHours * (rec.otRate || 1.5);
    }
    if (rec.allowance > 0) stats.dailyAllowanceTotal += rec.allowance;
    if (rec.note) stats.noteCount += 1;
  }

  stats.otHoursTotal = Math.round(stats.otHoursTotal * 100) / 100;
  stats.otHoursWeighted = Math.round(stats.otHoursWeighted * 100) / 100;
  stats.workedCredits = Math.round(stats.workedCredits * 100) / 100;
  stats.paidCredits = Math.round(stats.paidCredits * 100) / 100;

  const stdDays = Math.max(1, Number(s.standardDays) || 26);
  const hrsDay = Math.max(1, Number(s.hoursPerDay) || 8);
  const baseSal = Math.max(0, Number(s.baseSalary) || 0);
  const fixedAll = Math.max(0, Number(s.fixedAllowance) || 0);
  const deduct = Math.max(0, Number(s.deductions) || 0);

  stats.dailyRate = baseSal / stdDays;
  stats.hourlyRate = stats.dailyRate / hrsDay;
  stats.baseEarned = Math.round(stats.dailyRate * stats.paidCredits);
  stats.otEarned = Math.round(stats.hourlyRate * stats.otHoursWeighted);
  stats.totalIncome = Math.round(
    stats.baseEarned + stats.otEarned + fixedAll + stats.dailyAllowanceTotal - deduct
  );

  return stats;
}

function csvEscape(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generatePeriodCSV(store, year, month) {
  const s = store.settings;
  const dates = getPeriodDates(year, month, s.cutoffDay);
  const stats = computePeriodStats(store, year, month);
  const rows = [];

  rows.push([`BẢNG CHẤM CÔNG THÁNG ${month}/${year}`]);
  rows.push([
    'Họ tên', s.employeeName || '',
    'Bộ phận', s.department || '',
    'Kỳ công', `${formatDMY(dates[0])} - ${formatDMY(dates[dates.length - 1])}`,
  ]);
  rows.push([]);
  rows.push([
    'Ngày dương',
    'Thứ',
    'Âm lịch',
    'Dịp lễ',
    'Trạng thái',
    'Công',
    'Giờ vào',
    'Giờ ra',
    'Tăng ca (giờ)',
    'Hệ số OT',
    'Phụ cấp ngày (VNĐ)',
    'Ghi chú',
  ]);

  dates.forEach((d, idx) => {
    const key = toDateKey(d);
    const rec = normalizeRecord(store.records[key]);
    const lun = getLunarLabel(d, idx === 0);
    const holiday = getHolidayName(d, lun);
    const meta = rec && rec.status ? STATUS_META[rec.status] : null;
    rows.push([
      formatDMY(d),
      WEEKDAY_NAMES_FULL[d.getDay()],
      `${lun.day}/${lun.month}${lun.leap ? 'N' : ''}`,
      holiday,
      meta ? meta.label : '',
      meta ? meta.credits : '',
      rec ? rec.checkIn : '',
      rec ? rec.checkOut : '',
      rec && rec.otHours ? rec.otHours : '',
      rec && rec.otHours ? rec.otRate : '',
      rec && rec.allowance ? rec.allowance : '',
      rec ? rec.note : '',
    ]);
  });

  rows.push([]);
  rows.push(['TỔNG KẾT KỲ']);
  rows.push(['Tổng công đi làm', stats.workedCredits, 'Công hưởng lương', stats.paidCredits]);
  rows.push(['Đủ công (1.0)', stats.fullDays, 'Nửa công (0.5)', stats.halfDays]);
  rows.push(['Nghỉ phép (P)', stats.leaveDays, 'Nghỉ lễ (L)', stats.holidayDays]);
  rows.push(['Nghỉ không lương (K)', stats.unpaidDays, 'Tổng giờ OT', stats.otHoursTotal]);
  rows.push(['Lương công ước tính', stats.baseEarned, 'Tiền OT ước tính', stats.otEarned]);
  rows.push(['Phụ cấp cố định', s.fixedAllowance || 0, 'Phụ cấp ngày', stats.dailyAllowanceTotal]);
  rows.push(['Khấu trừ', s.deductions || 0, 'Thực nhận ước tính', stats.totalIncome]);

  return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
}

export function formatCurrency(amount) {
  const n = Math.round(Number(amount) || 0);
  return `${n.toLocaleString('vi-VN')} đ`;
}

export function formatCompactCurrency(amount) {
  const n = Math.round(Number(amount) || 0);
  if (Math.abs(n) >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')} tr`;
  }
  if (Math.abs(n) >= 1_000) {
    return `${Math.round(n / 1_000)}k`;
  }
  return `${n} đ`;
}

export function formatNumber(n, maxDecimals = 2) {
  const val = Number(n) || 0;
  return Number(val.toFixed(maxDecimals)).toLocaleString('vi-VN');
}

export function exportBackupJSON(store) {
  return JSON.stringify(
    {
      app: 'cham-cong-iphone',
      exportedAt: new Date().toISOString(),
      version: 1,
      settings: store.settings,
      records: store.records,
    },
    null,
    2
  );
}

export function validateBackupJSON(rawText) {
  const data = JSON.parse(rawText);
  if (!data || typeof data !== 'object' || typeof data.records !== 'object') {
    throw new Error('File sao lưu không đúng định dạng.');
  }
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) },
    records: data.records || {},
  };
}

export { formatDM };
