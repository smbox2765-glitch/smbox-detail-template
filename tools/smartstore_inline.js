// 스마트스토어용 HTML 만들기: smartstore-raw.html의 <style> 규칙을 태그마다 style="..."로 옮긴다
// (스마트스토어 상세설명은 <style> 태그를 쓸 수 없음)
// 사용법: node tools/smartstore_inline.js <번호...>   → out/<번호>/smartstore.html
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.dirname(__dirname);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 860, height: 1000 } });
  for (const no of process.argv.slice(2)) {
    let raw = fs.readFileSync(path.join(ROOT, 'out', no, 'smartstore-raw.html'), 'utf8');
    // var(--색) 을 미리 실제 값으로 바꿈 (축약 속성 안의 var()는 브라우저가 개별 속성 값으로 알려 주지 않음)
    const vars = {};
    raw.replace(/(--[\w-]+):([^;}]+)/g, (_, k, v) => { vars[k] = v.trim(); });
    for (let i = 0; i < 3; i++) raw = raw.replace(/var\((--[\w-]+)\)/g, (m, k) => vars[k] ?? m);
    await page.setContent(raw, { waitUntil: 'domcontentloaded' });
    const html = await page.evaluate(() => {
      // 선택자 우선순위(아이디, 클래스·속성·가상클래스, 태그)
      const spec = (sel) => {
        const s = sel.replace(/::?[\w-]+(\([^)]*\))?/g, (m) => (m.startsWith('::') ? ' e' : ' .c'));
        return [(s.match(/#[\w-]+/g) || []).length, (s.match(/\.[\w-]+|\[[^\]]+\]/g) || []).length,
          (s.replace(/[#.][\w-]+|\[[^\]]+\]/g, ' ').match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length];
      };
      const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
      const rules = [];
      const vars = {};
      [...document.styleSheets[0].cssRules].forEach((r, order) => {
        if (!(r instanceof CSSStyleRule)) return;
        for (let i = 0; i < r.style.length; i++) {
          const k = r.style[i];
          if (k.startsWith('--')) vars[k] = r.style.getPropertyValue(k).trim();
        }
        r.selectorText.split(',').forEach((sel) => {
          sel = sel.trim();
          if (/::/.test(sel)) return; // 가상 요소는 옮길 수 없음
          rules.push({ sel, spec: spec(sel), order, style: r.style });
        });
      });
      const resolve = (v) => v.replace(/var\((--[\w-]+)\)/g, (_, k) => vars[k] || '');
      const root = document.querySelector('.smd');
      for (const el of [root, ...root.querySelectorAll('*')]) {
        const decl = {};
        rules.filter((r) => el.matches(r.sel))
          .sort((a, b) => cmp(a.spec, b.spec) || a.order - b.order)
          .forEach((r) => {
            for (let i = 0; i < r.style.length; i++) {
              const k = r.style[i];
              if (k.startsWith('--')) continue;
              const imp = r.style.getPropertyPriority(k) === 'important';
              if (decl[k] && decl[k].imp && !imp) continue;
              decl[k] = { v: resolve(r.style.getPropertyValue(k)), imp };
            }
          });
        const own = el.getAttribute('style') || '';
        const css = Object.entries(decl).map(([k, d]) => `${k}:${d.v}`).join(';');
        const merged = [css, resolve(own)].filter(Boolean).join(';');
        if (merged) el.setAttribute('style', merged); else el.removeAttribute('style');
      }
      return root.outerHTML;
    });
    fs.writeFileSync(path.join(ROOT, 'out', no, 'smartstore.html'), html);
    console.log(`${no} smartstore.html ${html.length.toLocaleString()}자`);
  }
  await browser.close();
})();
