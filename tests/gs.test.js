/* 서고 서버(apps-script/서고_자동반영.gs) 시험 — 가짜 Apps Script 위에서 웹 앱(doGet/doPost)을 그대로 부른다.
 * 사용: node tests/gs.test.js   (설치할 것 없음. 실제 구글·시트·드라이브는 부르지 않는다)
 * 다루는 것: 로그인·역할(관리자/친구)·토큰 만료·옛 토큰, 잠금, 쓰기 권한, 작업함 저장(바이트 한도), 공개 범위(방문객/친구),
 *           TRPG Archive 세션 받기(열쇠·이름표·다시 보내기), 방문객에게 닉네임 가림, 대표 그림·추천·즐겨찾기 입력 검사 */
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'apps-script', '서고_자동반영.gs'), 'utf8');

// ── 가짜 Apps Script ──
function makeEnv(opts = {}) {
  const props = Object.assign({}, opts.props || {}), cache = {}, books = {};
  let now = opts.now || Date.parse('2026-12-02T04:00:00Z'), uuid = 0;
  const nowRef = () => now;
  const DAY = 864e5;
  function sheetObj(name, rows) {
    const sh = {
      name, rows,
      getDataRange: () => ({ getValues: () => sh.rows.map(r => r.slice()), getDisplayValues: () => sh.rows.map(r => r.map(x => String(x))) }),
      getRange: (r, c, nr, nc) => ({
        setValues: v => { for (let i = 0; i < v.length; i++) { while (sh.rows.length < r + i) sh.rows.push([]); for (let j = 0; j < v[i].length; j++) sh.rows[r - 1 + i][c - 1 + j] = v[i][j]; } return sh; },
        getValues: () => sh.rows.slice(r - 1, r - 1 + nr).map(x => x.slice(c - 1, c - 1 + nc))
      }),
      appendRow: v => { sh.rows.push(v.slice()); return sh; },
      getLastRow: () => sh.rows.length,
      setFrozenRows: () => sh
    };
    return sh;
  }
  function book(id) {
    if (!books[id]) books[id] = {};
    const b = books[id];
    return {
      getSheetByName: n => b[n] || null,
      insertSheet: n => (b[n] = sheetObj(n, []))
    };
  }
  const env = {
    props, cache, books,
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null),
      setProperty: (k, v) => { v = String(v); if (Buffer.byteLength(v) > 9216) throw new Error('속성 한 칸 9KB 초과: ' + k); props[k] = v; },
      setProperties: o => { Object.keys(o).forEach(k => { if (Buffer.byteLength(String(o[k])) > 9216) throw new Error('속성 한 칸 9KB 초과: ' + k); }); Object.assign(props, o); },
      deleteProperty: k => { delete props[k]; }
    }) },
    CacheService: { getScriptCache: () => ({
      get: k => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = String(v); },
      remove: k => { delete cache[k]; }, removeAll: ks => ks.forEach(k => delete cache[k])
    }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ text: t, setMimeType() { return this; } }) },
    Utilities: {
      getUuid: () => crypto.randomUUID ? crypto.randomUUID() : 'u' + (++uuid),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, t) => Array.from(crypto.createHash('sha256').update(String(t), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      base64EncodeWebSafe: a => Buffer.from(a.map(b => (b + 256) % 256)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      sleep: () => {},
      formatDate: d => new Date(d).toISOString().slice(0, 16).replace('T', ' ')
    },
    SpreadsheetApp: { openById: id => book(id) },
    DriveApp: (() => {
      const iter = list => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };
      const drive = { folders: [], trashed: [] };
      const fileObj = (name, created) => ({ name, created: created || now, getName() { return this.name; }, getDateCreated() { return new Date(this.created); }, getLastUpdated: () => new Date(0),
        getBlob: () => ({ getDataAsString: () => JSON.stringify(opts.privFile) }), setTrashed(v) { if (v) drive.trashed.push(this.name); this.trashed = v; },
        makeCopy(n, folder) { const f = fileObj(n, now); folder.files.push(f); return f; } });
      const folderObj = name => { const fo = { name, files: [], getFiles: () => iter(fo.files.filter(f => !f.trashed)), createFile: (n, body) => { const f = fileObj(n, now); f.body = body; fo.files.push(f); return f; } }; drive.folders.push(fo); return fo; };
      return { drive, getFilesByName: () => iter(opts.privFile ? [fileObj('praypeace-archives-private.json', 0)] : []),
        getFoldersByName: n => iter(drive.folders.filter(f => f.name === n)), createFolder: n => folderObj(n), getFileById: id => fileObj('file:' + id, 0) };
    })(),
    Logger: { log: () => {} },
    Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } },
    console
  };
  env.tick = ms => { now += ms; };
  env.DAY = DAY;
  vm.createContext(env);
  vm.runInContext(SRC, env, { filename: '서고_자동반영.gs' });
  env.LOG = vm.runInContext('LOG_ID', env);
  return env;
}
const call = (env, fn, arg) => JSON.parse(env[fn](arg).text);
const post = (env, q) => call(env, 'doPost', { postData: { contents: JSON.stringify(q) } });
const get = (env, op) => call(env, 'doGet', { parameter: { op } });
const login = (env, pw) => post(env, { op: 'login', pw });

