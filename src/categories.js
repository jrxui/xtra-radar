'use strict';

/**
 * Klasifikasi kategori otomatis (heuristik nama produk + catid) dan konteks musim.
 * Kategori di sini bukan kategori resmi Shopee — hanya untuk mempermudah eksplorasi.
 */

const CATEGORY_RULES = [
  {
    name: 'Muslim & Ramadan',
    keywords: [
      'mukena', 'mukenah', 'sajadah', 'sejadah', 'tasbih', 'al quran', 'al-quran', 'quran', "qur'an",
      'baju koko', 'koko', 'gamis', 'hijab', 'kerudung', 'pashmina', 'khimar', 'sarung', 'peci',
      'kiblat', 'kompas', 'islamic', 'travel mukena', 'mukena travel', 'amalan', 'doa harian', 'yasin'
    ]
  },
  {
    name: 'Makanan & Minuman',
    keywords: [
      'kopi', 'teh', 'biskuit', 'snack', 'keripik', 'coklat', 'cokelat', 'choco', 'kurma', 'ajwa', 'madu',
      'sirup', 'susu', 'bumbu', 'saus', 'sambal', 'mie', 'indomie', 'pop mie', 'beras', 'kue', 'nastar',
      'kastengel', 'bolu', 'roti', 'permen', 'minuman', 'makanan', 'cereal', 'sereal', 'keju', 'mentega',
      'oreo', 'basreng', 'seblak', 'kerupuk', 'kacang', 'almond', 'kismis', 'brownies', 'cookie', 'cookies',
      'wafer', 'bubur', 'selai', 'kecap', 'galon', 'air mineral', 'kopi susu', 'matcha', 'latte', 'dessert',
      'puding', 'agar', 'terigu', 'tepung', 'minyak goreng', 'gula', 'garam', 'merica', 'santan', 'kornet',
      'sarden', 'nugget', 'bakso', 'dimsum', 'siomay', 'makaroni', 'chips', 'pastel', 'donat', 'pancake'
    ]
  },
  {
    name: 'Kecantikan',
    keywords: [
      'parfum', 'perfume', 'parfume', 'skincare', 'serum', 'toner', 'moisturizer', 'sunscreen', 'sunblock',
      'lipstik', 'lipstick', 'lip tint', 'lip cream', 'lip mask', 'cushion', 'bedak', 'foundation', 'maskara',
      'eyeshadow', 'blush', 'makeup', 'make up', 'kosmetik', 'facial wash', 'cleanser', 'micellar', 'essence',
      'ampoule', 'retinol', 'body lotion', 'handbody', 'hand body', 'lulur', 'scrub', 'deodoran', 'deodorant',
      'eau de', 'cologne', 'cat kuku', 'kuku palsu', 'bulu mata', 'eyebrow', 'pensil alis', 'contour',
      'highlighter', 'primer', 'setting spray', 'face mist', 'face wash', 'sabun wajah', 'jerawat', 'acne',
      'whitening', 'brightening', 'anti aging', 'anti-aging', 'kolagen', 'glowing', 'lip serum', 'hair serum'
    ]
  },
  {
    name: 'Perawatan Diri & Kesehatan',
    keywords: [
      'sabun', 'sampo', 'shampoo', 'conditioner', 'kondisioner', 'pasta gigi', 'sikat gigi', 'mouthwash',
      'obat', 'vitamin', 'suplemen', 'masker', 'hand sanitizer', 'tisu', 'tissue', 'pembalut', 'razor',
      'pisau cukur', 'parfum rambut', 'hair tonic', 'wig', 'sisir', 'sikat rambut', 'minyak kayu putih',
      'minyak angin', 'plester', 'koyo', 'thermometer', 'termometer', 'alat kesehatan', 'nebulizer',
      'kesehatan', 'herbal', 'jamu', 'kapsul', 'tablet', 'salep', 'balsem', 'hand cream', 'foot cream',
      'body scrub', 'sabun mandi', 'shower', 'pembersih kewanitaan', 'kondom', 'alat kontrasepsi', 'masker medis'
    ]
  },
  {
    name: 'Ibu & Bayi',
    keywords: [
      'bayi', 'baby', 'balita', 'popok', 'diaper', 'dot', 'botol susu', 'stroller', 'kereta bayi', 'mainan',
      'toy', 'mainan anak', 'baju anak', 'anak', 'kids', 'mpasi', 'empeng', 'gendongan', 'car seat', 'bouncer',
      'baby walker', 'puzzle', 'lego', 'block', 'action figure', 'boneka', 'doll', 'figure', 'gacha', 'tomica',
      'hot wheels', 'remote control', 'rc car', 'drone mini', 'kartu', 'tcg', 'koleksi', 'keychain', 'gantungan kunci'
    ]
  },
  {
    name: 'Elektronik & Gadget',
    keywords: [
      'hp', 'handphone', 'smartphone', 'iphone', 'android', 'xiaomi', 'oppo', 'vivo', 'realme', 'samsung',
      'charger', 'kabel data', 'powerbank', 'power bank', 'earphone', 'headset', 'earbuds', 'tws', 'speaker',
      'bluetooth', 'smartwatch', 'smart watch', 'tablet', 'laptop', 'keyboard', 'mouse', 'monitor',
      'flashdisk', 'memory card', 'microsd', 'ssd', 'hdd', 'webcam', 'mikrofon', 'microphone', 'tripod',
      'ring light', 'kamera', 'gopro', 'drone', 'tv', 'remote', 'antena', 'router', 'wifi', 'printer',
      'tinta', 'proyektor', 'gadget', 'softcase', 'soft case', 'hard case', 'tempered glass', 'casing hp',
      'case hp', 'lcd', 'touchscreen', 'kipas angin', 'vacuum cleaner', 'setrika', 'dispenser', 'rice cooker',
      'magic com', 'blender', 'mixer', 'kompor', 'oven', 'air fryer', 'kulkas', 'freezer', 'mesin cuci',
      'microwave', 'toaster', 'juicer', 'grinder', 'hand mixer', 'bor', 'gerinda', 'mesin jahit', 'pompa'
    ]
  },
  {
    name: 'Olahraga & Outdoor',
    keywords: [
      'olahraga', 'sport', 'fitness', 'gym', 'dumbbell', 'barbel', 'skipping', 'yoga', 'matras', 'treadmill',
      'sepeda', 'helm', 'jas hujan', 'raincoat', 'payung', 'camping', 'tenda', 'sleeping bag', 'senter',
      'headlamp', 'pancing', 'fishing', 'joran', 'bola', 'basket', 'futsal', 'badminton', 'raket', 'renang',
      'pelampung', 'skateboard', 'sarung tangan', 'knee pad', 'deker', 'hand grip', 'resistance band',
      'sepatu running', 'sepatu olahraga', 'sepatu bola', 'sepatu futsal', 'jersey', 'baju bola', 'kaos kaki bola',
      'tas gunung', 'carrier', 'hiking', 'trekking', 'kompas', 'pisau lipat', 'multitool', 'tracking'
    ]
  },
  {
    name: 'Rumah Tangga & Dapur',
    keywords: [
      'rak', 'laci', 'lemari', 'meja', 'kursi', 'sofa', 'kasur', 'sprei', 'bed cover', 'bantal', 'guling',
      'selimut', 'karpet', 'tirai', 'gorden', 'dapur', 'wajan', 'panci', 'wok', 'pisau dapur', 'talenan',
      'spatula', 'sendok', 'piring', 'mangkuk', 'gelas', 'cangkir', 'mug', 'tumbler', 'botol minum', 'termos',
      'kotak makan', 'lunch box', 'tempat sampah', 'sapu', 'pel', 'mop', 'sikat', 'ember', 'jemuran',
      'hanger', 'gantungan baju', 'kotak penyimpanan', 'container', 'keranjang', 'vas', 'pot', 'tanaman',
      'hiasan', 'jam dinding', 'cermin', 'handuk', 'keset', 'sarung bantal', 'taplak', 'pembatas', 'sekat',
      'organizer', 'kotak tisu', 'tempat remote', 'lampu tidur', 'lampu hias', 'lampu meja', 'lampu dinding'
    ]
  },
  {
    name: 'Fashion Pria',
    keywords: [
      'baju pria', 'kaos pria', 'kemeja', 'kaos', 't-shirt', 'tshirt', 'oversized', 'polo', 'jaket', 'sweater',
      'hoodie', 'windbreaker', 'bomber', 'celana', 'jeans', 'chino', 'short', 'shorts', 'boxer', 'jas',
      'blazer', 'vest', 'rompi', 'sepatu', 'sandal', 'sneakers', 'sneaker', 'kacamata', 'topi', 'cap',
      'ikat pinggang', 'belt', 'dompet', 'ransel', 'backpack', 'jam tangan', 'pakaian pria', 'setelan',
      'batik', 'kaos kaki', 'tracktop', 'tracksuit', 'jogger', 'cargo', 'pakaian', 'baju', 'fashion'
    ]
  },
  {
    name: 'Fashion Wanita',
    keywords: [
      'wanita', 'dress', 'kebaya', 'tunik', 'blouse', 'blus', 'atasan', 'bawahan', 'rok', 'kulot', 'legging',
      'cardigan', 'outer', 'bra', 'lingerie', 'piyama', 'pakaian wanita', 'tas wanita', 'sepatu wanita',
      'sandal wanita', 'bros', 'anting', 'kalung', 'gelang', 'cincin', 'aksesoris', 'jepit rambut', 'bando',
      'scrunchie', 'tas', 'koper', 'sling bag', 'shoulder bag', 'totebag', 'tote bag', 'sling', 'clutch'
    ]
  },
  {
    name: 'Hobi, Buku & Alat Tulis',
    keywords: [
      'buku', 'novel', 'komik', 'alat tulis', 'pensil', 'pulpen', 'pena', 'spidol', 'stabilo', 'krayon',
      'cat air', 'kuas', 'kanvas', 'sketchbook', 'jurnal', 'planner', 'sticky note', 'binder', 'map',
      'rautan', 'penghapus', 'penggaris', 'gunting', 'lem', 'stiker', 'poster', 'wall decor', 'miniatur',
      'akrilik', 'custom', 'frame', 'pigura', 'pajangan', 'foto', 'album', 'scrapbook', 'kalender',
      'puzzle', 'board game', 'kartu remi', 'alat musik', 'gitar', 'ukulele', 'keyboard musik', 'piano',
      'biola', 'drum', 'harmonika', 'suling', 'jual beli', 'tanaman hias', 'bibit', 'benih', 'pupuk'
    ]
  }
];

