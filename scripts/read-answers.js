require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    console.error('Errore: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY devono essere configurati nel file .env');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase
    .from('advent_days')
    .select('day_number, unlock_date, content_type, title, body_text, is_opened, opened_at, user_answer, answered_at')
    .or('content_type.eq.question,user_answer.not.is.null')
    .order('day_number', { ascending: true });

  if (error) {
    console.error('Errore lettura risposte:', error.message);
    process.exit(1);
  }

  if (!data || data.length === 0) {
    console.log('Nessuna casella di tipo question trovata.');
    return;
  }

  console.log('\n=== RISPOSTE CALENDARIO DELL\'AVVENTO ===\n');
  for (const row of data) {
    const status = row.user_answer
      ? `Risposta ricevuta (${new Date(row.answered_at).toLocaleString('it-IT')})`
      : row.is_opened
        ? 'Casella aperta, in attesa di risposta'
        : 'Casella non ancora aperta';

    console.log(`Giorno ${row.day_number} (${row.unlock_date}) - ${row.title}`);
    console.log(`  Domanda : ${row.body_text}`);
    console.log(`  Stato   : ${status}`);
    if (row.user_answer) {
      console.log(`  Risposta: "${row.user_answer}"`);
    }
    console.log('');
  }
}

main().catch((err) => {
  console.error('Errore fatale:', err.message);
  process.exit(1);
});
