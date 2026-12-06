#!/usr/bin/env node
/**
 * xlsmart-esim.js — CLI order eSIM Smartfren (XLSMART) tanpa dependensi.
 *
 * STATUS M0 (7 Des 2026): kerangka + probe live. Endpoint dipetakan dari HAR
 * pilihsim 6 Des 2026 (lihat docs/api-endpoints-from-har.md), TAPI semua
 * respons di HAR itu disanitasi (kosong) dan probe live 7 Des 2026
 * membuktikan: products-v6, numbers, hello, authucms semuanya menolak
 * tanpa token reCAPTCHA — HTTP 403 {"message":"CAPTCHA token is required"}.
 * Jadi TIDAK ADA satu pun endpoint bisnis yang terverifikasi bisa dipanggil
 * CLI tanpa token captcha segar dari sesi browser. Fungsi di bawah ini
 * memanggil endpoint sesuai bentuk request di HAR, tapi ditandai
 * UNVERIFIED sampai ada panggilan live yang berhasil.
 *
 * Cara kerja token captcha (sementara, sampai ada cara lebih baik):
 * buka https://www.smartfren.com/starterpack/pilihsim di browser, biarkan
 * reCAPTCHA jalan, salin nilai header `captcha-token` dari request
 * /api/products-v6 di DevTools Network, lalu pakai:
 *   --captcha-token <token>   atau env XLSMART_CAPTCHA_TOKEN=<token>
 * Token berumur pendek dan terikat sesi browser — jangan disimpan di file.
 * CLI TIDAK PERNAH mencoba menyelesaikan captcha sendiri.
 *
 * Alur (dari HAR): paket -> cari nomor -> register-contact -> purchase-order
 *   -> payment-options -> payment-order (QRIS) -> polling payment-status
 *   -> payment-result -> redirect /activation/?key=... (web) ->
 *   verifikasi identitas + liveness (VIDA) -> mdn-list.
 * QR eSIM TIDAK keluar langsung setelah bayar: di HAR, setelah
 * payment-result user diarahkan ke alur aktivasi web (KTP/Dukcapil +
 * biometric/liveness). Tidak ada endpoint ambil-QR-eSIM yang ditemukan di
 * HAR — `esim` di CLI ini sengaja gagal jujur (TODO), bukan pura-pura jalan.
 *
 * Pemakaian:
 *   node xlsmart-esim.js packages [--captcha-token T] [--json]
 *   node xlsmart-esim.js numbers --package DOBUNL5G7DE [--search 1333]
 *       [--captcha-token T] [--json]
 *   node xlsmart-esim.js order --package DOBUNL5G7DE --mdn 62881xxxxxxxxx
 *       --name "Nama Contoh" --email "contoh@example.com"
 *       [--alt-number 0812xxxxxxxxx] --captcha-token T --confirm [--json]
 *   node xlsmart-esim.js status --reference <ref dari payment-order> [--json]
 *   node xlsmart-esim.js esim --order-id <id> [--json]   # TODO, belum ada endpoint
 *   node xlsmart-esim.js watch --reference <ref> [--json]
 *
 * PERINGATAN: `order` membuat order QRIS NYATA (Rp1.000 untuk paket trial).
 * Wajib --confirm. File out/order-xlsmart-*.json memuat data order — JANGAN
 * disebar dan JANGAN masuk repo (sudah di .gitignore).
 * Butuh Node >= 18 (fetch bawaan). Tidak ada `npm install`.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const SITE = 'https://www.smartfren.com';
const BRIDGE = `${SITE}/starterpack/pilihsim/api`;
const PAYMENT = `${SITE}/payment/v2/api`;
const ACTIVATION = `${SITE}/activation/api`;
const OUT_DIR = path.join(__dirname, 'out');

// Paket target M0: Unlimited 5G Trial, Rp1.000, 7 hari (terverifikasi dari
// halaman pilihsim 7 Des 2026; paket eSIM lain Rp35.000–Rp100.000).
const TRIAL_PRODUCT_CODE = 'DOBUNL5G7DE';
const POLL_SECONDS = 20;

// Email default (keputusan user 7 Des 2026): kalau --email tidak diisi,
// pakai alamat acak @6mail.my.id (Catchmail — OTP/kode bisa dibaca lewat
// API Catchmail). BELUM TERVERIFIKASI apakah server Smartfren menerima
// domain ini — XL Trial dulu MENOLAK 6mail.my.id (whitelist domain di
// server). Jadi di M1/M2 harus diuji: kalau register-contact ditolak
// karena domain, fallback-nya email lain (mis. Gmail) — putuskan bareng user.
const EMAIL_DOMAIN = '6mail.my.id';
function randomEmail() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let local = '';
  for (let i = 0; i < 10; i++) local += chars[Math.floor(Math.random() * chars.length)];
  return `${local}@${EMAIL_DOMAIN}`;
}

// ---------------------------------------------------------------- helpers
function headers(captchaToken, referer) {
  const h = {
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
    Referer: referer || `${SITE}/starterpack/pilihsim`,
    language: 'id',
    'x-config-consolidate': 'true',
    'User-Agent':
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36',
  };
  if (captchaToken) h['captcha-token'] = captchaToken;
  return h;
}

async function api(method, url, body, captchaToken, referer) {
  const res = await fetch(url, {
    method,
    headers: headers(captchaToken, referer),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* bukan JSON */ }
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} ${method} ${url}\n${text.slice(0, 500)}`);
    err.status = res.status;
    err.body = text.slice(0, 500);
    throw err;
  }
  return json === null ? text : json;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function saveJson(obj, filename) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, filename);
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
  return file;
}

function rupiah(n) {
  return 'Rp' + Number(n).toLocaleString('id-ID');
}

function ask(rl, q) {
  return new Promise((resolve) => rl.question(q, (a) => resolve(a.trim())));
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

function captchaTokenFrom(args) {
  return args['captcha-token'] || process.env.XLSMART_CAPTCHA_TOKEN || null;
}

// Dilempar bila server menolak tanpa captcha — pesan ini yang dilihat user
// di M0, dan memang benar: belum ada jalan CLI tanpa token browser.
function requireCaptcha(args) {
  const t = captchaTokenFrom(args);
  if (!t) {
    throw new Error(
      'CAPTCHA token wajib. Server Smartfren menolak tanpa token reCAPTCHA ' +
      '(probe 7 Des 2026: HTTP 403 {"message":"CAPTCHA token is required"}).\n' +
      'Ambil token segar dari sesi browser (DevTools > Network > request ' +
      '/api/products-v6 > header captcha-token), lalu pakai ' +
      '--captcha-token <token> atau env XLSMART_CAPTCHA_TOKEN. ' +
      'Token berumur pendek, jangan disimpan di file.',
    );
  }
  return t;
}

function unverifiedNote(name) {
  return `[UNVERIFIED] ${name}: bentuk request diambil dari HAR 6 Des 2026, ` +
    'belum pernah ada panggilan live yang berhasil (captcha memblokir).';
}

// Normalisasi best-effort: bentuk respons asli TIDAK diketahui (HAR
// disanitasi). Kalau server mengembalikan struktur lain, kembalikan mentah
// supaya bentuk aslinya terlihat, bukan ditebak.
function asList(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.products)) return data.products;
  if (data && Array.isArray(data.data)) return data.data;
  if (data && Array.isArray(data.numbers)) return data.numbers;
  return data;
}

// ------------------------------------------------------------ API calls
// Semua fungsi di bawah menerima captchaToken eksplisit.

async function listPackages(captchaToken) {
  // POST /starterpack/pilihsim/api/products-v6 — tanpa body (dari HAR).
  // Respons di HAR 21.912 byte tapi isinya tersanitasi — struktur tak diketahui.
  const data = await api('POST', `${BRIDGE}/products-v6`, undefined, captchaToken);
  return asList(data);
}

async function listNumbers(productCode, pattern, captchaToken) {
  // POST /starterpack/pilihsim/api/numbers {productCode, pattern?}
  // pattern = substring digit yang dicari (contoh HAR: "1333").
  const body = { productCode };
  if (pattern) body.pattern = pattern;
  const referer = `${SITE}/starterpack/pilihsim/esim/unlimited-5g-trial/isi-data-pemesan`;
  const data = await api('POST', `${BRIDGE}/numbers`, body, captchaToken, referer);
  return asList(data);
}

async function registerContact({ fullName, email, altNumber, foreigner }, captchaToken) {
  // POST /starterpack/pilihsim/api/register-contact
  // {alt_number, email, full_name, foreigner:false} — UNVERIFIED.
  return api('POST', `${BRIDGE}/register-contact`, {
    alt_number: altNumber || '',
    email,
    full_name: fullName,
    foreigner: !!foreigner,
  }, captchaToken);
}

async function createOrder({ mdn, productCode, contactHash }, captchaToken) {
  // POST /starterpack/pilihsim/api/purchase-order — UNVERIFIED.
  // {addon:[null], contact_hash, delivery:null, detail_info:null, mdn,
  //  product_code, sim_type:"ESIM", product_type:"prepaid",
  //  billing_info:null, recurring:false, channelId:3}
  return api('POST', `${BRIDGE}/purchase-order`, {
    addon: [null],
    contact_hash: contactHash || null,
    delivery: null,
    detail_info: null,
    mdn,
    product_code: productCode,
    sim_type: 'ESIM',
    product_type: 'prepaid',
    billing_info: null,
    recurring: false,
    channelId: 3,
  }, captchaToken);
}

async function paymentOptions({ productCode, totalPayment, sessionId }, captchaToken) {
  // POST /payment/v2/api/payment-options — UNVERIFIED.
  // {type:"buysim", product_code, total_payment, session_id, partner:"MYWEB"}
  // session_id = JWT dari /api/authucms (HAR) — cara mendapatkannya live
  // belum terverifikasi (authucms juga butuh captcha-token).
  return api('POST', `${PAYMENT}/payment-options`, {
    type: 'buysim',
    product_code: productCode,
    total_payment: totalPayment,
    session_id: sessionId,
    partner: 'MYWEB',
  }, captchaToken, `${SITE}/payment/v2/checkout`);
}

async function paymentOrder(order, captchaToken) {
  // POST /payment/v2/api/payment-order — UNVERIFIED.
  // Bentuk lengkap lihat docs/api-endpoints-from-har.md.
  return api('POST', `${PAYMENT}/payment-order`, order, captchaToken,
    `${SITE}/payment/v2/checkout`);
}

async function paymentStatus(reference, captchaToken) {
  // POST /payment/v2/api/payment-status {type:"buysim", reference, partner:"MYWEB"}
  // Dipanggil 10x di HAR (polling). UNVERIFIED.
  return api('POST', `${PAYMENT}/payment-status`, {
    type: 'buysim',
    reference,
    partner: 'MYWEB',
  }, captchaToken, `${SITE}/payment/v2/menunggu-pembayaran`);
}

async function paymentResult(transactionId, msisdn, captchaToken) {
  // POST /payment/v2/api/payment-result {transaction_id, msisdn} — UNVERIFIED.
  return api('POST', `${PAYMENT}/payment-result`, {
    transaction_id: transactionId,
    msisdn,
  }, captchaToken, `${SITE}/payment/v2/pembayaran-sukses`);
}

// ------------------------------------------------------------ subcommands
function out(obj, asJson) {
  if (asJson) console.log(JSON.stringify(obj, null, 2));
  else console.log(obj);
}

async function cmdPackages(args) {
  const token = requireCaptcha(args);
  console.error(unverifiedNote('packages'));
  const data = await listPackages(token);
  if (args.json) { out(data, true); return; }
  if (Array.isArray(data)) {
    console.log(`Paket eSIM Smartfren (${data.length}):`);
    data.forEach((p, i) => console.log(
      ` ${i + 1}. ${p.code || p.productCode || p.id || '?'} — ` +
      `${p.name || p.title || JSON.stringify(p).slice(0, 120)} — ` +
      `${p.price !== undefined ? rupiah(p.price) : ''}`,
    ));
  } else {
    console.log('Respons server (struktur belum dipetakan, ditampilkan mentah):');
    console.log(JSON.stringify(data, null, 2).slice(0, 4000));
  }
}

async function cmdNumbers(args) {
  const token = requireCaptcha(args);
  const productCode = args.package || args.product || TRIAL_PRODUCT_CODE;
  console.error(unverifiedNote('numbers'));
  const data = await listNumbers(productCode, args.search || args.pattern, token);
  if (args.json) { out(data, true); return; }
  if (Array.isArray(data)) {
    console.log(`Nomor untuk ${productCode} (${data.length}):`);
    data.forEach((n, i) => console.log(
      ` ${i + 1}. ${n.number || n.mdn || n.msisdn || JSON.stringify(n).slice(0, 120)}`,
    ));
  } else {
    console.log('Respons server (struktur belum dipetakan, ditampilkan mentah):');
    console.log(JSON.stringify(data, null, 2).slice(0, 4000));
  }
}

async function cmdOrder(args) {
  if (!args.confirm) {
    throw new Error(
      'Order DIBATALKAN: wajib --confirm. Perintah ini membuat order QRIS ' +
      'NYATA (Rp1.000 untuk paket trial). Tambahkan --confirm bila memang setuju.',
    );
  }
  const token = requireCaptcha(args);
  const productCode = args.package || args.product || TRIAL_PRODUCT_CODE;
  const mdn = args.mdn;
  if (!mdn || !args.name) {
    throw new Error('order butuh --mdn 62881xxxxxxxxx --name "Nama" [--email alamat@6mail.my.id]');
  }
  const email = args.email || randomEmail();
  if (!args.email) console.error('Email tidak diisi — pakai acak @6mail.my.id: ' + email);
  console.error(unverifiedNote('order'));
  console.error('PERINGATAN: order NYATA, QRIS Rp1.000 untuk ' + productCode);
  const contact = await registerContact({
    fullName: args.name,
    email,
    altNumber: args['alt-number'] || args.phone || '',
  }, token);
  console.error('register-contact OK:', JSON.stringify(contact).slice(0, 300));
  const order = await createOrder({
    mdn,
    productCode,
    contactHash: contact.contact_hash || contact.hash || null,
  }, token);
  const file = saveJson(
    { provider: 'xlsmart', product_code: productCode, mdn, contact, order, created_at: new Date().toISOString() },
    `order-xlsmart-${Date.now()}.json`,
  );
  console.log('Order dibuat, tersimpan di ' + file);
  if (args.json) out({ order, file }, true);
  else console.log(JSON.stringify(order, null, 2).slice(0, 2000));
  console.log('LANJUTAN (M2, belum diimplementasi): payment-options -> ' +
    'payment-order (QRIS) -> polling payment-status -> payment-result.');
}

async function cmdStatus(args) {
  const token = requireCaptcha(args);
  const reference = args.reference || args.ref;
  if (!reference) throw new Error('status butuh --reference <ref dari payment-order>');
  console.error(unverifiedNote('status'));
  const data = await paymentStatus(reference, token);
  out(data, args.json);
}

async function cmdWatch(args) {
  const token = requireCaptcha(args);
  const reference = args.reference || args.ref;
  if (!reference) throw new Error('watch butuh --reference <ref dari payment-order>');
  console.error(unverifiedNote('watch/status'));
  for (let i = 0; i < 30; i++) {
    try {
      const data = await paymentStatus(reference, token);
      console.log(`[${new Date().toLocaleTimeString('id-ID')}]`, JSON.stringify(data).slice(0, 500));
      const s = JSON.stringify(data).toLowerCase();
      if (s.includes('paid') || s.includes('success') || s.includes('sukses')) {
        console.log('Status: terbayar (menurut respons di atas).');
        return;
      }
    } catch (e) {
      console.error('poll gagal:', e.message.split('\n')[0]);
    }
    await sleep(POLL_SECONDS * 1000);
  }
  console.log('Polling berhenti setelah 30x — status belum terbayar.');
}

async function cmdEsim() {
  // TODO (M3, blocker): tidak ada endpoint ambil-QR-eSIM di HAR 6 Des 2026.
  // Setelah payment-result, browser diarahkan ke /activation/?key=... dan
  // QR eSIM (kalau ada) baru muncul setelah verifikasi identitas KTP/Dukcapil
  // + biometric/liveness VIDA + mdn-list — alur web yang hampir pasti tidak
  // bisa diotomasi CLI. Jangan pura-pura jalan: gagal jujur di sini.
  throw new Error(
    'esim BELUM BISA (M0): tidak ada endpoint ambil-QR-eSIM yang ditemukan ' +
    'di HAR 6 Des 2026. Setelah bayar, alur lanjut ke aktivasi web ' +
    '(/activation/: verifikasi KTP/Dukcapil + biometric/liveness VIDA). ' +
    'Lihat docs/api-endpoints-from-har.md bagian "Blocker aktivasi".',
  );
}

function usage() {
  console.log(`xlsmart-esim.js — CLI eSIM Smartfren (M0, kerangka + probe)
