# Cartògraf · mapes històrics en moviment

Cartògraf converteix un text històric en una animació sobre un mapa. Mostra les fronteres que canvien any rere any, fletxes SVG per als moviments d'exèrcits, flotes, pobles i mercaderies, targetes per a cada esdeveniment i una veu que ho narra.

**És totalment gratuït.** No fa servir cap API de pagament. Tot funciona al navegador amb dades obertes.

## A internet

La web està publicada a GitHub Pages: **https://cescroca1976.github.io/cartograf/**. No cal instal·lar res.

## Desar a Google Drive

Prem **☁ Drive** (a dalt a la dreta) i **Inicia sessió amb Google**. Per defecte es fa servir el compte de Google obert al navegador; amb **Tria un altre compte…** o el camp **Compte de Google preferit** pots fer servir qualsevol altre compte.

- **Desa la història a Drive** crea (o actualitza) `Cartògraf/<títol>.cartograf.json` al teu Drive. Les imatges que no són d'internet (les del Word, les que has pujat o retallat) van a `Cartògraf/<títol> · imatges`.
- **Obre una història de Drive…** llista les històries desades. L'adreça queda com `…/cartograf/?drive=<id>`, que pots guardar als preferits.
- Els **vídeos gravats** es pugen a `Cartògraf/Vídeos` (es pot desactivar a Configuració). Sense sessió, es descarreguen com abans.
- «⟳ Genera vídeo» desa la història a Drive en lloc de descarregar el .json, si hi has iniciat sessió.
- La web només demana el permís `drive.file`: només veu els fitxers que ha creat ella, no la resta del teu Drive. És gratuït (no cal facturació a Google Cloud).
- **Des de Google Drive**: a l'editor («☁ Des de Google Drive…») pots obrir un Word, un Google Docs o un text del teu Drive, i al canvi d'imatge («☁ Del meu Drive») una foto. Cal la clau de navegador de Google (API Picker) a `js/config.js` (GOOGLE_API_KEY) o a ☁ Drive → Configuració.
- L'identificador de client de Google va a `js/config.js` (no és secret). També es pot enganxar a ☁ Drive → Configuració. La clau de Gemini **mai** es desa al codi: només al navegador de qui la fa servir.

## Com arrencar-lo a l'ordinador (opcional)

Cal obrir-lo amb un petit servidor local, perquè el navegador no carrega mòduls des de `file://`.

- **Windows:** fes doble clic a `iniciar.bat`. S'obre el navegador a http://localhost:8777/. Per aturar-lo, tanca la finestra negra.
- **macOS o Linux:** executa `./iniciar.sh` (necessita Python 3).
- **Qualsevol altre servidor estàtic** també funciona, per exemple `npx serve`. També es pot publicar gratis a GitHub Pages o Netlify.

**Recomanació:** fes-lo servir amb **Microsoft Edge**. Té veus neuronals gratuïtes de gran qualitat, també en català (Joana i Enric). Chrome i Safari també funcionen, amb les veus del sistema.

## Com es fa servir

1. Prem **✎ Crear** i enganxa un text històric de qualsevol època o regió.
2. Tria com vols analitzar-lo:
   - **Automàtic:** gratuït i instantani. Detecta dates (anys, aC/dC, dates completes, segles, expressions com «dos anys després»), llocs, protagonistes, batalles, conquestes i moviments. Les coordenades i les dates que falten les busca a **Wikidata**, que també és gratuït.
   - **Gemini amb la teva clau gratuïta (recomanat):** Gemini interpreta el text sencer: llocs, dates, fronteres i moviments. Aconsegueix una clau a <https://aistudio.google.com/apikey> amb un projecte **sense facturació** (així no es pot cobrar mai res), enganxa-la a l'editor, prem «Carrega models» i després «Analitza amb Gemini». La clau només es guarda al teu navegador. «Cerca a Google» deixa que Gemini busqui dates que el text no diu. Al nivell gratuït hi ha un límit de peticions per minut i per dia, i Google pot fer servir el text per millorar els seus models. Amb textos molt llargs, si la resposta queda tallada, analitza'ls per capítols.
   - **Assistit amb el teu xat d'IA:** és l'opció que dona més qualitat. L'eina et copia unes instruccions amb el teu text, les enganxes a Claude.ai, ChatGPT o Gemini amb el teu compte, i n'enganxes la resposta. No gasta crèdits d'API.
