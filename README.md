# 👕 Size Checker

[![Node.js](https://img.shields.io/badge/Node.js-v20%2B-green.svg)](https://nodejs.org/)
[![Google Sheets API](https://img.shields.io/badge/Google%20Sheets-API%20v4-blue.svg)](https://developers.google.com/sheets/api)
[![Discord Webhook](https://img.shields.io/badge/Discord-Webhook%20Alerts-5865F2.svg)](https://discord.com)
[![GitHub Actions](https://img.shields.io/badge/Automated-GitHub%20Actions-2088FF.svg)](https://github.com/features/actions)

Bezserwerowy, zautomatyzowany tracker dostępności rozmiarów ze sklepów internetowych (obsługuje m.in. **Answear**, **Sinsay / Reserved (grupa LPP)**, **Modivo**, **Esotiq**, **Zalando**, **JD Sports**). Działa za darmo w chmurze (**GitHub Actions**), przechowuje dane w **Google Sheets** i natychmiast wysyła powiadomienia na **Discord**, gdy poszukiwany rozmiar wróci do sprzedaży.

---

## 🏬 Obsługiwane sklepy

Bot wspiera automatyczne monitorowanie i odczyt stanów magazynowych dla:
- 👕 **Answear** (`answear.com`) – bezpośredni odczyt stanów i wariantów z `window.__REACT_QUERY_STATE__` oraz Schema.org
- 🛍️ **Grupa LPP** (`sinsay.com`, `reserved.com`, `housebrand.com`, `cropp.com`, `mohito.com`) – wyciąganie stanów z wewnętrznej struktury `getProductData`
- 👗 **Modivo** (`modivo.pl`) – warianty i dostępność z danych Schema.org LD+JSON
- 👙 **Esotiq** (`esotiq.com`) – ekstrakcja danych ze stanu aplikacji `__NEXT_DATA__`
- 👟 **Zalando** (`zalando.pl` oraz inne domeny `zalando.*`) – warianty i dostępność z danych Schema.org LD+JSON (`ProductGroup`) z zapasowym odczytem ze stanu hydracji strony (`hydratePartial`), w tym rozmiary odzieży, obuwia (np. `38 2/3`) oraz `One Size`
- 👟 **JD Sports** (`jdsports.pl`) – dostępność odczytywana z listy wariantów rozmiaru widocznej na stronie produktu (rozmiary europejskie, np. `36 2/3`); rozmiar jest pomijany, jeśli ma klasę `disabled` lub w `aria-label` oznaczenie „niedostępny". Strona zawiera tę listę dwukrotnie, więc rozmiary są deduplikowane. Miniaturka pochodzi z LD+JSON (`Product.image`), bo strona nie ma `og:image`

---

## ⚡ Główne funkcje

- 🤖 **100% Automatyzacji**: Uruchamia się cyklicznie w chmurze bez potrzeby utrzymywania własnego serwera.
- 📊 **Wygodny panel w Google Sheets**: Dodawaj linki i definiuj jakich rozmiarów szukasz bezpośrednio w arkuszu kalkulacyjnym.
- 🚨 **Alerty Discord**: Natychmiastowe powiadomienia ze zdjęciem produktu i przyciskiem szybkiego przejścia do sklepu.
- 🎯 **Inteligentne filtrowanie rozmiarów**: Możliwość podania konkretnego rozmiaru (np. `L` albo `122 (6-7 l)`). Można też wpisać kilka po przecinku: `M, L, XL`. Dostajesz powiadomienie tylko gdy to, czego faktycznie szukasz, wróci do sprzedaży.
- 👕 **Specjalistyczny scraper**: Bezpośrednio i dokładnie odczytuje stany magazynowe z ukrytej struktury danych sklepu (LPP, Answear, Modivo, Esotiq, Zalando, JD Sports), nawet jeśli rozmiar wydaje się wyszarzony na stronie. Wykorzystuje `impit` (emulację TLS/HTTP2 przeglądarki + cookies sesyjne), automatyczne ponowienia i wykrywanie blokad antybotowych (bez zaśmiecania licznika błędów w kolumnie H).

---

## 🔄 Jak to działa?

```mermaid
flowchart LR
    A[⏰ GitHub Actions Cron] --> B[📋 Pobierz listę z Google Sheets]
    B --> C[🌐 Sprawdź stany magazynowe sklepu]
    C --> D{Pojawił się nowy\nlub szukany rozmiar?}
    D -- TAK --> E[🔔 Wyślij alert na Discord]
    D -- NIE --> F[💾 Zaktualizuj stany w Arkuszu]
    E --> F
```

---

## 🚀 Szybki start (Konfiguracja)

### 1. Przygotuj arkusz Google Sheets
Utwórz nowy arkusz i nazwij jego jedyną zakładkę na dole **`Produkty`**. 
W pierwszym wierszu stwórz następujące nagłówki (od A do H):

| A | B | C | D | E | F | G | H |
|---|---|---|---|---|---|---|---|
| **Nazwa** | **URL** | **Szukany rozmiar** | **Dostępne** | **Ostatnio dostępne** | **Ostatnie sprawdzenie** | **Ostatnia dostępność** | **Błędy z rzędu** |

- **Kolumny do wypełnienia przez Ciebie:**
  - **A (Nazwa)**: Dowolna nazwa produktu dla Ciebie.
  - **B (URL)**: Pełny link do produktu.
  - **C (Szukany rozmiar)**: Zostaw puste aby dostawać alerty o *każdym* nowym rozmiarze, lub wpisz np. `122` (lub `M, L`), by dostać alert *tylko* gdy pojawią się te konkretne rozmiary. Wielkość liter ani spacje po przecinkach nie mają znaczenia!
- **Kolumny zarządzane przez bota (zostaw puste):**
  - **D (`Dostępne`)**: Aktualnie dostępne rozmiary.
  - **E (`Ostatnio dostępne`)**: Historia ostatniej dostępności per rozmiar w formacie `Rozmiar (Data)`.
  - **F (`Ostatnie sprawdzenie`)**: Data i godzina ostatniego sprawdzenia produktu.
  - **G (`Ostatnia dostępność`)**: Data i godzina, kiedy **szukany rozmiar** z kolumny C (lub dowolny rozmiar, jeśli kolumna C jest pusta) był ostatnio dostępny.
  - **H (`Błędy z rzędu`)**: Techniczny zliczacz kolejnych błędów scrapowania (możesz ukryć tę kolumnę w arkuszu). *(Jeśli aktualizujesz starszy arkusz, w którym kolumna G służyła jako licznik błędów, przesuń/wyczyść ją — licznik przeniesiono do H).*

### 2. Zdobądź klucze API (Google i Discord)
1. **Google Sheets**: 
   - Utwórz projekt w [Google Cloud Console](https://console.cloud.google.com/).
   - Włącz w nim **Google Sheets API**.
   - Przejdź do **Konta usługi** (Service Accounts), stwórz nowe konto dla bota i wygeneruj dla niego klucz w formacie **JSON**. 
   - Z pobranego pliku JSON wyciągnij `client_email` oraz `private_key`.
   - 👉 **Ważne:** Udostępnij swój Arkusz dla adresu email tego bota (nadaj mu uprawnienia "Edytor")!
2. **Discord**: 
   - Wejdź na swój serwer w Discordzie.
   - W ustawieniach wybranego kanału tekstowego (Integracje -> Webhooki) stwórz nowego webhooka i skopiuj jego URL.

### 3. Dodaj sekrety w GitHub
Przejdź do **Settings → Secrets and variables → Actions** w ustawieniach Twojego repozytorium GitHub i dodaj 4 sekrety:

| Nazwa | Co wkleić |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Adres e-mail konta usługi Google |
| `GOOGLE_PRIVATE_KEY` | Pełna zawartość pola `private_key` z pobranego pliku JSON (całość zaczynająca się od `-----BEGIN...`) |
| `SPREADSHEET_ID` | Długi ciąg znaków z paska adresu URL Twojego arkusza |
| `DISCORD_WEBHOOK_URL` | Skopiowany adres URL Webhooka z Discorda |

Kiedy sekrety są dodane, przejdź do zakładki **Actions** w GitHubie i uruchom workflow **Sprawdź dostępność rozmiarów** ręcznie (przycisk *Run workflow*).
*(Z powodu limitów darmowych minut w GitHub Actions dla prywatnych repozytoriów, automatyczny harmonogram (cron) został domyślnie wyłączony – sprawdź sekcję FAQ, aby dowiedzieć się, jak uruchomić go za darmo w tle).*

---

## 🛠️ Uruchomienie lokalne i narzędzia

Aby przetestować projekt na swoim komputerze:

```bash
# 1. Pobierz repozytorium i zainstaluj pakiety
git clone https://github.com/twoj-login/size-checker.git
cd size-checker
npm install

# 2. Skonfiguruj środowisko
cp .env.example .env
# Wyedytuj plik .env i podmień w nim wartości na własne

# 3. Pojedyncze uruchomienie sprawdzenia (wykonuje cały obieg dla całego arkusza)
npm run check

# 4. Tryb Dry-Run (Sprawdza stany, ale NIE nadpisuje arkusza i NIE wysyła powiadomień na Discorda)
npm run check:dry

# 5. Testy jednostkowe (dopasowywanie rozmiarów i parsery HTML)
npm test
```

### Narzędzie testowe do selektorów (`test-size`)
Dodałem do repozytorium mały skrypt CLI, dzięki któremu w sekundę sprawdzisz czy bot poprawnie odczytuje stronę bez uruchamiania całego procesu z bazą w Google Sheets. W konsoli wpisz komendę z Twoim linkiem produktu (np. z Sinsay lub Zalando):

```bash
# Weryfikuje jakie rozmiary są aktualnie "w systemie" sklepu
npm run test-size "LINK_DO_PRODUKTU" "SZUKANY_ROZMIAR"
```
**Przykład z życia:**
```bash
npm run test-size "https://www.sinsay.com/pl/pl/spodnie-dresowe-loose-marvel-979js-83x" "122"
```
```text
Testowanie scrapowania z URL:
https://www.sinsay.com/pl/pl/spodnie-dresowe-loose-marvel-979js-83x
Szukany rozmiar: "122"

  → Pobieranie strony...
  ✓ Znaleziono dostępne rozmiary: 110 (4-5 l), 116 (5-6 l), 98 (2-3 l)

--- WYNIKI ---
Miniaturka (og:image): https://static.sinsay.com/.../979JS-83X-001-1-1290932.jpg
Wszystkie dostępne rozmiary (łącznie 3):
110 (4-5 l) | 116 (5-6 l) | 98 (2-3 l)

--- WYNIK FILTRA ---
❌ NIE ZNALEZIONO dopasowań dla "122". Rozmiar niedostępny.
```
**Przykład dla Zalando:**
```bash
npm run test-size "https://www.zalando.pl/adidas-sportswear-rajstopy-blackclear-pink-adq41e03i-q13.html" "S"
# lub bezpośrednio skryptem dedykowanym:
node scripts/test-zalando.js "https://www.zalando.pl/adidas-sportswear-rajstopy-blackclear-pink-adq41e03i-q13.html"
```

### Diagnostyka nowego sklepu (`probe`)
Zanim doda się obsługę kolejnego sklepu, trzeba zobaczyć, gdzie w HTML-u strony produktu siedzą rozmiary i stany magazynowe. Narzędzie `probe` pobiera stronę tym samym klientem co scraper i wypisuje zwięzły raport: dane Schema.org (LD+JSON), skrypty z danymi (JSON), elementy z „size" w atrybutach oraz miejsca, w których występują podane rozmiary. Nic nie zapisuje do arkusza ani nie wysyła na Discorda.

```bash
# lokalnie (drugi argument: rozmiary widoczne na stronie, po przecinku)
npm run probe -- "LINK_DO_PRODUKTU" "36 2/3,37 1/3"
```

Ponieważ sklepy często blokują inne adresy IP niż domowe, można to samo uruchomić w GitHub Actions: **Actions → 🔎 Diagnostyka strony produktu → Run workflow**, wkleić link (parametry śledzące, np. `gclid` czy `_gl`, zostaną usunięte) i opcjonalnie rozmiary. Raport pojawia się w logu kroku „Diagnostyka strony", a pobrany HTML jest dostępny jako artefakt `probe-html` przez 3 dni.

Tak powstała obsługa **JD Sports**: raport pokazał listę wariantów `.variant-size-item` z `aria-label` „Wybierz rozmiar: … dostępny/niedostępny", na której oparto parser.

## 🌐 Tryby pobierania: `local` i `cloud`

Z domowego IP część sklepów przepuszcza Impit albo prawdziwą przeglądarkę, a z chmury (GitHub Actions) blokuje wszystko. Dlatego:

- **`local`** (domyślnie poza CI: twój komputer, Harmonogram zadań): jeśli Impit jest zablokowany, bot próbuje jeszcze **przeglądarki bez okna** (zainstalowany Chrome, a gdy go nie ma, Edge, przez `playwright-core`, z rozgrzewką sesji i udawaną aktywnością). Domena, na której przeglądarka zawiodła, jest pomijana do końca przebiegu.
- **`cloud`** (domyślnie w GitHub Actions, gdzie jest ustawione `CI`): bez przeglądarki, tylko Impit. Zablokowane strony są pomijane bez nabijania błędów.

Tryb wymusisz zmienną `SCRAPE_MODE=local|cloud` albo flagą `--local` / `--cloud`. `BROWSER_FALLBACK=0` wyłącza przeglądarkę nawet lokalnie, a `BROWSER_CHANNEL=chrome|msedge` wskazuje, której użyć.

Kod sam nie czyta `.env`, więc lokalnie uruchamiaj tak (Node 20.6+): `node --env-file=.env src/index.js` (z `--dry-run` do próby bez zapisu i powiadomień).

## 📁 Struktura projektu

```
size-checker/
├── .github/
│   └── workflows/
│       └── check-sizes.yml   # Główny obieg (uruchamiany co 5 minut)
├── src/
│   ├── index.js              # Główny skrypt orkiestrujący
│   ├── scraper.js            # Pobieranie stron, omijanie blokad, parser rozmiarów (LPP, Answear, Modivo, Esotiq, Zalando, JD Sports)
│   ├── matcher.js            # Logika porównywania i filtrowania rozmiarów
│   ├── sheets.js             # Komunikacja z Google Sheets API v4
│   └── discord.js            # Wysyłanie powiadomień na Discord
├── scripts/
│   ├── probe-page.js         # Diagnostyka struktury strony produktu (npm run probe)
│   ├── test-size.js          # Narzędzie CLI do szybkiego testowania scrapera dla dowolnego URL i rozmiaru
│   ├── test-answear.js       # Szybki test dla linków z Answear
│   ├── test-esotiq.js        # Szybki test dla linków z Esotiq
│   ├── test-modivo.js        # Szybki test dla linków z Modivo
│   └── test-zalando.js       # Szybki test dla linków z Zalando
├── tests/
│   ├── matcher.test.js       # Testy jednostkowe dopasowywania rozmiarów
│   ├── scraper.test.js       # Testy jednostkowe parserów HTML (Zalando, Modivo, Esotiq, LPP, Answear, JD Sports)
│   └── tracking.test.js      # Testy jednostkowe śledzenia kolumny "Ostatnia dostępność" i układu kolumn
├── .env.example              # Szablon zmiennych środowiskowych
├── package.json              # Zależności i skrypty npm
└── README.md                 # Główny dokument repozytorium
```

---

## ❓ Najczęstsze pytania (FAQ)

<details>
<summary><b>Jak często skrypt sprawdza dostępność rozmiarów?</b></summary>

Domyślnie skrypt przystosowany jest do uruchamiania **ręcznego** (z zakładki Actions), ponieważ GitHub Actions dla prywatnych repozytoriów posiada limit 2000 minut miesięcznie (co przy sprawdzaniu co 5 minut wyczerpuje się w kilka dni).

**Aby w pełni zautomatyzować sprawdzanie (np. co 5 minut) całkowicie za darmo, masz kilka opcji:**
1. **GitHub Self-Hosted Runner**: Zainstaluj aplikację GitHuba na własnym, zawsze włączonym komputerze/Raspberry Pi.
2. **Oracle Cloud VPS (Always Free)**: Załóż darmowy serwer w Oracle, umieść tam kod i ustaw systemowego `crona` (polecane, najstabilniejsze).
3. **Publiczne Repozytorium**: Jeśli zmienisz repozytorium na "Publiczne", GitHub zdejmie limit 2000 minut (pamiętaj tylko, by sekrety zostały w *GitHub Secrets*, a nie w kodzie!). Wtedy możesz przywrócić blok `schedule` w pliku `.github/workflows/check-sizes.yml`.
</details>

<details>
<summary><b>Dlaczego Zalando lub inne sklepy czasami zwracają blokadę antybotową (zwłaszcza w GitHub Actions)?</b></summary>

Zalando korzysta z ochrony **Akamai Bot Manager**, która często blokuje adresy IP serwerowni chmurowych (m.in. pulę Azure używaną przez GitHub Actions). Bot stosuje `impit` (emulację TLS/HTTP2 przeglądarki Chrome/Firefox oraz ciasteczka sesyjne) i automatyczne ponowienia z losowym opóźnieniem. Jeśli wszystkie próby zostaną mimo to zablokowane (HTTP 403/429 lub strona `Access Denied`), pozycja jest pomijana **bez naliczania błędu w kolumnie H (`Błędy z rzędu`)**. Aby zwiększyć skuteczność dla Zalando, możesz uruchamiać bota lokalnie lub na **GitHub Self-Hosted Runner** (z domowego IP).
</details>

<details>
<summary><b>Co zrobić, gdy bot nie potrafi pobrać rozmiarów ze sklepu?</b></summary>

Upewnij się, że link jest poprawny. Bot wyciąga stany magazynowe bezpośrednio ze struktury danych umieszczonej w kodzie HTML sklepu (obsługuje m.in. sklepy z grupy LPP, Answear, Modivo, Esotiq, Zalando oraz JD Sports). Użyj wbudowanego narzędzia `npm run test-size "LINK_DO_PRODUKTU"`, aby szybko zdiagnozować problem.
</details>

<details>
<summary><b>Czy mogę sprawdzić dostępność kilku rozmiarów jednocześnie?</b></summary>

Oczywiście! W kolumnie **Szukany rozmiar** wpisz je oddzielając przecinkiem (np. `L, XL` lub `122, 128`). Spacje przed/po przecinku oraz wielkość liter nie mają znaczenia. Jeśli zostawisz tę kolumnę całkowicie pustą, bot powiadomi o pojawieniu się **dowolnego** rozmiaru dla danego produktu.
</details>

<details>
<summary><b>Czy korzystanie z GitHub Actions jest płatne?</b></summary>

Dla publicznych repozytoriów GitHub Actions są **w 100% darmowe i nielimitowane**. Dla prywatnych repozytoriów otrzymujesz 2000 darmowych minut miesięcznie, co przy szybkim wykonywaniu tego skryptu w zupełności wystarczy na długi czas, nawet przy sprawdzaniu co 5 minut.
</details>

---

## 📄 Licencja

Projekt dystrybuowany na licencji MIT. Do użytku swobodnego.
