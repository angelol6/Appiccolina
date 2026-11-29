require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const oneSignalAppId = process.env.ONESIGNAL_APP_ID;
  const oneSignalApiKey = process.env.ONESIGNAL_API_KEY;
  const targetUser = process.env.ADVENT_NOTIFY_USER || 'Simo';

  if (!supabaseUrl || !serviceKey) {
    console.error('Errore: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY mancanti nel .env');
    process.exit(1);
  }
  if (!oneSignalAppId || !oneSignalApiKey) {
    console.error('Errore: ONESIGNAL_APP_ID e ONESIGNAL_API_KEY mancanti nel .env');
    process.exit(1);
  }

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  if (today < '2026-12-01' || today > '2026-12-25') {
    console.log(`Oggi (${today}) non è nel periodo 1-25 dicembre 2026. Nessuna notifica inviata.`);
    return;
  }

  const dayNumber = Number(today.slice(8, 10));
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: day, error } = await supabase
    .from('advent_days')
    .select('day_number, title, is_opened')
    .eq('day_number', dayNumber)
    .single();

  if (error || !day) {
    console.error('Impossibile leggere la casella di oggi:', error ? error.message : 'non trovata');
    process.exit(1);
  }

  if (day.is_opened) {
    console.log(`La casella del ${dayNumber} dicembre è già stata aperta. Nessuna notifica inviata.`);
    return;
  }

  const msg = `È disponibile la casella del ${dayNumber} dicembre del Calendario dell'Avvento! 🎄`;
  const payload = {
    app_id: oneSignalAppId,
    target_channel: 'push',
    headings: { en: 'Appiccolina', it: 'Appiccolina' },
    contents: { en: msg, it: msg },
    url: 'https://angelol6.github.io/Appiccolina/',
    web_push_topic: `advent_daily_${dayNumber}`,
    collapse_id: `advent_daily_${dayNumber}`,
  };

  const res = await fetch('https://api.onesignal.com/notifications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: `Bearer ${oneSignalApiKey}`,
    },
    body: JSON.stringify({ ...payload, include_aliases: { external_id: [targetUser] } }),
  });

  const json = await res.json();
  if (!res.ok || (json.errors && json.errors.length > 0)) {
    const fallback = await fetch('https://api.onesignal.com/notifications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${oneSignalApiKey}`,
      },
      body: JSON.stringify({
        ...payload,
        filters: [{ field: 'tag', key: 'username', relation: '=', value: targetUser }],
      }),
    });
    const fbJson = await fallback.json();
    if (!fallback.ok) {
      console.error('Errore invio OneSignal:', fbJson);
      process.exit(1);
    }
    console.log(`Notifica push inviata a ${targetUser} (via tag): "${msg}"`);
    return;
  }

  console.log(`Notifica push inviata a ${targetUser}: "${msg}"`);
}

main().catch((err) => {
  console.error('Errore fatale:', err.message);
  process.exit(1);
});
