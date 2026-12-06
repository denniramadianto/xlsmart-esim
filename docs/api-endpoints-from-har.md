# Peta endpoint — eSIM Smartfren / XLSMART (dari HAR)

Sumber: `workspace/user/files/support-har-smartfren.com-2026-12-06T17-20-44.har_0_whsu.json`
(file HAR ASLI tidak masuk repo — lihat `.gitignore`; file ini hanya struktur)
Waktu capture: 2026-12-06 17:13–17:20 UTC = 7 Des 2026 00:13–00:20 WIB
Entri: 1.398 (mayoritas aset statis/tracking; ~200 entri API bridge yang relevan)
Halaman: `https://www.smartfren.com/starterpack/pilihsim` (Next.js, UTM Google SEM)
Browser: Chromium 154, Android, via Browser Support Kit v0.9.2

> Catatan sanitasi: file ini TIDAK berisi nama, email, nomor HP/WA, nomor
> Smartfren yang dibeli, NIK, token captcha, JWT/session, transactionId,
> payment reference, activation key, ICCID, atau kode aktivasi. Semua nilai
> asli hanya ada di file HAR lokal. Yang ditulis di sini hanya struktur,
> nama field, dan pola — nilai contoh memakai placeholder bentuk sama.

## Apa layanannya (dari halaman, dicek 7 Des 2026 00:10 WIB)

- Beli kartu perdana Smartfren, tab eSIM (default) / SIM fisik.
- Paket target: **Unlimited 5G Trial**, Prepaid, **Rp1.000**, Unlimited 5G,
  masa aktif **7 hari**. Satu-satunya paket Rp1.000 dari 9 paket eSIM
  (lainnya Rp35.000–Rp100.000). Di tab SIM fisik, termurah Rp35.000.
- Total bayar Rp1.000 sudah termasuk nomor (Rp0, ditetapkan otomatis sistem)
  + kuota trial. Nomor cantik dipilih sendiri: harga "mulai dari Rp1.000".
- eSIM diaktivasi pakai QR; "belum didukung di semua jenis perangkat".

## Ringkasan alur (dari HAR — sesi ini jalan sampai aktivasi)

```
/starterpack/pilihsim
  → /starterpack/pilihsim/esim/unlimited-5g-trial/isi-data-pemesan
  → /payment/v2/checkout → konfirmasi-pesanan → konfirmasi-pembayaran
  → /payment/v2/menunggu-pembayaran → pembayaran-sukses
  → /activation/?key=...&producttype=prepaid&mdn=62xxxxxxxxxx
  → /activation/identity-verification
  → /activation/liveness-verification
  → /activation/confirmation-biometric
  → /activation/mdn-list
```

1. Pilih paket eSIM → isi data pemesan (nama, email, nomor alternatif)
2. Purchase order → pilih metode bayar (QRIS) → QRIS → bayar
3. Polling status pembayaran → sukses
4. Redirect ke aktivasi web: verifikasi identitas (KTP/Dukcapil) +
   biometric/liveness (VIDA) → daftar nomor (mdn-list)

Total dari pilih paket sampai pembayaran sukses: ±4 menit di sesi ini.
QR eSIM TIDAK terlihat keluar di HAR ini sebagai respons API — lihat
"Blocker aktivasi" di bawah.

## 0. Prasyarat tiap panggilan API: reCAPTCHA

Hampir semua endpoint bridge mengirim header `captcha-token` (token
reCAPTCHA, ±2,4 KB) + `language: id` + `x-config-consolidate: true`.
Tidak ada cookie. Site key reCAPTCHA (kunci publik, terlihat di URL
`recaptcha.net/recaptcha/api2/...`): `6Ldzae4tAAAAADXa1EMlpkCI_lblE_wev9nQQzIa`.

**Hasil probe live 7 Des 2026 (dari VM, tanpa captcha, 1x tiap endpoint):**