// 비공개 세션 로그 시트 (세션로그 탭)
function seedLog(env) {
  const b = env.SpreadsheetApp.openById(env.LOG);
  const sh = b.insertSheet('세션로그');
  sh.rows.push(['번호', '시나리오', '룰', 'KP', 'PL', '대장PC', '날짜', '파일', '링크', '영상', '머리말']);
  sh.rows.push(['1', '첫 세션', 'CoC', '키퍼친구', '동료하나', '토머스', '2021-06-09', '1. CoC 첫 세션.hwp', '', '', '확인용']);
}

let pass = 0, fail = 0;
function ok(name, cond, info) { if (cond) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + (info !== undefined ? '  ' + (typeof info === 'string' ? info : JSON.stringify(info)) : '')); } }

const ADMIN = 'admin-pass-123', FRIEND = 'friend-pass-456', KEY = 'k'.repeat(64);

// ── 1. 로그인·역할 ──
{
  const env = makeEnv({ props: { ADMIN_PASSWORD: ADMIN, LOG_PASSWORD: FRIEND } });
  const a = login(env, ADMIN), f = login(env, FRIEND), x = login(env, 'nope');
  ok('관리자 비밀번호 → admin 토큰', a.ok && a.role === 'admin' && a.token.length > 30);
  ok('친구 비밀번호 → friend 토큰', f.ok && f.role === 'friend');
  ok('틀린 비밀번호는 거절', !x.ok && !x.token);
  ok('토큰은 해시로만 저장 (원문 없음)', !env.props.TOKENS.includes(a.token) && !env.props.TOKENS.includes(f.token));
  ok('whoami: 역할을 그대로 돌려줌', post(env, { op: 'whoami', token: a.token }).role === 'admin' && post(env, { op: 'whoami', token: f.token }).role === 'friend');
  ok('친구는 쓰기 요청 거절 (pa_set·trpg_key·pickset)', ['pa_set', 'trpg_key', 'pickset', 'coverset', 'favset'].every(op => post(env, { op, token: f.token, rv: {}, ids: [] }).error === 'role'));
  ok('토큰 없이는 auth 오류', post(env, { op: 'pa_view' }).error === 'auth' && post(env, { op: 'pa_view', token: 'x'.repeat(40) }).error === 'auth');
  const f2 = login(env, FRIEND).token;
  ok('로그아웃하면 그 토큰은 못 씀', post(env, { op: 'logout', token: f.token }).ok && post(env, { op: 'whoami', token: f.token }).error === 'auth');
  env.tick(13 * 36e5);
  ok('관리자 표는 12시간이면 끝남, 친구 표는 그대로', post(env, { op: 'whoami', token: a.token }).error === 'auth' && post(env, { op: 'whoami', token: f2 }).role === 'friend');
  env.tick(15 * env.DAY);
  ok('14일 지나면 친구 토큰도 만료', post(env, { op: 'whoami', token: f2 }).error === 'auth');
}
{
  const env = makeEnv({ props: { LOG_PASSWORD: FRIEND } });
  ok('관리자 비밀번호가 없을 때 친구 비밀번호는 (예전 방식대로) 관리자', login(env, FRIEND).role === 'admin');
}
{
  const env = makeEnv({ props: { ADMIN_PASSWORD: ADMIN, LOG_PASSWORD: FRIEND } });
  const tok = 'old-token-' + 'z'.repeat(30), h = env.Utilities.base64EncodeWebSafe(env.Utilities.computeDigest(0, tok));
  env.props.TOKENS = JSON.stringify({ [h]: Date.now() + env.DAY });
  ok('역할 없는 옛 숫자 토큰은 친구로만 (관리자 아님)', post(env, { op: 'whoami', token: tok }).role === 'friend' && post(env, { op: 'trpg_key', token: tok }).error === 'role');
}
{
  const env = makeEnv({ props: { ADMIN_PASSWORD: ADMIN, LOG_PASSWORD: FRIEND } });
  for (let i = 0; i < 10; i++) login(env, 'wrong' + i);
  ok('10번 틀리면 잠김 (맞는 비밀번호도 잠시 거절)', login(env, ADMIN).error === 'locked');
}

