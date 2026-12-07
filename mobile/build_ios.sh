#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
dist="${1:-$HOME/Documents/BigMuzzy-Mobile-Builds}"
mkdir -p "$dist"
dist=$(cd "$dist" && pwd)
derived="$PWD/.build/ios-device"
device_args=(CODE_SIGNING_ALLOWED=NO)
if [[ -n "${IOS_TEAM:-}" ]]; then
  device_args=(DEVELOPMENT_TEAM="$IOS_TEAM" -allowProvisioningUpdates)
fi
xcodebuild -quiet -project ios/BigMuzzy.xcodeproj -scheme BigMuzzy -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$derived" "${device_args[@]}" build
pack_dir=$(mktemp -d "$PWD/.build/ipa.XXXXXX")
trap 'find "$pack_dir" -depth -delete' EXIT
mkdir "$pack_dir/Payload"
app="$derived/Build/Products/Release-iphoneos/BigMuzzy.app"
/usr/bin/ditto "$app" "$pack_dir/Payload/BigMuzzy.app"
suffix=""
if [[ -z "${IOS_TEAM:-}" ]]; then suffix="-unsigned"; fi
archive="$pack_dir/BigMuzzy-iOS$suffix.ipa"
(cd "$pack_dir" && COPYFILE_DISABLE=1 /usr/bin/zip -0 -q -r "$archive" Payload -x '*/.DS_Store')
mv "$archive" "$dist/"
ls -lh "$dist/BigMuzzy-iOS$suffix.ipa"
