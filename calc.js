// WORK TIME - 근무시간/급여 계산 로직 (순수 함수, 브라우저·Node 공용)
export const MIN = 60000;
export const MINIMUM_WAGE = { 2026: 10320 };

export const DEFAULT_SETTINGS = {
  workStart: '10:30', workEnd: '21:30', workDays: [1, 2, 3, 4, 5],
  breaks: '15:00-16:00',            // 휴게시간 (여러 개는 줄바꿈)
  weeklyHolidayDow: 0, weekStartDow: 1,
  payType: 'hourly', hourlyWage: 10320, monthlySalary: 3000000,
  employees: 5,
  fixedOtHours: 0, fixedNightHours: 0, // 월급에 포함된 고정 연장/야간 시간(월)
  hourlyIncludesWeekly: false,        // 시급에 주휴수당 포함 여부
  publicHolidayOff: true,
  holidays: [
    '2026-12-25 성탄절',
    '2027-01-01 신정', '2027-02-06 설날', '2027-02-08 설날', '2027-02-09 대체공휴일',
    '2027-03-01 삼일절', '2027-05-01 노동절', '2027-05-05 어린이날', '2027-05-13 부처님오신날',
    '2027-08-16 대체공휴일', '2027-09-14 추석', '2027-09-15 추석', '2027-09-16 추석',
    '2027-10-04 대체공휴일', '2027-10-11 대체공휴일', '2027-12-27 대체공휴일',
  ].join('\n'),
  periodStartDay: 1,
  sheetUrl: '', sheetToken: '',
};

const pad = n => String(n).padStart(2, '0');
export const dateKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const keyDate = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (k, n) => { const d = keyDate(k); d.setDate(d.getDate() + n); return dateKey(d.getTime()); };
export const dow = k => keyDate(k).getDay();
export const hm = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
export const at = (k, min) => { const d = keyDate(k); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min).getTime(); };
export const timeStr = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const fmtH = min => `${Math.floor(Math.round(min) / 60)}:${pad(Math.round(min) % 60)}`;
export const won = n => Math.round(n).toLocaleString('ko-KR') + '원';

const overlap = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
const sumOv = (ivs, w) => ivs.reduce((t, iv) => t + overlap(iv, w), 0);
function subtract(ivs, c) {
  const out = [];
  for (const [s, e] of ivs) {
    if (c[1] <= s || c[0] >= e) { out.push([s, e]); continue; }
    if (c[0] > s) out.push([s, c[0]]);
    if (c[1] < e) out.push([c[1], e]);
  }
  return out;
}
const win = (k, s, e) => [at(k, s), at(k, e <= s ? e + 1440 : e)];

export function parseBreaks(text) {
  return String(text || '').split(/[\n,]/).map(x => x.trim()).filter(Boolean)
    .map(x => x.split('-').map(hm)).filter(([a, b]) => !isNaN(a) && !isNaN(b) && a !== b);
}
export function parseHolidays(text) {
  const m = new Map();
  for (const line of String(text || '').split('\n')) {
    const r = line.match(/(\d{4}-\d{2}-\d{2})\s*(.*)/);
    if (r) m.set(r[1], r[2].trim() || '공휴일');
  }
  return m;
}
export function isHoliday(k, s, hol = parseHolidays(s.holidays)) {
  return dow(k) === Number(s.weeklyHolidayDow) || (s.publicHolidayOff && hol.has(k));
}
export const isWorkday = (k, s, hol) => s.workDays.map(Number).includes(dow(k)) && !isHoliday(k, s, hol);

// 휴게시간 제외한 하루 소정(예정) 근로시간(분)
export function dailySchedMin(s) {
  const k = '2026-01-05', w = win(k, hm(s.workStart), hm(s.workEnd));
  let iv = [w];
  for (const [a, b] of parseBreaks(s.breaks)) { iv = subtract(iv, win(k, a, b)); iv = subtract(iv, win(addDays(k, 1), a, b)); }
  return iv.reduce((t, [a, b]) => t + (b - a), 0) / MIN;
}