// ── 2. 작업함 저장 (스크립트 속성 한 칸 9KB, 전체 400KB) ──
{
  const env = makeEnv({ props: { ADMIN_PASSWORD: ADMIN, LOG_PASSWORD: FRIEND } });
  const a = login(env, ADMIN).token;
  const rv = {}; for (let i = 0; i < 300; i++) rv['sum:s-' + i] = { pub: '한글 요약입니다 🎲 '.repeat(20), st: 'ok' };
  const s = post(env, { op: 'pa_set', token: a, rv });
  ok('한글이 많은 작업함도 저장됨 (한 칸 9KB 안으로 나눠 담음)', s.ok && s.n === 300, s);
  const g = post(env, { op: 'pa_get', token: a });
  ok('저장한 작업함을 그대로 다시 읽음', g.ok && JSON.stringify(g.rv) === JSON.stringify(rv));
  const small = { 'sum:s-1': { pub: '짧음' } };
  post(env, { op: 'pa_set', token: a, rv: small });
  ok('작업함이 줄면 남는 조각을 지움', +env.props.PA_RV_N === 1 && !('PA_RV_1' in env.props));
  const g0 = post(env, { op: 'pa_get', token: a });
  const s1 = post(env, { op: 'pa_set', token: a, rv: { 'sum:s-1': { pub: '탭 A' } }, base: g0.v });
  const s2 = post(env, { op: 'pa_set', token: a, rv: { 'sum:s-2': { pub: '탭 B' } }, base: g0.v });
  ok('작업함 판 번호: 받아 간 판이 지금 판이면 저장하고 번호를 올림', s1.ok && s1.v === g0.v + 1, s1);
  ok('다른 탭이 먼저 저장했으면(옛 판 번호) 덮지 않고 지금 것을 돌려줌', !s2.ok && s2.error === 'stale' && s2.v === s1.v && s2.rv['sum:s-1'].pub === '탭 A' && !s2.rv['sum:s-2']);
  const s3 = post(env, { op: 'pa_set', token: a, rv: Object.assign({}, s2.rv, { 'sum:s-2': { pub: '탭 B' } }), base: s2.v });
  ok('합쳐서 다시 보내면 두 탭의 변경이 모두 남음', s3.ok && post(env, { op: 'pa_get', token: a }).rv['sum:s-1'].pub === '탭 A' && post(env, { op: 'pa_get', token: a }).rv['sum:s-2'].pub === '탭 B');
  const before = JSON.stringify(post(env, { op: 'pa_get', token: a }).rv);
  const huge = {}; for (let i = 0; i < 2000; i++) huge['sum:s-' + i] = { pub: '가'.repeat(100) };
  const h = post(env, { op: 'pa_set', token: a, rv: huge });
  ok('400KB(바이트)를 넘는 작업함은 거절하고 예전 것을 지킴', !h.ok && h.error === 'big' && JSON.stringify(post(env, { op: 'pa_get', token: a }).rv) === before);
}

