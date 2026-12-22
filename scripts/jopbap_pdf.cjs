#!/usr/bin/env node
/* 조팝AI 공유용(모자이크) 덱을 PDF 한 파일로 만든다(16:9, 장당 1쪽).
     python3 scripts/build_jopbap_share.py   # 먼저 공유용 판을 맞추고
     node scripts/jopbap_pdf.cjs             # jopbap/share/jopbap-ai.pdf 를 새로 만든다
   옵션: [--mb 18] 목표 용량  [-o 파일.pdf] 다른 곳에 저장
   필요한 것: Playwright(아래에서 찾고, 없으면 PW_PATH=…/node_modules/playwright), python3 + Pillow(공유용 스크립트와 같음).
   로컬 서버는 스스로 잠깐 띄웠다 닫는다.
   방식: 1920×1080 화면을 1.25배(2400×1350)로 찍고 → JPEG(4:4:4)로 줄여 → PDF에 그대로 넣는다.
   목표 용량에 처음 들어오는 (가로, 품질)을 위에서부터 고른다 — 작은 한글은 품질보다 해상도가 중요하다.
   글자와 링크는 그림이 된다(검색 · 복사 · 클릭 불가). */
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), cp = require('child_process');
const ROOT = path.resolve(__dirname, '..');

function loadPlaywright() {
  const home = os.homedir();
  const tries = [process.env.PW_PATH, 'playwright', path.join(home, 'korea-relationship-simulator/node_modules/playwright'),
    path.join(home, 'Desktop/kimjiwon/techai/techai/web/node_modules/playwright')].filter(Boolean);
  for (const t of tries) { try { return require(t); } catch (_) {} }
  console.error('Playwright 를 찾지 못했어요. PW_PATH=<…/node_modules/playwright> 로 알려 주세요.'); process.exit(2);
}

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const TARGET_MB = Number(opt('--mb', '18'));
const OUT = path.resolve(opt('-o', path.join(ROOT, 'jopbap/share/jopbap-ai.pdf')));
if (args.length || !(TARGET_MB > 0)) { console.error('쓰는 법: node scripts/jopbap_pdf.cjs [--mb 18] [-o 파일.pdf]'); process.exit(2); }
const VIEW = { width: 1920, height: 1080 }, DPR = 1.25;                       // 찍는 크기 2400×1350
const LADDER = [[2400, 88], [2200, 86], [2000, 86], [1800, 85], [1600, 85]];  // (가로, JPEG 품질)
const PAGE = [960, 540];                                                     // PDF 쪽 크기(pt) = 1280×720 px

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.woff2': 'font/woff2' };
function serve() {                       // 덱이 /jopbap/… 절대 주소를 써서 file:// 로는 그림이 깨진다
  const server = http.createServer((q, r) => {
    let f;
    try { f = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); } catch (_) { r.writeHead(400).end(); return; }
    if (f.endsWith(path.sep)) f = path.join(f, 'index.html');
    if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404).end(); return; }
    r.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Content-Length': fs.statSync(f).size });
    fs.createReadStream(f).on('error', () => r.destroy()).pipe(r);
  });
  return new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', () => ok(server)));
}

