// 스마트스토어(스마트에디터 ONE)용 자료 만들기
// 사용법: node tools/smartstore_pack.js <번호...>
//   먼저 SMARTSTORE=1 node build.js products/<번호>.json 으로 smartstore-raw.html을 만들어 둡니다
// 결과: out/<번호>/smartstore/NN.jpg  (모바일 레이아웃을 2배로 찍은 가로 860px 이미지, 섹션별·긴 것은 여백에서 나눔)
//       out/<번호>/smartstore/텍스트.txt (검색용으로 텍스트 칸에 붙여 넣을 문구)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.dirname(__dirname);
const common = JSON.parse(fs.readFileSync(path.join(ROOT, 'common.json'), 'utf8'));
const fdir = path.join(ROOT, 'node_modules/pretendard/dist/web/static/woff2');
const localFont = [['Regular', 400], ['Medium', 500], ['SemiBold', 600], ['Bold', 700], ['ExtraBold', 800]]
  .map(([n, w]) => `@font-face{font-family:'Pretendard';font-weight:${w};src:url('file://${fdir}/Pretendard-${n}.woff2') format('woff2')}`).join('');

const strip = (h = '') => String(h).replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

function text(p) {
  const L = [];
  L.push(`[${p.name}]`);
  if (p.tagline) L.push(p.tagline);
  L.push('');
  L.push('■ 사이즈 (가로×세로×높이, mm) / 주문 단위');
  for (const o of p.options) {
    let s = `- ${o.label}: ${o.size}`;
    if (o.inner) s += ` (내경 ${o.inner})`;
    if (o.fold) s += ` (꺾이기 전 ${o.fold})`;
    s += ` / ${o.unit}`;
    L.push(s);
  }
  if (p.usage) {
    L.push('');
    L.push(`■ ${strip(p.usage.place)}에서 ${strip(p.usage.how)} 사용돼요`);
    if (p.usage.desc) L.push(strip(p.usage.desc.replace(/\n/g, ' ')));
  }
  L.push('');
  L.push('■ 제품 특징');
  for (const f of p.features) L.push(`- ${strip(f.title)}: ${strip(String(f.desc).replace(/\n/g, ' '))}`);
  if (p.galleryNote) { L.push(''); L.push(`※ ${strip(p.galleryNote.replace(/\n/g, ' '))}`); }
  L.push('');
  L.push(`■ ${common.shipping.badge} 당일 발송 · 신명종합박스 파주공장 출고`);
  return L.join('\n') + '\n';
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 430, height: 1000 }, deviceScaleFactor: 2 });
  for (const no of process.argv.slice(2)) {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'products', `${no}.json`), 'utf8'));
    const dir = path.join(ROOT, 'out', no, 'smartstore');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const raw = fs.readFileSync(path.join(ROOT, 'out', no, 'smartstore-raw.html'), 'utf8')
      .replace('<style>', `<style>${localFont}html,body{margin:0}`);
    await page.setContent(raw, { waitUntil: 'networkidle', timeout: 120000 });
    await page.evaluate(() => document.fonts.ready);
    const secs = await page.$$('section.smd-sec');
    const shots = [];
    for (let i = 0; i < secs.length; i++) {
      const f = path.join(dir, `_sec${String(i + 1).padStart(2, '0')}.png`);
      await secs[i].screenshot({ path: f });
      shots.push(f);
    }
    // 긴 섹션은 여백 줄에서 나눠 jpg로 저장
    execFileSync('python3', [path.join(__dirname, 'split_tall.py'), dir, ...shots], { stdio: 'inherit' });
    fs.writeFileSync(path.join(dir, '텍스트.txt'), text(p));
    console.log(`${no} 스마트스토어 자료: ${fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).length}장 + 텍스트.txt`);
  }
  await browser.close();
})();
