// Đóng gói dữ liệu để chuyển sang máy khác, có mã hoá (AES-256-GCM, khoá sinh từ mật khẩu bằng scrypt).
// Gói chứa phiên đăng nhập Zalo và dữ liệu nhóm: không đẩy lên kho mã nguồn công khai.
//
//   Đóng (tắt tool trước):  node chuyen-may/goi-du-lieu.mjs dong <file gói> <đường dẫn> [đường dẫn...]
//   Mở:                     node chuyen-may/goi-du-lieu.mjs mo <file gói>
//
// Chạy ở thư mục gốc dự án. Lúc đóng, mật khẩu được tạo ngẫu nhiên và in ra một lần.
// Lúc mở, nhập mật khẩu khi được hỏi, hoặc đặt sẵn biến môi trường GOI_MAT_KHAU.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { gunzipSync, gzipSync } from 'node:zlib';

const MAGIC = Buffer.from('SODIEM1\n');
const root = process.cwd();
const key = (password, salt) => scryptSync(password, salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
const fail = (text) => {
  console.error(text);
  process.exit(1);
};

/** Đường dẫn phải nằm trong thư mục dự án, để gói lạ không ghi đè được file ở chỗ khác. */
function inside(path) {
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail(`Đường dẫn nằm ngoài dự án: ${path}`);
  return { full, rel: rel.split(sep).join('/') };
}

function list(path) {
  const { full, rel } = inside(path);
  if (!existsSync(full)) fail(`Không thấy ${path}`);
  return statSync(full).isDirectory() ? readdirSync(full).flatMap((n) => list(join(path, n))) : [{ full, rel }];
}

const [mode, file, ...paths] = process.argv.slice(2);

if (mode === 'dong' && file && paths.length > 0) {
  const files = paths.flatMap(list);
  // Còn file -wal nghĩa là tool chưa tắt hẳn: chép lúc này có thể thiếu tin.
  const open = files.find((f) => f.rel.endsWith('.db-wal') && statSync(f.full).size > 0);
  if (open) fail(`Tool còn đang chạy (${open.rel}). Tắt tool rồi đóng gói lại.`);
  if (existsSync(file)) fail(`Đã có ${file}, không ghi đè.`);
  const body = gzipSync(JSON.stringify(files.map((f) => ({ path: f.rel, data: readFileSync(f.full).toString('base64') }))));
  const password = randomBytes(24).toString('base64url');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(password, salt), iv);
  const sealed = Buffer.concat([cipher.update(body), cipher.final()]);
  writeFileSync(file, Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), sealed]), { mode: 0o600 });
  console.log(`Đã đóng ${files.length} file vào ${file}\nMật khẩu mở gói (gửi riêng, không để cùng chỗ với gói): ${password}`);
} else if (mode === 'mo' && file && paths.length === 0) {
  const raw = readFileSync(file);
  if (!raw.subarray(0, 8).equals(MAGIC)) fail('Đây không phải gói dữ liệu của tool.');
  let password = process.env.GOI_MAT_KHAU;
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    password = (await rl.question('Mật khẩu mở gói: ')).trim();
    rl.close();
  }
  let files;
  try {
    const d = createDecipheriv('aes-256-gcm', key(password, raw.subarray(8, 24)), raw.subarray(24, 36), { authTagLength: 16 });
    d.setAuthTag(raw.subarray(36, 52));
    files = JSON.parse(gunzipSync(Buffer.concat([d.update(raw.subarray(52)), d.final()])).toString('utf8'));
  } catch {
    fail('Sai mật khẩu hoặc gói bị hỏng.');
  }
  const targets = files.map((f) => ({ ...inside(f.path), data: f.data }));
  const clash = targets.filter((t) => existsSync(t.full));
  if (clash.length > 0) fail(`Đã có sẵn, không ghi đè:\n${clash.map((t) => `  ${t.rel}`).join('\n')}`);
  for (const t of targets) {
    mkdirSync(dirname(t.full), { recursive: true });
    writeFileSync(t.full, Buffer.from(t.data, 'base64'), { mode: 0o600 });
  }
  console.log(`Đã mở ${targets.length} file:\n${targets.map((t) => `  ${t.rel}`).join('\n')}`);
} else {
  fail('Cách dùng:\n  node chuyen-may/goi-du-lieu.mjs dong <file gói> <đường dẫn> [đường dẫn...]\n  node chuyen-may/goi-du-lieu.mjs mo <file gói>');
}
