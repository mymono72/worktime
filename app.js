import * as C from './calc.js';

const LS = 'worktime.v1';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const uid = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const LABEL = { IN: '출근', OUT: '퇴근', VOID: '취소' };

let st = load();
let tab = location.hash.slice(1) || 'home';
let period = null;

function load() {
  try {
    const o = JSON.parse(localStorage.getItem(LS)) || {};
    return { events: o.events || [], settings: { ...C.DEFAULT_SETTINGS, ...(o.settings || {}) }, sync: o.sync || {}, stmt: o.stmt || {} };
  } catch { return { events: [], settings: { ...C.DEFAULT_SETTINGS }, sync: {}, stmt: {} }; }
}
const save = () => localStorage.setItem(LS, JSON.stringify(st));
navigator.storage?.persist?.();

function addEvent(type, ts, extra = {}) {
  const e = { id: uid(), type, ts, createdAt: Date.now(), edited: false, note: '', synced: false, ...extra };
  st.events.push(e); save(); return e;
}
function toast(msg, undo) {
  const t = $('#toast'); t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button>취소</button>' : ''}`; t.style.display = 'flex';
  if (undo) t.querySelector('button').onclick = () => { undo(); t.style.display = 'none'; };
  clearTimeout(toast.h); toast.h = setTimeout(() => t.style.display = 'none', undo ? 8000 : 2500);
}

// ---------- 출퇴근 ----------
function punch(type) {
  const e = addEvent(type, Date.now());
  toast(`${LABEL[type]} ${C.timeStr(e.ts)} 기록됨`, () => { addEvent('VOID', Date.now(), { target: e.id, note: '즉시 취소' }); render(); sync(); });
  if (navigator.vibrate) navigator.vibrate(30);
  render(); sync();
}

function undoLast() {
  const now = Date.now(), e = C.effectiveEvents(st.events).filter(x => now - x.ts < 24 * 3600e3).pop();
  if (!e || !confirm(`${LABEL[e.type]} ${C.timeStr(e.ts)} 기록을 취소할까요?`)) return;
  addEvent('VOID', now, { target: e.id, note: '잘못 누름 취소' }); toast(`${LABEL[e.type]} 기록 취소됨`); render(); sync();
}
function resetToday() {
  const today = C.dateKey(Date.now()), list = C.effectiveEvents(st.events).filter(e => C.dateKey(e.ts) === today);
  if (!list.length || !confirm(`오늘 출퇴근 기록 ${list.length}건을 모두 지울까요?`)) return;
  for (const e of list) addEvent('VOID', Date.now(), { target: e.id, note: '오늘 기록 초기화' });
  toast('오늘 기록을 초기화했습니다'); render(); sync();
}

function home() {
  const now = Date.now(), today = C.dateKey(now);
  const ses = C.buildSessions(st.events, now);
  const open = ses.find(x => x.status === 'open');
  const dayKey = open ? open.date : today;
  const d = C.buildDays(st.events, st.settings, now, true).get(dayKey);
  const mine = ses.filter(x => x.date === dayKey);
  const firstIn = mine.find(x => x.in)?.in.ts, lastOut = [...mine].reverse().find(x => x.out)?.out.ts;
  const issues = ses.filter(x => (x.status === 'missing_out' || x.status === 'missing_in') && x.date >= C.addDays(today, -31));
  const eff = C.effectiveEvents(st.events);
  const lastEv = eff.filter(e => now - e.ts < 24 * 3600e3).pop();
  const todayEvs = eff.filter(e => C.dateKey(e.ts) === today);
  const statusTxt = open ? `근무 중 · ${C.timeStr(open.in.ts)}부터${open.date !== today ? ' (전날 출근)' : ''}` : lastOut ? '퇴근 완료' : '출근 전';
  return `
  <div class="clock"><div class="t" id="clk">--:--:--</div><div class="d">${today.replace(/-/g, '.')} (${DOW[new Date().getDay()]})</div></div>
  <div class="status" style="color:${open ? 'var(--in)' : 'var(--mut)'}">${statusTxt}</div>
  <div class="btns">
    <button class="big in" data-punch="IN" ${open ? 'disabled' : ''}>출근</button>
    <button class="big out" data-punch="OUT" ${open ? '' : 'disabled'}>퇴근</button>
  </div>
  <div class="card grid3">
    <div><small>출근</small><b>${firstIn ? C.timeStr(firstIn) : '--:--'}</b></div>
    <div><small>퇴근</small><b>${lastOut && !open ? C.timeStr(lastOut) : '--:--'}</b></div>
    <div><small>근무시간</small><b id="live">${C.fmtH(d?.totalMin || 0)}</b></div>
  </div>
  <div class="mut" style="text-align:center">기본 ${C.fmtH(d?.basicMin || 0)} · 추가 ${C.fmtH(d?.extraMin || 0)}${mine.length > 1 ? ` · 출퇴근 ${mine.length}회` : ''} · 휴게시간 제외</div>
  ${lastEv ? `<div style="display:flex;justify-content:center;flex-wrap:wrap;gap:8px;margin-top:12px">
    <button class="s" data-act="editToday">✎ 시간 수정</button>
    <button class="s" data-act="undoLast">↶ 취소 (${LABEL[lastEv.type]} ${C.timeStr(lastEv.ts)})</button>
    ${todayEvs.length > 1 ? '<button class="s d" data-act="resetToday">오늘 기록 초기화</button>' : ''}</div>` : ''}
  ${issues.length ? `<div class="card warn">⚠ 미완료 출퇴근 기록 ${issues.length}건 (${issues.map(x => x.date.slice(5)).join(', ')}). <a href="#records">기록 화면에서 수정</a></div>` : ''}`;
}

