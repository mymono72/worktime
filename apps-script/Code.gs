/**
 * WORK TIME - Google Sheets 연동 (Google Apps Script 웹앱)
 * 1) 새 Google 스프레드시트 > 확장 프로그램 > Apps Script 에 이 코드를 붙여넣기
 * 2) 아래 TOKEN 을 나만 아는 긴 문자열로 변경
 * 3) 배포 > 새 배포 > 유형: 웹 앱 / 실행: 나 / 액세스: 모든 사용자 > 배포 > URL 복사
 * 4) 앱 설정 화면에 URL 과 TOKEN 입력
 */
const TOKEN = 'CHANGE-ME-여기에-긴-비밀문자열';
const RAW = '원본데이터';
const HEAD = ['기록ID', '날짜', '이벤트', '실제기록시각', '기록생성시각', '수정여부', '대상기록ID', '비고', 'ts', 'createdAt', '서버수신시각'];
const LABEL = { IN: '출근', OUT: '퇴근', VOID: '취소' };
const TYPE = { '출근': 'IN', '퇴근': 'OUT', '취소': 'VOID' };

function doGet() { return out({ ok: true, app: 'WORK TIME' }); }

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad request' }); }
  if (body.token !== TOKEN) return out({ ok: false, error: '토큰 불일치' });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = rawSheet();
    if (body.action === 'pull') return out({ ok: true, events: readEvents(sh) });
    // 원본은 추가만 한다(덮어쓰기 없음). 기록ID로 중복 전송 차단.
    const last = sh.getLastRow();
    const ids = new Set(last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0])) : []);
    const rows = [], accepted = [], duplicates = [], now = new Date();
    (body.events || []).forEach(ev => {
      if (!ev.id) return;
      if (ids.has(ev.id)) { duplicates.push(ev.id); return; }
      ids.add(ev.id); accepted.push(ev.id);
      rows.push([ev.id, ev.date, LABEL[ev.type] || ev.type, ev.local, ev.createdLocal, ev.edited ? 'Y' : 'N',
        ev.target || ev.replaces || '', ev.note || '', ev.ts, ev.createdAt, now]);
    });
    if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, HEAD.length).setValues(rows);
    // 월간 스케줄 / 급여 정산 시트는 앱 계산 결과로 다시 작성(파생 데이터)
    (body.reports || []).forEach(r => {
      writeTable('스케줄_' + r.label, r.schedule);
      writeTable('정산_' + r.label, r.payroll);
    });
    return out({ ok: true, accepted: accepted, duplicates: duplicates });
  } finally { lock.releaseLock(); }
}

function rawSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(RAW);
  if (!sh) {
    sh = ss.insertSheet(RAW, 0);
    sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@');
  }
  return sh;
}

function readEvents(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEAD.length).getValues().map(r => {
    const ev = { id: String(r[0]), type: TYPE[r[2]] || r[2], ts: Number(r[8]), createdAt: Number(r[9]), edited: r[5] === 'Y', note: String(r[7] || '') };
    if (ev.type === 'VOID') ev.target = String(r[6]); else if (r[6]) ev.replaces = String(r[6]);
    return ev;
  });
}

function writeTable(name, values) {
  if (!values || !values.length) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clearContents();
  const w = Math.max.apply(null, values.map(r => r.length));
  sh.getRange(1, 1, values.length, w).setValues(values.map(r => r.concat(Array(w - r.length).fill(''))));
  sh.getRange(1, 1, 1, w).setFontWeight('bold');
  sh.setFrozenRows(1);
}

function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
