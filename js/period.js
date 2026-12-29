// Bộ máy chu kỳ chốt công (mặc định 26 tháng trước -> 25 tháng này)
// Lưới Thứ Hai đầu tuần, chỉ hiển thị các ngày nằm trong kỳ

export const WEEKDAY_NAMES_SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
export const WEEKDAY_NAMES_FULL = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function toDateKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function fromDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function formatDMY(date) {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function formatDM(date) {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}`;
}

export function clampCutoffDay(cutoffDay) {
  const v = Number(cutoffDay);
  if (!Number.isFinite(v)) return 25;
  return Math.max(15, Math.min(31, Math.round(v)));
}

function daysInMonth(year, month1Based) {
  return new Date(year, month1Based, 0).getDate();
}

/**
 * Tính khoảng ngày của kỳ chấm công (month: 1..12, year: YYYY)
 * Với cutoffDay = 25: Kỳ Tháng 1/2027 = 26/12/2026 -> 25/01/2027.
 * Với cutoffDay >= 28 và end == lastDayOfMonth (vd 31): xử lý trọn tháng 1 -> cuối tháng.
 */
export function getPeriodBounds(year, month, cutoffDay = 25) {
  const c = clampCutoffDay(cutoffDay);
  if (c >= 31) {
    const start = new Date(year, month - 1, 1);
    const end = new Date(year, month - 1, daysInMonth(year, month));
    return { year, month, start, end, cutoffDay: c };
  }
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMax = daysInMonth(prevYear, prevMonth);
  const startDay = Math.min(c + 1, prevMax);
  const start = new Date(prevYear, prevMonth - 1, startDay);
  const curMax = daysInMonth(year, month);
  const end = new Date(year, month - 1, Math.min(c, curMax));
  return { year, month, start, end, cutoffDay: c };
}

/**
 * Tìm kỳ chấm công chứa một ngày cụ thể (vd hôm nay 27/12/2026 với cutoff 25 -> Kỳ Tháng 1/2027)
 */
export function getPeriodForDate(date, cutoffDay = 25) {
  const c = clampCutoffDay(cutoffDay);
  let y = date.getFullYear();
  let m = date.getMonth() + 1;
  if (c < 31 && date.getDate() > c) {
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return { year: y, month: m };
}

export function shiftPeriod(year, month, delta) {
  let total = year * 12 + (month - 1) + delta;
  const newYear = Math.floor(total / 12);
  const newMonth = ((total % 12) + 12) % 12 + 1;
  return { year: newYear, month: newMonth };
}

export function getPeriodDates(year, month, cutoffDay = 25) {
  const { start, end } = getPeriodBounds(year, month, cutoffDay);
  const list = [];
  const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  while (cur <= end) {
    list.push(new Date(cur.getFullYear(), cur.getMonth(), cur.getDate()));
    cur.setDate(cur.getDate() + 1);
  }
  return list;
}

/**
 * Tạo lưới tuần bắt đầu từ Thứ Hai (offset 0 = Thứ Hai .. 6 = Chủ Nhật)
 * Chỉ trả về Date cho ngày thuộc kỳ; ô ngoài kỳ là null.
 */
export function buildPeriodGrid(year, month, cutoffDay = 25) {
  const bounds = getPeriodBounds(year, month, cutoffDay);
  const dates = getPeriodDates(year, month, cutoffDay);
  const startOffset = (bounds.start.getDay() + 6) % 7; // Mon=0..Sun=6
  const totalCells = startOffset + dates.length;
  const numWeeks = Math.ceil(totalCells / 7);
  const cells = [];
  for (let i = 0; i < numWeeks * 7; i++) {
    const idx = i - startOffset;
    if (idx < 0 || idx >= dates.length) {
      cells.push(null);
    } else {
      cells.push(dates[idx]);
    }
  }
  return { ...bounds, dates, startOffset, numWeeks, cells };
}

export function getPeriodId(year, month) {
  return `${year}-${pad2(month)}`;
}
