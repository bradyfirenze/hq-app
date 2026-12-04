#!/bin/zsh
# Builds ~/Applications/HQ.app from mac/main.swift.
set -e
cd "${0:A:h}"
OUT="${OUT:-$HOME/Applications/HQ.app}"   # package.sh builds a copy elsewhere
BUNDLE_ID="${BUNDLE_ID:-com.brady.hq}"
rm -rf build && mkdir -p build
swiftc -O -o build/HQ main.swift -framework Cocoa -framework WebKit -framework Speech -framework AVFoundation
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources"
cp build/HQ "$OUT/Contents/MacOS/HQ"
[[ -f icon.icns ]] && cp icon.icns "$OUT/Contents/Resources/AppIcon.icns"
cat > "$OUT/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>HQ</string>
<key>CFBundleDisplayName</key><string>HQ</string>
<key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
<key>CFBundleExecutable</key><string>HQ</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSSpeechRecognitionUsageDescription</key><string>HQ turns what you say into text as you talk, on this Mac.</string>
<key>NSMicrophoneUsageDescription</key><string>HQ listens when you tap the mic, so you can talk to Claude.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
EOF
codesign --force --sign - "$OUT" 2>/dev/null || true
echo "Built $OUT"
