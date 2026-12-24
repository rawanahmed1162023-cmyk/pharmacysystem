// phase18 runtime: exercise the REAL vendored qrcode.js and the REAL
// normalizeWhatsAppNumber extracted from index.html.
const fs = require('fs');
const path = require('path');
const root = process.cwd();

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('PASS', name);
  else { failures++; console.log('FAIL', name, extra || ''); }
}

// --- the vendored library generates a real QR matrix ---
const libSrc = fs.readFileSync(path.join(root, 'qrcode.js'), 'utf8');
const ctx = {};
new Function('self', libSrc + '\nself.qrcode = qrcode;')(ctx);
const qrcode = ctx.qrcode;
check('qrcode library loads', typeof qrcode === 'function');

const url = 'https://wa.me/201012345678?text=' +
  encodeURIComponent('طلب دواء:\nالاسم: \nالدواء: \nالكمية: ');
let qr = null;
for (const t of [0, 12, 16, 20, 24, 28, 32, 36, 40]) {
  try { const c = qrcode(t, 'M'); c.addData(url); c.make(); qr = c; break; }
  catch (e) { /* try bigger */ }
}
check('QR generated for the wa.me order link', !!qr);
if (qr) {
  const n = qr.getModuleCount();
  check('module matrix is square and sane (21..177)', n >= 21 && n <= 177 && qr.isDark(0, 0) === true, 'n=' + n);
  check('finder pattern present (dark corners)',
    qr.isDark(0, 0) && qr.isDark(n - 1, 0) && qr.isDark(0, n - 1));
  // render a PNG for visual inspection
  const scale = 8, quiet = 4;
  const size = (n + quiet * 2) * scale;
  const zlib = require('zlib');
  function crc32(buf) {
    let table = crc32.t;
    if (!table) { table = crc32.t = []; for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[i] = c >>> 0; } }
    let c = 0xFFFFFFFF;
    for (const b of buf) c = table[(c ^ b) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  }
  const raw = Buffer.alloc(size * (size + 1));
  for (let y = 0; y < size; y++) {
    const rowOff = y * (size + 1);
    raw[rowOff] = 0;
    const my = Math.floor(y / scale) - quiet;
    for (let x = 0; x < size; x++) {
      const mx = Math.floor(x / scale) - quiet;
      const dark = mx >= 0 && my >= 0 && mx < n && my < n && qr.isDark(my, mx);
      raw[rowOff + 1 + x] = dark ? 0 : 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  fs.writeFileSync(path.join(root, 'tests', 'phase18_sample_qr.png'), png);
  console.log('QR PNG written, modules =', n);
}

// --- normalizeWhatsAppNumber cases ---
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced ' + name);
}
const normalize = new Function(
  extractFn(html, 'normalizeWhatsAppNumber') + '\nreturn normalizeWhatsAppNumber;'
)();
const cases = [
  ['01012345678', '201012345678'],
  ['+20 101 234 5678', '201012345678'],
  // دفعة الإعدادات: صيغتان فقط — محلي ببادئة موجودة أو
  // دولي 20 بلا صفر بعدها؛ دولة+صفر وزيادة وبادئة ميتة
  // مرفوضة بدل QR لرقم غير موجود.
  ['00201012345678', ''],
  ['1012345678', ''],
  ['+20 01012345678', ''],
  ['010123456789', ''],
  ['01312345678', ''],
  ['+20 1312345678', ''],
  ['01112345678', '201112345678'],
  ['01512345678', '201512345678'],
  ['+20-121-234-5678', '201212345678'],
  ['201012345678', '201012345678'],
  ['0101 234 5678', '201012345678'],
  ['', ''],
  ['123', ''],
  ['abc', ''],
  [null, '']
];
for (const [input, expected] of cases) {
  check('normalize ' + JSON.stringify(input) + ' -> ' + expected,
    normalize(input) === expected, 'got ' + normalize(input));
}

console.log(failures === 0 ? 'ALL QR CHECKS PASSED' : failures + ' QR CHECKS FAILED');
process.exit(failures === 0 ? 0 : 1);
