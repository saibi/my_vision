// 줄무늬 찾기의 난이도 조절 검사: node test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('index.html', import.meta.url), 'utf8').match(/계단법 시작[^\n]*\n([\s\S]*?)\/\/ 계단법 끝/)[1];
const { newStair, step, score } = new Function(src + 'return { newStair, step, score }')();

const s = newStair();
step(s, true); assert.ok(Math.abs(s.c - .28) < 1e-9);        // 첫 오답 전: 매번 옅어짐
step(s, false); assert.ok(Math.abs(s.c - .35) < 1e-9);       // 오답: 진해짐
step(s, true); step(s, true); assert.ok(Math.abs(s.c - .35) < 1e-9);
step(s, true); assert.ok(Math.abs(s.c - .28) < 1e-9);        // 3번 연속 정답: 옅어짐
assert.equal(s.turns.length, 2);
assert.equal(score(s), null);
const near = (turns, want) => assert.ok(Math.abs(score({ turns }) - want) < 1e-9);
assert.equal(score({ turns: [.1, .1, .1] }), null);            // 4개부터 기록
near([.01, .04, .01, .04], .02);
near([1, .01, .04, .01, .04, .01, .04], .02);                 // 마지막 6개만
for (let i = 0; i < 99; i++) step(s, false);
assert.equal(s.c, 1);
for (let i = 0; i < 99; i++) step(s, true);
assert.equal(s.c, .003);

// 구별 한계가 다른 가상 사용자 -> 기록이 한계를 따라가야 한다 (40문제 = 약 2분)
const median = limit => {
  const r = [];
  for (let k = 0; k < 500; k++) {
    const t = newStair();
    for (let i = 0; i < 40; i++) step(t, Math.random() < 1 - .5 * Math.exp(-((t.c / limit) ** 2)));
    r.push(score(t));
  }
  const got = r.filter(x => x).sort((a, b) => a - b);
  assert.ok(got.length > 475);
  return got[Math.floor(got.length / 2)];
};
for (const limit of [.01, .03, .1]) {
  const m = median(limit);
  console.log(`한계 ${limit} -> 기록 ${m.toFixed(4)}`);
  assert.ok(m > limit * .7 && m < limit * 1.4);
}
console.log('통과');
