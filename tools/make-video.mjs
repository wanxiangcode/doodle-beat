// 自动录制宣传视频：用本机 Chrome（无界面）打开游戏，按分镜自动画线、换歌、选歌手，
// 在页面里把“游戏画布 + 字幕/片头片尾 + 游戏声音”合成到一张录制画布上，直接录成 MP4。
// 用法：先在 doodle-beat 目录起本地服务（python -m http.server 5177），再运行
//   node tools/make-video.mjs [输出路径] [宽] [高]
// 默认输出 promo/doodle-beat-promo.mp4，1920×1080。竖屏：node tools/make-video.mjs promo/vertical.mp4 1080 1920
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const OUT = resolve(process.argv[2] || 'promo/doodle-beat-promo.mp4');
const VW = +(process.argv[3] || 1920), VH = +(process.argv[4] || 1080);
const URL_GAME = 'http://localhost:5177/';
const SITE = 'doodle-beat.wanxiangcode.workers.dev';
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T_START = Date.now(), log = (...a) => console.log(((Date.now() - T_START) / 1000).toFixed(1) + 's', ...a);

/* ---------- 启动 Chrome 并连上 DevTools ---------- */
const profile = resolve(tmpdir(), 'doodle-beat-rec-' + Date.now());
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-first-run', '--no-default-browser-check',
  `--window-size=${VW},${VH}`, '--hide-scrollbars', 'about:blank',
], { stdio: 'ignore' });
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.type === 'page'); } catch {}
}
if (!target) throw new Error('Chrome 没有启动成功');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
let seq = 0; const pending = new Map();
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.bad(new Error(JSON.stringify(d.error))) : p.ok(d.result); } };
const cdp = (method, params = {}) => new Promise((ok, bad) => { const id = ++seq; pending.set(id, { ok, bad }); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expr) => {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};

/* ---------- 页面加载前：把游戏的声音额外接一路到录音节点 ---------- */
const HOOK = `(() => {
  try { localStorage.clear(); localStorage.setItem('doodle-band-prefs', JSON.stringify({ song: 'free', voices: [0], melOn: true })); } catch (e) {}
  const conn = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    const r = conn.call(this, dest, ...rest);
    if (dest instanceof AudioDestinationNode) {
      const c = this.context;
      if (!c.__mix) { c.__mix = c.createGain(); c.__tap = c.createMediaStreamDestination(); conn.call(c.__mix, c.__tap); window.__ac = c; }
      conn.call(this, c.__mix);
    }
    return r;
  };
})();`;

await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: 1, mobile: false });
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
await cdp('Page.navigate', { url: URL_GAME });
await sleep(2500);
await js(`document.fonts.ready.then(() => true)`);

