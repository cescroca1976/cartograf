# Cartògraf per a televisió (Chromecast amb Google TV)

App d'Android TV que obre el mateix Cartògraf de https://cescroca1976.github.io/cartograf/
i el fa servir amb el comandament. Com que carrega la web, cada canvi que es publica a la web
arriba sol a la tele: només cal tornar a instal·lar l'APK quan canvia l'app mateixa (aquesta carpeta).

## Què hi afegeix l'app

| A la tele | Com |
|---|---|
| Fletxes del comandament | Passen d'un botó a l'altre (marc daurat). OK prem. A les finestres (editor, Drive, imatges) el focus no en surt. |
| OK sense res marcat | Reprodueix / pausa. |
| Cronograma | Baixa fins al cronograma: ← → van a la fita anterior / següent. |
| Enrere | Tanca la finestra oberta. Si no n'hi ha cap, dos cops seguits per sortir. |
| Veu | La del televisor («Serveis de veu de Google»), amb veu catalana si està instal·lada. |
| 🎤 Per veu | Micròfon del comandament. |
| ☁ Drive | Google no deixa iniciar sessió dins d'una app així: la tele mostra un codi i l'escrius a **google.com/device** des del mòbil. Després ja no ho torna a demanar. |
| Triar un document de Drive | Llista per triar amb el comandament: hi surten els documents que el Cartògraf ja pot obrir (els que has obert algun cop des de l'ordinador amb «☁ Del meu Drive», i els que ha creat ell). |

No hi ha: gravar vídeo (el WebView no pot gravar la pantalla) ni Google Imatges.

## Instal·lar-la al Chromecast

1. **Opcions de desenvolupador**: Configuració → Sistema → Informació → prem 7 cops «Compilació del sistema operatiu Android TV».
2. Instal·la **Downloader** (d'AFTVnews) des de Google Play a la tele.
3. Configuració → Aplicacions → Seguretat i restriccions → **Fonts desconegudes** → activa Downloader.
4. Obre Downloader, escriu l'adreça de l'APK i instal·la-la.
5. L'app surt a la fila d'apps com a **Cartògraf**.

Des de l'ordinador també es pot fer amb adb: activa «Depuració per xarxa» a les opcions de desenvolupador i
`adb connect IP-DEL-CHROMECAST` → `adb install -r cartograf-tv.apk`.

## Google Drive a la tele: client per a televisors (una sola vegada)

La web fa servir un client OAuth de tipus «Aplicació web», que no serveix per a televisors. Cal crear-ne un altre
**al mateix projecte de Google Cloud** (perquè Drive el tracti com la mateixa app i vegi els mateixos fitxers):

1. https://console.cloud.google.com/apis/credentials (projecte del Cartògraf) → **Crea credencials → ID de client OAuth**.
2. Tipus d'aplicació: **TV i dispositius d'entrada limitada**. Nom: «Cartògraf TV». Crea.
3. Copia l'**identificador** i el **secret**.
4. A la tele, ☁ Drive → Inicia sessió: el primer cop demana l'identificador i el secret. Es poden enganxar des del
   mòbil amb el teclat de l'app **Google TV** (Comandament → teclat).

El secret no es desa mai al repositori. Si vols una APK amb el client ja posat, escriu-lo a `tv/secrets.properties`
(vegeu `build.sh`) i compila-la tu: aquesta APK no s'ha de publicar.

## Compilar

Linux (Ubuntu/Debian), sense Android Studio:

```
sudo apt install android-sdk-platform-23 aapt dalvik-exchange zipalign apksigner openjdk-17-jdk
tv/build.sh        # → tv/build/cartograf-tv.apk
```

La clau de signatura (`tv/cartograf-tv.keystore`) es crea el primer cop. **Guarda-la**: per actualitzar l'app sense
desinstal·lar-la, cada versió nova s'ha de signar amb la mateixa clau. Abans de publicar una versió nova, puja
`android:versionCode` a `AndroidManifest.xml`.

## Fitxers

- `src/…/MainActivity.java`: WebView, comandament, fitxers, micròfon.
- `src/…/Speech.java`: veu del televisor per a la web.
- `src/…/GoogleAuth.java`: inici de sessió de Google amb codi (google.com/device), permís `drive.file`.
- `../js/tv.js`: la part de la web (navegació amb fletxes, finestres de la tele). Només s'activa dins de l'app.
