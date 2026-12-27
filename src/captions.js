'use strict';

/**
 * Generator caption heuristik dari kumpulan ulasan — offline, tanpa dependency,
 * tanpa AI eksternal. Kernu: analisis kata & tema ulasan (positif/negatif),
 * pilih kutipan terbaik, lalu rangkai 3 gaya caption + hashtag.
 *
 * Keluaran generateCaptions():
 * {
 *   basedOnReviews, reviewCount, avgRating,
 *   themes: [{label, count}], keywords: [..], quotes: [..], caution: string|null,
 *   variants: [{id, label, text}], hashtags: '#...'
 * }
 */

const STOPWORDS = new Set(
  ('yang dan di ke dari ini itu dengan untuk adalah ada punya bisa harus mau baru masih cuma '
    + 'tidak nggak ga gak gak belum sudah akan tapi tetapi atau juga sangat banget lebih paling '
    + 'ya sih deh kok dong lah kan nya pun sihperlu bisa2 perlu harusnya yaudah '
    + 'saya aku dia mereka kita anda kamu belian daro '
    + 'the a an is are was were be been being have has had do does did will would can could '
    + 'shall should may might must of in on at to for with as by about from into over after '
    + 'before between out up down off than then that this these those it its his her your my '
    + 'our their you he she we they i me him so such no nor not only own same too very just '
    + 'now here there when where why how all any both each few more most some other')
    .split(/\s+/)
    .filter(Boolean)
);

/* Aspek/tema yang sering muncul di ulasan produk Shopee (kata kunci substring). */
const ASPECTS = [
  { label: 'pengiriman cepat', words: ['pengiriman cepat', 'cepat sampai', 'dikirim cepat', 'pengiriman', 'dikirim', 'sampai', 'ongkir', 'express', 'cepet', 'fast respon'] },
  { label: 'produk asli / sesuai deskripsi', words: ['asli', 'ori', 'original', 'resmi', 'garansi', 'sesuai foto', 'sesuai gambar', 'sesuai deskripsi', 'persis seperti', 'real pict', 'like picture'] },
  { label: 'harga worth it', words: ['worth it', 'worth', 'murah', 'hemat', 'diskon', 'terjangkau', 'promo', 'value for money'] },
  { label: 'kualitas bagus', words: ['kualitas', 'awet', 'tahan lama', 'kokoh', 'premium', 'bagus', 'mantap', 'nyaman', 'jernih', 'halus', 'rapi jahitan', 'enak'] },
  { label: 'ukuran pas', words: ['ukuran pas', 'pas di badan', 'pas badan', 'ukuran sesuai', 'sesuai ukuran', 'size pas', 'muat'] },
  { label: 'penjual ramah & responsif', words: ['ramah', 'respon', 'responsif', 'penjual', 'seller', 'fast res', 'dibalas', 'chat'] },
  { label: 'kemasan rapi & aman', words: ['kemasan', 'packing', 'bubble wrap', 'bungkus', 'packaging', 'dus', 'aman sampai'] },
  { label: 'rekomendasi / beli lagi', words: ['beli lagi', 'order lagi', 'repurchase', 'rekomendasi', 'recommended', 'second', 'ulang'] }
];

