# NIK KTP API (Node.js + Express)

API sederhana untuk membaca dan memvalidasi NIK KTP Indonesia menggunakan Node.js, Express, dan Swagger UI untuk testing.

## Instalasi

```bash
npm install
```

## Menjalankan Server

```bash
npm start
```

Secara default server akan berjalan di `http://localhost:3000`.

## Endpoint Utama

- `GET /nik/{nik}`  
  Parse dan baca informasi dari NIK (tanggal lahir, jenis kelamin, dan kode wilayah dasar).

Contoh:

```bash
curl http://localhost:3000/nik/3175095001010001
```

- `POST /upload-ktp`  
  Upload gambar KTP (JPG/PNG), lakukan OCR untuk membaca teks, lalu otomatis ambil NIK dan parse.

Contoh dengan `curl`:

```bash
curl -X POST http://localhost:3000/upload-ktp \
  -F "ktp=@/path/ke/file-ktp.jpg"
```

## Swagger UI

Buka Swagger UI di:

- `http://localhost:3000/api-docs`

Di sana kamu bisa:

- pilih endpoint `GET /nik/{nik}`
- klik **Try it out**
- isi parameter `nik` dan klik **Execute**

Atau untuk upload gambar KTP:

- pilih endpoint `POST /upload-ktp`
- klik **Try it out**
- pada form-data, pilih field `ktp`, lalu upload file gambar KTP (jpg/png)
- klik **Execute**

