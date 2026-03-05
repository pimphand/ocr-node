const express = require('express');
const swaggerUi = require('swagger-ui-express');
const multer = require('multer');
const Tesseract = require('tesseract.js');
const sharp = require('sharp');

const app = express();
const PORT = process.env.PORT || 3000;

// Konfigurasi multer (pakai memory storage supaya tidak perlu simpan file ke disk)
const upload = multer({ storage: multer.memoryStorage() });

// ==== LOGIKA PARSE NIK ====

// Mapping sederhana provinsi/kabupaten (contoh, bukan lengkap)
const REGION_CODES = {
  '31': {
    name: 'DKI Jakarta',
    children: {
      '71': 'Kota Jakarta Pusat',
      '72': 'Kota Jakarta Utara',
      '73': 'Kota Jakarta Barat',
      '74': 'Kota Jakarta Selatan',
      '75': 'Kota Jakarta Timur',
    },
  },
  '32': {
    name: 'Jawa Barat',
    children: {
      '01': 'Kabupaten Bogor',
      '73': 'Kota Bandung',
    },
  },
};

function parseNik(nik) {
  if (typeof nik !== 'string' || nik.length !== 16 || !/^\d{16}$/.test(nik)) {
    throw new Error('NIK harus berupa 16 digit angka.');
  }

  const provCode = nik.slice(0, 2);
  const kabCode = nik.slice(2, 4);
  const kecCode = nik.slice(4, 6);
  const dayCode = nik.slice(6, 8);
  const monthCode = nik.slice(8, 10);
  const yearCode = nik.slice(10, 12);
  const serial = nik.slice(12, 16);

  let day = parseInt(dayCode, 10);
  let gender = 'Laki-laki';

  if (day > 40) {
    gender = 'Perempuan';
    day = day - 40;
  }

  const month = parseInt(monthCode, 10);
  const yearTwoDigit = parseInt(yearCode, 10);
  const fullYear = yearTwoDigit <= 30 ? 2000 + yearTwoDigit : 1900 + yearTwoDigit;

  if (day < 1 || day > 31 || month < 1 || month > 12) {
    throw new Error('Tanggal lahir di dalam NIK tidak valid.');
  }

  const birthDate = new Date(fullYear, month - 1, day);

  const prov = REGION_CODES[provCode];
  const kab = prov?.children?.[kabCode];

  return {
    nik,
    region: {
      provinceCode: provCode,
      provinceName: prov ? prov.name : null,
      regencyCode: kabCode,
      regencyName: kab || null,
      districtCode: kecCode,
      districtName: null,
    },
    birthInfo: {
      day,
      month,
      year: fullYear,
      birthDate: birthDate.toISOString().split('T')[0],
    },
    gender,
    serialNumber: serial,
  };
}

// Helper untuk ekstrak NIK dari teks hasil OCR
function extractNikFromText(text) {
  if (!text) return null;

  // Coba cari pola "NIK ....1234567890123456"
  const byLabel = text.match(/NIK[^0-9]*([0-9]{16})/i);
  if (byLabel && byLabel[1]) {
    return byLabel[1];
  }

  // Fallback: cari 16 digit berurutan di manapun
  const plainMatch = text.match(/\b[0-9]{16}\b/);
  if (plainMatch && plainMatch[0]) {
    return plainMatch[0];
  }

  return null;
}

// ==== SWAGGER (OpenAPI) SETUP ====

