import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const root = process.argv.includes('--alignment') ? '.local/qa/alignment/' : '.local/qa/premium/';
const list = (dir) => JSON.parse(readFileSync(root + dir + '/report.json', 'utf8'));
const before = list('before'),
  after = list('after');
const names = [...new Set(after.map((x) => x.name))].sort((a, b) =>
    a === 'login' ? -1 : b === 'login' ? 1 : a.localeCompare(b),
  ),
  sizes = [...new Set(after.map((x) => x.width))];
const checks = process.argv.includes('--alignment')
  ? JSON.parse(readFileSync(root + 'alignment.json', 'utf8'))
  : [];
const notes = checks.length
  ? '<div style="padding:12px 16px">Đăng nhập · ' +
    checks.length +
    ' lượt đo · Sai lệch tâm lớn nhất ' +
    Math.max(...checks.map((x) => Math.abs(x.b.cy - x.i.cy))).toFixed(4) +
    ' px · ' +
    before.length +
    ' ảnh trước và ' +
    after.length +
    ' ảnh sau · <a href="../alignment.json">Số đo chi tiết</a></div>'
  : '';
mkdirSync(root + 'comparison', { recursive: true });
writeFileSync(
  root + 'comparison/index.html',
  `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chouvie · So sánh QA</title>
<style>body{margin:0;background:#f7f5f1;color:#121e32;font:15px system-ui}header{padding:16px;position:sticky;top:0;background:#121e32;color:white}select{padding:8px;border-radius:6px;margin-left:16px}main{display:flex;justify-content:center;gap:16px}section{min-width:0}img{max-width:100%}a{color:inherit}@media(max-width:760px){main{display:block}}</style>
<header>Chouvie · QA <select aria-label="Màn hình" id="page">${names.map((n) => '<option>' + n + '</option>').join('')}</select><select aria-label="Chiều rộng" id="size">${sizes.map((n) => '<option>' + n + '</option>').join('')}</select> px</header>${notes}<main></main><footer style="padding:16px">Nhấn vào ảnh để xem kích thước thật. Dữ liệu QA có thể khác giữa các lần chụp.</footer>
<script>const old=${JSON.stringify(before.map((x) => x.name))};function render(){const file=size.value+'-'+page.value.replaceAll('/','_')+'.png';document.querySelector('main').innerHTML=['before','after'].map(d=>'<section><h3>'+(d==='before'?'Trước':'Sau')+'</h3>'+(d==='before'&&!old.includes(page.value)?'Màn hình mới':'<a href="../'+d+'/'+file+'"><img src="../'+d+'/'+file+'"></a>')+'</section>').join('')}document.onchange=render;render()</script></html>`,
);