Pakai: node xlsmart-esim.js <perintah> [opsi] [--json]
  packages [--captcha-token T]            daftar paket eSIM
  numbers --package KODE [--search 1333] [--captcha-token T]
                                          cari nomor (default paket trial Rp1.000)
  order --mdn 62881xxxxxxxxx --name N --email E [--alt-number N]
        [--package KODE] --captcha-token T --confirm
                                          order QRIS NYATA (wajib --confirm)
  status --reference REF [--captcha-token T]
                                          cek status pembayaran
  watch --reference REF [--captcha-token T]
                                          polling status tiap ${POLL_SECONDS} dtk
  esim --order-id ID                      TODO — belum ada endpoint (lihat atas)
  run                                     buka menu interaktif (run.js)

Token captcha: --captcha-token <token> atau env XLSMART_CAPTCHA_TOKEN.
Tanpa token, server menolak semua endpoint bisnis (HTTP 403).
Menu interaktif: node run.js`);
}

// ---------------------------------------------------------------- main
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  try {
    if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') usage();
    else if (cmd === 'packages') await cmdPackages(args);
    else if (cmd === 'numbers') await cmdNumbers(args);
    else if (cmd === 'order') await cmdOrder(args);
    else if (cmd === 'status') await cmdStatus(args);
    else if (cmd === 'watch') await cmdWatch(args);
    else if (cmd === 'esim') await cmdEsim(args);
    else if (cmd === 'run') {
      require('./run.js');
    } else {
      console.error('Perintah tidak dikenal: ' + cmd);
      usage();
      process.exitCode = 2;
    }
  } catch (e) {
    console.error('ERROR: ' + e.message);
    if (args.json) console.log(JSON.stringify({ ok: false, error: e.message }, null, 2));
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = {
  TRIAL_PRODUCT_CODE,
  EMAIL_DOMAIN,
  randomEmail,
  listPackages,
  listNumbers,
  registerContact,
  createOrder,
  paymentOptions,
  paymentOrder,
  paymentStatus,
  paymentResult,
  requireCaptcha,
};
