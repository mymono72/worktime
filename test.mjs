// 실행: TZ=Asia/Seoul node test.mjs
import * as C from './calc.js';
const s = { ...C.DEFAULT_SETTINGS };
let n = 0; const ev = (type, str, extra = {}) => ({ id: 'e' + (++n), type, ts: new Date(str).getTime(), createdAt: n, ...extra });
const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exitCode = 1; } else console.log('ok', m); };

// 2026-12-07(월)~11(금) 정시 근무, 매일 10h(휴게 1h 제외)
const E = [];
for (let d = 7; d <= 11; d++) { E.push(ev('IN', `2026-12-${String(d).padStart(2,"0")}T10:30`), ev('OUT', `2026-12-${String(d).padStart(2,"0")}T21:30`)); }
let days = C.buildDays(E, s, new Date('2026-12-20T12:00').getTime());
ok(days.get('2026-12-07').totalMin === 600, '하루 10시간(휴게 제외)');
ok(days.get('2026-12-07').basicMin === 600 && days.get('2026-12-07').extraMin === 0, '기본/추가 구분');
let p = C.computePay(days, s, { start: '2026-12-01', end: '2026-12-31' }, '2026-12-20');
ok(p.agg.reg === 2400 && p.agg.ot === 600, '법정 40h + 연장 10h');
ok(p.items.find(i => i.key === 'weekly').amount === 10320 * 8, '주휴 8h (개근 1주)');

// 늦은 퇴근 + 자정 넘김 + 야간
const E2 = [ev('IN', '2026-12-14T10:00'), ev('OUT', '2026-12-15T01:00')];
days = C.buildDays(E2, s, Date.now());
const d = days.get('2026-12-14');
ok(d.totalMin === 840 && d.extraMin === 240 && d.nightMin === 180, '자정 넘김: 총14h, 추가4h, 야간3h');

// 정정/취소: 원본 보존, 유효 기록만 계산
const E3 = [ev('IN', '2026-12-16T10:30', { id: 'a' }), ev('OUT', '2026-12-16T20:00', { id: 'b' }), ev('OUT', '2026-12-16T21:30', { id: 'c', replaces: 'b', edited: true })];
ok(C.buildDays(E3, s).get('2026-12-16').totalMin === 600, '정정 기록 반영');
ok(C.buildDays([...E3, { id: 'v', type: 'VOID', target: 'c', ts: 0 }], s).get('2026-12-16').issues === 1, '퇴근 취소 → 미완료 표시');

// 일요일(주휴일) 근무 = 휴일근로, 5인 미만은 가산 없음
const E4 = [ev('IN', '2026-12-20T10:00'), ev('OUT', '2026-12-20T20:00')];
days = C.buildDays(E4, s);
p = C.computePay(days, s, { start: '2026-12-01', end: '2026-12-31' }, '2026-12-31');
ok(p.agg.hol === 480 && p.agg.holOver === 60, '휴일 8h + 초과 1h');
ok(p.items.find(i => i.key === 'holiday').amount === Math.round(10320 * (8 * 1.5 + 1 * 2)), '휴일수당 5인 이상');
p = C.computePay(days, { ...s, employees: 3 }, { start: '2026-12-01', end: '2026-12-31' }, '2026-12-31');
ok(p.items.find(i => i.key === 'holiday').amount === 10320 * 9, '5인 미만 가산 없음');

// 월급제 기준시간 209h
p = C.computePay(new Map(), { ...s, payType: 'monthly', monthlySalary: 2090000 }, { start: '2026-12-01', end: '2026-12-31' }, '2026-12-31');
ok(Math.round(p.wage) === 10000 && p.total === 2090000, '월급제 209h, 통상시급 10,000원');
ok(C.periodOf('2026-12-05', 21).start === '2026-11-21', '급여 기간 21일 시작');