const CATID_HINTS = {
  '100630': 'Kecantikan',
  '100636': 'Rumah Tangga & Dapur',
  '100637': 'Rumah Tangga & Dapur',
  '100011': 'Fashion Pria',
  '100017': 'Fashion Wanita'
};

function normalizeText(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Cocokkan kata kunci di dalam teks nama produk.
 * - Frasa (mengandung spasi): substring biasa.
 * - Kata tunggal: harus berada di awal kata (batas sebelum kata), sufiks diperbolehkan
 *   (mis. "payung" cocok dengan "payungnya"), sehingga "tas" tidak cocok dengan "atas".
 */
function keywordMatch(textLower, keyword) {
  const kw = String(keyword || '').toLowerCase().trim();
  if (!kw) return false;
  if (kw.includes(' ')) return textLower.includes(kw);
  let from = 0;
  while (true) {
    const idx = textLower.indexOf(kw, from);
    if (idx < 0) return false;
    const prev = idx > 0 ? textLower[idx - 1] : '';
    if (!prev || !/[a-z0-9]/.test(prev)) return true;
    from = idx + 1;
  }
}

function categorize(name, catid) {
  const text = normalizeText(name);
  for (const rule of CATEGORY_RULES) {
    for (const kw of rule.keywords) {
      if (keywordMatch(text, kw)) return rule.name;
    }
  }
  if (catid != null && CATID_HINTS[String(catid)]) return CATID_HINTS[String(catid)];
  return 'Lainnya';
}

/* ------------------------------------------------------------------ */
/* Musim & momen belanja                                               */
/* ------------------------------------------------------------------ */

const SEASON_THEMES = {
  nataru: {
    label: 'Tahun Baru',
    keywords: [
      'tahun baru', 'nataru', 'kado', 'hampers', 'parsel', 'payung', 'jas hujan', 'raincoat', 'jaket',
      'sweater', 'hoodie', 'jaket bomber', 'tumbler', 'botol minum', 'sepatu', 'sneakers', 'tas', 'ransel',
      'dompet', 'koper', 'resolusi', 'kalender', 'pesta', 'kembang api', 'lampu', 'lilin', 'parfum', 'aroma',
      'speaker', 'headset', 'earphone', 'tripod', 'kamera', 'powerbank', 'power bank', 'rak', 'sprei',
      'bantal', 'sarung bantal', 'bed cover', 'jam tangan', 'baju baru', 'dress', 'kemeja', 'gamis', 'mukena'
    ]
  },
  hujan: {
    label: 'Musim Hujan',
    keywords: [
      'payung', 'jas hujan', 'raincoat', 'mantel', 'jaket', 'jaket anti air', 'anti air', 'waterproof',
      'windbreaker', 'sepatu', 'sandal', 'tas', 'ransel', 'backpack', 'hoodie', 'sweater', 'kaos kaki',
      'pengering', 'rak sepatu', 'cover', 'helm', 'vitamin', 'obat', 'masker', 'tumbler', 'termos',
      'jaket bomber', 'parasut', 'anti rembes', 'anti tembus', 'water repellent'
    ]
  },
  ramadan: {
    label: 'Ramadan',
    keywords: [
      'ramadan', 'puasa', 'sahur', 'buka puasa', 'takjil', 'kurma', 'ajwa', 'mukena', 'mukenah', 'sajadah',
      'sejadah', 'tasbih', 'al quran', 'al-quran', 'quran', "qur'an", 'baju koko', 'koko', 'gamis', 'daster',
      'hijab', 'kerudung', 'pashmina', 'parsel', 'hampers', 'sirup', 'kelapa', 'kue', 'biskuit', 'kopi',
      'teh', 'madu', 'sprei', 'bed cover', 'sarung', 'peci', 'topi', 'mukena travel', 'travel mukena',
      'lampu', 'hiasan', 'stiker', 'kalender', 'tumbler', 'botol minum', 'blender', 'mixer', 'air fryer',
      'oven', 'wajan', 'panci', 'toples', 'kotak makan', 'lunch box'
    ]
  },
  lebaran: {
    label: 'Idul Fitri',
    keywords: [
      'lebaran', 'idul fitri', 'halal bihalal', 'thr', 'amplop', 'parsel', 'hampers', 'kue kering', 'nastar',
      'kastengel', 'baju lebaran', 'baju koko', 'koko', 'gamis', 'mukena', 'mukenah', 'al quran', 'quran',
      'sajadah', 'sejadah', 'mudik', 'koper', 'tas', 'oleh oleh', 'sirup', 'kurma', 'daster', 'hijab',
      'kerudung', 'sarung', 'peci', 'sandal', 'sepatu', 'bed cover', 'sprei', 'mukena travel', 'biskuit',
      'toples', 'kotak', 'food container', 'kotak makan', 'tumbler', 'dress', 'kemeja', 'batik'
    ]
  }
};

// Perkiraan awal Ramadan & Idul Fitri (perlu konfirmasi resmi pemerintah/Hisab).
const RAMADAN_ESTIMATES = {
  2026: '2026-02-18T00:00:00+07:00',
  2027: '2027-02-08T00:00:00+07:00',
  2028: '2028-01-28T00:00:00+07:00',
  2029: '2029-01-16T00:00:00+07:00',
  2030: '2030-01-06T00:00:00+07:00'
};
const EID_ESTIMATES = {
  2026: '2026-03-20T00:00:00+07:00',
  2027: '2027-03-10T00:00:00+07:00',
  2028: '2028-02-27T00:00:00+07:00',
  2029: '2029-02-14T00:00:00+07:00',
  2030: '2030-02-04T00:00:00+07:00'
};

function pickUpcoming(map, now) {
  const year = now.getFullYear();
  for (let y = year - 1; y <= year + 2; y++) {
    if (!map[y]) continue;
    const d = new Date(map[y]);
    // masih relevan sampai 10 hari setelah tanggal
    if (d.getTime() + 10 * 86400000 >= now.getTime()) return d;
  }
  return null;
}

function getSeasonContext(now = new Date()) {
  const m = now.getMonth() + 1; // 1-12
  const active = [];
  const themes = [];

  // Tahun Baru: 1 Nov - 10 Jan (puncak akhir Des)
  if (m === 11 || m === 12 || m === 1) {
    const isEarlyJan = m === 1 && now.getDate() <= 10;
    if (m === 11 || m === 12 || isEarlyJan) {
      themes.push('nataru');
      active.push(m === 1 ? 'Awal Tahun' : 'Tahun Baru');
    }
  }
  // Musim hujan Indonesia: sekitar Nov - April
  if (m >= 11 || m <= 4) {
    themes.push('hujan');
    active.push('Musim Hujan');
  }

  const ramadanDate = pickUpcoming(RAMADAN_ESTIMATES, now);
  const eidDate = pickUpcoming(EID_ESTIMATES, now);
  const dayMs = 86400000;
  let ramadanDay = null;
  let eidDay = null;
  let ramadanStatus = null;
  let eidStatus = null;

  if (ramadanDate) {
    ramadanDay = Math.ceil((ramadanDate.getTime() - startOfDay(now).getTime()) / dayMs);
    if (ramadanDay <= 0 && ramadanDay > -31) {
      themes.push('ramadan');
      active.push('Ramadan');
      ramadanStatus = `Sedang berlangsung (hari ke-${Math.max(1, 1 - ramadanDay)})`;
    } else if (ramadanDay > 0 && ramadanDay <= 35) {
      themes.push('ramadan');
      active.push('Persiapan Ramadan');
      ramadanStatus = `Sekitar ${ramadanDay} hari lagi (estimasi ${formatDateId(ramadanDate)})`;
    } else if (ramadanDay > 35) {
      ramadanStatus = `Sekitar ${ramadanDay} hari lagi (estimasi ${formatDateId(ramadanDate)})`;
    }
  }
  if (eidDate) {
    eidDay = Math.ceil((eidDate.getTime() - startOfDay(now).getTime()) / dayMs);
    if (eidDay <= 14 && eidDay > -11) {
      themes.push('lebaran');
      active.push(eidDay > 0 ? 'Persiapan Lebaran' : 'Idul Fitri');
      eidStatus = eidDay > 0 ? `Sekitar ${eidDay} hari lagi (estimasi ${formatDateId(eidDate)})` : 'Sedang berlangsung';
    } else if (eidDay > 14) {
      eidStatus = `Sekitar ${eidDay} hari lagi (estimasi ${formatDateId(eidDate)})`;
    }
  }

  const uniqueThemes = Array.from(new Set(themes));
  const keywordSet = new Set();
  for (const t of uniqueThemes) {
    for (const kw of SEASON_THEMES[t].keywords) keywordSet.add(kw);
  }

  const themeLabels = uniqueThemes.map((t) => SEASON_THEMES[t].label);
  const label = active.length ? active.join(' & ') : 'Momen umum';

  let focus = '';
  if (uniqueThemes.includes('nataru')) {
    focus = 'Puncak belanja akhir Desember–1 Januari: kado Tahun Baru, perlengkapan musim hujan, dan rumah.';
  } else if (uniqueThemes.includes('hujan')) {
    focus = 'Musim hujan: payung, jas hujan, jaket, alas kaki, dan perlengkapan anti air.';
  } else if (uniqueThemes.includes('lebaran')) {
    focus = 'Persiapan Lebaran: busana muslim, mukena, sajadah, hampers, dan perlengkapan mudik.';
  } else if (uniqueThemes.includes('ramadan')) {
    focus = 'Persiapan & bulan Ramadan: busana muslim, sajadah, mukena, kurma, takjil, dan perlengkapan dapur.';
  } else {
    focus = 'Tidak ada momen musiman besar yang aktif saat ini.';
  }

  return {
    label,
    themes: uniqueThemes,
    themeLabels,
    keywords: Array.from(keywordSet),
    focus,
    ramadan: ramadanDate
      ? { date: ramadanDate.toISOString(), dateLabel: formatDateId(ramadanDate), daysUntil: ramadanDay, status: ramadanStatus, estimated: true }
      : null,
    eid: eidDate
      ? { date: eidDate.toISOString(), dateLabel: formatDateId(eidDate), daysUntil: eidDay, status: eidStatus, estimated: true }
      : null
  };
}

function matchSeasonKeywords(name, season) {
  const text = normalizeText(name);
  const matches = [];
  if (!season || !Array.isArray(season.keywords)) return { matches, boost: 0 };
  for (const kw of season.keywords) {
    if (keywordMatch(text, kw)) matches.push(kw);
    if (matches.length >= 8) break;
  }
  const boost = matches.length ? Math.min(8, 3.5 + (matches.length - 1) * 1.5) : 0;
  return { matches, boost };
}

function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

const ID_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
function formatDateId(d) {
  const x = new Date(d);
  return `${x.getDate()} ${ID_MONTHS[x.getMonth()]} ${x.getFullYear()}`;
}

module.exports = {
  CATEGORY_RULES,
  SEASON_THEMES,
  keywordMatch,
  categorize,
  getSeasonContext,
  matchSeasonKeywords,
  formatDateId
};
