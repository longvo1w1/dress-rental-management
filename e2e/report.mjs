import sharp from 'sharp';
import { readFileSync, writeFileSync } from 'node:fs';
const dir = '.local/visual/';
const report = (k) => JSON.parse(readFileSync(dir + k + '/report.json', 'utf8'));
const before = report('reference'),
  after = report('shop');
let html =
  '<meta charset="utf-8"><title>Đối chiếu V2</title><style>body{font:16px system-ui;background:#eee;margin:20px}section{display:flex;gap:12px}img{max-width:100%}a{width:49%}h2{margin-top:40px}</style><h1>V2 gốc (trái) · Thuê váy (phải)</h1><p>Tỉ lệ điểm ảnh khác màu trên 20 mức RGB. Bao gồm cả thay đổi nội dung và điều hướng.</p>';
const images = [];
for (const a of after) {
  const b = before.find((b) => b.width === a.width && b.key === a.key);
  const file = a.key + '-' + a.width + '.png',
    paths = ['reference/' + file, 'shop/' + file];
  const [left, right] = await Promise.all(
    paths.map((p) =>
      sharp(dir + p)
        .removeAlpha()
        .raw()
        .toBuffer(),
    ),
  );
  let diff = 0;
  for (let i = 0; i < left.length; i += 3)
    if ([0, 1, 2].some((j) => Math.abs(left[i + j] - right[i + j]) > 20)) diff++;
  const pct = ((300 * diff) / left.length).toFixed(2);
  console.log(a.width, a.key, pct, a.overflow, a.failures.length);
  html +=
    '<h2>' +
    a.key +
    ' · ' +
    a.width +
    'px · ' +
    pct +
    '%</h2><p>' +
    b.heading +
    ' → ' +
    a.heading +
    '</p><section>' +
    paths.map((p) => '<a href="' + p + '"><img src="' + p + '"/></a>').join('') +
    '</section>';
  if (a.width === 1440)
    for (const p of paths)
      images.push({
        input: await sharp(dir + p)
          .resize(240, 160)
          .png()
          .toBuffer(),
        left: (images.length % 4) * 240,
        top: Math.floor(images.length / 4) * 160,
      });
}
writeFileSync(dir + 'index.html', html);
await sharp({ create: { width: 960, height: 1120, channels: 3, background: 'white' } })
  .composite(images)
  .png()
  .toFile(dir + 'sheet.png');
if (after.length !== 26 || after.some((x) => x.overflow || x.failures.length)) process.exitCode = 1;