// 원본 이벤트 → 유효 이벤트 (취소/정정된 기록 제외, 원본은 그대로 보존)
export function effectiveEvents(events) {
  const dead = new Set();
  for (const e of events) { if (e.type === 'VOID' && e.target) dead.add(e.target); if (e.replaces) dead.add(e.replaces); }
  return events.filter(e => (e.type === 'IN' || e.type === 'OUT') && Number.isFinite(e.ts) && !dead.has(e.id))
    .sort((a, b) => a.ts - b.ts || a.createdAt - b.createdAt);
}

// 출근-퇴근 짝짓기. 하루 여러 번 출퇴근 가능. 근무일 = 출근 날짜(자정 넘김 처리)
export function buildSessions(events, now = Date.now()) {
  const out = []; let open = null;
  for (const e of effectiveEvents(events)) {
    if (e.type === 'IN') { if (open) out.push({ in: open, out: null, status: 'missing_out' }); open = e; }
    else if (open) { out.push({ in: open, out: e, status: 'ok' }); open = null; }
    else out.push({ in: null, out: e, status: 'missing_in' });
  }
  if (open) out.push({ in: open, out: null, status: now - open.ts < 24 * 3600e3 ? 'open' : 'missing_out' });
  for (const x of out) x.date = dateKey((x.in || x.out).ts);
  return out;
}

function workedIntervals(start, end, breaks) {
  start = Math.floor(start / MIN) * MIN; end = Math.floor(end / MIN) * MIN;
  let iv = end > start ? [[start, end]] : [];
  for (let k = addDays(dateKey(start), -1); k <= dateKey(end); k = addDays(k, 1))
    for (const [a, b] of breaks) iv = subtract(iv, win(k, a, b));
  return iv;
}

// 날짜별 집계: 총/기본/추가/야간(분)
export function buildDays(events, s, now = Date.now(), includeOpen = false) {
  const hol = parseHolidays(s.holidays), breaks = parseBreaks(s.breaks), days = new Map();
  for (const x of buildSessions(events, now)) {
    const k = x.date;
    if (!days.has(k)) {
      const h = isHoliday(k, s, hol);
      days.set(k, { date: k, sessions: [], totalMin: 0, basicMin: 0, extraMin: 0, nightMin: 0,
        holiday: h, holidayName: hol.get(k) || (h ? '주휴일' : ''), workday: isWorkday(k, s, hol), issues: 0, live: false });
    }
    const d = days.get(k);
    const ses = { status: x.status, inId: x.in?.id, outId: x.out?.id, inTs: x.in?.ts, outTs: x.out?.ts, min: 0 };
    d.sessions.push(ses);
    if (x.status === 'missing_out' || x.status === 'missing_in') { d.issues++; continue; }
    if (x.status === 'open') { d.live = true; if (!includeOpen) continue; }
    const iv = workedIntervals(x.in.ts, x.out ? x.out.ts : now, breaks);
    const total = iv.reduce((t, [a, b]) => t + b - a, 0) / MIN;
    let night = 0;
    for (let j = addDays(k, -1); j <= dateKey(x.out ? x.out.ts : now); j = addDays(j, 1)) night += sumOv(iv, win(j, 22 * 60, 6 * 60)) / MIN;
    const basic = d.workday ? sumOv(iv, win(k, hm(s.workStart), hm(s.workEnd))) / MIN : 0;
    ses.min = total; d.totalMin += total; d.basicMin += basic; d.extraMin += total - basic; d.nightMin += night;
  }
  return days;
}

export function periodOf(k, startDay = 1) {
  const sd = Math.min(28, Math.max(1, Number(startDay) || 1));
  const d = keyDate(k); let y = d.getFullYear(), m = d.getMonth();
  if (d.getDate() < sd) m -= 1;
  const start = dateKey(new Date(y, m, sd).getTime());
  const end = addDays(dateKey(new Date(y, m + 1, sd).getTime()), -1);
  return { start, end, label: sd === 1 ? start.slice(0, 7) : `${start}~${end}` };
}