// ---------- 기록 ----------
function records() {
  const ses = C.buildSessions(st.events).reverse();
  const by = new Map(); for (const x of ses) { if (!by.has(x.date)) by.set(x.date, []); by.get(x.date).push(x); }
  const days = C.buildDays(st.events, st.settings);
  let h = `<div class="nav2"><h2>일별 출퇴근 내역</h2><button class="s p" data-act="add">+ 수동 추가</button></div>`;
  if (!by.size) h += `<div class="card mut">아직 기록이 없습니다.</div>`;
  let cnt = 0;
  for (const [k, list] of by) {
    if (++cnt > 60) break;
    const d = days.get(k);
    h += `<div class="card"><div class="nav2"><b>${k.slice(5).replace('-', '/')} (${DOW[C.dow(k)]})${d?.holiday ? `<span class="tag">${esc(d.holidayName)}</span>` : ''}</b><span class="mut">총 ${C.fmtH(d?.totalMin || 0)}</span></div>`;
    for (const x of [...list].reverse()) {
      const i = ses.indexOf(x);
      const tag = { open: '근무 중', missing_out: '퇴근 누락', missing_in: '출근 누락' }[x.status];
      const ed = (x.in?.edited || x.out?.edited) ? '<span class="tag">수정됨</span>' : '';
      h += `<div class="row"><span>${x.in ? C.timeStr(x.in.ts) : '--:--'} → ${x.out ? C.timeStr(x.out.ts) + (x.out && C.dateKey(x.out.ts) !== k ? '(+1)' : '') : '--:--'}${tag ? `<span class="tag" style="color:var(--out)">${tag}</span>` : ''}${ed}</span>
        <button class="s" data-edit="${i}">수정</button></div>`;
    }
    h += `</div>`;
  }
  h += `<details class="card"><summary>원본 기록 로그 (삭제·덮어쓰기 없음)</summary>${[...st.events].reverse().slice(0, 300).map(e => {
    const voided = st.events.some(v => v.target === e.id || v.replaces === e.id);
    return `<div class="row" style="font-size:13px"><span>${new Date(e.ts).toLocaleString('ko-KR')} <b>${LABEL[e.type]}</b>${e.edited ? '<span class="tag">수정</span>' : ''}${voided ? '<span class="tag">무효</span>' : ''}${e.note ? ` · ${esc(e.note)}` : ''}</span><span class="mut">${e.synced ? '✓' : '대기'}</span></div>`;
  }).join('')}</details>`;
  records.ses = ses;
  return h;
}

