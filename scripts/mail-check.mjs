// 메일 로그인이 왜 거부되는지 — **조합을 하나씩 걸어 보고 서버가 뭐라 하는지 그대로** 보여 줍니다.
//   .\scripts\mail-check.cmd   (또는 node scripts/mail-check.mjs)
//
// 왜 필요한가 — 535 는 「비밀번호가 틀렸다」만 뜻하지 않습니다. 네이버는
// IMAP/SMTP 사용이 꺼져 있어도, 2단계 인증이 켜져 있는데 일반 비밀번호를 넣어도,
// 로그인 아이디 모양이 달라도 **똑같은 535** 를 줍니다. 그래서 하나씩 걸어 봅니다.
//
// 비밀번호는 화면에도 기록에도 남기지 않습니다 — 길이만 적습니다.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import nodemailer from 'nodemailer';
import { ROOT, readMailConfig, SECRET_FILE, PROVIDERS, providerFor } from './mail-lib.mjs';

const say = m => console.log(m);

function ask(q, { mute = false } = {}) {
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (mute) rl._writeToOutput = s => { if (s.includes(q)) process.stdout.write(q); };
    rl.question(q, a => { rl.close(); if (mute) process.stdout.write('\n'); res(a); });
  });
}

const cfg = readMailConfig();
const email = (cfg.senderUser || '').trim();
if (!email) { say('보내는 메일 주소가 설정에 없습니다 — 먼저 .\\scripts\\mail-setup.cmd 를 돌려 주세요.'); process.exit(1); }
const id = email.split('@')[0];
// 보내는 주소에 맞는 서버를 씁니다 — 네이버로 못 박아 두면 Gmail 로 바꾼 뒤 엉뚱한 곳에 겁니다
const provider = cfg.provider || providerFor(email) || 'naver';
const P = PROVIDERS[provider] || PROVIDERS.naver;
const host = P.host;
const altPort = P.port === 465 ? 587 : 465;

say('');
say(`메일 로그인 진단 — ${email}`);
say('');

// ① 서버에 닿기는 하는가 — 비밀번호 없이 인사만 받아 봅니다
say(`① ${P.label} 서버(${host})에 닿는지 (비밀번호 없이)`);
for (const [port, secure] of [[P.port, P.port === 465], [altPort, altPort === 465]]) {
  const t = nodemailer.createTransport({ host, port, secure, connectionTimeout: 15000, greetingTimeout: 15000 });
  try {
    await new Promise((ok, no) => t.verify(e => (e ? no(e) : ok())));
    say(`   ${port}번 — 닿습니다 (인증은 아직 안 해 봤습니다)`);
  } catch (e) {
    // verify 는 인증 정보가 없으면 인사까지만 보고 끝납니다. 연결 자체가 막히면 다른 오류가 납니다.
    const msg = String(e && (e.response || e.message) || e);
    say(`   ${port}번 — ${/Missing credentials|No auth/i.test(msg) ? '닿습니다 (인증 정보가 없다고만 합니다)' : msg.slice(0, 90)}`);
  }
  t.close();
}

say('');
const pass = (await ask('② 비밀번호 — 입력해도 화면에 보이지 않습니다: ', { mute: true })).trim();
if (!pass) { say('비밀번호가 비어 있습니다.'); process.exit(1); }
say(`   (${pass.length}자 입력됨 — 값은 어디에도 남기지 않습니다)`);
say('');

say('③ 조합별로 걸어 봅니다');
const tries = [
  [`메일 주소 전체 · ${P.port}번`, email, P.port, P.port === 465],
  [`아이디만 · ${P.port}번`, id, P.port, P.port === 465],
  [`메일 주소 전체 · ${altPort}번`, email, altPort, altPort === 465],
  [`아이디만 · ${altPort}번`, id, altPort, altPort === 465],
];
let win = null;
for (const [label, user, port, secure] of tries) {
  const t = nodemailer.createTransport({ host, port, secure, auth: { user, pass }, connectionTimeout: 20000 });
  try {
    await new Promise((ok, no) => t.verify(e => (e ? no(e) : ok())));
    say(`   ✔ ${label} — 됩니다`);
    if (!win) win = { user, port, secure };
  } catch (e) {
    const msg = String((e && (e.response || e.message)) || e).replace(/\s+/g, ' ').trim();
    say(`   ✘ ${label} — ${msg.slice(0, 110)}`);
  }
  t.close();
}

say('');
if (win) {
  say(`되는 조합을 찾았습니다 — 로그인 아이디 "${win.user}" · ${win.port}번`);
  say('이제 .\\scripts\\mail-setup.cmd 를 돌려 같은 값을 넣으시면 저장됩니다.');
} else {
  say('넷 다 거부당했습니다. 비밀번호 문제가 아니라 네이버 설정일 가능성이 큽니다 — 순서대로 보세요:');
  say('');
  say('  1) 네이버 메일 → 환경설정 → POP3/IMAP 설정 → **IMAP/SMTP 사용: 사용함**');
  say('     (이게 꺼져 있으면 비밀번호가 맞아도 535 가 납니다 — 가장 흔한 원인입니다)');
  say('  2) 네이버 → 내 정보 → 보안 설정 → **2단계 인증이 켜져 있으면**');
  say('     일반 비밀번호로는 안 되고 **애플리케이션 비밀번호**를 만들어 써야 합니다');
  say('  3) 최근에 비밀번호를 바꾸셨거나, 네이버가 「새로운 기기 로그인」을 막아 두었는지');
  say('     네이버 로그인 기록(내 정보 → 보안 설정 → 로그인 내역)에 차단 기록이 있는지 보세요');
  say('');
  say('  셋 다 확인했는데도 안 되면, 보내는 계정을 Gmail 로 바꾸는 것이 빠릅니다');
  say('  (Gmail 은 앱 비밀번호가 명확합니다 — .\\scripts\\mail-setup.cmd 에서 Gmail 주소를 넣으면 됩니다)');
}
say('');
say(`설정 파일: ${path.relative(ROOT, SECRET_FILE).split(path.sep).join('/')} (이 PC에만)`);
