require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const ROOT = path.resolve(__dirname, '..');
const DATA_PATH = path.join(ROOT, 'advent-days.json');
const BUCKET_NAME = 'advent-assets';

const VALID_TYPES = new Set([
  'quote',
  'photo',
  'memory',
  'coupon',
  'audio',
  'question',
  'clue',
  'special',
]);

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

function isLocalAssetRef(mediaUrl) {
  if (!mediaUrl || typeof mediaUrl !== 'string') return false;
  const trimmed = mediaUrl.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return false;
  return trimmed.startsWith('advent-assets/') || trimmed.startsWith('./advent-assets/');
}

async function ensureBucket(supabase) {
  const { data: buckets, error: listErr } = await supabase.storage.listBuckets();
  if (listErr) throw new Error(`Impossibile elencare i bucket Storage: ${listErr.message}`);
  const exists = (buckets || []).some((b) => b.name === BUCKET_NAME);
  if (!exists) {
    const { error: createErr } = await supabase.storage.createBucket(BUCKET_NAME, {
      public: true,
    });
    if (createErr) throw new Error(`Errore creazione bucket "${BUCKET_NAME}": ${createErr.message}`);
    console.log(`[Storage] Bucket pubblico "${BUCKET_NAME}" creato.`);
  }
}

async function uploadLocalAsset(supabase, dayNumber, relPath) {
  const cleanRel = relPath.replace(/^\.\//, '');
  const fullPath = path.resolve(ROOT, cleanRel);
  if (!fullPath.startsWith(path.join(ROOT, 'advent-assets'))) {
    throw new Error(`Percorso asset non valido per giorno ${dayNumber}: ${relPath}`);
  }
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File locale mancante per giorno ${dayNumber}: ${fullPath}`);
  }

  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
  const fileBuffer = fs.readFileSync(fullPath);
  const storagePath = `day-${String(dayNumber).padStart(2, '0')}/${path.basename(fullPath)}`;

  const { error: uploadErr } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(storagePath, fileBuffer, { contentType, upsert: true });

  if (uploadErr) {
    throw new Error(`Upload fallito per giorno ${dayNumber} (${cleanRel}): ${uploadErr.message}`);
  }

  const { data } = supabase.storage.from(BUCKET_NAME).getPublicUrl(storagePath);
  console.log(`[Storage] Giorno ${dayNumber}: caricato ${cleanRel} -> ${data.publicUrl}`);
  return data.publicUrl;
}

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    console.error('Errore: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY devono essere configurati nel file .env');
    process.exit(1);
  }

  if (!fs.existsSync(DATA_PATH)) {
    console.error(`Errore: file ${DATA_PATH} non trovato.`);
    process.exit(1);
  }

  const rawDays = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  if (!Array.isArray(rawDays) || rawDays.length === 0) {
    console.error('Errore: advent-days.json deve contenere un array non vuoto di giorni.');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const hasLocalAssets = rawDays.some((d) => isLocalAssetRef(d.media_url));
  if (hasLocalAssets) {
    await ensureBucket(supabase);
  }

  const nowIso = new Date().toISOString();
  const rowsToUpsert = [];

  for (const day of rawDays) {
    if (!Number.isInteger(day.day_number) || day.day_number < 1 || day.day_number > 25) {
      throw new Error(`day_number non valido: ${JSON.stringify(day)}`);
    }
    if (!VALID_TYPES.has(day.content_type)) {
      throw new Error(`content_type non valido per giorno ${day.day_number}: ${day.content_type}`);
    }
    if (!day.unlock_date || !/^\d{4}-\d{2}-\d{2}$/.test(day.unlock_date)) {
      throw new Error(`unlock_date non valida per giorno ${day.day_number}: ${day.unlock_date}`);
    }

    let resolvedMediaUrl = day.media_url ? String(day.media_url).trim() : null;
    if (resolvedMediaUrl === '') resolvedMediaUrl = null;

    if (isLocalAssetRef(resolvedMediaUrl)) {
      resolvedMediaUrl = await uploadLocalAsset(supabase, day.day_number, resolvedMediaUrl);
    }

    rowsToUpsert.push({
      day_number: day.day_number,
      unlock_date: day.unlock_date,
      content_type: day.content_type,
      secondary_type: day.secondary_type || null,
      title: String(day.title || `Giorno ${day.day_number}`),
      body_text: String(day.body_text || ''),
      secondary_text: day.secondary_text ? String(day.secondary_text) : null,
      media_url: resolvedMediaUrl,
      coupon_title: day.coupon_title ? String(day.coupon_title) : null,
      coupon_description: day.coupon_description ? String(day.coupon_description) : null,
      updated_at: nowIso,
    });
  }

  const { data, error } = await supabase
    .from('advent_days')
    .upsert(rowsToUpsert, { onConflict: 'day_number' })
    .select('day_number, title, content_type, is_opened');

  if (error) {
    console.error('Errore durante il sync su Supabase:', error.message);
    if (error.message.includes('advent_days')) {
      console.error('Suggerimento: assicurati di aver eseguito prima supabase/migrations/001_advent_calendar.sql nell\'SQL Editor di Supabase.');
    }
    process.exit(1);
  }

  console.log(`\nSync completato con successo! (${data.length} giorni aggiornati su Supabase)`);
  console.log('Nota: is_opened, opened_at, linked_coupon_id e user_answer esistenti sono stati preservati.');
}

main().catch((err) => {
  console.error('Errore fatale:', err.message);
  process.exit(1);
});