// ── 3. 공개 범위 ──
{
  const priv = {
    sessions: {
      's-1': { ending: { text: '공개 결말', status: 'approved', vis: '공개' } },
      's-2': { ending: { text: '친구 결말', status: 'approved', vis: '친구' } },
      's-3': { ending: { text: '비공개 결말', status: 'draft', vis: '비공개' } }
    },
    memories: {
      'm-1': { sessionId: 's-1', kind: 'quote', text: '모두에게', status: 'approved', vis: '공개', friends: false },
      'm-2': { sessionId: 's-1', kind: 'quote', who: '친구', text: '친구가 나옴', status: 'approved', vis: '공개', friends: true }
    }
  };
  const env = makeEnv({ props: { ADMIN_PASSWORD: ADMIN, LOG_PASSWORD: FRIEND }, privFile: priv });
  const a = login(env, ADMIN).token, f = login(env, FRIEND).token;
  post(env, { op: 'pa_set', token: a, rv: { 'sum:s-9': { pub: '승인 요약' }, 'sum:s-8': { text: '아직 초안' }, 'sc:x': { owned: true, memo: '개변 메모' } } });
  const pub = get(env, 'pa_pub'), fr = post(env, { op: 'pa_view', token: f });
  ok('방문객: 승인한 요약만 (초안은 안 보임)', pub.sum['s-9'] === '승인 요약' && !pub.sum['s-8']);
  ok('방문객: 공개 결말만, 친구·비공개 결말은 안 보임', pub.end['s-1'] === '공개 결말' && !pub.end['s-2'] && !pub.end['s-3']);
  ok('친구: 친구 결말까지, 비공개 결말은 안 보임', fr.end['s-1'] && fr.end['s-2'] === '친구 결말' && !fr.end['s-3']);
  ok('방문객: 친구가 나오는 추억은 안 보임', pub.mem['m-1'] && !pub.mem['m-2']);
  ok('친구: 친구가 나오는 추억도 보임', fr.mem['m-1'] && fr.mem['m-2']);
  post(env, { op: 'pa_set', token: a, rv: { 'trpgsc:rabcdefgh': { st: 'ok', sc: 'sc-12' }, 'trpgsc:rzzzzzzzz': { st: 'draft', sc: 'sc-9' } } });
  const pub2 = get(env, 'pa_pub');
  ok('방 ↔ 시나리오 연결: 확인한 것만 방문객에게 나감', pub2.trpgsc && pub2.trpgsc.rabcdefgh === 'sc-12' && !('rzzzzzzzz' in pub2.trpgsc), pub2.trpgsc);
  ok('시나리오 개변 메모는 누구에게도 안 나감', !JSON.stringify(pub).includes('개변 메모') && !JSON.stringify(fr).includes('개변 메모'));
}

// ── 4. 친구용 세션 로그 ──
{
  const env = makeEnv({ props: { ADMIN_PASSWORD: ADMIN, LOG_PASSWORD: FRIEND } });
  seedLog(env);
  const f = login(env, FRIEND).token, r = post(env, { op: 'sessions', token: f });
  ok('친구 세션 로그: 줄은 오고 머리말(확인용)은 빠짐', r.ok && r.sessions.length === 1 && r.sessions[0]['시나리오'] === '첫 세션' && !('머리말' in r.sessions[0]));
  ok('방문객은 세션 로그를 못 받음', post(env, { op: 'sessions' }).error === 'auth');
}

