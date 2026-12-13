#!/bin/zsh
# Builds ~/Applications/HQ Mac Control.app (lets the paired phone see and use this Mac).
# Signed with the owner's own certificate when there is one, so macOS remembers its permissions across rebuilds.
set -e
cd "${0:A:h}"
OUT="${OUT:-$HOME/Applications/HQ Mac Control.app}"
mkdir -p build "$OUT/Contents/MacOS" "$OUT/Contents/Resources"
swiftc -O -o "$OUT/Contents/MacOS/HQ Mac Control" control.swift -framework Cocoa -framework ScreenCaptureKit -framework CoreImage -framework IOKit
[[ -f icon.icns ]] && cp icon.icns "$OUT/Contents/Resources/AppIcon.icns"
cat > "$OUT/Contents/Info.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>HQ Mac Control</string>
<key>CFBundleIdentifier</key><string>com.brady.hq.control</string>
<key>CFBundleExecutable</key><string>HQ Mac Control</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
PL
ID=$(security find-identity -v -p codesigning | grep -o '"Apple Development[^"]*"' | head -1 | tr -d '"')
codesign --force --options runtime --sign "${ID:--}" "$OUT"
echo "Built $OUT"