async function capture(browser, url) {
  const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: DPR });
  const bad = [];
  page.on('response', r => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
  page.on('pageerror', e => bad.push(e.message));
  await page.goto(url, { waitUntil: 'load' }); await page.waitForTimeout(1200);
  await page.addStyleTag({ content: '.slide,.slide *{transition:none!important;animation:none!important}.controls,.hint,.notes,.progress,.toolbar,[class*="toolbar"],#toolbar-toggle,.ai-layout{display:none!important}' });
  await page.evaluate(() => { document.documentElement.classList.add('bar-hidden'); window.dispatchEvent(new Event('resize')); });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.evaluate(() => document.querySelectorAll('video').forEach(v => v.removeAttribute('controls')));
  await page.addStyleTag({ content: '.zoom-tag,.photo-edit,.pdf-down{display:none!important}' });
  await page.waitForTimeout(400);
  const n = await page.evaluate(() => document.querySelectorAll('.slide').length);
  const shots = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(350); }
    await page.evaluate(() => Promise.all([...document.querySelectorAll('.slide.active img')].map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; }))));
    shots.push(await page.locator('.slide.active').first().screenshot({ type: 'png' }));
    process.stdout.write(`\r  찍는 중 ${i + 1}/${n}`);
  }
  await page.close(); process.stdout.write('\n');
  if (!n || bad.length) throw new Error(`덱에 문제가 있어 PDF 를 만들지 않았어요(${n}장):\n  ${bad.join('\n  ')}`);
  return shots;
}

const PIL = `
import sys
from PIL import Image
w, q = int(sys.argv[2]), int(sys.argv[3])
for i in range(int(sys.argv[4])):
    im = Image.open(f"{sys.argv[1]}/{i}.png").convert("RGB")
    if im.width > w: im = im.resize((w, round(w * im.height / im.width)), Image.LANCZOS)
    im.save(f"{sys.argv[1]}/{i}.jpg", quality=q, subsampling=0, optimize=True, progressive=True)
    print(im.width, im.height)
`;
function encode(tmp, n, width, quality) {
  const out = cp.execFileSync('python3', ['-c', PIL, tmp, width, quality, n].map(String), { encoding: 'utf8' });
  return out.trim().split('\n').map((l, i) => { const [w, h] = l.split(' ').map(Number); return { buf: fs.readFileSync(path.join(tmp, `${i}.jpg`)), w, h }; });
}

function writePdf(file, imgs) {          // JPEG 를 다시 압축하지 않고 그대로 넣는 최소 PDF
  const [PW, PH] = PAGE, chunks = [], xref = []; let off = 0;
  const push = b => { if (typeof b === 'string') b = Buffer.from(b, 'latin1'); chunks.push(b); off += b.length; };
  const obj = (id, parts) => { xref[id] = off; push(`${id} 0 obj\n`); [].concat(parts).forEach(push); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const N = imgs.length, total = 3 + 3 * N;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${N} /Kids [${imgs.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] >>`);
  imgs.forEach((im, i) => {
    const p = 3 + 3 * i, cs = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`);
    obj(p + 1, `<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`);
    obj(p + 2, [`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.buf.length} >>\nstream\n`, im.buf, '\nendstream']);
  });
  const start = off;
  push(`xref\n0 ${total}\n0000000000 65535 f \n` + xref.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join(''));
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat(chunks));
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jopbap-pdf-'));
  let server, browser;
  try {
    server = await serve();
    browser = await loadPlaywright().chromium.launch();
    const shots = await capture(browser, `http://127.0.0.1:${server.address().port}/jopbap/share/`);
    shots.forEach((b, i) => fs.writeFileSync(path.join(tmp, `${i}.png`), b));
    let pick = null;
    for (const [w, q] of LADDER) {
      const imgs = encode(tmp, shots.length, w, q);
      const mb = imgs.reduce((a, b) => a + b.buf.length, 0) / 1048576;
      console.log(`  가로 ${w}px · 품질 ${q} → ${mb.toFixed(1)} MB`);
      pick = { imgs, w, q }; if (mb <= TARGET_MB) break;
    }
    writePdf(OUT, pick.imgs);
    const mb = fs.statSync(OUT).size / 1048576;
    console.log(`PDF: ${OUT}  (${shots.length}쪽 · 가로 ${pick.w}px · 품질 ${pick.q} · ${mb.toFixed(1)} MB${mb > TARGET_MB ? ` — 목표 ${TARGET_MB} MB 넘음, --mb 로 조정` : ''})`);
  } finally {
    if (browser) await browser.close();
    if (server) server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e.message || e); process.exit(1); });
