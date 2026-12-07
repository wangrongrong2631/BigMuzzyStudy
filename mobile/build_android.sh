#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
tools="$sdk/build-tools/36.0.0"
jar="$sdk/platforms/android-36/android.jar"
jdk="${ANDROID_JAVA_HOME:-$(/usr/libexec/java_home -v 17)}"
stage=".build/android"
dist="${1:-$HOME/Documents/BigMuzzy-Mobile-Builds}"
mkdir -p "$stage/classes" "$stage/dex" "$dist" .build/signing
dist=$(cd "$dist" && pwd)
manifest="android/AndroidManifest.xml"
if [[ "${SMOKE_DEBUG:-0}" = "1" ]]; then
  sed 's/<application /<application android:debuggable="true" /' "$manifest" > "$stage/AndroidManifest.xml"
  manifest="$stage/AndroidManifest.xml"
fi
"$tools/aapt2" compile --dir android/res -o "$stage/res.zip"
"$tools/aapt2" link -I "$jar" --manifest "$manifest" -o "$stage/base.apk" "$stage/res.zip"
find android/src -name '*.java' -print > "$stage/sources"
"$jdk/bin/javac" --release 8 -classpath "$jar" -d "$stage/classes" "@$stage/sources"
"$jdk/bin/jar" cf "$stage/classes.jar" -C "$stage/classes" .
JAVA_HOME="$jdk" "$tools/d8" --min-api 26 --lib "$jar" --output "$stage/dex" "$stage/classes.jar"
python3 - "$stage" <<'PY'
from pathlib import Path
from zipfile import ZipFile, ZIP_STORED
import sys
stage=Path(sys.argv[1])
with ZipFile(stage/'base.apk','a',compression=ZIP_STORED,allowZip64=False) as apk:
 for f in (stage/'dex').glob('*.dex'):
  apk.write(f,f.name)
 package=Path('.build/course')
 for f in sorted(package.rglob('*')):
  if f.is_file():
   apk.write(f,'assets/course/'+f.relative_to(package).as_posix())
PY
"$tools/zipalign" -f 4 "$stage/base.apk" "$stage/aligned.apk"
key=.build/signing/bigmuzzy-debug.p12
if [[ ! -f "$key" ]]; then
  "$jdk/bin/keytool" -genkeypair -keystore "$key" -storepass android -keypass android \
    -alias bigmuzzy -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Big Muzzy Local' -noprompt
fi
JAVA_HOME="$jdk" "$tools/apksigner" sign --ks "$key" --ks-pass pass:android \
  --out "$dist/BigMuzzy-Android.apk" "$stage/aligned.apk"
JAVA_HOME="$jdk" "$tools/apksigner" verify "$dist/BigMuzzy-Android.apk"
ls -lh "$dist/BigMuzzy-Android.apk"
