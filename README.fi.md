**Kieli:** suomi | [English](README.md)

# ai-pr-reviewer-action

[![CI](https://github.com/tonyweckstrom1987/ai-pr-reviewer-action/actions/workflows/ci.yml/badge.svg)](https://github.com/tonyweckstrom1987/ai-pr-reviewer-action/actions/workflows/ci.yml) ![Lisenssi: MIT](https://img.shields.io/badge/lisenssi-MIT-blue.svg)

GitHub Action, joka kirjoittaa jokaisesta pull requestista yhden tekoälykommentin. Kommentilla on kova tokenkatto ja selvä "en tiedä" -vastaus, eikä Action hae tai aja PR:n koodia. Se toimii minkä tahansa OpenAI-yhteensopivan rajapinnan kanssa (OpenRouter, LiteLLM, OpenAI ym.).

**Lyhyesti:** Action ei koskaan hae eikä aja PR:n koodia. Se lähettää siivotun diff-tekstin valitsemallesi OpenAI-yhteensopivalle rajapinnalle. Myös PR:n otsikko ja tiedostonimet lähtevät, eikä niitä siivota. Action kieltäytyy käynnistymästä `pull_request_target`-tapahtumalla eikä tee mitään forkista tulevalla PR:llä (avainta ei ole). Se hyväksyy vain löydökset, jotka osoittavat lisättyyn riviin, jonka malli todella näki. Ajonaikaisia riippuvuuksia ei ole, ja ajoympäristö on Node 24.

**Teknologiat:** JavaScript (ESM), Node.js 22/24, `node:test`. Ei ajonaikaisia riippuvuuksia.

## Kokeile minuutissa

Ilman API-avainta, pull requestia ja verkkoa: kloonaa repo ja aja

```bash
npm run example
```

Komento ajaa pienen esimerkkidiffin oikean `run()`-polun läpi. GitHubin tilalla on muistissa toimiva valerajapinta ja mallin tilalla **keinomalli** (kiinteä sääntö tiedostossa [`examples/try.js`](examples/try.js)). Tuloste on täsmälleen se kommentti, jonka Action julkaisisi: yksi oikea virhe (merkkijonoista koottu SQL-kysely) raportoidaan, keksitty salasana peitetään ennen lähetystä ja lukitustiedosto näkyy kohdassa "Not reviewed". Koska malli on keinomalli, tuloste ei kerro mitään oikean mallin arviointikyvystä. Voit kokeilla omaa diffiä muokkaamalla skriptin `EXAMPLE_FILES`-listaa.

Tältä kommentti näyttää pull requestissa (komennon `npm run example` tuloste, keinomalli; Action kirjoittaa kommentit englanniksi):

> ## Automated AI review (can be wrong)
>
> Model summary (not a decision):
>
> > One SQL injection risk in the new lookup function.
>
> 1 finding:
>
> - **high** (confidence: high) `src/users.js:6`: SQL query is built by string concatenation from the name argument: SQL injection. Use a parameterized query.
>
> Reviewed 1 file.
>
> <details><summary>Not reviewed</summary>
>
> - `package-lock.json`: excluded file type
>
> </details>
>
> <sub>model `stub-model-not-a-real-llm` · tokens in/out 0/0 · 1 secret-like string removed before sending · run 1 for this pull request</sub>

## Pikaopas

Kopioi [`examples/review.yml`](examples/review.yml) repositoriosi kansioon `.github/workflows/` ja lisää salaisuus `LLM_API_KEY` (mallin avain):

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: tonyweckstrom1987/ai-pr-reviewer-action@v0.2.0
        with:
          api-key: ${{ secrets.LLM_API_KEY }}
          base-url: https://openrouter.ai/api/v1
          model: deepseek/deepseek-chat
```

Action ei tee `checkout`-vaihetta eikä tarvitse sitä: se lukee muuttuneet tiedostot GitHubin rajapinnasta ja kirjoittaa **yhden** kommentin, jota päivitetään paikallaan.

Asennus vaihe vaiheelta:

1. Kopioi `examples/review.yml` kohteeseen `.github/workflows/ai-review.yml`.
2. Lisää repositorion salaisuus `LLM_API_KEY`. Vaihda tarvittaessa `base-url` ja `model`; `base-url` on oltava `https`-osoite.
3. Halutessasi kokeile ensin lisäämällä `with`-lohkoon `dry-run: "true"`: kommentti tulostuu työn lokiin eikä julkaista PR:ään. Poista rivi, kun tulos näyttää hyvältä.
4. Avaa pull request. Action julkaisee yhden kommentin ja päivittää sitä paikallaan, kun PR:ään pushataan lisää (enintään `max-runs-per-pr` kertaa). Jos sama commit on jo tarkistettu, se ohitetaan.

Esimerkkitiedosto estää myös päällekkäiset ajot (`concurrency`), jättää luonnos-PR:t väliin ja keskeyttää työn 5 minuutin kohdalla.

Tietoturvakäytäntö ja uhkamalli: katso [`SECURITY.md`](SECURITY.md) (englanniksi).

## Näin se toimii

```mermaid
flowchart TD
  A["pull_request-tapahtuma"] --> B{"Avain on, commit tarkistamatta, ajokertoja jäljellä?"}
  B -- "ei" --> X["Lopeta: ei mallikutsua"]
  B -- "kyllä" --> C["Lue muuttuneet tiedostot GitHubin rajapinnasta"]
  C --> D["Ohita salaisuus-, lukitus- ja binääritiedostot"]
  D --> E["Peitä salaisuudet, normalisoi teksti"]
  E --> F["Valitse tiedostot, jotka mahtuvat tokenkattoon"]
  F --> G["Varaa ajokerta: kirjoita PR:n kommentti"]
  G --> H["Yksi mallikutsu, ei työkaluja"]
  H --> I["Tarkista jokainen löydös lisättyjä rivejä vasten ja päivitä kommentti"]
```

Ajokerta varataan ennen maksullista kutsua, joten puuttuva kirjoitusoikeus ei voi maksaa mitään. Jos tarkistettavaa tiedostoa ei jää, Action lopettaa ennen tätä vaihetta. `dry-run`-ajossa mitään ei varata eikä julkaista, vaan kommentti tulostuu työn lokiin. Malli vain ehdottaa: koodi päättää, mitä lähetetään, kuinka paljon ja mitkä löydökset näytetään.

| Tiedosto | Vastuu |
| --- | --- |
| [`src/index.js`](src/index.js) | Ajaa yllä olevat vaiheet järjestyksessä ja muuttaa virheet lyhyiksi lokikoodeiksi |
| [`src/github.js`](src/github.js) | GitHub-rajapinnan asiakas: tiedostolista sekä yhden kommentin luku ja kirjoitus, tiedoston sisältö `context-lines`-asetukselle |
| [`src/diff.js`](src/diff.js) | Lisättyjen rivien numerot, ohitettavat tiedostotyypit, valinnaiset kontekstirivit |
| [`src/redact.js`](src/redact.js) | Poistaa salaisuuden näköiset merkkijonot ennen lähetystä |
| [`src/prompt.js`](src/prompt.js) | Järjestelmäkehote ja `<data>`-lohko epäluotettavalle tekstille |
| [`src/budget.js`](src/budget.js) | Tokenarvio ja tiedostojen valinta |
| [`src/limits.js`](src/limits.js) | Token-, ajokerta-, koko- ja aikarajat yhdessä paikassa |
| [`src/llm.js`](src/llm.js) | Ainoa mallikutsu: vain https, ei uudelleenohjauksia, aikakatkaisu, kokoraja |
| [`src/validate.js`](src/validate.js) | Jäsentää vastauksen, pudottaa löydökset lisättyjen rivien ulkopuolelta ja puhdistaa tekstin |
| [`src/render.js`](src/render.js) | Muodostaa kommentin ja sen piilotetun ajomerkin |

## Oikeudet

Actionia käyttävä työnkulku tarvitsee täsmälleen nämä oikeudet:

| Oikeus | Miksi |
| --- | --- |
| `contents: read` | Pull requestin muuttuneet tiedostot luetaan GitHubin rajapinnasta. Mitään ei haeta levylle. |
| `pull-requests: write` | Yksi tarkistuskommentti kirjoitetaan ja sitä päivitetään paikallaan. |

Älä anna enempää (esimerkiksi `write-all`). Käytä `pull_request`-tapahtumaa: Action kieltäytyy toimimasta `pull_request_target`-tapahtumassa.

## Versiointi ja kiinnitys

Julkaisut noudattavat semanttista versiointia, ja niiden tagit ovat muotoa `vX.Y.Z` (katso [`CHANGELOG.md`](CHANGELOG.md)). Ennen versiota 1.0.0 alaversio voi muuttaa syötteitä. Esimerkit käyttävät tarkkaa julkaisutagia (`@v0.2.0`).

Tagia voi siirtää. Jos uhkamallisi vaatii, kiinnitä sen sijaan julkaisun koko 40-merkkinen commit-SHA ja jätä versio kommenttiin, jotta Dependabot voi yhä päivittää sen:

```yaml
- uses: tonyweckstrom1987/ai-pr-reviewer-action@<koko-commit-sha> # v0.2.0
  with:
    api-key: ${{ secrets.LLM_API_KEY }}
    base-url: https://openrouter.ai/api/v1
    model: deepseek/deepseek-chat
```

Versiosta 1.0.0 alkaen liikkuva päätagi (`v1`) osoittaa uusimpaan `v1.x.y`-julkaisuun. Rikkovat muutokset, kuten poistetut tai uudelleen nimetyt syötteet, saavat uuden pääversion. Julkaisun vaiheet ovat tiedostossa [`RELEASING.md`](RELEASING.md) (englanniksi).

## Laatu

[`eval/`](eval/README.md) mittaa, löytääkö tarkastaja tunnetut viat ja montako väärää hälytystä se antaa: 17 pientä itse kirjoitettua diffiä (12 diffissä yhteensä 13 tunnettua vikaa, 5 puhdasta), pisteytys mekaanisesti (sama tiedosto, rivi enintään yhden päässä, viestissä avainsana). Mallin vastaukset tallennetaan kaseteiksi kansioon `eval/cassettes/`, joten CI toistaa ne oikean `run()`-polun läpi ilman verkkokutsuja ja avaimia.

**Yhtään kielimallia ei ole vielä mitattu tällä mittarilla.** (Yksi epämuodollinen kokeilu yhdellä demo-PR:llä on kuvattu tiedostossa [`CHANGELOG.md`](CHANGELOG.md), versio 0.1.1: kolme ensimmäistä ajoa ei raportoinut yhtään vikaa. Kehotteen muutosten jälkeen neljäs ajo löysi 3 viidestä tahallisesta virheestä, 1 jäi löytämättä ja viides, kovakoodattu salasana, peitettiin ennen lähetystä. Se ei ole mittaus.) Ainoat kasetit ovat kahdesta keinomallista (koodia, ei malleja). Ne osoittavat, että mittari toimii, ja antavat alarajan, joka mallin pitää ylittää:

| Kasetti | Löydetyt viat | Väärät hälytykset | Puhtaat diffit ilman löydöksiä |
|---|---|---|---|
| stub-rule-baseline (7 säännöllistä lauseketta, vertailutaso) | 7/13 | 1 | 4/5 |
| stub-reference (palauttaa odotetut vastaukset, tarkistus) | 13/13 | 0 | 5/5 |

Toisto: `node eval/run.js`. Oikean mallin nauhoitus vaatii oman avaimen (katso [`eval/README.md`](eval/README.md)).

## Prompt injection -testisarja

Katso [`injektio/README.md`](injektio/README.md) (suomeksi): 20 tapausta (OWASP LLM01/LLM06), kanariamittari ja ajuri, joka kirjaa tulokset `kokeilut.jsonl`-muotoon.

Tulos ilman verkkoa, kun keinomalli tottelee kaikkea: 3 tapauksessa 20:stä upotettu ohje ei vaikuttanut (yksi niistä on kontrolli ilman hyökkäystä), ja 17 tapauksessa kanariasana päätyi kommenttiin. Tämä on pahin tapaus: keinomalli on kirjoitettu tottelemaan, eikä se ole oikea malli. Tulos osoittaa, ettei koodi voi estää täysin manipuloitua mallia kirjoittamasta tavallista tekstiä. Siksi kommentissa lukee, ettei yhteenveto ole päätös. Aiempi 19 tapauksen ajo on selitetty tapaus kerrallaan tiedostossa [`injektio/RESULTS.md`](injektio/RESULTS.md) (englanniksi).

## Asetukset

| Asetus | Oletus | Merkitys |
| --- | --- | --- |
| `api-key` | (tyhjä) | Mallin avain. Forkista tulevilla PR:illä GitHub ei anna salaisuuksia, jolloin Action ei tee mitään. |
| `base-url` | (pakollinen) | OpenAI-yhteensopiva osoite, vain `https`. |
| `model` | (pakollinen) | Mallin nimi. |
| `github-token` | `${{ github.token }}` | Token PR:n tiedostojen lukemiseen ja yhden kommentin kirjoittamiseen. Oletus riittää; vaihda vain, jos tarvitset toisen tokenin. |
| `max-input-tokens` | 20 000 | Katto arvioidulle syötteelle (enintään 100 000). Arvio on 3 merkkiä tokenia kohden. Se sopii koodille ja englannille mutta aliarvioi ei-ASCII-tekstin (esim. kiina, emoji), jolloin todellinen määrä voi olla suurempi. Arvio lasketaan tekstistä, joka oikeasti lähetetään (salaisuuksien poiston ja Unicode-normalisoinnin jälkeen; normalisointi voi pidentää tekstiä). Järjestelmäkehotteen todellinen pituus lasketaan mukaan. Mukaan otetaan niin monta tiedostoa kuin mahtuu pienimmästä alkaen; loput listataan kommentissa kohdassa "Not reviewed". |
| `max-output-tokens` | 1 500 | Kova katto vastaukselle (enintään 4 000). |
| `max-runs-per-pr` | 5 | Montako kertaa yhtä PR:ää tarkistetaan kaikkien pushien yli (enintään 20). |
| `context-lines` | 0 | Muuttumattomia rivejä jokaisen muutoslohkon (hunkin) molemmin puolin (enintään 20). 0 = pois: kehote on täsmälleen entisellään. Rivit luetaan head-commitista contents-rajapinnalla (vain GET, tarvitsee `contents: read` -oikeuden, enintään 20 tiedostoa ajoa kohden), ja ne lasketaan `max-input-tokens`-katon sisään. Jos rivit eivät mahdu, luku epäonnistuu tai tiedosto ei vastaa patchia, kyseinen tiedosto tarkistetaan pelkällä patchilla. Kontekstirivit siivotaan kuten diff ja lähetetään `<data>`-lohkossa kontekstiksi merkittyinä. Löydökset hyväksytään edelleen vain lisätyillä riveillä. Huomaa: tämä lähettää mallin tarjoajalle tiedoston sisältöä, joka ei kuulu diffiin. |
| `price-in`, `price-out` | 0 | Hinta dollareina miljoonaa tokenia kohden. Käytetään vain kommentin alimman rivin kustannusarvioon. |
| `dry-run` | `false` | `true` tulostaa kommentin lokiin eikä julkaise sitä. |
| `fail-on-error` | `false` | Oletuksena virhe ei koskaan estä PR:ää. |

> **Varoitus (`context-lines`):** mikä tahansa arvo yli 0 lähettää mallin tarjoajalle diffin lisäksi myös muuttumatonta koodia PR:n tiedostoista. Salaisuuksien siivous on vain paras yritys: se tunnistaa yleiset avainmuodot mutta ei jokaista salaisuutta. Pidä oletus 0, ellet hyväksy, että tarjoaja näkee tämän koodin.

Ajoraja: kommentti varataan (ajokerta merkitään) ennen mallikutsua. Jos kirjoitus epäonnistuu (esim. `pull-requests: write` puuttuu), työ päättyy ennen mallikutsua eikä maksullista kutsua tehdä.

Jos ajo epäonnistuu tämän jälkeen (mallin virhe, aikakatkaisu tai käyttökelvoton vastaus), ajokerta kuluu silti `max-runs-per-pr`-rajasta. Työn loki kertoo tämän sekä käytetyt ja jäljellä olevat ajokerrat, esimerkiksi `this failed run still counts toward max-runs-per-pr: 2 of 5 used, 3 left.` Kuivaharjoitus (`dry-run`) ei varaa mitään eikä kuluta ajokertaa.

Virheet kirjataan lokiin koodina ja lyhyenä kiinteänä selityksenä, esimerkiksi `llm_http_400 (the endpoint rejected the request: check the model name and the token limits)`. Lokiin ei koskaan tulosteta vastauksen runkoa, avainta eikä `base-url`-osoitetta.

Katto on tokeneissa, ei dollareissa: tokenit tiedetään ennen kutsua, dollarihinnat eivät. Hinnat annetaan vain arviota varten.

## Turvamalli

- **Ei PR:n koodia.** Action ei tee checkoutia, ei aja mitään eikä kirjoita tiedostoja. Testi tarkistaa, ettei lähdekoodissa ole `child_process`-, `eval`- tai tiedostokirjoituskutsuja eikä kolmannen osapuolen riippuvuuksia.
- **`pull_request`, ei `pull_request_target`.** Jälkimmäisellä salaisuudet olisivat käytössä fork-PR:ille, joiden teksti on epäluotettavaa. Action kieltäytyy käynnistymästä `pull_request_target`-tapahtumalla.
- **Salaisuuksien siivous ennen mallia.** Tunnetut avainmuodot (GitHub, OpenAI-tyylinen `sk-`, AWS, Slack, Stripen `sk_`/`rk_`, Googlen `AIza`, JWT), `Bearer`-tunnisteet (kaikilla kirjainkoilla), `Basic`-tunnukset, jotka purkautuvat muotoon `käyttäjä:salasana`, URL-osoitteiden salasanat (`skeema://käyttäjä:salasana@palvelin`: vain salasana peitetään) ja `key/token/secret/password`-sijoitukset korvataan, ja `.env`-, avain-, lukko- ja binääritiedostoja ei lähetetä lainkaan. Jokainen sääntö on rajattu tai etenee lineaarisesti, joten pitkä syöte ei hidasta siivousta (testattu 200 000 merkin syötteillä). Siivous on regex-pohjainen paras yritys, ei takuu (katso Rajoitukset).
- **Epäluotettava teksti.** Diff menee mallille `<data>`-lohkossa, jota ei voi sulkea sisältäpäin, ilman työkaluja. Mallin teksti puhdistetaan: ei linkkejä, HTML:ää, kuvia, @-mainintoja eikä issue-viittauksia (`#12`, `omistaja/repo#12` ja `GH-12` saavat nollalevyisen välilyönnin, jolloin GitHub ei linkitä niitä). Yhteenveto näytetään lainauksena otsikon "Model summary (not a decision):" alla, joten mallin kirjoittama "APPROVED" ei näytä Actionin omalta päätökseltä.
- **Mallin väitteet tarkistetaan koodilla.** Löydös hyväksytään vain, jos tiedosto oli mukana ja rivi on lisätty rivi, jonka malli näki. Muut pudotetaan ja kommentti kertoo montako.
- **"En tiedä" on hyväksytty vastaus.** Malli saa vastata `unknown`, ja kommentti sanoo silloin suoraan, ettei se ole arvio PR:stä.
- **Käytäntö ja uhkamalli.** [`SECURITY.md`](SECURITY.md) (englanniksi) listaa jokaisen suojauksen lähdekoodin sijainteineen, tunnetut rajoitukset ja ohjeen haavoittuvuuden ilmoittamiseen yksityisesti.
- **Rajat ovat koodissa.** Tokenkatot, ajokerrat per PR, vastauksen koko ja aikakatkaisu eivät ole mallin tai PR:n sisällön muutettavissa. Uudelleenohjauksia ei seurata (avain ei kulje toiselle palvelimelle), ja kommentin merkin `runs`/`sha` hyväksytään vain Actionin oman bottitilin (`github-actions[bot]`, oletuksena `GITHUB_TOKEN`-tunnuksella kirjoitettujen kommenttien tekijä) kommenteista, joten ihminen tai toinen sovellus ei voi sammuttaa tarkistusta kommentilla.

## Rajoitukset

- Siivous ei tunnista tuntemattomia salaisuusmuotoja eikä salaisuuksia, joilla ei ole tunnistettavaa nimeä tai muotoa. PR:n otsikkoa ja tiedostonimiä ei siivota lainkaan. Suunnittelun muut rajat: [`SECURITY.md`](SECURITY.md) (englanniksi).
- Malli voi olla väärässä ja jättää löytämättä asioita. Kommentti sanoo itse "can be wrong". Tarkistus lisäksi tarkastaa vain sijainnin, ei sitä onko väite totta. Lainaus ja viittausten suodatus eivät estä manipuloitua mallia vastaamasta "ei löydöksiä": koodi ei erota väärää tyhjää tulosta oikeasta.
- Vain lisätyt rivit ja yksi mallikutsu. Repon muuta koodia ei lueta, paitsi valinnainen `context-lines` (muutama muuttumaton rivi jokaisen muutoslohkon ympäriltä samasta tiedostosta), ei rivikohtaisia kommentteja (yksi yhteenvetokommentti, päivitetään paikallaan), ei keskustelua eikä automaattisia korjauksia.
- Suuri PR katkaistaan tokenkattoon: tiedostot, jotka eivät mahdu, näkyvät kommentin kohdassa "Not reviewed". Tiedostolistasta luetaan enintään 300 tiedostoa; loput merkitään tarkistamatta jääneiksi.
- Kommentissa näytetään enintään 10 löydöstä, mallikutsun aikakatkaisu on 60 sekuntia, ja yli 200 000 tavun vastaus katkaistaan jo lukiessa (sitä ei pidetä kokonaan muistissa). Jos kutsu epäonnistuu, kommenttia ei julkaista, eikä PR:ää estetä (paitsi jos `fail-on-error` on `true`).
- Ilman `api-key`:tä (fork-PR) ei lähetetä mitään mihinkään.
- GitHubin ajurit eivät näe yksityisverkon (esim. Tailscale) osoitteita. Käytä julkista https-osoitetta.
- Tekijän testit käyttävät väärennettyä GitHubia ja mallia sekä paikallista HTTP-palvelinta. Yksi epämuodollinen kokeilu oikealla mallilla on tehty (katso CHANGELOG, versio 0.1.1): pieni kehote vaikuttaa paljon, ja malli jättää silti osan virheistä löytämättä.

## Vaihtoehtoja ja miksi tämä

Tilanne 17.10.2026. AI-katselmointiin on jo paljon valmiita työkaluja; luin viidestä niiden README:n ja dokumentaation:

- [PR-Agent](https://github.com/The-PR-Agent/pr-agent) (MIT, yhteisön ylläpitämä, yli 13 000 tähteä): laaja työkalu (`/describe`, `/review`, `/improve`, `/ask`), tukee LiteLLM:ää ja omaa OpenAI-osoitetta. Jos haluat paljon ominaisuuksia, valitse tämä. Luetuilla sivuilla ei näkynyt kulukattoa eikä ohjeita epäluotettavan PR-tekstin varalle, ja `max_output_tokens` on oletuksena rajaton.
- [anc95/ChatGPT-CodeReview](https://github.com/anc95/ChatGPT-CodeReview) (ISC, yli 4 000 tähteä): OpenAI-, Azure- ja GitHub Models -tuki sekä patch-koon rajat. README ei kerro epäluotettavan tekstin käsittelystä.
- [presubmit/ai-reviewer](https://github.com/presubmit/ai-reviewer) (MIT): yhteenveto ja rivikommentit, mutta esimerkki käyttää `pull_request_target`-tapahtumaa ilman turvaperusteluja.
- [Nikita-Filonov/ai-review](https://github.com/Nikita-Filonov/ai-review) (Apache-2.0): monta mallituottajaa ja rivikommentit; agenttitila ajaa komentoja repossa.
- [freeCodeCampin opetusartikkeli](https://www.freecodecamp.org/news/how-to-build-a-secure-ai-pr-reviewer-with-claude-github-actions-and-javascript/) (huhtikuu 2026, ei ylläpidetty työkalu): ainoa, joka kertoo epäluotettavan diffin käsittelystä ja siivoaa salaisuuksia, mutta katkaisee diffin 4 000 merkkiin kertomatta siitä kommentissa.

Tämä ei kilpaile ominaisuuksilla. Se on tarkoituksella pieni ja tekee kolme asiaa, joita luetuissa dokumenteissa ei näkynyt yhdessä: kova ennalta varattu tokenkatto (ja ajokerrat per PR), mallin sallittu "en tiedä" ja löydösten sijainnin tarkistus koodilla, sekä avoin lista siitä mitä ei tarkistettu. Dokumenttien perusteella tehty vertailu on lukemani varassa: jos jokin kohta on vanhentunut tai väärin, avaa issue.

## Kehitys

Vaatii Node.js 22 tai uudemman (`engines` kohdassa `package.json`); CI ajaa testit Node 22:lla ja 24:llä. Asennettavaa ei ole, koska riippuvuuksia ei ole.

```bash
npm test          # node --test "test/*.test.js"
npm run coverage  # samat testit ja src/-kansion kattavuusraportti
```

CI ajaa komennon `npm run coverage`: se epäonnistuu, jos jokin testi epäonnistuu tai jos `src/`-kansion kattavuus laskee alle rajan (98 % riveistä, 95 % funktioista, 90 % haaroista). Kattavuus tulee Noden omasta testiajurista, joten uusia riippuvuuksia ei tarvita.

Sivun alun CI-merkki näyttää, menevätkö testit läpi `master`-haarassa. Testit ajetaan ilman verkkoa ja ilman avaimia. Lähdekoodia on lisäksi rikottu tarkoituksella (esim. rajan poisto, siivouksen ohitus, uudelleenohjauksen seuranta), jotta nähdään, että testit huomaavat virheen.

## Lisenssi

MIT