/* ---------- 导演层：游戏画布 + 字幕/片头/光标，录成视频 ---------- */
await js(`(() => {
  const W = ${VW}, H = ${VH}, game = document.getElementById('c');
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d');
  const D = window.__dir = { cap: null, title: null, end: null, cursor: null, flash: 0, dim: 0 };
  const FONT = '"ZCOOL KuaiLe","PingFang SC","Microsoft YaHei",sans-serif', UI = 'Nunito,"PingFang SC","Microsoft YaHei",sans-serif';
  const ease = x => 1 - (1 - x) ** 3;
  function pill(text, sub, y, a) {
    g.save(); g.globalAlpha = a; g.font = '800 ' + Math.round(H * .042) + 'px ' + UI;
    const w = g.measureText(text).width + H * .09, h = H * .085, x = (W - w) / 2, s = .9 + .1 * a;
    g.translate(W / 2, y); g.scale(s, s); g.translate(-W / 2, -y);
    g.fillStyle = 'rgba(42,37,49,.88)'; g.beginPath(); g.roundRect(x, y - h / 2, w, h, h / 2); g.fill();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, W / 2, y + 2);
    if (sub) { g.font = '700 ' + Math.round(H * .026) + 'px ' + UI; g.fillStyle = 'rgba(42,37,49,.75)'; g.fillText(sub, W / 2, y + h * .95); }
    g.restore();
  }
  function card(c, now) {
    const a = Math.min(1, (now - c.t0) / .5) * (c.t1 ? Math.max(0, Math.min(1, (c.t1 - now) / .5)) : 1);
    if (a <= 0) return;
    g.save(); g.globalAlpha = a * .78; g.fillStyle = '#fffcf6'; g.fillRect(0, 0, W, H); g.globalAlpha = a;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const big = Math.min(W * .14, H * .17), pop = .85 + .15 * ease(Math.min(1, (now - c.t0) / .6));
    g.translate(W / 2, H * .42); g.scale(pop, pop);
    g.font = big + 'px ' + FONT; g.lineWidth = big * .09; g.strokeStyle = '#fff'; g.lineJoin = 'round';
    const cols = ['#ff4f8b', '#f5a400', '#10afc4', '#7b5cff'], chars = [...c.title], cw = chars.map(ch => g.measureText(ch).width), tw = cw.reduce((a, b) => a + b, 0);
    let x = -tw / 2;
    chars.forEach((ch, i) => { const y = Math.sin(now * 4 + i * .9) * big * .05; g.textAlign = 'left'; g.strokeText(ch, x, y); g.fillStyle = cols[i % 4]; g.fillText(ch, x, y); x += cw[i]; });
    g.textAlign = 'center'; g.fillStyle = '#2a2531'; g.font = '800 ' + Math.round(big * .3) + 'px ' + UI; g.fillText(c.sub, 0, big * .85);
    if (c.sub2) { g.font = '700 ' + Math.round(big * .2) + 'px ' + UI; g.fillStyle = '#857c8f'; g.fillText(c.sub2, 0, big * 1.35); }
    if (c.url) { g.font = '800 ' + Math.round(big * .2) + 'px ' + UI; const uw = g.measureText(c.url).width + big * .4, uh = big * .36;
      g.fillStyle = '#ff4f8b'; g.beginPath(); g.roundRect(-uw / 2, big * 1.75 - uh / 2, uw, uh, uh / 2); g.fill(); g.fillStyle = '#fff'; g.fillText(c.url, 0, big * 1.76); }
    g.restore();
  }
  function frame() {
    const now = performance.now() / 1000;
    g.fillStyle = '#fffcf6'; g.fillRect(0, 0, W, H);
    g.drawImage(game, 0, 0, W, H);
    // 左上角品牌
    g.save(); g.font = Math.round(H * .045) + 'px ' + FONT; g.textBaseline = 'top'; g.fillStyle = '#2a2531'; g.fillText('涂鸦乐队', H * .03, H * .025); g.restore();
    if (D.cursor && D.cursor.show) {
      const { x, y, col, down } = D.cursor, r = H * (down ? .016 : .02);
      g.save(); g.shadowColor = 'rgba(0,0,0,.25)'; g.shadowBlur = 8; g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, r + 5, 0, 7); g.fill();
      g.shadowBlur = 0; g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.restore();
    }
    if (D.cap) { const c = D.cap, a = Math.min(1, (now - c.t0) / .35) * (c.t1 ? Math.max(0, Math.min(1, (c.t1 - now) / .35)) : 1); if (a > 0) pill(c.text, c.sub, H * .875, a); }
    if (D.title) card(D.title, now);
    if (D.flash > 0) { g.fillStyle = 'rgba(255,252,246,' + D.flash + ')'; g.fillRect(0, 0, W, H); D.flash = Math.max(0, D.flash - .045); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  D.out = out; return true;
})()`);

