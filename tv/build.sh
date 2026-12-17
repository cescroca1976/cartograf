#!/usr/bin/env bash
# Compila l'APK de Cartògraf per a Android TV sense Android Studio ni Gradle.
# Eines (Ubuntu/Debian): sudo apt install android-sdk-platform-23 aapt dalvik-exchange zipalign apksigner openjdk-17-jdk
# Ús: tv/build.sh            → tv/build/cartograf-tv.apk
# Claus opcionals a tv/secrets.properties (NO es pugen al repositori):
#   TV_CLIENT_ID=....apps.googleusercontent.com
#   TV_CLIENT_SECRET=GOCSPX-...
#   KEYSTORE=/camí/cartograf-tv.keystore   (si no, tv/cartograf-tv.keystore; es crea si no hi és)
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}
BT=${BUILD_TOOLS:-/usr/lib/android-sdk/build-tools/debian}
[ -f "$SDK" ] || SDK=$(ls /usr/lib/android-sdk/platforms/*/android.jar | tail -1)
[ -d "$BT" ] || BT=$(dirname "$(ls /usr/lib/android-sdk/build-tools/*/aapt | tail -1)")

TV_CLIENT_ID=""; TV_CLIENT_SECRET=""; KEYSTORE="cartograf-tv.keystore"
[ -f secrets.properties ] && . ./secrets.properties
VERSION=$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' AndroidManifest.xml)

rm -rf build && mkdir -p build/gen build/classes
# client de Google per a televisors (s'incrusta a l'APK; no es desa al repositori)
mkdir -p build/gen/io/github/cescroca1976/cartograf
cat > build/gen/io/github/cescroca1976/cartograf/Secrets.java <<EOF
package io.github.cescroca1976.cartograf;
final class Secrets {
    static final String TV_CLIENT_ID = "${TV_CLIENT_ID}";
    static final String TV_CLIENT_SECRET = "${TV_CLIENT_SECRET}";
}
EOF

echo "· recursos"
aapt package -f -M AndroidManifest.xml -S res -I "$SDK" -F build/unsigned.apk -J build/gen
echo "· Java"
javac -nowarn -source 8 -target 8 -encoding UTF-8 -bootclasspath "$SDK" -classpath "$SDK" \
  -d build/classes $(find src build/gen -name '*.java') 2>&1 | grep -v 'warning: \[options\]' || true
[ -f build/classes/io/github/cescroca1976/cartograf/MainActivity.class ] || { echo "Error de compilació"; exit 1; }
echo "· dex"
"$BT/dx" --dex --min-sdk-version=23 --output=build/classes.dex build/classes
(cd build && aapt add unsigned.apk classes.dex >/dev/null)
echo "· alineació i signatura"
zipalign -f 4 build/unsigned.apk build/aligned.apk
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -storepass cartograf -keypass cartograf -alias cartograf \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Cartograf TV, O=Cartograf, C=ES" >/dev/null 2>&1
fi
apksigner sign --ks "$KEYSTORE" --ks-pass pass:cartograf --key-pass pass:cartograf --ks-key-alias cartograf \
  --out build/cartograf-tv.apk build/aligned.apk
apksigner verify build/cartograf-tv.apk
echo "Fet: tv/build/cartograf-tv.apk (versió $VERSION$( [ -n "$TV_CLIENT_ID" ] && echo ', amb client de Google per a TV' || echo ', SENSE client de Google per a TV'))"