// ── 5. TRPG Archive 세션 받기 ──
{
  const env = makeEnv({ props: { ADMIN_PASSWORD: ADMIN, LOG_PASSWORD: FRIEND, TRPG_KEY: KEY } });
  seedLog(env);
  const send = o => post(env, Object.assign({ op: 'trpg_in', key: KEY, v: 1, room: '질긴 실험실', rule: 'CoC', sess: '1', title: '안개 낀 등대', kp: '달토끼', pl: ['소금빵', '프레이피스'], myPc: '토머스',
    date: '2026-11-28', one: '소금빵과 달토끼가 등대를 조사함', keys: '[일지]', ending: '생환', epilogue: ['편지'], quotes: [{ who: '소금빵', text: '불 꺼진 거 우리 탓 아니죠' }], body: '본문' }, o));
  ok('틀린 열쇠는 거절 (아무것도 안 씀)', send({ id: 'rabcdefgh#1', key: 'x'.repeat(64) }).error === 'key' && env.books[env.LOG]['세션로그'].rows.length === 2);
  ok('이름표 모양이 틀리면 거절', send({ id: '../evil#1' }).error === 'id');
  const r1 = send({ id: 'rabcdefgh#1' });
  const log = env.books[env.LOG]['세션로그'].rows, arc = env.books[env.LOG]['아카이브기록'].rows;
  ok('처음 받으면 세션로그에 한 줄 추가 + 아카이브기록에 한 줄', r1.ok && r1.added && log.length === 3 && arc.length === 2, r1);
  ok('대장 이름은 PL에서 빠짐', log[2][4] === '소금빵', log[2]);
  const r2 = send({ id: 'rabcdefgh#1', one: '고친 요약' });
  ok('같은 이름표로 다시 보내면 그 줄을 고침 (새 줄 없음)', r2.ok && !r2.added && env.books[env.LOG]['세션로그'].rows.length === 3 && env.books[env.LOG]['아카이브기록'].rows.length === 2 && env.books[env.LOG]['아카이브기록'].rows[1][6] === '고친 요약');
  const r3 = send({ id: 'rabcdefghg1#1', one: '초기화 뒤 새 캠페인' });
  ok('초기화 뒤 이름표(r…g1#1)는 새 기록으로 따로 쌓임', r3.ok && r3.added && env.books[env.LOG]['아카이브기록'].rows.length === 3);
  send({ id: 'rkpkpkpkp#2', kp: '나', pl: ['소금빵'], one: '대장이 키퍼', myPc: '' });

  const pub = get(env, 'pa_pub').trpg, a = login(env, ADMIN).token, adm = post(env, { op: 'pa_get', token: a }).trpg;
  const one = L => L.find(x => x.key === 'rabcdefgh#1');
  ok('방문객 목록: KP·PL 비움', pub.length === 3 && pub.every(x => !x.kp && !x.pl));
  ok('방문객 목록: 한 줄 요약 속 닉네임을 가림', !/소금빵|달토끼/.test(JSON.stringify(pub)), pub.map(x => x.one));
  ok('방문객 목록: 결말·본문은 안 나감', !/생환|본문|편지/.test(JSON.stringify(pub)));
  ok('관리자 목록: 닉네임과 KP·PL 그대로', one(adm).kp === '달토끼' && one(adm).pl === '소금빵' && /소금빵/.test(adm.find(x => x.key === 'rkpkpkpkp#2').one) === false && one(adm).one === '고친 요약');
  ok('대장이 키퍼였던 세션은 mine=KP, 아니면 PL', adm.find(x => x.key === 'rkpkpkpkp#2').mine === 'KP' && one(adm).mine === 'PL' && pub.find(x => x.key === 'rkpkpkpkp#2').mine === 'KP');
  const f = login(env, FRIEND).token, fr = post(env, { op: 'pa_view', token: f });
  ok('친구 목록: 닉네임 그대로 보임', one(fr.trpg).kp === '달토끼');
  ok('명대사: 친구에게는 추억관에 보이고 방문객에게는 안 보임', Object.values(fr.mem).some(m => /우리 탓/.test(m.text)) && !/우리 탓/.test(JSON.stringify(get(env, 'pa_pub'))));
  ok('열쇠 확인(trpg_ping)', post(env, { op: 'trpg_ping', key: KEY }).ok && !post(env, { op: 'trpg_ping', key: 'no' }).ok);
}

