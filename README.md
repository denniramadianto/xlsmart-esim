# CLI Order eSIM Smartfren (XLSMART) — `xlsmart-esim.js` + `run.js`

Repo: publik https://github.com/denniramadianto/xlsmart-esim ·
privat https://github.com/denniramadianto/xlsmart-esim-private
(dibuat user 7 Des 2026, main, kosong — push dilakukan parent, bukan M0 ini).

CLI Node.js **tanpa dependensi** (Node ≥ 18, pakai `fetch` bawaan) untuk
order eSIM Smartfren dari `www.smartfren.com/starterpack/pilihsim`,
dari pilih paket sampai QRIS. Meniru pola `isat-esim` (IM3 + Tri).

Paket target: **Unlimited 5G Trial — Rp1.000**, Unlimited 5G, 7 hari
(`product_code: DOBUNL5G7DE`). Terverifikasi dari halaman pilihsim
7 Des 2026 00:10 WIB: total bayar Rp1.000 sudah termasuk nomor + kuota.

## Status: M0 — kerangka + probe (7 Des 2026)

Hasil probe live 7 Des 2026 (dari VM, 1x tiap endpoint, tanpa bayar):

| Endpoint | Hasil |
|---|---|
| `POST /starterpack/pilihsim/api/products-v6` | HTTP 403 `{"message":"CAPTCHA token is required"}` |
| `POST /starterpack/pilihsim/api/numbers` | HTTP 403, pesan yang sama |
| `POST /starterpack/pilihsim/api/hello` | HTTP 403, pesan yang sama |
| `POST /starterpack/pilihsim/api/authucms` | HTTP 403, pesan yang sama |
| `POST /starterpack/pilihsim/api/config-categories` | HTTP 200 tapi error `Invalid JWT Token` |
| `GET /starterpack/pilihsim` | HTTP 200 |

**Artinya: belum ada satu pun endpoint bisnis yang bisa dipanggil CLI
tanpa token reCAPTCHA segar dari sesi browser.** Semua fungsi di
`xlsmart-esim.js` memanggil endpoint sesuai bentuk request di HAR, tapi
ditandai `UNVERIFIED` sampai ada panggilan live yang berhasil.
Peta endpoint lengkap (disanitasi): `docs/api-endpoints-from-har.md`.

## Cara pakai

```bash
cd xlsmart-esim/cli
node run.js                    # menu interaktif — paling gampang
node xlsmart-esim.js           # tampilkan bantuan
node xlsmart-esim.js packages --captcha-token <token> [--json]
node xlsmart-esim.js numbers --package DOBUNL5G7DE [--search 1333] [--captcha-token <token>] [--json]
```

### Token captcha

Buka `https://www.smartfren.com/starterpack/pilihsim` di browser, biarkan
reCAPTCHA jalan, salin nilai header `captcha-token` dari request
`/api/products-v6` di DevTools > Network, lalu:

```bash
node xlsmart-esim.js packages --captcha-token <token>
# atau
XLSMART_CAPTCHA_TOKEN=<token> node xlsmart-esim.js packages
```

Token berumur pendek dan terikat sesi browser — jangan disimpan di file.
CLI **tidak pernah** mencoba menyelesaikan captcha sendiri.

### Menu utama (`run.js`)

```
1. Paket eSIM
2. Cari Nomor
3. Order (dengan konfirmasi)
4. Riwayat
5. Keluar
```

### Order

```bash
node xlsmart-esim.js order --package DOBUNL5G7DE --mdn 62881xxxxxxxxx \
  --name "Nama Contoh" --email "contoh@example.com" \
  [--alt-number 0812xxxxxxxxx] --captcha-token <token> --confirm [--json]
```

**PERINGATAN: `order` membuat order QRIS NYATA (Rp1.000 paket trial).**
Wajib `--confirm`; di menu interaktif wajib ketik `YA`. File
`out/order-xlsmart-*.json` memuat data order — JANGAN disebar.

**Email:** kalau `--email` tidak diisi (atau Enter di menu), CLI pakai
alamat acak `@6mail.my.id` (Catchmail — OTP/kode bisa dibaca lewat API
Catchmail). Catatan jujur: belum terverifikasi apakah server Smartfren
menerima domain ini. XL Trial dulu menolak `6mail.my.id` karena whitelist
domain di server; Smartfren akan diuji di M1/M2, dan kalau ditolak,
fallback-nya email lain (mis. Gmail).

## Arsitektur

```
xlsmart-esim.js   CORE — API Smartfren + subcommand. Dipakai run.js.
run.js            UI TERMINAL — menu 1-5 (tanya nomor, sederhana).
docs/api-endpoints-from-har.md   peta endpoint disanitasi dari HAR 6 Des 2026.
db/ hasil/ out/   data lokal — di-gitignore, tidak masuk repo.
```

## Batasan (jujur, M0)

1. **Captcha memblokir semua endpoint bisnis.** Sampai ada token segar dari
   browser, `packages`/`numbers`/`order`/`status` gagal HTTP 403.
2. **Bentuk respons belum diketahui.** Semua respons di HAR disanitasi
   (kosong). Normalisasi di CLI bersifat best-effort; kalau server
   mengembalikan struktur lain, CLI menampilkan mentahnya.
3. **QR eSIM belum ada jalurnya.** Setelah bayar, alur lanjut ke aktivasi
   web (`/activation/`: verifikasi KTP/Dukcapil + biometric/liveness VIDA).
   Tidak ada endpoint ambil-QR-eSIM di HAR. Subcommand `esim` sengaja
   gagal jujur (TODO). Aktivasi kemungkinan tetap manual lewat web.
4. **Payment (QRIS) belum terverifikasi.** `payment-options`,
   `payment-order`, `payment-status`, `payment-result` hanya kerangka dari
   bentuk request HAR — belum pernah ada panggilan live yang berhasil.

## Langkah berikut (M1/M2)

- **M1:** dengan token captcha segar dari browser, verifikasi live
  `packages` + `numbers`, petakan bentuk respons asli, perbaiki normalisasi.
- **M2:** verifikasi `register-contact` → `purchase-order` →
  `payment-options` → `payment-order` (QRIS tampil di terminal + polling
  `payment-status`) — 1 order trial Rp1.000, dengan persetujuan user tiap
  kali sebelum order nyata.
- **M3:** putuskan ambil-QR-eSIM dari hasil M2 + uji alur aktivasi web
  sampai ujung; kalau wajib KTP + liveness, M3 dibatalkan dan dicatat.

## Sanitasi

File HAR asli berisi data pribadi dan **tidak masuk repo** (lihat
`.gitignore`). Semua contoh di repo memakai placeholder
(`contoh@example.com`, `62881xxxxxxxxx`, `0812xxxxxxxxx`). Sebelum push
publik, pindai lagi semua file dengan pola: nomor HP, email, token, JWT,
transactionId, activation code — lihat skill `public_push_sanitization`.
