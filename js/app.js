import { getLunarLabel, getHolidayName, isOfficialHoliday } from './lunar.js';
import {
  WEEKDAY_NAMES_FULL,
  pad2,
  toDateKey,
  fromDateKey,
  formatDMY,
  formatDM,
  getPeriodBounds,
  getPeriodForDate,
  shiftPeriod,
  buildPeriodGrid,
  getPeriodDates,
} from './period.js';
import {
  STATUS_META,
  loadStore,
  saveStore,
  normalizeRecord,
  isWorkingDay,
  suggestOtRate,
  computePeriodStats,
  generatePeriodCSV,
  formatCurrency,
  formatCompactCurrency,
  formatNumber,
  exportBackupJSON,
  validateBackupJSON,
} from './storage.js';

// ---------- State ----------
let store = loadStore();
const todayNow = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
};
let activePeriod = getPeriodForDate(todayNow(), store.settings.cutoffDay);
let activeTab = 'attendance';
let logFilter = 'all';
let editingDateKey = null;
let sheetSelectedStatus = null;
let toastTimer = null;

// ---------- Helpers ----------
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function applyTheme() {
  const mode = store.settings.theme || 'auto';
  const root = document.documentElement;
  if (mode === 'auto') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', mode);
  }
  const isDark =
    mode === 'dark' ||
    (mode === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  $('themeIcon').innerHTML = isDark
    ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
    : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
}

function persist() {
  saveStore(store);
}

function setRecord(dateKey, raw) {
  const norm = normalizeRecord(raw);
  if (!norm) {
    delete store.records[dateKey];
  } else {
    store.records[dateKey] = norm;
  }
  persist();
}

function updateHeader() {
  const bounds = getPeriodBounds(activePeriod.year, activePeriod.month, store.settings.cutoffDay);
  $('periodLabel').textContent = `Tháng ${activePeriod.month}/${activePeriod.year}`;
  $('periodRange').textContent = `${formatDMY(bounds.start)} – ${formatDMY(bounds.end)}`;
  const emp = store.settings.employeeName ? `${store.settings.employeeName} · ` : '';
  const cycleText =
    store.settings.cutoffDay >= 31
      ? 'Trọn tháng'
      : `Chốt ngày ${store.settings.cutoffDay} (${bounds.start.getDate()} → ${bounds.end.getDate()})`;
  $('headerSubtitle').textContent = `${emp}${cycleText}`;
}