const dtl = ms => { if (!ms) return ''; const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
function editDialog(x) {
  const dlg = $('#dlg');
  const now = Date.now();
  dlg.innerHTML = `<form method="dialog"><h2>${x ? '기록 수정' : '수동 기록 추가'}</h2>
    <label>출근 일시</label><input type="datetime-local" name="in" value="${dtl(x ? x.in?.ts : now)}">
    <label>퇴근 일시</label><input type="datetime-local" name="out" value="${dtl(x ? x.out?.ts : '')}">
    <label>수정 사유 (원본 시트 비고에 기록)</label><input name="note" placeholder="예: 퇴근 버튼 누락">
    <div class="nav2" style="margin-top:14px">${x ? '<button class="s d" value="del">이 기록 삭제</button>' : '<span></span>'}
    <span><button class="s" value="cancel">닫기</button> <button class="s p" value="ok">저장</button></span></div></form>`;
  dlg.showModal();
  dlg.onclose = () => {
    const f = dlg.querySelector('form'), v = dlg.returnValue, note = f.note.value.trim();
    if (v === 'del') {
      if (!confirm('이 출퇴근 기록을 삭제할까요? (원본에는 취소 기록이 추가됩니다)')) return;
      for (const e of [x.in, x.out]) if (e) addEvent('VOID', Date.now(), { target: e.id, edited: true, note: note || '삭제' });
    } else if (v === 'ok') {
      const ti = f.in.value ? new Date(f.in.value).getTime() : null, to = f.out.value ? new Date(f.out.value).getTime() : null;
      if (ti && to && to <= ti) return alert('퇴근 시각이 출근 시각보다 늦어야 합니다.');
      if (to && ti && to - ti > 24 * 3600e3 && !confirm('24시간이 넘는 근무입니다. 저장할까요?')) return;
      const put = (type, old, ts) => {
        if (!ts || (old && old.ts === ts)) return;
        addEvent(type, ts, { edited: true, replaces: old?.id, note: note || (old ? '시간 수정' : '수동 추가') });
      };
      put('IN', x?.in, ti); put('OUT', x?.out, to);
    } else return;
    render(); sync();
  };
}

// ---------- 월간 ----------
function curPeriod() { return period || C.periodOf(C.dateKey(Date.now()), st.settings.periodStartDay); }
function shiftPeriod(n) {
  const p = curPeriod(); period = C.periodOf(n < 0 ? C.addDays(p.start, -1) : C.addDays(p.end, 1), st.settings.periodStartDay); render();
}
const periodNav = p => `<div class="nav2"><button class="s" data-per="-1">◀</button><b>${p.start.replace(/-/g, '.')} ~ ${p.end.slice(5).replace('-', '.')}</b><button class="s" data-per="1">▶</button></div>`;

function scheduleRows(p, days) {
  const rows = [];
  for (let k = p.start; k <= p.end; k = C.addDays(k, 1)) {
    const d = days.get(k), s = d?.sessions || [];
    rows.push({ k, d, in: s.find(x => x.inTs)?.inTs, out: [...s].reverse().find(x => x.outTs)?.outTs });
  }
  return rows;
}
function month() {
  const p = curPeriod(), days = C.buildDays(st.events, st.settings);
  const pay = C.computePay(days, st.settings, p, C.dateKey(Date.now()));
  const a = pay.agg;
  let h = periodNav(p) + `<div class="tiles" style="margin-top:10px">
    <div class="tile"><span class="mut">총 근무</span><b>${C.fmtH(a.total)}</b></div><div class="tile"><span class="mut">근무일수</span><b>${a.workDays}일</b></div>
    <div class="tile"><span class="mut">기본 근무</span><b>${C.fmtH(a.basic)}</b></div><div class="tile"><span class="mut">추가 근무</span><b>${C.fmtH(a.extra)}</b></div>
    <div class="tile"><span class="mut">법정 연장</span><b>${C.fmtH(a.ot)}</b></div><div class="tile"><span class="mut">야간 / 휴일</span><b>${C.fmtH(a.night)} / ${C.fmtH(a.hol + a.holOver)}</b></div></div>
    <button class="s p" data-act="csv" style="width:100%;margin-top:10px">이 달 표 엑셀(CSV)로 내려받기</button>
    <div class="card"><table><tr><th>날짜</th><th>출근</th><th>퇴근</th><th>기본</th><th>추가</th><th>총</th></tr>`;
  for (const r of scheduleRows(p, days)) {
    const d = r.d;
    h += `<tr class="${d?.holiday || C.dow(r.k) === 0 ? 'hol' : ''} ${d?.totalMin ? '' : 'empty'}"><td>${r.k.slice(8)} ${DOW[C.dow(r.k)]}${d?.issues ? ' ⚠' : ''}${d?.live ? ' ●' : ''}</td>
      <td>${r.in ? C.timeStr(r.in) : ''}</td><td>${r.out ? C.timeStr(r.out) : ''}</td>
      <td>${d?.totalMin ? C.fmtH(d.basicMin) : ''}</td><td>${d?.extraMin ? C.fmtH(d.extraMin) : ''}</td><td>${d?.totalMin ? C.fmtH(d.totalMin) : ''}</td></tr>`;
  }
  h += `</table></div><div class="card"><h2>주별 근무시간</h2><table><tr><th>주</th><th>총 근무</th></tr>`;
  for (let w = p.start; w <= p.end;) {
    let t = 0, e = w; while (e <= p.end) { t += days.get(e)?.totalMin || 0; if (C.dow(e) === (Number(st.settings.weekStartDow) + 6) % 7) break; e = C.addDays(e, 1); }
    h += `<tr><td>${w.slice(5)} ~ ${(e > p.end ? p.end : e).slice(5)}</td><td>${C.fmtH(t)}</td></tr>`;
    w = C.addDays(e, 1);
  }
  return h + `</table><p class="mut">⚠ 미완료 기록(출/퇴근 누락)과 진행 중(●) 근무는 집계에서 제외됩니다.</p></div>`;
}

// ---------- 급여 ----------
function payView() {
  const p = curPeriod(), days = C.buildDays(st.events, st.settings);
  const r = C.computePay(days, st.settings, p, C.dateKey(Date.now()));
  const stmt = st.stmt[p.start] || {};
  let h = periodNav(p) + `<div class="card"><h2>예상 급여 (세전)</h2>`;
  for (const it of r.items) {
    const sv = stmt[it.key], diff = sv !== undefined && sv !== '' ? Number(sv) - it.amount : null;
    h += `<div class="row" style="align-items:flex-start"><div style="flex:1"><b>${it.name}</b><div class="basis">${esc(it.basis)}</div>
      <input inputmode="numeric" data-stmt="${it.key}" placeholder="명세서 금액 입력(비교용)" value="${sv ?? ''}" style="margin-top:6px;padding:6px;font-size:13px">
      ${diff !== null ? `<div class="basis" style="color:${diff ? 'var(--out)' : 'var(--in)'}">명세서 차이 ${diff > 0 ? '+' : ''}${C.won(diff)}</div>` : ''}</div>
      <span class="amt">${C.won(it.amount)}</span></div>`;
  }
  h += `<div class="row"><b>예상 총급여</b><b class="amt" style="font-size:20px">${C.won(r.total)}</b></div></div>
  <div class="card"><h2>계산 근거</h2><div class="basis" style="font-size:13px">
  ${st.settings.payType === 'monthly' ? '월급제' : '시급제'} · 상시근로자 ${st.settings.employees}명 (${st.settings.employees >= 5 ? '가산수당 적용' : '가산수당 미적용'}) · 시급 기준 ${C.won(r.wage)}<br>
  법정 근로 ${C.fmtH(r.agg.reg)} · 법정 연장 ${C.fmtH(r.agg.ot)} · 야간 ${C.fmtH(r.agg.night)} · 휴일 ${C.fmtH(r.agg.hol + r.agg.holOver)}<br>
  주휴 판정: ${r.weeks.map(w => `${w.start.slice(5)}주 ${{ eligible: '개근', absent: '결근', pending: '진행중' }[w.status]}`).join(', ') || '해당 주 없음'}<br><br>
  ${r.notes.map(n => '• ' + esc(n)).join('<br>')}<br>• 세금·4대보험 공제 전 금액이며, 근로계약·취업규칙에 따라 실제 지급액과 다를 수 있습니다.</div></div>`;
  return h;
}

// ---------- 설정 ----------
function settings() {
  const s = st.settings;
  const opt = (v, cur, t) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${t}</option>`;
  return `<form id="sf"><div class="card"><h2>근무 조건</h2>
  <div class="tiles"><div><label>기본 출근</label><input type="time" name="workStart" value="${s.workStart}"></div><div><label>기본 퇴근</label><input type="time" name="workEnd" value="${s.workEnd}"></div></div>
  <label>근무 요일 (주 ${s.workDays.length}일)</label><div class="days">${DOW.map((d, i) => `<label><input type="checkbox" name="wd" value="${i}" ${s.workDays.map(Number).includes(i) ? 'checked' : ''}>${d}</label>`).join('')}</div>
  <label>휴게시간 (예: 15:00-16:00, 여러 개는 줄바꿈)</label><textarea name="breaks" rows="2">${esc(s.breaks)}</textarea>
  <div class="tiles"><div><label>주휴일</label><select name="weeklyHolidayDow">${DOW.map((d, i) => opt(i, s.weeklyHolidayDow, d + '요일')).join('')}</select></div>
  <div><label>주 시작 요일</label><select name="weekStartDow">${DOW.map((d, i) => opt(i, s.weekStartDow, d + '요일')).join('')}</select></div></div>
  <p class="mut">하루 실제 근로시간: ${C.fmtH(C.dailySchedMin(s))} (휴게 제외)</p></div>

  <div class="card"><h2>급여 조건</h2>
  <label>급여 형태</label><select name="payType">${opt('hourly', s.payType, '시급제')}${opt('monthly', s.payType, '월급제')}</select>
  <div class="tiles"><div><label>시급 (원)</label><input inputmode="numeric" name="hourlyWage" value="${s.hourlyWage}"></div><div><label>월급 (원)</label><input inputmode="numeric" name="monthlySalary" value="${s.monthlySalary}"></div></div>
  <div class="tiles"><div><label>상시근로자 수</label><input inputmode="numeric" name="employees" value="${s.employees}"></div><div><label>급여 기간 시작일</label><input inputmode="numeric" name="periodStartDay" value="${s.periodStartDay}"></div></div>
  <label>월급에 포함된 수당 (월급제)</label>
  <div class="tiles"><div><label>고정 연장 (시간/월)</label><input inputmode="decimal" name="fixedOtHours" value="${s.fixedOtHours}"></div><div><label>고정 야간 (시간/월)</label><input inputmode="decimal" name="fixedNightHours" value="${s.fixedNightHours}"></div></div>
  <label class="days"><label><input type="checkbox" name="hourlyIncludesWeekly" ${s.hourlyIncludesWeekly ? 'checked' : ''}>시급에 주휴수당 포함 (시급제)</label></label>
  <label class="days"><label><input type="checkbox" name="publicHolidayOff" ${s.publicHolidayOff ? 'checked' : ''}>공휴일 휴무 (공휴일 근무 = 휴일근로)</label></label>
  <label>공휴일 목록 (YYYY-MM-DD 이름) — 정부 발표로 확인·수정</label><textarea name="holidays" rows="4">${esc(s.holidays)}</textarea></div>

  <details class="card"><summary>Google Sheets 연동 (선택 사항)</summary>
  <label>Apps Script 웹앱 URL</label><input name="sheetUrl" value="${esc(s.sheetUrl)}" placeholder="https://script.google.com/macros/s/.../exec">
  <label>보안 토큰 (Code.gs의 TOKEN과 동일)</label><input name="sheetToken" value="${esc(s.sheetToken)}">
  <p class="mut">${st.sync.last ? '마지막 동기화: ' + new Date(st.sync.last).toLocaleString('ko-KR') : ''} ${st.sync.err ? '· 오류: ' + esc(st.sync.err) : ''}</p>
  <button type="button" class="s" data-act="sync">지금 동기화</button> <button type="button" class="s" data-act="pull">시트에서 복원</button></details>
  <button class="s p" style="width:100%;padding:14px;font-size:16px">설정 저장</button>
  <div class="card"><h2>백업</h2><p class="mut">기록은 이 휴대폰에만 저장됩니다. 한 달에 한 번 백업 파일을 내보내 보관하세요.</p><button type="button" class="s" data-act="export">백업 파일 내보내기</button> <label class="s" style="display:inline-block;margin:0;border:1px solid var(--line);border-radius:10px;padding:8px 12px;color:var(--tx);font-size:14px">백업 가져오기<input type="file" accept=".json" id="imp" hidden></label></div>
  </form>`;
}
function saveSettings(f) {
  const n = (k, def) => { const v = Number(String(f[k].value).replace(/,/g, '')); return Number.isFinite(v) ? v : def; };
  const wd = [...f.querySelectorAll('[name=wd]:checked')].map(x => Number(x.value));
  if (!wd.length) return alert('근무 요일을 하나 이상 선택하세요.');
  st.settings = { ...st.settings,
    workStart: f.workStart.value, workEnd: f.workEnd.value, workDays: wd, breaks: f.breaks.value,
    weeklyHolidayDow: n('weeklyHolidayDow', 0), weekStartDow: n('weekStartDow', 1), payType: f.payType.value,
    hourlyWage: n('hourlyWage', 0), monthlySalary: n('monthlySalary', 0), employees: n('employees', 5),
    periodStartDay: Math.min(28, Math.max(1, n('periodStartDay', 1))), fixedOtHours: n('fixedOtHours', 0), fixedNightHours: n('fixedNightHours', 0),
    hourlyIncludesWeekly: f.hourlyIncludesWeekly.checked, publicHolidayOff: f.publicHolidayOff.checked, holidays: f.holidays.value,
    sheetUrl: f.sheetUrl.value.trim(), sheetToken: f.sheetToken.value.trim() };
  period = null; save(); toast('설정 저장됨'); render(); sync(true);
}

// ---------- Google Sheets 동기화 (오프라인 큐 + 고유 ID 중복 방지) ----------
function reports(only) {
  const days = C.buildDays(st.events, st.settings), today = C.dateKey(Date.now());
  if (only) return [only].map(p => report(p, days, today));
  const keys = new Set([today, ...st.events.filter(e => !e.synced).map(e => C.dateKey(e.ts || Date.now()))]);
  const periods = new Map(); for (const k of keys) { const p = C.periodOf(k, st.settings.periodStartDay); periods.set(p.start, p); }
  const h2 = m => Math.round(m / 60 * 100) / 100;
  return [...periods.values()].slice(0, 6).map(p => report(p, days, today));
}
function report(p, days, today) {
  const h2 = m => Math.round(m / 60 * 100) / 100;
  {
    const sched = [['날짜', '요일', '출근', '퇴근', '기본 근무(h)', '추가 근무(h)', '총 근무(h)', '야간(h)', '비고']];
    for (const r of scheduleRows(p, days)) {
      const d = r.d; if (!d) continue;
      sched.push([r.k, DOW[C.dow(r.k)], r.in ? C.timeStr(r.in) : '', r.out ? C.timeStr(r.out) : '', h2(d.basicMin), h2(d.extraMin), h2(d.totalMin), h2(d.nightMin),
        [d.holidayName, d.issues ? '미완료 기록' : '', d.live ? '근무 중' : ''].filter(Boolean).join(' ')]);
    }
    const pay = C.computePay(days, st.settings, p, today), a = pay.agg;
    sched.push(['합계', '', '', '', h2(a.basic), h2(a.extra), h2(a.total), h2(a.night), `근무일수 ${a.workDays}일`]);
    const payroll = [['항목', '계산 결과(원)', '계산 근거'], ...pay.items.map(i => [i.name, i.amount, i.basis]), ['예상 총급여', pay.total, ''], ['', '', ''], ...pay.notes.map(n => ['참고', '', n])];
    return { label: p.label, schedule: sched, payroll };
  }
}
async function call(payload) {
  const r = await fetch(st.settings.sheetUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token: st.settings.sheetToken, ...payload }) });
  const j = await r.json(); if (!j.ok) throw new Error(j.error || '서버 오류'); return j;
}
let syncing = false;
async function sync(force) {
  if (!st.settings.sheetUrl || syncing || !navigator.onLine) return showSync();
  const pending = st.events.filter(e => !e.synced).slice(0, 200);
  if (!pending.length && !force) return showSync();
  syncing = true; showSync();
  try {
    const j = await call({ action: 'sync', events: pending.map(({ synced, ...e }) => ({ ...e, date: C.dateKey(e.ts), local: new Date(e.ts).toLocaleString('sv-SE'), createdLocal: new Date(e.createdAt).toLocaleString('sv-SE') })), reports: reports() });
    const done = new Set([...(j.accepted || []), ...(j.duplicates || [])]);
    for (const e of st.events) if (done.has(e.id)) e.synced = true;
    st.sync = { last: Date.now(), err: '' };
    var more = done.size > 0 && st.events.some(e => !e.synced);
  } catch (err) { st.sync.err = String(err.message || err); }
  syncing = false; save(); showSync();
  if (more) sync();
}
function showSync() {
  const n = st.events.filter(e => !e.synced).length;
  $('#sync').style.display = st.settings.sheetUrl ? '' : 'none';
  $('#sync').textContent = !st.settings.sheetUrl ? '' : syncing ? '동기화 중…' : n ? `전송 대기 ${n}건` : '☁ 동기화됨';
}
async function pull() {
  if (!st.settings.sheetUrl) return alert('Apps Script URL을 먼저 저장하세요.');
  try {
    const j = await call({ action: 'pull' }); const have = new Set(st.events.map(e => e.id)); let k = 0;
    for (const e of j.events) if (!have.has(e.id)) { st.events.push({ ...e, synced: true }); k++; }
    save(); render(); toast(`시트에서 ${k}건 복원`);
  } catch (err) { alert('복원 실패: ' + err.message); }
}

function downloadCsv() {
  const p = curPeriod(), [r] = reports(p);
  const q = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;
  const body = [...r.schedule, [], ...r.payroll].map(row => row.map(q).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + body], { type: 'text/csv;charset=utf-8' }));
  a.download = `worktime-${p.label}.csv`; a.click();
}

// ---------- 화면 ----------
function render() {
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.hash === '#' + tab));
  $('#view').innerHTML = ({ home, records, month, pay: payView, settings }[tab] || home)();
  tick(); showSync();
}
function tick() {
  const c = $('#clk'); if (c) { const d = new Date(); c.textContent = [d.getHours(), d.getMinutes(), d.getSeconds()].map(x => String(x).padStart(2, '0')).join(':'); }
  const l = $('#live'); if (l && C.buildSessions(st.events).some(x => x.status === 'open')) {
    const now = Date.now(), ses = C.buildSessions(st.events, now), o = ses.find(x => x.status === 'open');
    l.textContent = C.fmtH(C.buildDays(st.events, st.settings, now, true).get(o.date)?.totalMin || 0);
  }
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-punch],[data-edit],[data-act],[data-per]'); if (!t) return;
  if (t.dataset.punch) punch(t.dataset.punch);
  else if (t.dataset.edit) editDialog(records.ses[t.dataset.edit]);
  else if (t.dataset.per) shiftPeriod(Number(t.dataset.per));
  else ({ undoLast, resetToday, editToday: () => { const ses = C.buildSessions(st.events); editDialog(ses[ses.length - 1]); }, add: () => editDialog(null), sync: () => sync(true), pull, csv: downloadCsv,
    export: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(st, null, 1)], { type: 'application/json' })); a.download = `worktime-backup-${C.dateKey(Date.now())}.json`; a.click(); } }[t.dataset.act])?.();
});
document.addEventListener('submit', e => { if (e.target.id === 'sf') { e.preventDefault(); saveSettings(e.target); } });
document.addEventListener('change', async e => {
  if (e.target.dataset.stmt) { const p = curPeriod().start; (st.stmt[p] ||= {})[e.target.dataset.stmt] = e.target.value.replace(/[^\d-]/g, ''); save(); render(); }
  if (e.target.id === 'imp') {
    try { const o = JSON.parse(await e.target.files[0].text()); const have = new Set(st.events.map(x => x.id)); let k = 0;
      for (const ev of o.events || []) if (!have.has(ev.id)) { st.events.push(ev); k++; }
      save(); render(); toast(`${k}건 가져옴`); sync(); } catch { alert('백업 파일을 읽을 수 없습니다.'); }
  }
});
addEventListener('hashchange', () => { tab = location.hash.slice(1) || 'home'; render(); });
addEventListener('online', () => sync());
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); sync(); } });
setInterval(tick, 1000);
setInterval(() => sync(), 60000);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
render(); sync();
