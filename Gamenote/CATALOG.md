# Katalog igara na iOS-u

## Izvor i dohvat

- Cloud koristi `https://api.gamenote.eu/api` i postojeću mobilnu konfiguraciju za Bearer zaglavlje. Za detalje i galeriju služi `/games/{id}/overview`. Kataloški ekran dodaje `include=profile,time-to-beat`. Brzo dodavanje traži osnovni pregled. Serijal se učitava zasebno.
- Spremljena igra za osnovne detalje, galeriju i dugi pritisak koristi spremljene podatke. Tek odabir dodatnih informacija pokreće `/games/{id}?include=profile,time-to-beat`. Identitet je `game_id` iz `game_api_id`. Naslov i ID retka ne služe za dohvat. Za brojčane zapise provjeravaju se tragovi RAWG-a, naslov i dostupna godina izlaska.
- Lokalni profil koristi Twitch OAuth i izravni IGDB. Dodatne informacije traži preko `multiquery` za `games` i [`game_time_to_beats`](https://api-docs.igdb.com/#game-time-to-beat). Vrijednosti `hastily`, `normally` i `completely` dolaze u sekundama. Za lokalni zapis vrijedi prefiks `igdb-`, a brojčani ID prihvaća se samo za zapis potvrđen u zrcalu. Ručne igre ostaju nepovezane.
- Prošireni pregled može popuniti i osnovni pregled i profil. Već učitani podaci ostaju na ekranu pri povratku iz galerije. Istodobni čitatelji dijele zahtjev do otkazivanja posljednjeg čitatelja. Uobičajeni rezultati vrijede 15 sekundi, posljednji lokalni rezultati za brzo dodavanje 60 sekundi, a dodatne informacije 120 sekundi. Privremene greške, nepotpuni profili i odgovori s oznakom `X-Gamenote-Fallback: 1` ne popunjavaju predmemoriju uspješnih odgovora.
- Profil i procijenjeno trajanje ostaju u memoriji. Osnovni detalji prikazuju izdavača iz `publishers`, a dodatni razvojni studio iz `developers`.

## Spremanje

`catalogGame` priprema podatke za sve ulaze. `image_url` je naslovnica. Prvi element `screenshot_urls` je pozadina. Ako postoji dodatni artwork, uklanja se iz ostatka niza. Izravni IGDB kao zamjenu za artwork koristi prvu valjanu snimku. Bez dodatne slike i uz dostupne snimke pozadina je naslovnica ili prva snimka. Prva snimka tada ostaje i na indeksu 1, kao na webu. Bez artworka i snimaka galerija je prazna.

`catalogGallery` prikazuje cijeli niz od indeksa 0 i uklanja duplikate uz očuvanje redoslijeda. Korisničke fotografije dodaju se poslije, bez preskakanja. Samo pri zrcaljenju `gameplayImages` odvaja staru pozadinu od snimaka koje treba sačuvati uz novu pozadinu. Nema migracije.

Izbor platforme ograničen je na novi kataloški unos. Pozitivan cijeli `achievements_count` ili duljina nepraznog `parent_achievements` predlaže maksimum za achievemente i trofeje. Postotni trackeri i dalje koriste 100. Uređivanje postojeće igre ne popunjava maksimum iz kataloga.

## Lokalne SVG ikone

Podaci u `constants/catalogIcons.json` dolaze iz web projekta. Boja i veličina prilagođavaju se temi iOS-a. Postojeće ikone žanrova ostaju u `constants/genres.json`.

- [Material Design Icons, Pictogrammers](https://pictogrammers.com/docs/general/license/) — [Apache 2.0](constants/Apache-2.0.txt).
- [Simple Icons](https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md) — CC0. Prava na zaštitne znakove ostaju njihovim vlasnicima.
- [Open Book, Lorc](https://game-icons.net/1x1/lorc/open-book.html) i [Gamepad, Delapouite](https://game-icons.net/1x1/delapouite/gamepad.html) — [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