// ---------- Render Tab 1: Attendance ----------
function renderAttendance() {
  const stats = computePeriodStats(store, activePeriod.year, activePeriod.month);
  $('kpiPaidCredits').textContent = formatNumber(stats.paidCredits, 1);
  $('kpiStdSub').textContent = `/ ${formatNumber(store.settings.standardDays, 1)} chuẩn`;
  $('kpiOtHours').textContent = `${formatNumber(stats.otHoursTotal, 2)}h`;
  $('kpiOtSub').textContent = `quy đổi ${formatNumber(stats.otHoursWeighted, 1)}h`;
  const totalLeave = stats.leaveDays + stats.unpaidDays;
  $('kpiLeaveCount').textContent = formatNumber(totalLeave, 1);
  $('kpiUnpaidSub').textContent = `${stats.unpaidDays} không lương`;

  // Quick Today card
  const td = todayNow();
  const tdKey = toDateKey(td);
  const tdLunar = getLunarLabel(td, true);
  const tdHoliday = getHolidayName(td, tdLunar);
  $('todayCardDate').textContent = `${WEEKDAY_NAMES_FULL[td.getDay()]}, ${formatDMY(td)}`;
  $('todayCardLunar').textContent =
    `Âm lịch ${tdLunar.day}/${tdLunar.month}${tdLunar.leap ? 'N' : ''} (${tdLunar.canChi})` +
    (tdHoliday ? ` · ${tdHoliday}` : '');
  const tdRec = normalizeRecord(store.records[tdKey]);
  document.querySelectorAll('.quick-btn').forEach((btn) => {
    const q = btn.dataset.quick;
    const isAct =
      (q === 'full' && tdRec?.status === 'full') ||
      (q === 'half' && tdRec?.status === 'half') ||
      (q === 'leave' && tdRec?.status === 'leave') ||
      (q === 'ot' && tdRec?.otHours > 0);
    btn.classList.toggle('is-active', isAct);
  });

  // Calendar grid (26 -> 25, Monday first, in-period only)
  const grid = buildPeriodGrid(activePeriod.year, activePeriod.month, store.settings.cutoffDay);
  const todayKey = tdKey;
  const html = grid.cells
    .map((date, idx) => {
      if (!date) {
        return '<div class="cal-cell is-empty" aria-hidden="true"></div>';
      }
      const key = toDateKey(date);
      const isFirstInPeriod = key === toDateKey(grid.start);
      const lunar = getLunarLabel(date, isFirstInPeriod);
      const rec = normalizeRecord(store.records[key]);
      const meta = rec?.status ? STATUS_META[rec.status] : null;
      const isSun = date.getDay() === 0;
      const isHol = isOfficialHoliday(date, lunar);
      const isToday = key === todayKey;

      const classes = ['cal-cell'];
      if (isSun) classes.push('is-sun');
      if (isHol) classes.push('is-holiday');
      if (isToday) classes.push('is-today');
      if (meta) classes.push(meta.colorClass);

      const statusHtml = meta
        ? `<span class="cal-status ${meta.colorClass}">${escapeHtml(meta.short)}</span>`
        : '';
      const otHtml =
        rec && rec.otHours > 0 ? `<span class="cal-ot">+${formatNumber(rec.otHours, 2)}h</span>` : '';
      const noteDot = rec?.note ? '<span class="cal-note-dot" aria-label="Có ghi chú"></span>' : '';

      return `<button type="button" class="${classes.join(' ')}" data-date="${key}" aria-label="Ngày ${formatDMY(date)}">
        <div class="cal-top">
          <span class="cal-lunar ${lunar.isSpecial ? 'is-special' : ''}">${escapeHtml(lunar.text)}</span>
          <span class="cal-solar">${date.getDate()}</span>
        </div>
        <div class="cal-badges">
          ${otHtml}
          ${statusHtml}
        </div>
        ${noteDot}
      </button>`;
    })
    .join('');

  $('calendarGrid').innerHTML = html;
}

// ---------- Render Tab 2: Stats ----------
function renderMoney(amount, prefix = '') {
  if (store.settings.hideMoney) return '••••••';
  return `${prefix}${formatCurrency(amount)}`;
}

function renderStats() {
  const stats = computePeriodStats(store, activePeriod.year, activePeriod.month);
  const s = store.settings;

  $('incomeTotal').textContent = renderMoney(stats.totalIncome);
  $('incBase').textContent = renderMoney(stats.baseEarned);
  $('incOt').textContent = renderMoney(stats.otEarned);
  $('incFixed').textContent = renderMoney(s.fixedAllowance || 0);
  $('incDaily').textContent = renderMoney(stats.dailyAllowanceTotal);
  $('incDeduct').textContent = renderMoney(s.deductions || 0, '-');

  $('btnToggleMoney').innerHTML = s.hideMoney
    ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
    : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';

  const detailItems = [
    ['Đủ công (1.0)', `${stats.fullDays} ngày`],
    ['Nửa công (0.5)', `${stats.halfDays} ngày`],
    ['Nghỉ phép (P)', `${stats.leaveDays} ngày`],
    ['Nghỉ lễ (L)', `${stats.holidayDays} ngày`],
    ['Nghỉ KL (K)', `${stats.unpaidDays} ngày`],
    ['Chưa chấm', `${stats.unmarkedDays} ngày`],
    ['Công đi làm', `${formatNumber(stats.workedCredits, 1)}`],
    ['Công hưởng lương', `${formatNumber(stats.paidCredits, 1)}`],
  ];
  $('statsDetailGrid').innerHTML = detailItems
    .map(([label, val]) => `<div class="stat-box"><span>${escapeHtml(label)}</span><strong>${escapeHtml(val)}</strong></div>`)
    .join('');

  const otKeys = Object.keys(stats.otByRate).sort((a, b) => Number(a) - Number(b));
  $('otRateBreakdown').innerHTML = otKeys.length
    ? otKeys
        .map(
          (k) =>
            `<span class="rate-chip">OT ×${k}: ${formatNumber(stats.otByRate[k], 2)}h</span>`
        )
        .join('') +
      `<span class="rate-chip">Tổng quy đổi: ${formatNumber(stats.otHoursWeighted, 2)}h</span>`
    : '<span class="field-hint">Chưa có giờ tăng ca trong kỳ này.</span>';

  renderPeriodChart();
  renderPeriodLog();
}