| Endpoint | Tanpa captcha |
|---|---|
| POST `.../pilihsim/api/products-v6` | HTTP 403 `{"message":"CAPTCHA token is required"}` |
| POST `.../pilihsim/api/numbers` | HTTP 403, pesan yang sama |
| POST `.../pilihsim/api/hello` | HTTP 403, pesan yang sama |
| POST `.../pilihsim/api/authucms` | HTTP 403, pesan yang sama |
| POST `.../pilihsim/api/config-categories` | HTTP 200 tapi error `Invalid JWT Token` (butuh JWT dari authucms) |
| GET `/starterpack/pilihsim` | HTTP 200 (halaman bisa dibuka) |

Kesimpulan: **CLI tidak bisa memanggil endpoint bisnis tanpa token
reCAPTCHA segar dari sesi browser.** Token harus ditempel manual
(`--captcha-token` / env `XLSMART_CAPTCHA_TOKEN`); CLI tidak pernah
menyelesaikan captcha sendiri. Token di HAR sudah kedaluwarsa dan tidak
dipakai ulang.

## 1. Bridge pilihsim

Base: `https://www.smartfren.com/starterpack/pilihsim/api`
Header umum: `Accept: application/json, text/plain, */*`,
`Referer: https://www.smartfren.com/starterpack/pilihsim`,
`User-Agent: <Chrome Android>`, `language: id`,
`x-config-consolidate: true`, `captcha-token: <token>`.
Semua respons di HAR ini kosong karena sanitasi Browser Support Kit —
bentuk respons asli TIDAK diketahui (hanya ukuran: lihat tiap endpoint).

### POST /api/hello
- Tanpa body (di HAR pilihsim; bedakan dengan `/activation/api/hello` yang
  body-nya `{"captchaToken": "<token>"}`).
- Dipanggil 16x di sesi ini. Respons 882 byte, isi tersanitasi.
- Peran kemungkinan: handshake/validasi captcha + ambil config.

### POST /api/authucms
- Tanpa body. Header `captcha-token` juga dikirim.
- Dipanggil 7x. Respons 264 byte — kemungkinan mengembalikan JWT/session
  yang dipakai `config-categories` dkk. (bentuk pastinya tidak terbaca).

### POST /api/products-v6
- Tanpa body. Dipanggil 16x. Respons 21.912 byte — daftar paket eSIM.
- Struktur respons tidak terbaca dari HAR; CLI menormalisasi best-effort.

### POST /api/numbers
- Request: `{"productCode": "<kode>", "pattern": "<digit, opsional>"}`
- Contoh productCode di HAR: `DOBUNL5G7DE` (trial Rp1.000),
  `DOBK3GB30DE`, `POSTSUPER100GBE`, `POSTUNL5G100RBE`.
- `pattern` = substring digit (contoh HAR: `"1333"`).
- Dipanggil 44x. Respons ~1.108 byte per panggilan.

### POST /api/register-contact
- Request:
  `{"alt_number": "0812xxxxxxxxx", "email": "contoh@example.com", "full_name": "NAMA CONTOH", "foreigner": false}`
- Dipanggil 1x. Respons 181 byte.

### POST /api/purchase-order
- Request:
  `{"addon": [null], "contact_hash": "<hash>", "delivery": null, "detail_info": null, "mdn": "62881xxxxxxxxx", "product_code": "DOBUNL5G7DE", "sim_type": "ESIM", "product_type": "prepaid", "billing_info": null, "recurring": false, "channelId": 3}`
- Dipanggil 1x. Respons 513 byte — kemungkinan berisi transactionId
  (dipakai payment-order sebagai `extend_data.transactionId`).

### POST /api/config-categories
- Request: `{"code": "tab-header"}` — konten/config UI, bukan bisnis inti.

### POST /api/web-menus, /api/ucms-bridge-rc, /api/config/customer-info-routing
- Konten/config UI (menu, banner, footer, routing info). Bukan bisnis inti.

## 2. Payment v2

Base: `https://www.smartfren.com/payment/v2/api`

