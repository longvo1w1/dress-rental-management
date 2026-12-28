import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const root = '.local/qa/premium/';
const list = (dir) => JSON.parse(readFileSync(root + dir + '/report.json', 'utf8'));
const before = list('before'),
  after = list('after');
const names = [...new Set(after.map((x) => x.name))],
  sizes = [...new Set(after.map((x) => x.width))];
mkdirSync(root + 'comparison', { recursive: true });
writeFileSync(
  root + 'comparison/index.html',
  `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chouvie · So sánh QA</title>
<style>body{margin:0;background:#f7f8f7;color:#183b36;font:15px system-ui}header{padding:16px;position:sticky;top:0;background:#183b36;color:white}select{padding:8px;border-radius:6px;margin-left:16px}main{display:flex;justify-content:center;gap:16px}section{min-width:0}img{max-width:100%}a{color:inherit}@media(max-width:760px){main{display:block}}</style>
<header>Chouvie · QA <select aria-label="Màn hình" id="page">${names.map((n) => '<option>' + n + '</option>').join('')}</select><select aria-label="Chiều rộng" id="size">${sizes.map((n) => '<option>' + n + '</option>').join('')}</select> px</header><main></main>
<script>const old=${JSON.stringify(before.map((x) => x.name))};function render(){const file=size.value+'-'+page.value.replaceAll('/','_')+'.png';document.querySelector('main').innerHTML=['before','after'].map(d=>'<section><h3>'+(d==='before'?'Trước':'Sau')+'</h3>'+(d==='before'&&!old.includes(page.value)?'Màn hình mới':'<a href="../'+d+'/'+file+'"><img src="../'+d+'/'+file+'"></a>')+'</section>').join('')}document.onchange=render;render()</script></html>`,
);
