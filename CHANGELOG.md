# Muutosloki

## 0.2.0 (31.12.2026)

Sisältää kaikki muutokset tagin v0.1.2 jälkeen. Yhtään syötettä ei ole poistettu tai nimetty uudelleen, eikä yhdenkään vanhan syötteen oletusarvo ole muuttunut.

Huomaa päivittäessä:

- Jos `github-token` on GitHub App -tunnus, Action ei enää tunnista omaa aiempaa kommenttiaan: ajomerkki hyväksytään vain tililtä `github-actions[bot]`. Silloin `max-runs-per-pr` ja saman commitin ohitus eivät toimi, ja jokainen ajo kirjoittaa uuden kommentin. Oletustunnus `${{ github.token }}` toimii kuten ennenkin.
- Syötekatto lasketaan lähetettävästä tekstistä. Tiedosto, jonka teksti pitenee normalisoinnissa, voi siksi jäädä kohtaan "Not reviewed", vaikka se aiemmin mahtui.
- Mallin yhteenveto näkyy kommentissa lainauksena otsikon `Model summary (not a decision):` alla.
- Redaktio peittää enemmän tekstiä. Myös tavallinen teksti peittyy, jos sen nimi muistuttaa salaisuutta (esimerkiksi `password: "Enter your password"`), eikä malli silloin näe sitä.

Korjattu, salaisuuksien peitto (paras yritys, ei takuu):

