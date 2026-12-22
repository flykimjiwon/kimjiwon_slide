#!/usr/bin/env node
/* 강의 덱을 "작지만 흐리지 않은" PDF 한 파일로 만든다(16:9, 장당 1쪽). 설명은 도구/PDF_만들기.md.
   node 도구/pdf_만들기.cjs [덱 폴더 …] [--mb 18] [-o 파일.pdf]
   덱 폴더를 안 주면 02_슬라이드/day1 · day2 를 차례로 만든다. 결과는 04_제출용_PDF/<폴더 이름>_강의자료.pdf.
   방식: 1920×1080 화면을 1.25배(2400×1350)로 찍고 → JPEG(4:4:4)로 줄여 → PDF에 그대로 넣는다.
   목표 용량(--mb, 기본 18)에 처음 들어오는 (가로, 품질)을 위에서부터 고른다 — 작은 한글은 품질보다 해상도가 중요하다.
   글자는 그림이 된다(검색 · 복사 불가). lecture-deck-kit/export_pdf.cjs(PNG 그대로, 용량 큼)는 고치지 않고 둔다. */
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_PW = path.join(os.homedir(), 'Desktop/kimjiwon/techai/techai/web/node_modules/playwright');
if (!process.env.PW_PATH && fs.existsSync(DEFAULT_PW)) process.env.PW_PATH = DEFAULT_PW;
const { load, deckUrl } = require('/Users/kimjiwon/Desktop/sesac-lecture-2026-12/도구/lecture-deck-kit/scripts/_pw.cjs');

function loadSharp() {
  const tries = [process.env.SHARP_PATH, 'sharp', process.env.PW_PATH && path.join(path.dirname(process.env.PW_PATH), 'sharp')].filter(Boolean);
  for (const t of tries) { try { return require(t); } catch (_) {} }
  console.error('sharp 를 찾지 못했어요. SHARP_PATH=<…/node_modules/sharp> 로 알려 주세요.'); process.exit(2);
}
const sharp = loadSharp();

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const TARGET_MB = Number(opt('--mb', '18'));
const OUT = opt('-o');
const decks = args.length ? args : ['02_슬라이드/day1', '02_슬라이드/day2'].map(d => path.join(ROOT, d));
const VIEW = { width: 1920, height: 1080 }, DPR = 1.25;                       // 찍는 크기 2400×1350
const LADDER = [[2400, 88], [2200, 86], [2000, 86], [1800, 85], [1600, 85]];  // (가로, JPEG 품질)
const PAGE = [960, 540];                                                     // PDF 쪽 크기(pt) = 1280×720 px

async function capture(browser, dir) {
  const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: DPR });
  await page.goto(process.env.DECK_URL, { waitUntil: 'load' }); await page.waitForTimeout(1200);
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
  return shots;
}

async function encode(shots, width, quality) {
  const out = [];
  for (const png of shots) {
    const { data, info } = await sharp(png).flatten({ background: '#ffffff' }).resize({ width, withoutEnlargement: true, kernel: 'lanczos3' })
      .jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer({ resolveWithObject: true });
    out.push({ buf: data, w: info.width, h: info.height });
  }
  return out;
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
  const { chromium } = load();
  const browser = await chromium.launch();
  for (const d of decks) {
    const dir = path.resolve(d), name = path.basename(dir);
    const file = OUT && decks.length === 1 ? path.resolve(OUT) : path.join(ROOT, '04_제출용_PDF', `${name}_강의자료.pdf`);
    console.log(`[${name}]`);
    const shots = await capture(browser, dir);
    let pick = null;
    for (const [w, q] of LADDER) {
      const imgs = await encode(shots, w, q);
      const mb = imgs.reduce((a, b) => a + b.buf.length, 0) / 1048576;
      console.log(`  가로 ${w}px · 품질 ${q} → ${mb.toFixed(1)} MB`);
      pick = { imgs, w, q }; if (mb <= TARGET_MB) break;
    }
    writePdf(file, pick.imgs);
    const mb = fs.statSync(file).size / 1048576;
    console.log(`  PDF: ${file}  (${shots.length}쪽 · 가로 ${pick.w}px · 품질 ${pick.q} · ${mb.toFixed(1)} MB${mb > TARGET_MB ? ` — 목표 ${TARGET_MB} MB 넘음, --mb 로 조정` : ''})`);
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