/* ---------- 操作工具 ---------- */
const area = await js(`(() => { const t = Math.max(...[...document.querySelectorAll('.brand,.acts')].map(e => e.getBoundingClientRect().bottom)); const d = document.querySelector('.dock').getBoundingClientRect().top; return { top: t + 12, bot: d - 24 }; })()`);
const COLS = ['#ff4f8b', '#f5a400', '#10afc4', '#7b5cff', '#ff6a3d'];
let tool = 0;
const now = () => js('performance.now()/1000');
const cap = async (text, sub, dur) => { const t = await now(); await js(`__dir.cap = { text: ${JSON.stringify(text)}, sub: ${JSON.stringify(sub || '')}, t0: ${t}, t1: ${dur ? t + dur : 0} }`); };
const capOff = async () => { const t = await now(); await js(`if (__dir.cap) __dir.cap.t1 = ${t} + .35`); };
const flash = () => js(`__dir.flash = 1`);
const click = sel => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
const pen = async i => { tool = i; await click(`.pen[data-t="${i}"]`); };
const fx = x => x * VW, fy = y => area.top + y * (area.bot - area.top);
async function draw(pts, ms) { // pts: [[0..1, 0..1]]，按真实时间画出来
  const step = ms / pts.length;
  const ev = (type, [x, y]) => cdp('Input.dispatchMouseEvent', { type, x: fx(x), y: fy(y), button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse' });
  await js(`__dir.cursor = { x: ${fx(pts[0][0])}, y: ${fy(pts[0][1])}, col: '${COLS[tool]}', show: true, down: true }`);
  await ev('mousePressed', pts[0]);
  for (const p of pts.slice(1)) { await ev('mouseMoved', p); await js(`Object.assign(__dir.cursor, { x: ${fx(p[0])}, y: ${fy(p[1])} })`); await sleep(step); }
  await ev('mouseReleased', pts[pts.length - 1]);
  await js(`__dir.cursor.down = false`);
}
const line = (f, a, b, n) => Array.from({ length: n + 1 }, (_, k) => { const x = a + (b - a) * k / n; return [x, f(x)]; });
async function pick(songId, voices) { // 打开选歌面板（不在录像里），选歌 + 按顺序设定歌手（第一个唱主旋律）
  await click('#songbtn'); await sleep(150);
  await click(`.song[data-id="${songId}"]`); await sleep(100);
  const on = v => js(`document.querySelector('.voice[data-v="${v}"]').getAttribute('aria-pressed') === 'true'`);
  if (!(await on(voices[0]))) { await click(`.voice[data-v="${voices[0]}"]`); await sleep(60); }
  for (let v = 0; v < 3; v++) if (v !== voices[0] && await on(v)) { await click(`.voice[data-v="${v}"]`); await sleep(60); }
  for (const v of voices.slice(1)) { await click(`.voice[data-v="${v}"]`); await sleep(60); }
  await click('#pickok'); await sleep(100);
}
let demoIx = 0; // 示例画顺序：0 彩虹波浪、1 笑脸、2 海底鲸鱼、3 星空
async function demoTo(k) { let n = (k - demoIx + 4) % 4 || 4; demoIx = k; while (n--) { await click('#demo'); await sleep(60); } }

/* ---------- 准备：关掉开场卡片，先摆好片头要用的画面（鲸鱼 + 小星星 + 三人合唱） ---------- */
log('ready'); await click('#fresh'); await sleep(300); log('fresh');
await demoTo(2); log('demo');
await pick('star', [0, 1, 2]); log('picked');
await sleep(400);

/* ---------- 开始录制 ---------- */
await js(`(() => {
  const s = __dir.out.captureStream(30), tr = window.__ac.__tap.stream.getAudioTracks()[0];
  if (tr) s.addTrack(tr);
  const type = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus'].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(s, { mimeType: type, videoBitsPerSecond: 14e6, audioBitsPerSecond: 192e3 });
  window.__chunks = []; rec.ondataavailable = e => e.data.size && __chunks.push(e.data); rec.start(1000);
  window.__recorder = rec; window.__type = type; return type;
})()`).then(t => console.log('录制格式：', t));

const T = async ms => sleep(ms);
// 1 片头（约 5 秒）：鲸鱼在唱歌，盖上标题
log('// 1 片头');
let t0 = await now();
await js(`__dir.title = { title: '涂鸦乐队', sub: '随手一画，就是一首歌', sub2: '', t0: ${t0}, t1: ${t0 + 4.6} }`);
await T(5000);

// 2 从空白开始画：颜色就是乐器
log('// 2 从空白开始画');
await flash(); await click('#clear'); await pick('free', [0]); await sleep(200);
await cap('颜色就是乐器', '画得越高，声音越高');
await pen(0); await draw(line(x => .45 - .28 * Math.sin(x * Math.PI * 3), .03, .97, 60), 2300);
await pen(1); for (const [x, y] of [[.12, .12], [.3, .2], [.5, .08], [.7, .18], [.88, .1]]) await draw([[x, y], [x + .012, y + .02]], 160);
await pen(2); await draw(line(x => .66 + .07 * Math.sin(x * Math.PI * 10), .03, .97, 60), 1900);
await pen(3); await draw(line(x => .86 - .06 * Math.abs(Math.sin(x * Math.PI * 4)), .03, .97, 40), 1500);
await pen(4); await draw(line(x => .96, .05, .95, 30), 900);
await js(`__dir.cursor.show = false`);
await T(2800);

// 3 乱画也好听
log('// 3 乱画也好听');
await capOff(); await T(300);
await cap('乱画也好听', '节奏、和声自动对齐，怎么画都不跑调');
await pen(2); await draw(Array.from({ length: 70 }, (_, k) => [.15 + k * .0105 + .02 * Math.sin(k * 1.7), .3 + .22 * Math.sin(k * .9) * Math.cos(k * .37)]), 1800);
await pen(0); await draw(Array.from({ length: 60 }, (_, k) => [.9 - k * .012, .5 + .25 * Math.sin(k * 1.3)]), 1500);
await js(`__dir.cursor.show = false`);
await T(3600);

// 4 选儿歌 + 三个小动物合唱
log('// 4 选儿歌');
await capOff(); await flash(); await click('#clear'); await demoTo(2); await pick('star', [0, 1, 2]); await sleep(150);
await cap('选一首儿歌', '童声、小猫、小鸡一起唱和声');
await T(9500);

// 5 伴奏跟着歌变：圆舞曲
log('// 5 伴奏跟着歌变');
await capOff(); await flash(); await click('#clear'); await demoTo(1); await pick('bday', [1, 2]); await sleep(150);
await cap('伴奏跟着歌变', '《生日快乐》自动变成三拍子圆舞曲');
await T(8500);

// 6 片尾
log('// 6 片尾');
await capOff();
t0 = await now();
await js(`__dir.title = { title: '涂鸦乐队', sub: '打开网页就能玩', sub2: '电脑 · iPad · 手机都可以', url: '${SITE}', t0: ${t0}, t1: 0 }`);
await js(`(() => { const c = window.__ac, g = c.__mix.gain; g.setValueAtTime(1, c.currentTime + 3); g.linearRampToValueAtTime(0, c.currentTime + 5); })()`);
await T(5400);

/* ---------- 停止并取回文件 ---------- */
log('/* ---------- 停止并取回文件');
await js(`new Promise(r => { __recorder.onstop = () => { window.__blob = new Blob(__chunks, { type: __type }); r(true); }; __recorder.stop(); })`);
// 大文件不走 DevTools 消息传回（会卡住），而是让 Chrome 自己“下载”到输出目录，等它报告下载完成再关
const type = await js('__type');
const file = type.includes('webm') ? OUT.replace(/\.mp4$/, '.webm') : OUT;
mkdirSync(dirname(file), { recursive: true });
const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise(r => bws.onopen = r);
const done = new Promise((ok, bad) => { bws.onmessage = m => { const d = JSON.parse(m.data); if (d.method === 'Browser.downloadProgress') { if (d.params.state === 'completed') ok(); if (d.params.state === 'canceled') bad(new Error('下载被取消')); } }; });
bws.send(JSON.stringify({ id: 1, method: 'Browser.setDownloadBehavior', params: { behavior: 'allow', downloadPath: dirname(file), eventsEnabled: true } }));
await sleep(300);
await js(`(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(__blob); a.download = ${JSON.stringify(basename(file))}; document.body.appendChild(a); a.click(); return true; })()`);
await done;
log('已保存：', file, ((await js('__blob.size')) / 1048576).toFixed(1) + ' MB');
bws.close();
ws.close(); chrome.kill();
await sleep(500); try { rmSync(profile, { recursive: true, force: true }); } catch {}