### POST /api/payment-options
- Request:
  `{"type": "buysim", "product_code": "DOBUNL5G7DE", "total_payment": 1000, "session_id": "<JWT dari authucms>", "partner": "MYWEB"}`
- Dipanggil 1x. Respons 2.573 byte.

### POST /api/payment-order
- Request:
  `{"type": "buysim", "extend_data": {"transactionId": <angka>, "mdn": "62881xxxxxxxxx"}, "total_payment": [{"id": "DOBUNL5G7DE", "productCode": "DOBUNL5G7DE", "partnerCode": "", "typeItem": "productCode", "name": "Unlimited 5G Trial Unlimited", "price": 1000, "promoPrice": 0, "extendData": {"transactionId": <angka>, "mdn": "62881xxxxxxxxx"}}], "customer_email": "contoh@example.com", "payment_method": "QRIS", "payment_service": 0, "account_name": "", "account_email": "", "payment_mdn": "62881xxxxxxxxx", "host_name": "<host>", "reference_id": "", "partner": "MYWEB", "order_id": "", "transaction_id": ""}`
- Dipanggil 1x. Respons 586 byte — kemungkinan berisi QRIS + `reference`
  untuk polling (bentuk pastinya tidak terbaca).

### POST /api/payment-status
- Request: `{"type": "buysim", "reference": "<ref dari payment-order>", "partner": "MYWEB"}`
- Polling 10x (halaman menunggu-pembayaran → pembayaran-sukses).
  Respons 1.552 byte.

### POST /api/payment-result
- Request: `{"transaction_id": <angka>, "msisdn": "62881xxxxxxxxx"}`
- Dipanggil 2x. Respons 1.571 byte. Setelah ini browser redirect ke
  `/activation/?key=...`.

## 3. Aktivasi (blocker)

Base: `https://www.smartfren.com/activation/api`

| Endpoint | Request (dari HAR) |
|---|---|
| POST /api/hello | `{"captchaToken": "<token>"}` |
| POST /api/biometric-session-id | `{"data": "<terenkripsi>"}` (respons 3.113 byte, satu-satunya respons aktivasi yang tidak kosong — isinya tetap tidak disalin ke sini) |
| POST /api/validate-image-dukcapil | `{"data": "<terenkripsi: foto KTP + NIK>"}` |
| POST /api/biometric-result | `{"data": "<terenkripsi>"}` |
| POST /api/mdn-counter | `{"nik": "<terenkripsi>"}` |
| POST /api/mdn-list | `{"nik": "<terenkripsi>", "masking": false}` |

Alur halaman: identity-verification → liveness-verification →
confirmation-biometric → mdn-list. Ini verifikasi KTP/Dukcapil +
biometric/liveness VIDA — alur web interaktif yang hampir pasti **tidak
bisa diotomasi CLI** (butuh foto KTP + selfie/liveness langsung dari
perangkat). Tidak ada endpoint "ambil QR eSIM" yang terpisah di HAR ini;
QR eSIM (kalau ada) baru muncul di ujung alur aktivasi web tersebut.

**Implikasi untuk CLI:** M1 (paket + nomor) dan M2 (order + QRIS + status
bayar) masih masuk akal. M3 (ambil QR eSIM) kemungkinan TIDAK BISA —
keputusan akhir setelah M2 terverifikasi live + satu kali uji alur aktivasi
web sampai ujung.

## 4. Yang belum diketahui (butuh probe live / uji web)

- Bentuk respons `products-v6`, `numbers`, `purchase-order`,
  `payment-order` (QRIS ada di field apa), `payment-status` (status paid
  ditandai bagaimana), `authucms` (JWT/session di field apa).
- Apakah token captcha dari browser bisa dipakai ulang lintas endpoint
  dalam satu sesi, dan berapa lama berlakunya.
- Apakah `payment-result` mengembalikan QR eSIM / activation code, atau
  hanya redirect key aktivasi.
- Batas pembelian paket trial Rp1.000 (per pelanggan / per NIK / per perangkat)
  — tidak tercantum di kartu paket.
