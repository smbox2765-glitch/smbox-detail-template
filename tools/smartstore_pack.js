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
  // 손님에게도 보이는 짧은 요약 (상품명·사이즈·수량·가격·사용처)
  const L = ['[상품 정보 요약]', `상품명: ${strip(p.name)}`];
  const one = p.options.length === 1;
  L.push(one ? '사이즈 · 수량 · 가격' : '옵션별 사이즈 · 수량 · 가격');
  for (const o of p.options) {
    let s = `- ${one ? '' : strip(o.label) + ': '}${o.size}${/[a-z]/i.test(o.size) ? '' : 'mm'}`;
    if (o.inner) s += ` (내경 ${o.inner})`;
    if (o.fold) s += ` (꺾이기 전 ${o.fold})`;
    s += ` / ${o.unit} ${o.price}`;
    if (o.unitPrice && o.unitPrice !== '-') s += ` (개당 ${o.unitPrice})`;
    L.push(s);
  }
  if (p.usage) L.push(`사용처: ${strip(p.usage.place)} / ${strip(p.usage.how).replace(/으로$|로$/, '')}`);
  if (p.galleryNote) L.push(`※ ${strip(p.galleryNote.replace(/\n/g, ' '))}`);
  return L.join('\n') + '\n';
}

if (process.env.TEXT_ONLY) {
  for (const no of process.argv.slice(2)) {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'products', `${no}.json`), 'utf8'));
    fs.writeFileSync(path.join(ROOT, 'out', no, 'smartstore', '텍스트.txt'), text(p));
  }
  process.exit(0);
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
