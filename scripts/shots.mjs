// 公式サイトの画面の画像を作り直す（デモ・制作見本の縮小画像、端末の枠に入れる画面）と、確認用の全ページの画像を撮る。
//
// 使い方（リポジトリの直下で）:
//   npm install --no-save playwright && npx playwright install chromium   # 初回だけ
//   node scripts/shots.mjs            # assets/img/shots/ の画像を作り直す
//   node scripts/shots.mjs --review   # 上に加えて、全ページをスマホ幅・PC幅で撮って shots-review/ に置く（コミットしない）
//
// 制作見本の写真（web/samples/*/img/）を差し替えたら、必ず実行して縮小画像をそろえる。
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'assets/img/shots');
const REVIEW = path.join(ROOT, 'shots-review');
const PORT = 8790;
const HOST = '127.0.0.1';
const B = `http://${HOST}:${PORT}/ohkun/`;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (!p.startsWith('/ohkun/')) { res.writeHead(404); return res.end(); }
  const relative = p.slice('/ohkun/'.length);
  if (relative.split(/[\\/]/).some(part => part.startsWith('.'))) { res.writeHead(404); return res.end(); }
  p = path.join(ROOT, relative);
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(ROOT + path.sep) || !fs.existsSync(p)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});

async function act(name, p) {
  const w = ms => p.waitForTimeout(ms);
  if (name === 'order') { await p.click('[data-sample="hand"]'); await p.click('#ordRun'); await w(1500); for (const b of await p.$$('[data-ok]')) await b.check(); }
  if (name === 'chat') {
    for (const q of ['駐車場はありますか', 'この歯は抜いたほうがいい？', '予約したい']) { await p.fill('#chatInput', q); await p.press('#chatInput', 'Enter'); await w(700); }
    const c = await p.$$('.chips button'); if (c.length > 5) { await c[c.length - 6].click(); await w(700); }
  }
  if (name === 'phone') { await p.click('#callPick button:nth-child(3)'); await p.click('#callPlay'); await w(800); await p.click('#callSkip'); await w(1200); }
  if (name === 'search') { await p.click('[data-q]'); await w(300); }
  if (name === 'training') { await p.click('#trSample'); await w(300); }
}

async function settle(p) {
  await p.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 40)); }
    window.scrollTo(0, 0);
    await document.fonts.ready;
  });
  await p.waitForTimeout(300);
}

async function main() {
  const review = process.argv.includes('--review');
  fs.mkdirSync(OUT, { recursive: true });
  await new Promise(r => server.listen(PORT, HOST, r));
  const br = await chromium.launch();
  const hide = '.okun-bar,header,.m-cta,.okc{display:none!important}';

  // 制作見本: パソコン（1280×800）とスマートフォン（390×780、2倍）
  for (const n of ['cafe', 'salon', 'reform']) {
    for (const [w, h, s, tag] of [[1280, 800, 1, 'pc'], [390, 780, 2, 'sp']]) {
      const ctx = await br.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: s });
      const p = await ctx.newPage();
      await p.goto(`${B}web/samples/${n}/`, { waitUntil: 'networkidle' });
      await p.addStyleTag({ content: '.okun-bar{display:none!important}' });
      await settle(p);
      await p.screenshot({ path: `${OUT}/sample-${n}-${tag}.jpg`, type: 'jpeg', quality: 82 });
      await ctx.close();
    }
  }

  // デモ: 操作した後の画面を 16:10 で切り抜く
  for (const n of ['order', 'estimate', 'chat', 'phone', 'search', 'forecast', 'training']) {
    const ctx = await br.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    await p.goto(`${B}ai/demo/${n}/`, { waitUntil: 'networkidle' });
    await act(n, p);
    await p.addStyleTag({ content: hide });
    const el = await p.$(n === 'training' ? '.pair' : '.stage');
    await el.scrollIntoViewIfNeeded();
    const b0 = await el.boundingBox();
    const sy = await p.evaluate(() => scrollY);
    // 研修の比較欄は枠が無いので、左右に余白を付けて切り抜く。fullPage で、画面の下にはみ出す分も 16:10 で撮る
    const pad = n === 'training' ? 24 : 0;
    const box = { x: b0.x - pad, y: b0.y + sy - pad, width: b0.width + pad * 2 };
    await p.screenshot({ path: `${OUT}/demo-${n}-pc.jpg`, type: 'jpeg', quality: 82, fullPage: true, clip: { x: box.x, y: box.y, width: box.width, height: Math.round(box.width * 0.625) } });
    await ctx.close();
  }

  // AIチャットのスマートフォン表示（端末の枠に入れる用）
  {
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    await p.goto(`${B}ai/demo/chat/`, { waitUntil: 'networkidle' });
    await act('chat', p);
    await p.addStyleTag({ content: hide + '.chat{margin:0!important;border-radius:0!important;box-shadow:none!important;height:760px!important;border:0!important}' });
    const el = await p.$('.chat');
    await el.scrollIntoViewIfNeeded();
    await el.screenshot({ path: `${OUT}/demo-chat-sp.jpg`, type: 'jpeg', quality: 82 });
    await ctx.close();
  }

  // 確認用: 全ページ
  if (review) {
    fs.mkdirSync(REVIEW, { recursive: true });
    const sm = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
    const urls = [...sm.matchAll(/<loc>https:\/\/ohkun1121-del\.github\.io\/ohkun\/(.*?)<\/loc>/g)].map(m => m[1]);
    urls.push('web/samples/cafe/', 'web/samples/salon/', 'web/samples/reform/', '404.html');
    for (const [w, tag] of [[1280, 'pc'], [375, 'sp']]) {
      const ctx = await br.newContext({ viewport: { width: w, height: 900 } });
      for (const u of urls) {
        const p = await ctx.newPage();
        const errs = [];
        p.on('pageerror', e => errs.push(e.message));
        await p.goto(B + u, { waitUntil: 'networkidle' });
        await p.addStyleTag({ content: '.m-cta,.okc{display:none!important}' }); // 全体を撮ると画面下の固定ボタンが途中に写るため隠す
        await settle(p);
        const sw = await p.evaluate(() => document.documentElement.scrollWidth);
        const name = (u || 'top').replace(/\/$/, '').replace(/\//g, '_') || 'top';
        await p.screenshot({ path: `${REVIEW}/${tag}-${name}.png`, fullPage: true });
        console.log(tag, u || '/', sw > w ? `横にはみ出し ${sw}px` : 'OK', errs.length ? `エラー: ${errs.join(' | ')}` : '');
        await p.close();
      }
      await ctx.close();
    }
  }
  await br.close();
  server.close();
  console.log('画像を作り直した:', path.relative(ROOT, OUT));
}

main().catch(e => { console.error(e); server.close(); process.exit(1); });