const swaggerDocument = {
  openapi: '3.0.0',
  info: {
    title: 'API Pembaca NIK KTP Indonesia',
    version: '1.0.0',
    description: 'API sederhana untuk membaca & memvalidasi NIK KTP Indonesia.',
  },
  servers: [
    {
      url: 'http://localhost:' + PORT,
    },
  ],
  paths: {
    '/nik/{nik}': {
      get: {
        tags: ['NIK'],
        summary: 'Parse dan baca informasi dari NIK',
        parameters: [
          {
            name: 'nik',
            in: 'path',
            required: true,
            description: 'NIK 16 digit',
            schema: {
              type: 'string',
              pattern: '^[0-9]{16}$',
              example: '3175095001010001',
            },
          },
        ],
        responses: {
          200: {
            description: 'Berhasil parse NIK',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    nik: { type: 'string' },
                    region: {
                      type: 'object',
                      properties: {
                        provinceCode: { type: 'string' },
                        provinceName: { type: 'string', nullable: true },
                        regencyCode: { type: 'string' },
                        regencyName: { type: 'string', nullable: true },
                        districtCode: { type: 'string' },
                        districtName: { type: 'string', nullable: true },
                      },
                    },
                    birthInfo: {
                      type: 'object',
                      properties: {
                        day: { type: 'integer' },
                        month: { type: 'integer' },
                        year: { type: 'integer' },
                        birthDate: { type: 'string', format: 'date' },
                      },
                    },
                    gender: { type: 'string', enum: ['Laki-laki', 'Perempuan'] },
                    serialNumber: { type: 'string' },
                  },
                },
              },
            },
          },
          400: {
            description: 'NIK tidak valid',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    error: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/upload-ktp': {
      post: {
        tags: ['NIK'],
        summary: 'Upload foto KTP lalu ekstrak NIK dengan OCR',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                properties: {
                  ktp: {
                    type: 'string',
                    format: 'binary',
                    description: 'File gambar KTP (jpg/png)',
                  },
                },
                required: ['ktp'],
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Berhasil ekstrak NIK dari gambar',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    rawText: { type: 'string', description: 'Teks mentah hasil OCR' },
                    nik: { type: 'string', description: 'NIK yang terdeteksi' },
                    parsed: {
                      type: 'object',
                      description: 'Hasil parseNik jika NIK valid',
                    },
                  },
                },
              },
            },
          },
          400: {
            description: 'File tidak valid / NIK tidak ditemukan / tidak valid',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    error: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/detect-face': {
      post: {
        tags: ['Face'],
        summary: 'Deteksi apakah sebuah gambar mengandung wajah manusia (via Google Vision API)',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                properties: {
                  image: {
                    type: 'string',
                    format: 'binary',
                    description: 'File gambar (jpg/png)',
                  },
                },
                required: ['image'],
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Berhasil memeriksa apakah ada wajah',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    hasFace: { type: 'boolean' },
                    facesCount: { type: 'integer' },
                  },
                },
              },
            },
          },
          400: {
            description: 'File tidak valid atau API key belum diset',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    error: { type: 'string' },
                  },
                },
              },
            },
          },
          500: {
            description: 'Kesalahan server saat memanggil layanan deteksi wajah',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    error: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));

// ==== ROUTE API ====

app.get('/nik/:nik', (req, res) => {
  try {
    const { nik } = req.params;
    const result = parseNik(nik);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Upload KTP dan ekstrak NIK dengan OCR
app.post('/upload-ktp', upload.single('ktp'), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'File KTP (field: ktp) wajib diupload.' });
    }

    // Perbaiki kualitas jika gambar terlalu kecil: upscale dengan sharp
    let imageBuffer = req.file.buffer;
    try {
      const meta = await sharp(imageBuffer).metadata();
      // Jika lebar gambar kurang dari 800px, upscale ke 1000px (proporsional)
      if (meta.width && meta.width < 800) {
        imageBuffer = await sharp(imageBuffer)
          .resize({ width: 1000 }) // tinggi otomatis menyesuaikan
          .toBuffer();
      }
    } catch (e) {
      // Jika gagal baca metadata, lanjutkan saja dengan buffer asli
      console.error('Gagal membaca metadata gambar:', e.message);
    }

    const { data } = await Tesseract.recognize(imageBuffer, 'eng', {
      // logger: m => console.log(m), // aktifkan jika mau lihat progress di console
    });

    const rawText = data && data.text ? data.text : '';
    const nik = extractNikFromText(rawText);

    if (!nik) {
      return res.status(400).json({ error: 'NIK tidak ditemukan di gambar KTP.' });
    }

    let parsed = null;
    try {
      parsed = parseNik(nik);
    } catch (e) {
      return res.status(400).json({ error: `NIK terdeteksi tetapi tidak valid: ${e.message}`, nik, rawText });
    }

    res.json({
      rawText,
      nik,
      parsed,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Terjadi kesalahan saat memproses gambar KTP.' });
  }
});

// Deteksi apakah foto mengandung wajah manusia (menggunakan Google Cloud Vision API)
app.post('/detect-face', upload.single('image'), async (req, res) => {
  try {
    const apiKey = "3762fa77492f701f9b412d3ea9db6dbb2dd92c8f";
    if (!apiKey) {
      return res.status(400).json({ error: 'GOOGLE_VISION_API_KEY belum diset di environment.' });
    }

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'File gambar (field: image) wajib diupload.' });
    }

    const base64Image = req.file.buffer.toString('base64');

    const body = {
      requests: [
        {
          image: { content: base64Image },
          features: [
            {
              type: 'FACE_DETECTION',
              maxResults: 1,
            },
          ],
        },
      ],
    };

    const response = await fetch(
      `https://vision.googleapis.com/v1/images:annotate?key=AIzaSyBd6j7We1vdUxIN13eFzKYlQbpsuL4TFtM`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Google Vision error response:', errorText);
      return res.status(500).json({ error: 'Gagal memanggil Google Vision API.' });
    }

    const result = await response.json();
    const annotations =
      result?.responses?.[0]?.faceAnnotations || [];

    const facesCount = annotations.length;
    const hasFace = facesCount > 0;

    res.json({ hasFace, facesCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Terjadi kesalahan saat memeriksa wajah.' });
  }
});

app.get('/', (req, res) => {
  res.send('API NIK KTP Indonesia. Buka /api-docs untuk Swagger UI.');
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Swagger UI: http://localhost:${PORT}/api-docs`);
});

