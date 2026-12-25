// 화면 동작 검사: node test_ui.mjs [html 파일]  (Chrome 필요. 경로는 환경 변수 CHROME)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const page = pathToFileURL(resolve(process.argv[2] ?? join(import.meta.dirname, 'index.html'))).href;
const dir = mkdtempSync(join(tmpdir(), 'my_vision-'));
const chrome = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--user-data-dir=' + dir, page], { stdio: ['ignore', 'ignore', 'pipe'] });
const exited = once(chrome, 'exit').catch(() => {}); // 실행 파일이 없으면 error로 끝난다
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function connect() {
  const port = await new Promise((ok, fail) => {
    let log = '';
    chrome.on('error', fail);
    chrome.stderr.on('data', d => { log += d; const m = log.match(/ws:\/\/[^:]+:(\d+)/); if (m) ok(m[1]); });
    setTimeout(() => fail(Error('Chrome이 응답하지 않음: ' + log)), 15000).unref();
  });
  for (let i = 0; i < 50; i++) {
    const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page' && t.url === page);
    if (tab) { const ws = new WebSocket(tab.webSocketDebuggerUrl); await once(ws, 'open'); return ws; }
    await sleep(100);
  }
  throw Error('페이지를 찾지 못함');
}

try {
  const ws = await connect(), waiting = {};
  let id = 0;
  ws.onmessage = e => { const m = JSON.parse(e.data); waiting[m.id]?.(m); };
  const ev = async expression => {
    // 탭이 멈추거나 연결이 끊기면 응답이 오지 않는다. 기다리지 말고 실패시켜 finally에서 정리한다.
    const m = await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error('응답 없음: ' + expression)), 10000);
      waiting[++id] = m => { clearTimeout(timer); ok(m); };
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    });
    if (m.result.exceptionDetails) throw Error(expression + ' -> ' + m.result.exceptionDetails.exception?.description);
    return m.result.result.value;
  };
  const until = async expression => {
    for (let i = 0; i < 100; i++) { if (await ev(expression)) return; await sleep(50); }
    throw Error('기다려도 되지 않음: ' + expression);
  };
  await until("document.readyState === 'complete'");
  const choose = (sel, v) => ev(`${sel}.value = '${v}'; ${sel}.dispatchEvent(new Event('change'))`);
  const screen = () => ev(`({ title: title.textContent, help: help.textContent, start: start.textContent, time: time.textContent, menu: !menu.hidden,
    home: !$('home').hidden, locked: [mode, stripe, minutes].map(x => x.disabled).join(), stimulus: !ball.hidden || !field.hidden })`);
  const HELP = await ev('HELP');
  const first = (name, mode) => ({ title: name, help: HELP[mode], start: '시작', time: '', menu: true, home: false, locked: 'false,false,false', stimulus: false });

  // 처음 화면과 훈련 시간 선택지
  assert.deepEqual(await screen(), first('숫자 따라보기', 'follow'));
  assert.equal(await ev('[...minutes.options].map(o => o.text).join()'), '30초,1분,1분 30초,2분,2분 30초,3분');
  assert.equal(await ev('minutes.selectedOptions[0].text'), '1분 30초');
  const enabled = () => ev('[...minutes.options].filter(o => !o.disabled).map(o => o.value).join()');
  assert.equal(await enabled(), '0.5,1,1.5,2,2.5,3');
  for (const [before, want] of [['0.5', '1.5'], ['1', '1.5'], ['1.5', '1.5'], ['3', '3']]) {
    await choose('mode', 'follow');
    assert.equal(await enabled(), '0.5,1,1.5,2,2.5,3'); // 줄무늬 찾기에서 돌아와도 모두 고를 수 있다
    await choose('minutes', before); await choose('mode', 'gabor');
    assert.equal(await ev('minutes.value'), want);
    assert.equal(await enabled(), '1.5,2,2.5,3');
  }

  for (const [value, name] of [['follow', '숫자 따라보기'], ['gabor', '줄무늬 찾기']]) {
    await choose('mode', value);
    await choose('minutes', '2.5');
    await choose('stripe', '24');
    await ev("localStorage.setItem('my_vision-gabor-24', '0.5'); start.click()");
    await until('remain < 150000');

    // 계속: 남은 시간과 난이도 유지
    await ev('stair.c = .01; stair.turns = [.01, .01, .01, .01]; pause.click()');
    const paused = await screen(), left = await ev('remain');
    assert.deepEqual(paused, { ...first('일시정지', value), time: (left / 1000).toFixed(1), start: '계속', home: true, locked: 'true,true,true' });
    assert.equal(await ev('document.activeElement.id'), 'start');
    await ev('start.click()');
    assert.equal(await ev('stair.c'), .01);
    const resumed = await ev('remain');
    assert.ok(resumed <= left && resumed > left - 5000, `${left} -> ${resumed}`);

    // 처음으로: 처음 화면, 고른 값 유지, 기록은 버림, 뒤늦게 자극이 나타나지 않음
    await ev("pause.click(); $('home').click()");
    await sleep(800);
    assert.deepEqual(await screen(), first(name, value));
    assert.equal(await ev("[mode.value, minutes.value, stripe.value, localStorage.getItem('my_vision-gabor-24')].join()"), value + ',2.5,24,0.5');

    // 다시 시작: 고른 시간 전체와 새 난이도
    for (const m of value === 'gabor' ? ['1.5', '3'] : ['0.5', '1', '1.5', '2', '2.5', '3']) {
      await choose('minutes', m);
      await ev('start.click()');
      const r = await ev('remain');
      assert.ok(r <= m * 60000 && r > m * 60000 - 5000, `${m}분 -> ${r}`);
      assert.equal(await ev('stair.c + stair.turns.length'), .4);
      await ev("pause.click(); $('home').click()");
    }

    // 완료 화면에는 처음으로 버튼이 없다
    await ev('start.click(); remain = 1');
    await until("title.textContent === '완료! 수고하셨습니다'");
    const done = await screen();
    assert.ok(!done.home && done.locked === 'false,false,false');
  }
  ws.close();
  console.log('통과');
} finally {
  chrome.kill();
  await exited;
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