// ── 6. 관리자 설정 입력 검사 ──
{
  const env = makeEnv({ props: { ADMIN_PASSWORD: ADMIN, LOG_PASSWORD: FRIEND, TRPG_KEY: KEY } });
  const a = login(env, ADMIN).token;
  ok('연결 열쇠 보기는 관리자만, 지금 열쇠 그대로', post(env, { op: 'trpg_key', token: a }).key === KEY);
  const nk = post(env, { op: 'trpg_link', token: a }).key;
  ok('연결 열쇠 새로 만들면 옛 열쇠는 못 씀', nk && nk !== KEY && !post(env, { op: 'trpg_ping', key: KEY }).ok && post(env, { op: 'trpg_ping', key: nk }).ok);
  ok('대표 그림: 정해진 경로만 받음', post(env, { op: 'coverset', token: a, id: 'coc-001', src: 'img/coc-001.webp' }).ok && !post(env, { op: 'coverset', token: a, id: 'coc-001', src: 'https://evil.example/x.png' }).ok && !post(env, { op: 'coverset', token: a, id: '../x', src: '' }).ok);
  ok('대표 그림은 방문객도 읽을 수 있음', get(env, 'covers').cover['coc-001'] === 'img/coc-001.webp');
  const p = post(env, { op: 'pickset', token: a, ids: ['coc-001', 'uw-002', 'bad id', 'sg-003', 'etc-004', 'coc-005', 'coc-006', 'coc-007'] });
  ok('추천은 모양 맞는 것만, 최대 6명', p.ok && p.picks.length === 6 && !p.picks.includes('bad id'));
  const fv = post(env, { op: 'favset', token: a, ids: ['coc-001', '<script>'] });
  ok('즐겨찾기도 모양 맞는 것만', fv.ok && fv.fav.join() === 'coc-001');
  ok('비밀번호를 주소에 싣는 옛 GET은 막힘', get(env, 'log').error === 'old');
}

// ── 7. 주간 백업 ──
{
  const env = makeEnv({ props: { ADMIN_PASSWORD: ADMIN }, privFile: { sessions: {} } });
  const r1 = env.weeklyBackup_(false);
  const fo = env.DriveApp.drive.folders.find(f => f.name === '서고 백업');
  ok('처음 돌면 백업 폴더에 세션 로그·비공개 원본·작업함 사본 셋', r1.ok && fo && fo.files.length === 3 && fo.files.some(f => /^세션 로그 백업/.test(f.name)) && fo.files.some(f => /^비공개 원본 백업/.test(f.name)) && fo.files.some(f => /^작업함 백업/.test(f.name)), r1);
  ok('일주일 안에 다시 돌면 건너뜀', env.weeklyBackup_(false).skipped === true && fo.files.length === 3);
  for (let i = 0; i < 9; i++) { env.tick(7 * env.DAY); env.weeklyBackup_(false); }
  const live = fo.files.filter(f => !f.trashed);
  ok('종류마다 최근 8개만 남기고 오래된 것은 휴지통으로', live.length === 24 && env.DriveApp.drive.trashed.length === 6, live.length + ' / 휴지통 ' + env.DriveApp.drive.trashed.length);
  ok('지금 백업하기(메뉴)는 기다리지 않고 바로', env.weeklyBackup_(true).ok && fo.files.filter(f => !f.trashed).length === 24);
}

console.log(`\n합계: PASS ${pass} / FAIL ${fail}`);
process.exit(fail ? 1 : 0);