3. A **Esdeveniments** pots revisar i corregir cada any, títol, text, llocs, fletxes i canvis de fronteres. Per a les fronteres, prem «Selecciona al mapa» i clica les províncies.
4. Prem **▶** per reproduir. Controls de teclat: espai (reproduir o pausar), `[` i `]` (esdeveniment anterior o següent), `,` i `.` (un any; amb Maj, deu anys).
5. Per obrir una història desada a la carpeta `stories`, afegeix-la a l'adreça: `http://localhost:8777/?story=stories/poder-catala.json`.
6. A **Fitxer** pots descarregar la història en .json per compartir-la o tornar-la a obrir.

## Mode documental (llegir un document sencer)

1. A **✎ Crear**, prem **📄 Puja un Word…** (o arrossega el .docx al quadre). L'eina separa títols, paràgrafs i imatges, i deixa fora els peus de figura («Làmina…», «Figura…») i el sumari.
2. Queda marcat **Mode documental**. Analitza amb **Gemini** (amb «Cerca a Google» perquè completi dates, llocs i personatges que el text no diu clarament). Gemini fa el *pla de muntatge*: per a cada paràgraf, quin lloc, any, fletxes i fronteres s'han de veure.
3. Prem **▶**. La veu llegeix tot el document (sense la numeració dels subcapítols); el mapa canvia quan la narració canvia de lloc o d'època, i les imatges del document surten al costat del paràgraf on apareixen. La durada és la de la lectura completa.
4. Cada vegada que canvia l'escena, la veu en diu l'any. La línia de temps mostra els capítols i el temps (p. ex. 13:00 / 58:39). Clica-hi per saltar. Tecles: espai (pausa), `[` `]` (paràgraf anterior o següent), `s` (mostra o amaga subtítols; per defecte no surten).
5. **Sincronia**: quan canvia l'escena, la càmera vola cap al lloc mentre la veu en diu l'any (sempre amb aC o dC), i la frase no comença fins que la càmera hi ha arribat. Les fletxes i els canvis de fronteres surten just quan la veu arriba a les paraules que descriuen el moviment (camp `cue` de cada escena; Gemini l'omple copiant aquestes paraules del text).
6. **Figuretes**: cada escena porta una figureta animada que mostra què passa (batalla, setge, flota, conquesta, fundació, coronació, pacte, concili, migració, comerç, mort, casament, llibre o obra d'art, ambaixada, revolta, monument) i, a cada fletxa, un exèrcit, un vaixell, una caravana o un grup de gent que avança amb la punta. Camp `sprite`; si no n'hi ha, es dedueix del títol.
7. **Imatges**: a més de les làmines del document, cada escena pot portar imatges de Wikipedia i Wikimedia Commons (personatges, llocs, edificis, objectes, obres d'art). A l'editor, «Busca imatges de cada escena» les cerca gratis en acabar l'anàlisi; Gemini proposa què buscar (camp `visuals`). Surten a la targeta de l'esquerra i al moll de la dreta a mesura que avança la narració.
8. **Fitxa de cada paràgraf** (botó **✎ Text**, a la dreta de cada paràgraf): regió, ciutat o paratge principal, tipus d'esdeveniment, personatges, any i fletxes. **El que surt al mapa per a aquell paràgraf ve només de la seva fitxa**: els llocs marcats, les figures dels personatges (al lloc de la fitxa), les fletxes de moviment i les cerques d'imatges (centrades en els personatges i llocs de la fitxa). Les fletxes s'escriuen sempre **Origen -> Destí** (p. ex. `Jerusalem -> Narbona`); si hi poses només un nom, la direcció es dedueix del text («des de», «procedents de», «exiliats de» = origen; «cap a», «fins a», «es van establir a», «va conquerir» = destí). Si el text no diu res de moviment sobre un lloc, no s'hi dibuixa fletxa. Quan una fletxa ja tenia un traçat (p. ex. una ruta per mar), es manté girat en el sentit correcte. Prem «Desa» i el mapa es refà amb la fitxa nova.
9. **⏺ Gravar vídeo**: grava el documental en vídeo. Tria «Aquesta pestanya» i marca «Comparteix també l'àudio» perquè la veu quedi gravada. En acabar es descarrega el fitxer de vídeo.
10. A **Fitxer → Descarrega** es desa la història amb les imatges a dins, per poder-la tornar a obrir.

Exemple preparat: `http://localhost:8777/?story=stories/poder-catala.json` (l'assaig de Josep Bastardas, uns 58 minuts, 62 làmines, 79 escenes de mapa).

## Com funcionen les fronteres

Els territoris històrics es componen fusionant **5.600 unitats administratives de tot el món**: províncies i regions de Natural Earth, amb les illes separades. Per exemple, «Regne de València» és la unió de Castelló, València i Alacant. El resultat té costes precises i fronteres netes, sense línies interiors.

Al fons es mostren, en gris i amb línia discontínua, les **fronteres de context mundials** de l'any més proper, de *historical-basemaps*. N'hi ha 53 mapes, del 123000 aC al 2010.

Selectors de territori que accepta el fitxer .json:

| Selector | Significat |
|---|---|
| `ESP-5849` | una unitat concreta |
| `ESP-5849*` | la unitat i les seves illes o enclavaments |
| `r:ITA:Sicily` | totes les unitats d'una regió |
| `c:FRA` | tot un país actual |
| `n:ESP:Valencia` | una unitat pel nom |
| `p:-0.37,39.47` | la unitat que conté aquest punt |

## Supòsits i limitacions d'aquesta primera versió

- **Precisió de les fronteres:** la unitat mínima és la província actual. Una frontera medieval que travessi una província s'ha d'aproximar.
- **Anàlisi automàtica:** funciona amb regles i va millor amb frases clares («L'any 1238 Jaume I va conquerir València»). Pot equivocar-se en atribuir qui fa què. Per això hi ha l'editor i el mode assistit.
- **Wikidata** necessita connexió. Sense connexió s'utilitza el nomenclàtor local de 7.300 ciutats, regions i exònims habituals.
- **Satèl·lit:** el mosaic Sentinel-2 d'EOX té llicència CC BY-NC-SA, només per a ús no comercial.
- **Encara no exporta vídeo.** Es pot gravar la pantalla mentre es reprodueix.

## Fonts i llicències

- Mapa: [MapLibre GL JS](https://maplibre.org) (BSD-3)
- Unitats administratives, costes, rius i ciutats: [Natural Earth](https://www.naturalearthdata.com) (domini públic)
- Fronteres de context: [historical-basemaps](https://github.com/aourednik/historical-basemaps), d'A. Ourednik (GPL-3.0)
- Relleu: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen/AWS)
- Satèl·lit i relleu: Esri World Imagery i World Shaded Relief (els mateixos que ChronoMap Studio); opcional [Sentinel-2 cloudless](https://s2maps.eu), d'EOX
- Imatges de les escenes: [Wikipedia](https://www.wikipedia.org) i [Wikimedia Commons](https://commons.wikimedia.org) (llicències lliures; el crèdit surt a cada imatge)
- Disseny (vidre fosc, daurat, fletxes corbes, figuretes, cronograma): inspirat en ChronoMap Studio
- Dades: [Wikidata](https://www.wikidata.org) (CC0)
- Tipografies: Cormorant Garamond i Inter (OFL)

## Estructura

```
index.html            reproductor
css/app.css           disseny
js/main.js            interfície i controls
js/map.js             mapa base i capes de territoris
js/overlay.js         fletxes SVG, llocs i etiquetes
js/player.js          línia de temps, càmera i narració
js/story.js           format de la història i càlcul de fronteres per any
js/editor.js          editor
js/analyzer/          anàlisi del text (dates, nomenclàtor, Wikidata, rutes marítimes, mode assistit)
data/                 dades geogràfiques preparades
stories/              històries d'exemple
```