function normWord(w) {
  return String(w == null ? '' : w).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function tokens(text) {
  return normWord(text)
    .split(' ')
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasPhrase(lowerText, phrase) {
  const p = phrase.toLowerCase();
  if (p.includes(' ')) return lowerText.includes(p);
  return new RegExp(`\\b${escapeRe(p)}\\b`).test(lowerText);
}

function countAspects(reviews, { positiveOnly = true } = {}) {
  const counts = new Map();
  for (const r of reviews) {
    const rating = Number(r.rating);
    const isPositive = !Number.isFinite(rating) || rating >= 4;
    if (positiveOnly && !isPositive) continue;
    const lower = normWord(r.text || '');
    for (const aspect of ASPECTS) {
      if (aspect.words.some((w) => hasPhrase(lower, w))) {
        counts.set(aspect.label, (counts.get(aspect.label) || 0) + 1);
      }
    }
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
}

function topKeywords(reviews, limit = 5) {
  const freq = new Map();
  for (const r of reviews) {
    const seen = new Set();
    for (const t of tokens(r.text || '')) {
      if (seen.has(t)) continue;
      seen.add(t);
      freq.set(t, (freq.get(t) || 0) + 1);
    }
  }
  return [...freq.entries()]
    .filter(([w]) => w.length >= 4)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([w]) => w);
}

function pickQuotes(reviews, limit = 3) {
  const scored = reviews
    .map((r, idx) => ({ r, idx }))
    .filter(({ r }) => {
      const len = String(r.text || '').trim().length;
      return len >= 25 && len <= 400;
    })
    .sort((a, b) => {
      const ra = Number.isFinite(Number(a.r.rating)) ? Number(a.r.rating) : 3;
      const rb = Number.isFinite(Number(b.r.rating)) ? Number(b.r.rating) : 3;
      return rb - ra || a.idx - b.idx;
    });
  const quotes = [];
  for (const { r } of scored) {
    const text = String(r.text).replace(/\s+/g, ' ').trim();
    const short = text.length > 120 ? text.slice(0, 117).replace(/\s+\S*$/, '') + '…' : text;
    if (quotes.some((q) => q.text === short)) continue;
    quotes.push({ text: short, rating: Number.isFinite(Number(r.rating)) ? Number(r.rating) : null, reviewer: r.reviewer || null });
    if (quotes.length >= limit) break;
  }
  return quotes;
}

function pickCaution(reviews) {
  //.rating terendah lebih dulu — catatan paling penting dari ulasan negatif
  const negative = reviews
    .map((r, idx) => ({ r, idx }))
    .filter(({ r }) => Number.isFinite(Number(r.rating)) && Number(r.rating) <= 3 && String(r.text || '').trim().length >= 15)
    .sort((a, b) => Number(a.r.rating) - Number(b.r.rating) || a.idx - b.idx);
  if (!negative.length) return null;
  const first = String(negative[0].r.text).replace(/\s+/g, ' ').trim();
  const short = first.length > 90 ? first.slice(0, 87).replace(/\s+\S*$/, '') + '…' : first;
  return short;
}

function fmtPrice(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return null;
  return 'Rp' + Math.round(v).toLocaleString('id-ID');
}

function slugTag(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24);
}

/**
 * @param {{name:string, price?:number|null, ratingStar?:number|null, sold?:number|null, category?:string|null, productLink?:string|null}} product
 * @param {Array<{rating:number|null, text:string, reviewer:string|null, date:string|null}>} reviews
 */
function generateCaptions(product, reviews) {
  const p = product && typeof product === 'object' ? product : {};
  const name = String(p.name || 'Produk').trim();
  const list = Array.isArray(reviews) ? reviews.filter((r) => r && (String(r.text || '').trim() || r.videoUrl)) : [];
  const withText = list.filter((r) => String(r.text || '').trim());
  const rated = withText.filter((r) => Number.isFinite(Number(r.rating)));
  const avgRating = rated.length
    ? Math.round((rated.reduce((a, r) => a + Number(r.rating), 0) / rated.length) * 10) / 10
    : (Number.isFinite(Number(p.ratingStar)) ? Math.round(Number(p.ratingStar) * 10) / 10 : null);
  const price = fmtPrice(p.price);
  const soldText = Number.isFinite(Number(p.sold)) && Number(p.sold) > 0
    ? `${Math.round(Number(p.sold)).toLocaleString('id-ID')} terjual`
    : null;

  const basedOnReviews = withText.length > 0;
  const themes = basedOnReviews ? countAspects(withText, { positiveOnly: true }) : [];
  const keywords = basedOnReviews ? topKeywords(withText, 5) : [];
  const quotes = basedOnReviews ? pickQuotes(withText, 3) : [];
  const caution = basedOnReviews ? pickCaution(withText) : null;

  const themePhrase = themes.length
    ? themes.slice(0, 2).map((t) => t.label).join(' & ')
    : (basedOnReviews ? 'ulasan positif dari pembeli' : 'produk pilihan radar');
  const stars = avgRating != null ? `⭐ ${String(avgRating).replace('.', ',')}/5` : null;
  const reviewNote = basedOnReviews && withText.length
    ? `dari ${withText.length} ulasan`
    : (Number.isFinite(Number(p.reviewCount)) && Number(p.reviewCount) > 0 ? `(${Math.round(Number(p.reviewCount)).toLocaleString('id-ID')} ulasan di Shopee)` : null);

  const variants = [];

  if (basedOnReviews) {
    const q1 = quotes[0] ? quotes[0].text : null;
    const q2 = quotes[1] ? quotes[1].text : null;

    // 1. Singkat & padat
    variants.push({
      id: 'singkat',
      label: 'Singkat & padat',
      text: [
        `✨ ${name}`,
        `${themePhrase[0].toUpperCase()}${themePhrase.slice(1)} — ${stars ? stars + (reviewNote ? ` ${reviewNote}` : '') : 'ulasan pembeli positif'}.`,
        q1 ? `"${q1}"` : null,
        [price ? `💰 ${price}` : null, soldText].filter(Boolean).join(' · ') || null,
        '🛒 Cek detail & harga terbaru di link bio!'
      ].filter(Boolean).join('\n')
    });

    // 2. Bercerita
    variants.push({
      id: 'cerita',
      label: 'Bercerita (storytelling)',
      text: [
        `Banyak yang nanya soal ${name}, jadi ini rangkuman ulasan pembeli yang beneran udah pakai ✨`,
        q1 ? `Yang paling sering disebut: "${q1}"${quotes[0].reviewer ? ` — ${quotes[0].reviewer}` : ''}.` : `Kesan umum pembeli: ${themePhrase}.`,
        q2 ? `Ulasan lain: "${q2}"` : null,
        stars ? `Rata-rata ${stars}${reviewNote ? ` ${reviewNote}` : ''}${price ? `, harganya ${price}` : ''}.` : null,
        caution ? `Catatan jujur: ${caution}${caution.endsWith('…') ? '' : '.'}` : null,
        `${soldText ? `${soldText}. ` : ''}Mau coba? Checkout lewat link di bio 🛒`
      ].filter(Boolean).join('\n')
    });

    // 3. Poin-poin
    const topThemes = themes.slice(0, 3);
    variants.push({
      id: 'poin',
      label: 'Poin-poin (bullet)',
      text: [
        `✅ ${name} kata ulasan nyata:`,
        ...(topThemes.length ? topThemes.map((t) => `✅ ${t.label} (${t.count} ulasan)`) : ['✅ ulasan pembeli positif']),
        caution ? `⚠️ Catatan: ${caution}` : null,
        [stars ? `⭐ ${String(avgRating).replace('.', ',')}/5${reviewNote ? ` ${reviewNote}` : ''}` : null, price ? `💰 ${price}` : null, soldText].filter(Boolean).join(' · '),
        '🛒 Order lewat link afiliasi di bio — harga bisa berubah kapan aja!'
      ].filter(Boolean).join('\n')
    });
  } else {
    // Tanpa ulasan — caption generik berbasis data katalog, ditandai apa adanya.
    variants.push({
      id: 'singkat',
      label: 'Singkat & padat (tanpa ulasan)',
      text: [
        `✨ ${name}`,
        `${price ? `💰 ${price}` : 'Cek harga terbaru'}${stars ? ` · ${stars}` : ''}${soldText ? ` · ${soldText}` : ''}`,
        reviewNote ? `🗣️ ${reviewNote}` : null,
        '🛒 Cek detail di link bio!'
      ].filter(Boolean).join('\n')
    });
    variants.push({
      id: 'cerita',
      label: 'Bercerita (tanpa ulasan)',
      text: [
        `Lagi incar ${name}? ${price ? `Harganya ${price}` : 'Cek harga terbaru dulu di keranjang'}.`,
        stars ? `Rating di Shopee ${stars}${reviewNote ? ` ${reviewNote}` : ''}.` : null,
        soldText ? `Sudah ${soldText} — sinyal permintaan bagus.` : null,
        'Belum ada kumpulan ulasan yang diimpor ke XtraRadar — setelah kamu impor ulasannya, caption ini otomatis jadi lebih kaya. Sementara itu, cek detail & video pembeli langsung di link bio 🛒'
      ].filter(Boolean).join('\n')
    });
    variants.push({
      id: 'poin',
      label: 'Poin-poin (tanpa ulasan)',
      text: [
        `📦 ${name}`,
        [price ? `💰 ${price}` : null, stars ? `⭐ ${String(avgRating).replace('.', ',')}/5` : null, soldText].filter(Boolean).join(' · '),
        '✅ Cek rating & ulasan terbaru sebelum checkout',
        '🛒 Link afiliasi di bio'
      ].filter(Boolean).join('\n')
    });
  }

  const tagSource = basedOnReviews ? keywords : [];
  const hashtags = [
    ...tagSource.slice(0, 3).map((w) => `#${slugTag(w)}`),
    `#${slugTag(name.split(' ').slice(0, 2).join(''))}`,
    '#racunshopee',
    '#shopeehaul',
    '#reviewjujur'
  ].filter((h, i, arr) => h.length > 2 && arr.indexOf(h) === i).join(' ');

  return {
    basedOnReviews,
    reviewCount: withText.length,
    avgRating,
    themes: themes.slice(0, 6),
    keywords,
    quotes: quotes.map((q) => q.text),
    caution,
    variants,
    hashtags
  };
}

module.exports = { generateCaptions, STOPWORDS, ASPECTS, tokens, countAspects, topKeywords };