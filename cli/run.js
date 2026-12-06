#!/usr/bin/env node
/**
 * run.js — menu interaktif sederhana xlsmart-esim (M0).
 *
 * Meniru pola run.js v2 isat-esim, tapi versi sederhana: tanya nomor menu
 * (bukan navigasi panah). Semua panggilan server lewat core
 * ./xlsmart-esim.js. Menu 3 (Order) membuat order QRIS NYATA — selalu ada
 * konfirmasi ketik "YA" + guard --confirm di core.
 *
 * Menu:
 *   1. Paket eSIM
 *   2. Cari Nomor
 *   3. Order (dengan konfirmasi)
 *   4. Riwayat (file out/order-xlsmart-*.json lokal)
 *   5. Keluar
 *
 * Token captcha ditanya sekali di awal (bisa kosong — kalau kosong, menu 1-3
 * akan gagal jujur dengan pesan HTTP 403 dari server, lihat core).
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const core = require('./xlsmart-esim.js');

const OUT_DIR = path.join(__dirname, 'out');

function rl() {
  return readline.createInterface({ input: process.stdin, output: process.stdout });
}
function ask(r, q) {
  return new Promise((resolve) => r.question(q, (a) => resolve(a.trim())));
}

async function menuPaket(r, token) {
  try {
    core.requireCaptcha({ 'captcha-token': token });
    const data = await core.listPackages(token);
    if (Array.isArray(data)) {
      console.log(`\nPaket eSIM Smartfren (${data.length}):`);
      data.forEach((p, i) => console.log(
        ` ${i + 1}. ${p.code || p.productCode || p.id || '?'} — ` +
        `${p.name || p.title || JSON.stringify(p).slice(0, 100)} — ` +
        `${p.price !== undefined ? 'Rp' + Number(p.price).toLocaleString('id-ID') : ''}`,
      ));
    } else {
      console.log('\nRespons server (struktur belum dipetakan):');
      console.log(JSON.stringify(data, null, 2).slice(0, 3000));
    }
  } catch (e) { console.error('Gagal: ' + e.message.split('\n')[0]); }
}

async function menuNomor(r, token) {
  const code = (await ask(r, 'Kode paket [Enter = DOBUNL5G7DE trial Rp1.000]: ')) || core.TRIAL_PRODUCT_CODE;
  const pattern = await ask(r, 'Cari digit (kosong = semua): ');
  try {
    core.requireCaptcha({ 'captcha-token': token });
    const data = await core.listNumbers(code, pattern || undefined, token);
    if (Array.isArray(data)) {
      console.log(`\nNomor untuk ${code} (${data.length}):`);
      data.forEach((n, i) => console.log(
        ` ${i + 1}. ${n.number || n.mdn || n.msisdn || JSON.stringify(n).slice(0, 100)}`,
      ));
    } else {
      console.log('\nRespons server (struktur belum dipetakan):');
      console.log(JSON.stringify(data, null, 2).slice(0, 3000));
    }
  } catch (e) { console.error('Gagal: ' + e.message.split('\n')[0]); }
}

async function menuOrder(r, token) {
  console.log('\n--- Order eSIM (QRIS NYATA) ---');
  const code = (await ask(r, 'Kode paket [Enter = DOBUNL5G7DE trial Rp1.000]: ')) || core.TRIAL_PRODUCT_CODE;
  const mdn = await ask(r, 'Nomor yang dipilih (format 62881xxxxxxxxx): ');
  const name = await ask(r, 'Nama lengkap: ');
  let email = await ask(r, 'Email [Enter = acak @6mail.my.id]: ');
  if (!email) { email = core.randomEmail(); console.log('Email acak: ' + email); }
  const alt = await ask(r, 'Nomor alternatif/WA (opsional, Enter = kosong): ');
  if (!mdn || !name) { console.log('Batal: nomor dan nama wajib.'); return; }
  console.log(`\nAkan dibuat order NYATA: paket ${code}, nomor ${mdn}, ${name} <${email}>.`);
  console.log('Biaya: Rp1.000 (paket trial) — QRIS akan dibuat setelah ini.');
  const ok = await ask(r, 'Ketik YA untuk lanjut, selain itu batal: ');
  if (ok.toUpperCase() !== 'YA') { console.log('Batal.'); return; }
  try {
    core.requireCaptcha({ 'captcha-token': token });
    // Panggil lewat subcommand core supaya guard --confirm tetap berlaku:
    // di M0, order() di core memanggil register-contact + purchase-order.
    const contact = await core.registerContact(
      { fullName: name, email, altNumber: alt }, token);
    console.log('register-contact OK:', JSON.stringify(contact).slice(0, 200));
    const order = await core.createOrder({ mdn, productCode: code }, token);
    const file = path.join(OUT_DIR, `order-xlsmart-${Date.now()}.json`);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(
      { provider: 'xlsmart', product_code: code, mdn, contact, order, created_at: new Date().toISOString() },
      null, 2) + '\n');
    console.log('Order dibuat, tersimpan di ' + file);
    console.log(JSON.stringify(order, null, 2).slice(0, 1500));
    console.log('LANJUTAN (M2): payment-options -> payment-order (QRIS) -> polling status.');
  } catch (e) { console.error('Gagal: ' + e.message.split('\n')[0]); }
}

function menuRiwayat() {
  if (!fs.existsSync(OUT_DIR)) { console.log('\nBelum ada riwayat (folder out/ kosong).'); return; }
  const files = fs.readdirSync(OUT_DIR).filter((f) => f.startsWith('order-xlsmart-') && f.endsWith('.json')).sort();
  if (!files.length) { console.log('\nBelum ada riwayat order.'); return; }
  console.log(`\nRiwayat order (${files.length}):`);
  files.forEach((f, i) => {
    try {
      const o = JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), 'utf8'));
      console.log(` ${i + 1}. ${o.product_code || '?'} — ${o.mdn || '?'} — ${o.created_at || f}`);
    } catch { console.log(` ${i + 1}. ${f} (tidak bisa dibaca)`); }
  });
  console.log('File tersimpan di cli/out/ (lokal saja, tidak masuk repo).');
}

async function main() {
  const r = rl();
  console.log('========================================');
  console.log('  XLSMART eSIM — Smartfren (M0)');
  console.log('  Paket trial: Unlimited 5G Trial Rp1.000');
  console.log('========================================');
  console.log('CATATAN M0: endpoint Smartfren butuh token reCAPTCHA segar dari');
  console.log('browser. Tanpa token, menu 1-3 gagal dengan HTTP 403 (jujur).');
  const token = (await ask(r, 'Token captcha (Enter = kosong, nanti gagal 403): ')) || null;
  if (token) process.env.XLSMART_CAPTCHA_TOKEN = token;

  for (;;) {
    console.log('\n1. Paket eSIM');
    console.log('2. Cari Nomor');
    console.log('3. Order (dengan konfirmasi)');
    console.log('4. Riwayat');
    console.log('5. Keluar');
    const pil = await ask(r, 'Pilih [1-5]: ');
    if (pil === '1') await menuPaket(r, token);
    else if (pil === '2') await menuNomor(r, token);
    else if (pil === '3') await menuOrder(r, token);
    else if (pil === '4') menuRiwayat();
    else if (pil === '5') { console.log('Keluar.'); break; }
    else console.log('Pilihan tidak dikenal.');
  }
  r.close();
}

if (require.main === module) main();