- URL-osoitteiden salasanat, Stripen ja Googlen avaimet sekä `Basic`-tunnukset peitetään (#53).
- Lainausmerkeissä oleva arvo peitetään kokonaan, vaikka siinä on välilyöntejä, pilkkuja tai puolipisteitä. Jos lainaus jää auki, rivin loppu peitetään (#62).
- Peitto kattaa myös etuliitteelliset ja kolminkertaiset lainaukset (`b"..."`, `"""..."""`; monirivisestä arvosta vain ensimmäisen rivin), merkkijonon sisällä olevan JSONin sekä salaisuudet, jotka näkymätön tai leveä merkki katkaisi (#63).
- Arvo peitetään myös `;`-merkin jälkeen (`token=abcdef;ghijkl`) (#40).
- `Bearer`-tunnus tunnistetaan kirjainkoosta riippumatta (#33).
- Sijoitusten tunnistus (`nimi=arvo`) ei enää hidastu neliöllisesti pitkillä sanoilla (#37).

Korjattu, muu tietoturva ja kulukatto:

- PR:n otsikko lähetetään `<data>`-lohkon sisällä, ja järjestelmäkehote kertoo senkin olevan epäluotettavaa tekstiä. Aiemmin se oli lohkon ulkopuolella, vaikka sen kirjoittaa PR:n tekijä. Salaisuuksia ei edelleenkään peitetä otsikosta (#36).
- Ajomerkki (`runs`/`sha`) hyväksytään vain tilin `github-actions[bot]` kommentista. Aiemmin mikä tahansa bottitili kelpasi (#38).
- Syötekatto (`max-input-tokens`) lasketaan tekstistä, joka oikeasti lähetetään. Aiemmin Unicode-normalisointi saattoi pidentää tekstiä katon laskemisen jälkeen: 20 000 tokenin katolla (60 000 merkkiä) lähti eräässä testissä noin 900 000 merkkiä (#51).
- Tiedostonimen rivinvaihdot ja ohjausmerkit poistetaan kommentista. Aiemmin sellainen nimi pystyi lisäämään botin kommenttiin otsikoita, linkkejä, kuvia ja @-mainintoja (#52).
- Mallin yhteenveto merkitään lainaukseksi, ja mallin tekstin viittaukset `#12`, `omistaja/repo#12` ja `GH-12` katkaistaan, jotta GitHub ei linkitä niitä. Tämä ei estä väärää "ei löydöksiä" -vastausta (#54).
- Mallin vastaus luetaan paloina, ja luku katkaistaan heti 200 000 tavun rajalla. Aiemmin koko vastaus luettiin ensin muistiin (#59).
- Virheellinen `base-url` hylätään ennen ajokerran varausta, joten se ei enää jätä varauskommenttia eikä kuluta ajokertaa (#35).

Lisätty:

- Syöte `context-lines` (oletus 0 = pois, enintään 20): liittää jokaisen muutoslohkon molemmin puolin muuttumattomia rivejä. Rivit luetaan head-commitista (oikeus `contents: read`, enintään 20 tiedostoa ajoa kohden), siivotaan kuten diff ja lasketaan `max-input-tokens`-katon sisään. Jos rivit eivät mahdu tai luku epäonnistuu, tiedosto tarkistetaan pelkällä patchilla. Arvo yli 0 lähettää mallin tarjoajalle myös muuttumatonta koodia (#31).
- Loki selittää virhekoodin lyhyesti (esimerkiksi `llm_http_401`: tarkista `api-key`). Epäonnistunut ajo kertoo, että se kulutti ajokerran ja montako on jäljellä (#59).
- `npm run example` näyttää valmiin kommentin keinomallilla ilman avainta, PR:ää tai verkkoa (#56).
- Laatumittari `eval/`: 17 itse kirjoitettua diffiä, joissa on 13 tunnettua vikaa (5 diffiä on puhtaita), ja mekaaninen pisteytys. Yhtään kielimallia ei ole vielä mitattu sillä: tallennetut vastaukset ovat kahdelta keinomallilta (#42).
- Injektiosarjan tulokset kahdella keinomallilla tiedostossa `injektio/RESULTS.md`. Ne eivät kerro oikeiden mallien käytöksestä (#29).

Dokumentaatio:

- README on englanniksi, ja suomenkielinen versio on tiedostossa `README.fi.md` (#25).
- Uusi `SECURITY.md`: haavoittuvuuden ilmoittaminen, uhkamalli ja tunnetut rajoitukset (#34). Väitteet tarkistettiin koodia vasten, ja `action.yml`:n kuvaus kertoo nyt, että PR:n diff lähetetään valitulle mallille (#55).
- README:n uudet osiot: oikeudet ja versiointi sekä julkaisuohje `RELEASING.md` (#43), esimerkkikommentti (#64), toimintakaavio ja moduulitaulukko (#65) sekä tarkennus siihen, mitä on mitattu (#66). PR-Agent-linkki päivitettiin (#30). README:t ja tämä muutosloki pidettiin ajan tasalla (#39, #41, #44, #46).

Testit ja CI:

- CI vaatii `src/`-kansion testikattavuudeksi vähintään 98 % riveistä, 95 % funktioista ja 90 % haaroista (#67).
- Lisää testejä rajatapauksille, GitHub- ja mallikutsuille, `eval`-komennolle ja dokumenttien väitteille (#32, #45, #48, #49, #50, #55, #61, #65).
- Dependabot ajetaan maanantaiaamuisin (#47).

## 0.1.2 (6.11.2026)

Korjattu (tietoturva):

- Redaktio tunnistaa nyt myös lainatut avainnimet (esim. `"api_key": "..."`), joten lainausmerkeissä oleva salaisuus ei enää päädy malliin (e840a99).
- Tiedostonimi puhdistetaan (defang) ennen kehotteeseen liittämistä, jotta nimeen upotettu ohje ei pääse rikkomaan `<data>`-lohkoa (e840a99).
- Ohitettavien tiedostojen luetteloon lisättiin salaisuustyyppejä: `credentials.json`, `secrets.yml`, `.npmrc`, `.netrc`, `.htpasswd`, `*.tfvars`, `*.tfstate`, `*.jks`, `*.keystore`, `*.p8`, `*.kdbx` (e840a99).
- Ajokerta varataan ennen mallikutsua. Jos kommentin kirjoitus epäonnistuu (esim. `pull-requests: write` puuttuu), työ päättyy ennen maksullista kutsua (8b72e01).
- Syöttökattoon lasketaan järjestelmäkehotteen todellinen pituus kiinteän arvion sijaan (8b72e01).
- Turvallisuus: syöte normalisoidaan ennen erottimen tarkistusta (näkymättömät merkit ja Unicode tag -merkit pois, NFKC, leveät ja koristeelliset kulmasulut tavallisiksi). Sulkee kolme PR #12:ssa kirjattua aukkoa.

Muuta:

- Marketplace-valmius: `action.yml`:n nimi on "Budgeted AI PR Reviewer", kuvaus on alle 125 merkkiä, ja esimerkin versioviite (`examples/review.yml`) on `@v0.1.2`. Uudet testit tarkistavat nimen, kuvauksen pituuden, brändäyksen ja versioviitteet.
- CI: Dependabotin patch/minor-päivitykset yhdistetään automaattisesti (major jää ihmiselle).
- README: englanninkielinen pikaohje, testimäärä (130) ja versioviittaus `@v0.1.2`.

## 0.1.1 (17.10.2026)

Ensimmäinen oikea mallikokeilu (OpenRouter, `deepseek/deepseek-chat`, demo-PR jossa viisi tahallista virhettä):

- Ajo 1-2 (alkuperäinen kehote): malli vastasi molemmilla kerroilla "en tiedä" (noin 850 tokenia sisään, 50 ulos). Kehote kehotti liian helposti kieltäytymään.
- Ajo 3 (kehote tiukennettu: "älä vastaa unknown pelkästään siksi, ettet näe koko repoa"): malli vastasi "ei löydöksiä", vaikka virheet olivat näkyvissä.
- Ajo 4 (kehotteeseen lisätty `analysis`-kenttä, jossa malli käy koodin läpi ennen löydöksiä): 3 oikeaa löydöstä oikeilta riveiltä (SQL-injektio, komentoinjektio, silmukan `<=`-virhe). 1969 tokenia sisään, 256 ulos.
- Jäi löytämättä: `JSON.parse`-tuloksen käyttö ilman tarkistusta. Kovakoodattu salasana ei päässyt malliin asti, koska salaisuuksien siivous poisti sen ennen lähetystä (suunnitellusti).
- Yhden mallin ja yhden PR:n kokemus, ei vertailua. Mallin vaihto muuttaa tulosta.
- `analysis`-kenttä ei näy kommentissa eikä vaikuta validointiin.

## 0.1.0 (17.10.2026)

- Ensimmäinen versio: yksi yhteenvetokommentti per PR, päivitetään paikallaan.
- Kova tokenkatto (`max-input-tokens`, `max-output-tokens`) ja ajokerrat per PR (`max-runs-per-pr`); tiedostot, jotka eivät mahdu, listataan.
- Salaisuuksien siivous, `.env`/avain/lukko/binääritiedostojen ohitus, `<data>`-lohko, mallin tekstin puhdistus.
- Löydös hyväksytään vain lisätylle riville, jonka malli näki; `unknown`-vastaus tuettu.
- Kieltäytyy `pull_request_target`-tapahtumasta; ei tee mitään ilman `api-key`:tä (fork-PR).
- Ei ajonaikaisia riippuvuuksia; testit ilman verkkoa.
- Ei vielä ajettu oikealla mallilla: ensimmäinen oikea kokeilu tehdään erikseen ja kirjataan tähän.
