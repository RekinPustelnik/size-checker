import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { scrapeSizes, closeBrowsers } from './scraper.js';
import { getProducts, updateSizes, incrementErrorCount } from './sheets.js';
import { sendSizeAlert, sendErrorAlert } from './discord.js';
import { matchesAnySize, filterSizes } from './matcher.js';

const ERROR_ALERT_THRESHOLD = 10;

/**
 * Computes updated values for "Ostatnio dostępne" (E) and "Ostatnia dostępność" (G).
 * Updates G only when a searched size (or any size if C is blank) is currently in stock.
 *
 * @param {{ szukanyRozmiar?: string, ostatnioDostepne?: string, ostatniaDostepnosc?: string }} product
 * @param {string[]} newSizesArr
 * @param {string} nowFormatted
 * @returns {{ ostatnioDostepne: string, ostatniaDostepnosc: string }}
 */
export function computeAvailabilityTracking(product, newSizesArr, nowFormatted) {
  const history = {};
  if (product.ostatnioDostepne) {
    // Split only after a closing ')' so commas inside "DD.MM.YYYY, HH:MM" timestamps are preserved.
    const parts = product.ostatnioDostepne.split(/(?<=\))\s*,\s*/);
    for (const part of parts) {
      const match = part.trim().match(/^(.+?)\s*\(([^()]+)\)$/);
      if (match) {
        history[match[1].trim()] = match[2].trim();
      }
    }
  }

  const trackedAvailableSizes = product.szukanyRozmiar
    ? filterSizes(newSizesArr, product.szukanyRozmiar)
    : newSizesArr;

  for (const size of trackedAvailableSizes) {
    history[size] = nowFormatted;
  }

  if (product.szukanyRozmiar) {
    for (const key of Object.keys(history)) {
      if (!matchesAnySize(key, product.szukanyRozmiar)) {
        delete history[key];
      }
    }
  }

  const historyArr = Object.entries(history).map(([sz, date]) => `${sz} (${date})`);
  const ostatnioDostepne = historyArr.length > 0 ? historyArr.join(', ') : '';

  const prevLastAvailable = (product.ostatniaDostepnosc || '').trim();
  // Pure integer values in column G are leftovers from the previous "Błędy z rzędu" column before moving it to H.
  const validPrevTimestamp = /^\d+$/.test(prevLastAvailable) ? '' : prevLastAvailable;
  const ostatniaDostepnosc = trackedAvailableSizes.length > 0 ? nowFormatted : validPrevTimestamp;

  return { ostatnioDostepne, ostatniaDostepnosc };
}

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  if (process.argv.includes('--local')) process.env.SCRAPE_MODE = 'local';
  if (process.argv.includes('--cloud')) process.env.SCRAPE_MODE = 'cloud';

  console.log('=== Size Checker — Start ===');
  console.log(`Data: ${new Date().toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}`);
  if (isDryRun) {
    console.log('🔍 [TRYB DRY-RUN — symulacja bez zapisu do Google Sheets i bez wysyłki powiadomień Discord]');
  }
  console.log('');

  let products;
  try {
    products = await getProducts();
    console.log(`Znaleziono ${products.length} produktów do sprawdzenia w zakładce 'Produkty'.`);
  } catch (err) {
    console.error(`Błąd odczytu Google Sheets: ${err.message}`);
    process.exit(1);
  }

  if (products.length === 0) {
    console.log('Brak produktów w arkuszu — kończę.');
    return;
  }

  const stats = {
    total: products.length,
    checked: 0,
    alerts: 0,
    blocked: 0,
    errors: 0,
  };

  for (const product of products) {
    let hostname = '';
    try {
        hostname = new URL(product.url).hostname.replace(/^www\./, '');
    } catch(e) {}

    console.log(`\n[${product.nazwa}] (${hostname})`);
    console.log(`  URL: ${product.url}`);
    console.log(`  Szukany rozmiar: ${product.szukanyRozmiar || 'Dowolny'}`);
    
    const result = await scrapeSizes(product.url);

    if (result.blocked) {
      console.warn(`  ⚠ Strona zablokowana przez zabezpieczenia antybotowe (${result.error}) — pomijam bez naliczania błędu`);
      stats.blocked++;
      continue;
    }

    if (result.error) {
      console.error(`  ✗ Nie udało się pobrać rozmiarów: ${result.error} — pomijam`);
      stats.errors++;
      if (!isDryRun) {
        try {
          const newCount = await incrementErrorCount(product.row, product.bledyZRzedu);
          if (newCount >= ERROR_ALERT_THRESHOLD && newCount % ERROR_ALERT_THRESHOLD === 0) {
            await sendErrorAlert(product, newCount, result.error);
          }
        } catch (sheetErr) {
          console.error(`  ✗ Błąd zapisu licznika: ${sheetErr.message}`);
        }
      }
      continue;
    }

    stats.checked++;
    
    const newSizesArr = result.sizes;
    const newSizesStr = newSizesArr.join(', ');
    
    // Parsujemy stare rozmiary
    let oldSizesArr = [];
    if (product.dostepne) {
       oldSizesArr = product.dostepne.split(',').map(s => s.trim()).filter(s => s !== '');
    }

    // Szukamy różnic (nowych rozmiarów, których wcześniej nie było)
    const newlyAvailableSizes = newSizesArr.filter(size => !oldSizesArr.includes(size));
    
    console.log(`  Poprzednio dostępne: ${product.dostepne || 'Brak'}`);
    
    let isAlertDrop = false;
    let alertSizes = [];

    // Filtrujemy nowo dostępne rozmiary, jeśli użytkownik podał szukany rozmiar
    if (product.szukanyRozmiar) {
        alertSizes = filterSizes(newlyAvailableSizes, product.szukanyRozmiar);
    } else {
        alertSizes = newlyAvailableSizes;
    }
    
    const isFirstCheck = !product.dostepne && !product.ostatnioDostepne;

    // Jeśli to pierwsze sprawdzenie, wysyłamy alert TYLKO wtedy, gdy użytkownik sprecyzował szukany rozmiar 
    // i został on od razu znaleziony. Jeśli nie podał rozmiaru (chce wszystkie), ignorujemy pierwsze sprawdzenie, by nie spamować.
    if (isFirstCheck && (!product.szukanyRozmiar || alertSizes.length === 0)) {
        console.log(`  📝 Pierwsze sprawdzenie — zapisuję aktualne stany bez wysyłania alertu.`);
    } else if (alertSizes.length > 0) {
        console.log(`  🚨 Pojawiły się SZUKANE rozmiary: ${alertSizes.join(', ')}`);
        stats.alerts++;
        isAlertDrop = true;
        
        if (!isDryRun) {
          await sendSizeAlert(product, oldSizesArr, newSizesArr, alertSizes, result.ogImage);
        } else {
          console.log(`  [DRY-RUN] Wysłano by alert Discord`);
        }
    } else {
        console.log(`  — Brak nowych poszukiwanych rozmiarów (aktualnie dostępne: ${newSizesStr || 'Brak'})`);
    }

    // --- Logika dla "Ostatnio dostępne" (E) oraz "Ostatnia dostępność" (G) ---
    const nowFormatted = new Date().toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const { ostatnioDostepne: historyStr, ostatniaDostepnosc } = computeAvailabilityTracking(
      product,
      newSizesArr,
      nowFormatted
    );

    if (!isDryRun) {
      try {
        await updateSizes(product.row, {
          dostepne: newSizesStr,
          ostatnioDostepne: historyStr,
          ostatniaDostepnosc,
        });
        console.log(`  ✓ Arkusz zaktualizowany (Ostatnia dostępność: ${ostatniaDostepnosc || 'Brak'}, Historia: ${historyStr || 'Brak'})`);
        if (product.bledyZRzedu > 0) {
          console.log(`  ✓ Licznik błędów zresetowany`);
        }
      } catch (err) {
        console.error(`  ✗ Błąd zapisu do Sheets: ${err.message}`);
        stats.errors++;
      }
    } else {
      console.log(`  [DRY-RUN] Symulacja zapisu: dostepne="${newSizesStr}", ostatnio="${historyStr}", ostatniaDostepnosc="${ostatniaDostepnosc}"`);
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  console.log('\n=== Podsumowanie ===');
  console.log(`Sprawdzono: ${stats.checked}/${stats.total}`);
  console.log(`Nowe rozmiary (Alerty): ${stats.alerts}`);
  if (stats.blocked > 0) {
    console.log(`Zablokowane (Anti-bot): ${stats.blocked}`);
  }
  console.log(`Błędy: ${stats.errors}`);

  console.log('\n=== Size Checker — Koniec ===');
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isEntrypoint) {
  main()
    .catch((err) => {
      console.error('Krytyczny błąd:', err);
      process.exitCode = 1;
    })
    .finally(() => closeBrowsers());
}