function renderPeriodChart() {
  const series = [];
  for (let i = -5; i <= 0; i++) {
    const p = shiftPeriod(activePeriod.year, activePeriod.month, i);
    const st = computePeriodStats(store, p.year, p.month);
    series.push({
      label: `T${p.month}`,
      credits: st.paidCredits,
      ot: st.otHoursTotal,
    });
  }
  const maxVal = Math.max(26, ...series.map((x) => Math.max(x.credits, x.ot)));
  const W = 340;
  const H = 152;
  const padB = 26;
  const padT = 18;
  const chartH = H - padB - padT;
  const groupW = W / series.length;

  const bars = series
    .map((item, idx) => {
      const gx = idx * groupW;
      const bw = 14;
      const h1 = Math.round((item.credits / maxVal) * chartH);
      const h2 = Math.round((item.ot / maxVal) * chartH);
      const x1 = gx + groupW / 2 - bw - 2;
      const x2 = gx + groupW / 2 + 2;
      const y1 = padT + chartH - h1;
      const y2 = padT + chartH - h2;
      return `
        <rect x="${x1}" y="${y1}" width="${bw}" height="${Math.max(h1, item.credits > 0 ? 3 : 0)}" rx="4" fill="var(--accent)"/>
        <rect x="${x2}" y="${y2}" width="${bw}" height="${Math.max(h2, item.ot > 0 ? 3 : 0)}" rx="4" fill="var(--orange)"/>
        ${item.credits > 0 ? `<text x="${x1 + bw / 2}" y="${y1 - 4}" text-anchor="middle" font-size="9" font-weight="700" fill="var(--text-muted)">${formatNumber(item.credits, 0)}</text>` : ''}
        <text x="${gx + groupW / 2}" y="${H - 8}" text-anchor="middle" font-size="11" font-weight="700" fill="${idx === 5 ? 'var(--accent)' : 'var(--text-muted)'}">${item.label}</text>
      `;
    })
    .join('');

  $('periodChart').innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Biểu đồ 6 kỳ gần nhất">
      <line x1="6" y1="${padT + chartH}" x2="${W - 6}" y2="${padT + chartH}" stroke="var(--border)" stroke-width="1"/>
      ${bars}
    </svg>`;
}

function renderPeriodLog() {
  const dates = getPeriodDates(activePeriod.year, activePeriod.month, store.settings.cutoffDay);
  const items = [];
  for (const d of dates) {
    const key = toDateKey(d);
    const rec = normalizeRecord(store.records[key]);
    if (!rec) continue;
    if (logFilter === 'ot' && rec.otHours <= 0) continue;
    if (logFilter === 'leave' && !['leave', 'holiday', 'unpaid', 'off'].includes(rec.status)) continue;
    if (logFilter === 'note' && !rec.note) continue;
    items.push({ d, key, rec });
  }
  items.reverse();

  if (!items.length) {
    $('periodLogList').innerHTML = '<div class="empty-state">Không có bản ghi phù hợp bộ lọc này.</div>';
    return;
  }

  $('periodLogList').innerHTML = items
    .map(({ d, key, rec }) => {
      const meta = rec.status ? STATUS_META[rec.status] : null;
      const isSun = d.getDay() === 0;
      const subParts = [];
      if (rec.checkIn || rec.checkOut) subParts.push(`${rec.checkIn || '--:--'} – ${rec.checkOut || '--:--'}`);
      if (rec.allowance > 0) subParts.push(`+${formatCompactCurrency(rec.allowance)}`);
      if (rec.note) subParts.push(rec.note);
      const subText = subParts.length ? subParts.join(' · ') : 'Chạm để chỉnh sửa';
      return `<button type="button" class="log-item" data-date="${key}">
        <div class="log-left">
          <div class="log-date-badge ${isSun ? 'is-sun' : ''}">
            <strong>${pad2(d.getDate())}</strong>
            <span>${pad2(d.getMonth() + 1)}</span>
          </div>
          <div class="log-meta">
            <strong>${WEEKDAY_NAMES_FULL[d.getDay()]}</strong>
            <span>${escapeHtml(subText)}</span>
          </div>
        </div>
        <div class="log-right">
          ${meta ? `<span class="cal-status ${meta.colorClass}">${escapeHtml(meta.label)}</span>` : ''}
          ${rec.otHours > 0 ? `<span class="cal-ot">OT +${formatNumber(rec.otHours, 2)}h (×${rec.otRate})</span>` : ''}
        </div>
      </button>`;
    })
    .join('');
}

// ---------- Render Tab 3: Export ----------
function renderExportMeta() {
  const count = Object.keys(store.records).length;
  $('backupMetaText').textContent = `Hiện có ${count} ngày đã chấm công`;
}

// ---------- Render Tab 4: Settings ----------
function renderSettings() {
  const s = store.settings;
  $('setEmployeeName').value = s.employeeName || '';
  $('setDepartment').value = s.department || '';
  $('setCutoffDay').value = s.cutoffDay;
  $('setWorkMode').value = s.workMode;
  $('setStandardDays').value = s.standardDays;
  $('setHoursPerDay').value = s.hoursPerDay;
  $('setBaseSalary').value = s.baseSalary;
  $('setFixedAllowance').value = s.fixedAllowance;
  $('setDeductions').value = s.deductions;
  $('setOtNormal').value = s.otRateNormal;
  $('setOtWeekend').value = s.otRateWeekend;
  $('setOtHoliday').value = s.otRateHoliday;
  $('setTheme').value = s.theme || 'auto';

  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (isStandalone) {
    $('installTitle').textContent = 'Đã cài đặt như App iPhone';
    $('installSubtitle').textContent = 'Đang chạy toàn màn hình offline';
    $('installSteps').style.display = 'none';
  }
}

// ---------- Print View (A4 Landscape B&W matching Excel template) ----------
function buildPrintView() {
  const grid = buildPeriodGrid(activePeriod.year, activePeriod.month, store.settings.cutoffDay);
  const stats = computePeriodStats(store, activePeriod.year, activePeriod.month);
  const emp = store.settings.employeeName ? ` – ${escapeHtml(store.settings.employeeName)}` : '';
  const rowsHtml = [];
  for (let w = 0; w < grid.numWeeks; w++) {
    const tds = [];
    for (let dIdx = 0; dIdx < 7; dIdx++) {
      const date = grid.cells[w * 7 + dIdx];
      if (!date) {
        tds.push('<td></td>');
        continue;
      }
      const key = toDateKey(date);
      const isFirst = key === toDateKey(grid.start);
      const lunar = getLunarLabel(date, isFirst);
      const rec = normalizeRecord(store.records[key]);
      const meta = rec?.status ? STATUS_META[rec.status] : null;
      const lines = [];
      if (meta) lines.push(`<strong>${escapeHtml(meta.label)} (${meta.short})</strong>`);
      if (rec?.otHours > 0) lines.push(`OT: +${formatNumber(rec.otHours, 2)}h (×${rec.otRate})`);
      if (rec?.checkIn || rec?.checkOut) lines.push(`${rec.checkIn || '--:--'}–${rec.checkOut || '--:--'}`);
      if (rec?.note) lines.push(escapeHtml(rec.note));
      tds.push(`<td>
        <div class="pt-top">
          <span class="pt-lunar" style="${lunar.isSpecial ? 'font-weight:800;color:#000' : ''}">${escapeHtml(lunar.text)}</span>
          <span class="pt-solar">${date.getDate()}</span>
        </div>
        <div class="pt-body">${lines.join('<br>')}</div>
      </td>`);
    }
    rowsHtml.push(`<tr>${tds.join('')}</tr>`);
  }

  $('printView').innerHTML = `
    <div class="print-header">
      <h1>Bảng chấm công Tháng ${activePeriod.month}/${activePeriod.year}${emp}</h1>
      <div class="print-period">Kỳ: ${formatDMY(grid.start)} – ${formatDMY(grid.end)}</div>
    </div>
    <table class="print-table">
      <thead>
        <tr>
          <th>Thứ Hai</th><th>Thứ Ba</th><th>Thứ Tư</th><th>Thứ Năm</th><th>Thứ Sáu</th><th>Thứ Bảy</th><th>Chủ Nhật</th>
        </tr>
      </thead>
      <tbody>${rowsHtml.join('')}</tbody>
    </table>
    <div class="pt-summary">
      <span>Tổng công hưởng lương: ${formatNumber(stats.paidCredits, 1)}</span>
      <span>Đủ công: ${stats.fullDays} · Nửa công: ${stats.halfDays}</span>
      <span>Phép: ${stats.leaveDays} · Lễ: ${stats.holidayDays} · KL: ${stats.unpaidDays}</span>
      <span>Tăng ca: ${formatNumber(stats.otHoursTotal, 2)}h</span>
    </div>
  `;
}

// ---------- Render All ----------
function renderAll() {
  updateHeader();
  renderAttendance();
  renderStats();
  renderExportMeta();
}

// ---------- Tab Switching ----------
function switchTab(tabName) {
  activeTab = tabName;
  document.querySelectorAll('.tab-view').forEach((v) => v.classList.remove('active'));
  $(`tab-${tabName}`).classList.add('active');
  document.querySelectorAll('.tab-item').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  if (tabName === 'stats') renderStats();
  if (tabName === 'settings') renderSettings();
  if (tabName === 'export') renderExportMeta();
}

// ---------- Bottom Sheet ----------
function syncStatusPickerUI() {
  document.querySelectorAll('#statusPicker .status-pill').forEach((btn) => {
    btn.classList.toggle('selected', btn.dataset.status === sheetSelectedStatus);
  });
}

function syncOtChipsUI(val) {
  const num = Number(val) || 0;
  document.querySelectorAll('.ot-chip').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.ot) === num);
  });
}

function openDaySheet(dateKey, focusOt = false) {
  editingDateKey = dateKey;
  const date = fromDateKey(dateKey);
  const lunar = getLunarLabel(date, true);
  const holiday = getHolidayName(date, lunar);
  const rec = normalizeRecord(store.records[dateKey]);

  $('sheetTitle').textContent = `${WEEKDAY_NAMES_FULL[date.getDay()]}, ${formatDMY(date)}`;
  $('sheetSubtitle').textContent =
    `Âm lịch ${lunar.day}/${lunar.month}${lunar.leap ? 'N' : ''} (${lunar.canChi})` +
    (holiday ? ` · ${holiday}` : '');

  sheetSelectedStatus = rec?.status || null;
  syncStatusPickerUI();

  $('inpCheckIn').value = rec?.checkIn || '';
  $('inpCheckOut').value = rec?.checkOut || '';
  const otHoursVal = rec?.otHours || 0;
  $('inpOtHours').value = otHoursVal > 0 ? String(otHoursVal) : '';
  const suggestedRate = suggestOtRate(date, store.settings, isOfficialHoliday(date, lunar));
  const rateVal = rec?.otHours > 0 ? rec.otRate : suggestedRate;
  $('inpOtRate').value = String(rateVal);
  $('otRateBadge').textContent = `Gợi ý ×${suggestedRate}`;
  syncOtChipsUI(otHoursVal);

  $('inpAllowance').value = rec?.allowance > 0 ? String(rec.allowance) : '';
  $('inpNote').value = rec?.note || '';

  const backdrop = $('sheetBackdrop');
  const sheet = $('daySheet');
  backdrop.hidden = false;
  sheet.hidden = false;
  requestAnimationFrame(() => {
    backdrop.classList.add('open');
    sheet.classList.add('open');
    if (focusOt) {
      setTimeout(() => $('inpOtHours').focus(), 260);
    }
  });
}

function closeDaySheet() {
  const backdrop = $('sheetBackdrop');
  const sheet = $('daySheet');
  backdrop.classList.remove('open');
  sheet.classList.remove('open');
  setTimeout(() => {
    backdrop.hidden = true;
    sheet.hidden = true;
    editingDateKey = null;
  }, 220);
}

// ---------- File Export / Share Helpers ----------
async function downloadOrShareFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  try {
    const file = new File([blob], filename, { type: mimeType });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return true;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return false;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

// ---------- Event Listeners ----------
function bindEvents() {
  // Tabs
  document.querySelectorAll('.tab-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Period navigation
  $('btnPrevPeriod').addEventListener('click', () => {
    activePeriod = shiftPeriod(activePeriod.year, activePeriod.month, -1);
    renderAll();
  });
  $('btnNextPeriod').addEventListener('click', () => {
    activePeriod = shiftPeriod(activePeriod.year, activePeriod.month, 1);
    renderAll();
  });
  $('btnTodayTop').addEventListener('click', () => {
    activePeriod = getPeriodForDate(todayNow(), store.settings.cutoffDay);
    switchTab('attendance');
    renderAll();
    showToast('Đã chuyển về kỳ hiện tại');
  });

  // Theme toggle
  $('btnThemeQuick').addEventListener('click', () => {
    const cur = store.settings.theme || 'auto';
    const next = cur === 'dark' ? 'light' : 'dark';
    store.settings.theme = next;
    persist();
    applyTheme();
    showToast(next === 'dark' ? 'Đã bật Chế độ Tối' : 'Đã bật Chế độ Sáng');
  });

  // Swipe left/right on calendar card
  let touchX = 0;
  let touchY = 0;
  $('calendarCard').addEventListener(
    'touchstart',
    (e) => {
      touchX = e.touches[0].clientX;
      touchY = e.touches[0].clientY;
    },
    { passive: true }
  );
  $('calendarCard').addEventListener(
    'touchend',
    (e) => {
      const dx = e.changedTouches[0].clientX - touchX;
      const dy = e.changedTouches[0].clientY - touchY;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        activePeriod = shiftPeriod(activePeriod.year, activePeriod.month, dx < 0 ? 1 : -1);
        renderAll();
      }
    },
    { passive: true }
  );

  // Calendar grid click
  $('calendarGrid').addEventListener('click', (e) => {
    const cell = e.target.closest('.cal-cell[data-date]');
    if (!cell) return;
    openDaySheet(cell.dataset.date);
  });

  // Quick today buttons
  document.querySelectorAll('.quick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const td = todayNow();
      const key = toDateKey(td);
      const q = btn.dataset.quick;
      if (q === 'ot') {
        openDaySheet(key, true);
        return;
      }
      const existing = normalizeRecord(store.records[key]) || {};
      const nextStatus = existing.status === q ? null : q;
      setRecord(key, { ...existing, status: nextStatus, updatedAt: new Date().toISOString() });
      renderAll();
      showToast(nextStatus ? `Hôm nay: ${STATUS_META[nextStatus].label}` : 'Đã bỏ đánh dấu hôm nay');
    });
  });

  $('btnTodayDetail').addEventListener('click', () => openDaySheet(toDateKey(todayNow())));

  // Bulk fill working days up to today
  $('btnBulkFill').addEventListener('click', () => {
    const td = todayNow();
    const dates = getPeriodDates(activePeriod.year, activePeriod.month, store.settings.cutoffDay);
    const candidates = dates.filter((d) => {
      if (d > td) return false;
      if (!isWorkingDay(d, store.settings.workMode)) return false;
      return !normalizeRecord(store.records[toDateKey(d)]);
    });
    if (!candidates.length) {
      showToast('Không có ngày trống nào cần chấm từ đầu kỳ đến hôm nay');
      return;
    }
    const ok = confirm(
      `Tự động đánh dấu "Đủ công (1.0)" cho ${candidates.length} ngày làm việc chưa chấm từ ${formatDM(candidates[0])} đến ${formatDM(candidates[candidates.length - 1])}?`
    );
    if (!ok) return;
    candidates.forEach((d) => {
      setRecord(toDateKey(d), { status: 'full', otHours: 0, otRate: store.settings.otRateNormal, allowance: 0, note: '' });
    });
    renderAll();
    showToast(`Đã chấm nhanh ${candidates.length} ngày đủ công`);
  });

  // Bottom sheet controls
  $('sheetBackdrop').addEventListener('click', closeDaySheet);
  $('btnCloseSheet').addEventListener('click', closeDaySheet);
  document.querySelectorAll('#statusPicker .status-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      sheetSelectedStatus = sheetSelectedStatus === btn.dataset.status ? null : btn.dataset.status;
      syncStatusPickerUI();
    });
  });
  document.querySelectorAll('[data-now]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const now = new Date();
      $(btn.dataset.now).value = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    });
  });
  document.querySelectorAll('.ot-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = Number(btn.dataset.ot);
      $('inpOtHours').value = v > 0 ? String(v) : '';
      syncOtChipsUI(v);
    });
  });
  $('inpOtHours').addEventListener('input', (e) => syncOtChipsUI(e.target.value));

  $('btnSaveDay').addEventListener('click', () => {
    if (!editingDateKey) return;
    setRecord(editingDateKey, {
      status: sheetSelectedStatus,
      checkIn: $('inpCheckIn').value,
      checkOut: $('inpCheckOut').value,
      otHours: Number($('inpOtHours').value) || 0,
      otRate: Number($('inpOtRate').value) || 1.5,
      allowance: Number($('inpAllowance').value) || 0,
      note: $('inpNote').value,
      updatedAt: new Date().toISOString(),
    });
    renderAll();
    closeDaySheet();
    showToast('Đã lưu chấm công');
  });

  $('btnDeleteDay').addEventListener('click', () => {
    if (!editingDateKey) return;
    delete store.records[editingDateKey];
    persist();
    renderAll();
    closeDaySheet();
    showToast('Đã xóa dữ liệu ngày này');
  });

  // Stats tab
  $('btnToggleMoney').addEventListener('click', () => {
    store.settings.hideMoney = !store.settings.hideMoney;
    persist();
    renderStats();
  });

  $('logFilterChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.filter-chip');
    if (!chip) return;
    logFilter = chip.dataset.filter;
    document.querySelectorAll('.filter-chip').forEach((c) => c.classList.toggle('active', c === chip));
    renderPeriodLog();
  });

  $('periodLogList').addEventListener('click', (e) => {
    const row = e.target.closest('.log-item[data-date]');
    if (!row) return;
    openDaySheet(row.dataset.date);
  });

  // Export tab
  $('btnExportCSV').addEventListener('click', async () => {
    const csv = generatePeriodCSV(store, activePeriod.year, activePeriod.month);
    const fname = `cham-cong-T${pad2(activePeriod.month)}-${activePeriod.year}.csv`;
    const ok = await downloadOrShareFile(csv, fname, 'text/csv;charset=utf-8');
    if (ok) showToast(`Đã xuất ${fname}`);
  });

  $('btnPrintA4').addEventListener('click', () => {
    buildPrintView();
    window.print();
  });

  $('btnShareSummary').addEventListener('click', async () => {
    const st = computePeriodStats(store, activePeriod.year, activePeriod.month);
    const b = getPeriodBounds(activePeriod.year, activePeriod.month, store.settings.cutoffDay);
    const lines = [
      `BẢNG CHẤM CÔNG THÁNG ${activePeriod.month}/${activePeriod.year}`,
      store.settings.employeeName ? `Nhân viên: ${store.settings.employeeName}` : null,
      `Kỳ: ${formatDMY(b.start)} – ${formatDMY(b.end)}`,
      `• Công hưởng lương: ${formatNumber(st.paidCredits, 1)} (Đủ: ${st.fullDays}, Nửa: ${st.halfDays})`,
      `• Nghỉ phép: ${st.leaveDays} | Lễ: ${st.holidayDays} | Không lương: ${st.unpaidDays}`,
      `• Tăng ca: ${formatNumber(st.otHoursTotal, 2)}h (quy đổi ${formatNumber(st.otHoursWeighted, 1)}h)`,
    ].filter(Boolean);
    const text = lines.join('\n');
    try {
      if (navigator.share) {
        await navigator.share({ text });
        return;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('Đã sao chép tóm tắt kỳ công');
    } catch {
      alert(text);
    }
  });

  $('btnBackupJSON').addEventListener('click', async () => {
    const json = exportBackupJSON(store);
    const td = toDateKey(todayNow());
    const fname = `sao-luu-cham-cong-${td}.json`;
    const ok = await downloadOrShareFile(json, fname, 'application/json');
    if (ok) showToast(`Đã tạo bản sao lưu ${fname}`);
  });

  $('inputRestoreFile').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const nextStore = validateBackupJSON(String(reader.result));
        const ok = confirm(
          `Khôi phục ${Object.keys(nextStore.records).length} ngày chấm công từ file này? Dữ liệu hiện tại sẽ được thay thế.`
        );
        if (!ok) return;
        store = nextStore;
        persist();
        activePeriod = getPeriodForDate(todayNow(), store.settings.cutoffDay);
        applyTheme();
        renderAll();
        renderSettings();
        showToast('Khôi phục dữ liệu thành công');
      } catch (err) {
        alert(`Lỗi khôi phục: ${err.message}`);
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsText(file, 'utf-8');
  });

  // Settings form
  $('settingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const cutoff = Math.max(15, Math.min(31, Number($('setCutoffDay').value) || 25));
    store.settings = {
      ...store.settings,
      employeeName: $('setEmployeeName').value.trim(),
      department: $('setDepartment').value.trim(),
      cutoffDay: cutoff,
      workMode: $('setWorkMode').value,
      standardDays: Math.max(1, Number($('setStandardDays').value) || 26),
      hoursPerDay: Math.max(1, Number($('setHoursPerDay').value) || 8),
      baseSalary: Math.max(0, Number($('setBaseSalary').value) || 0),
      fixedAllowance: Math.max(0, Number($('setFixedAllowance').value) || 0),
      deductions: Math.max(0, Number($('setDeductions').value) || 0),
      otRateNormal: Math.max(1, Number($('setOtNormal').value) || 1.5),
      otRateWeekend: Math.max(1, Number($('setOtWeekend').value) || 2.0),
      otRateHoliday: Math.max(1, Number($('setOtHoliday').value) || 3.0),
      theme: $('setTheme').value,
    };
    persist();
    applyTheme();
    renderAll();
    showToast('Đã lưu cài đặt');
  });

  $('btnClearPeriod').addEventListener('click', () => {
    const ok = confirm(
      `Xóa toàn bộ dữ liệu chấm công trong kỳ Tháng ${activePeriod.month}/${activePeriod.year}?`
    );
    if (!ok) return;
    getPeriodDates(activePeriod.year, activePeriod.month, store.settings.cutoffDay).forEach((d) => {
      delete store.records[toDateKey(d)];
    });
    persist();
    renderAll();
    showToast('Đã xóa dữ liệu kỳ đang xem');
  });

  $('btnClearAll').addEventListener('click', () => {
    const ok = confirm('Xóa TOÀN BỘ lịch sử chấm công? Bạn nên sao lưu JSON trước.');
    if (!ok) return;
    store.records = {};
    persist();
    renderAll();
    showToast('Đã xóa toàn bộ dữ liệu');
  });
}

// ---------- Service Worker Registration ----------
function registerSW() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore on unsupported/insecure contexts
      });
    });
  }
}

// ---------- Init ----------
applyTheme();
bindEvents();
renderAll();
renderSettings();
registerSW();