const weekStartOf = (k, s) => { let x = k; while (dow(x) !== Number(s.weekStartDow)) x = addDays(x, -1); return x; };

// 기간 집계 + 법정 연장/휴일 판정 + 급여 계산
export function computePay(days, s, range, todayKey) {
  const hol = parseHolidays(s.holidays);
  const five = Number(s.employees) >= 5;
  const M = { ot: five ? 1.5 : 1, night: five ? 0.5 : 0, hol: five ? 1.5 : 1, holOver: five ? 2 : 1 };
  const a = { total: 0, basic: 0, extra: 0, reg: 0, ot: 0, night: 0, hol: 0, holOver: 0, workDays: 0 };
  const weeks = [];
  for (let w = weekStartOf(range.start, s); w <= range.end; w = addDays(w, 7)) {
    let weekReg = 0; const sched = [];
    for (let i = 0; i < 7; i++) {
      const k = addDays(w, i), d = days.get(k), inR = k >= range.start && k <= range.end;
      if (isWorkday(k, s, hol)) sched.push(k);
      if (!d || !d.totalMin) continue;
      let reg = 0, ot = 0, h = 0, hOver = 0;
      if (d.holiday) { h = Math.min(480, d.totalMin); hOver = d.totalMin - h; }
      else {
        reg = Math.min(480, d.totalMin); ot = d.totalMin - reg;           // 1일 8시간 초과
        if (weekReg + reg > 2400) { const ex = weekReg + reg - 2400; reg -= ex; ot += ex; } // 1주 40시간 초과
        weekReg += reg;
      }
      if (inR) {
        a.total += d.totalMin; a.basic += d.basicMin; a.extra += d.extraMin; a.night += d.nightMin;
        a.reg += reg; a.ot += ot; a.hol += h; a.holOver += hOver; a.workDays++;
      }
    }
    const end = addDays(w, 6);
    if (end >= range.start && end <= range.end && sched.length) {
      const done = sched.every(k => k < todayKey || (k === todayKey && days.get(k)?.totalMin > 0));
      const attended = sched.every(k => days.get(k)?.totalMin > 0);
      weeks.push({ start: w, end, status: !done ? 'pending' : attended ? 'eligible' : 'absent' });
    }
  }
  const dSched = Math.min(480, dailySchedMin(s));
  const weeklySched = Math.min(2400, s.workDays.length * dSched);
  const weeklyHolMin = weeklySched >= 900 ? Math.min(480, weeklySched / 2400 * 480) : 0;
  const eligibleWeeks = weeks.filter(x => x.status === 'eligible').length;
  const H = m => m / 60, hs = m => `${H(m).toFixed(2)}h`;
  const items = []; const notes = [];
  if (!five) notes.push('상시근로자 5인 미만: 연장·야간·휴일 가산수당(50%)이 적용되지 않습니다(근로기준법 제11조). 근무한 시간은 100% 지급 기준으로 계산합니다.');
  let wage;
  if (s.payType === 'monthly') {
    const std = Math.round(H(weeklySched + weeklyHolMin) * 365 / 7 / 12);
    const fo = Number(s.fixedOtHours) || 0, fn = Number(s.fixedNightHours) || 0;
    wage = s.monthlySalary / (std + fo * M.ot + fn * M.night);
    const xo = Math.max(0, H(a.ot) - fo), xn = Math.max(0, H(a.night) - fn);
    items.push({ key: 'base', name: '기본급', amount: wage * std, basis: `통상시급 ${won(wage)} × 월 기준시간 ${std}h  (주 소정 ${H(weeklySched)}h + 주휴 ${H(weeklyHolMin)}h) × 365÷7÷12. 주휴수당 포함` });
    items.push({ key: 'ot', name: '연장근로수당', amount: wage * M.ot * (fo + xo), basis: `법정 연장 실적 ${hs(a.ot)} / 월급 포함 ${fo}h → 추가 ${xo.toFixed(2)}h. (포함 ${fo}h + 추가 ${xo.toFixed(2)}h) × ${won(wage)} × ${M.ot}` });
    items.push({ key: 'night', name: '야간근로수당', amount: wage * M.night * (fn + xn), basis: `야간(22~06시) 실적 ${hs(a.night)} / 월급 포함 ${fn}h → 추가 ${xn.toFixed(2)}h. 가산 ${M.night * 100}%` });
    items.push({ key: 'holiday', name: '휴일근로수당', amount: wage * (H(a.hol) * M.hol + H(a.holOver) * M.holOver), basis: `휴일근로 8h이내 ${hs(a.hol)} × ${M.hol} + 8h초과 ${hs(a.holOver)} × ${M.holOver}` });
    items.push({ key: 'weekly', name: '주휴수당', amount: 0, basis: `월급(기본급)에 포함 — 월 ${Math.round(H(weeklyHolMin) * 365 / 7 / 12)}h 상당` });
    notes.push('월급제: 월급 = 기본급(주휴 포함) + 월급에 포함된 고정 연장·야간수당. 포함 시간을 넘는 실적만 추가 지급으로 계산합니다. 결근·지각 공제는 반영하지 않습니다.');
    if (fo + fn === 0 && a.ot > 0) notes.push('설정상 월급에 포함된 연장수당이 0시간입니다. 포괄임금 계약이면 설정에서 포함 시간을 입력하세요.');
  } else {
    wage = Number(s.hourlyWage);
    items.push({ key: 'base', name: '기본급', amount: wage * H(a.reg), basis: `법정 내 근로 ${hs(a.reg)} × 시급 ${won(wage)}` });
    items.push({ key: 'ot', name: '연장근로수당', amount: wage * H(a.ot) * M.ot, basis: `법정 연장(1일 8h·1주 40h 초과) ${hs(a.ot)} × ${won(wage)} × ${M.ot}` });
    items.push({ key: 'night', name: '야간근로수당', amount: wage * H(a.night) * M.night, basis: `야간(22~06시) ${hs(a.night)} × ${won(wage)} × ${M.night} (가산분)` });
    items.push({ key: 'holiday', name: '휴일근로수당', amount: wage * (H(a.hol) * M.hol + H(a.holOver) * M.holOver), basis: `휴일근로 8h이내 ${hs(a.hol)} × ${M.hol} + 8h초과 ${hs(a.holOver)} × ${M.holOver}` });
    items.push({ key: 'weekly', name: '주휴수당', amount: s.hourlyIncludesWeekly ? 0 : wage * H(weeklyHolMin) * eligibleWeeks,
      basis: s.hourlyIncludesWeekly ? '시급에 포함(설정)' : weeklyHolMin ? `개근 주 ${eligibleWeeks}주 × ${H(weeklyHolMin).toFixed(2)}h × ${won(wage)} (주 소정 ${H(weeklySched)}h)` : '주 소정근로 15시간 미만 — 미발생' });
  }
  const mw = MINIMUM_WAGE[range.start.slice(0, 4)];
  if (mw && wage < mw) notes.push(`주의: 시급 환산액 ${won(wage)}이 ${range.start.slice(0, 4)}년 최저임금 ${won(mw)}보다 낮습니다.`);
  if (weeks.some(w => w.status === 'pending')) notes.push('진행 중인 주는 주휴수당 판정에서 제외(예정)됩니다.');
  if (weeklySched / 60 < s.workDays.length * dailySchedMin(s) / 60) notes.push(`정해진 근무(하루 ${fmtH(dailySchedMin(s))})가 법정 1일 8시간·주 40시간을 넘습니다. 넘는 시간은 연장근로로 판정됩니다.`);
  for (const it of items) it.amount = Math.round(it.amount);
  const total = items.reduce((t, i) => t + i.amount, 0);
  return { agg: a, items, total, weeks, wage, notes, weeklySched, weeklyHolMin };
}
