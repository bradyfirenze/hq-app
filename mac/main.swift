// HQ Mac shell: starts the local HQ server and shows it in a native window.
import Cocoa
import WebKit
import Speech
import AVFoundation

// Live dictation with Apple's on-device speech engine: words stream into the box with punctuation.
final class Dictation {
    weak var web: WKWebView?
    let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
    let engine = AVAudioEngine()
    var request: SFSpeechAudioBufferRecognitionRequest?
    var task: SFSpeechRecognitionTask?
    var lastLevel = Date.distantPast
    var file: AVAudioFile?   // the same audio, saved so whisper can make the accurate final text
    var filePath: String?

    func js(_ fn: String, _ arg: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: [arg]), let s = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async { self.web?.evaluateJavaScript("window.hqDict && window.hqDict.\(fn)(...\(s))") }
    }

    func start(words: [String]) {
        SFSpeechRecognizer.requestAuthorization { status in
            DispatchQueue.main.async {
                guard status == .authorized else { self.js("error", "Turn on Speech Recognition for HQ in System Settings > Privacy & Security > Speech Recognition."); return }
                self.begin(words: words)
            }
        }
    }

    private func begin(words: [String]) {
        guard let rec = recognizer, rec.isAvailable else { js("error", "Speech recognition is not available right now."); return }
        stopEngine()
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        req.addsPunctuation = true
        req.taskHint = .dictation
        req.contextualStrings = words
        if rec.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
        request = req
        let input = engine.inputNode
        let fmt = input.outputFormat(forBus: 0)
        let dir = "\(appRoot)/data/dict"
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let path = "\(dir)/\(UUID().uuidString).caf"
        file = try? AVAudioFile(forWriting: URL(fileURLWithPath: path), settings: fmt.settings, commonFormat: fmt.commonFormat, interleaved: fmt.isInterleaved)
        filePath = file == nil ? nil : path
        if file != nil { js("recfile", path) }
        input.installTap(onBus: 0, bufferSize: 1024, format: fmt) { [weak self] buf, _ in
            guard let self else { return }
            self.request?.append(buf)
            try? self.file?.write(from: buf)
            if Date().timeIntervalSince(self.lastLevel) > 0.05, let ch = buf.floatChannelData?[0] {
                self.lastLevel = Date()
                var peak: Float = 0
                for i in 0..<Int(buf.frameLength) { peak = max(peak, abs(ch[i])) }
                self.js("level", Double(peak))
            }
        }
        engine.prepare()
        do { try engine.start() } catch { js("error", "The microphone did not start: \(error.localizedDescription)"); return }
        task = rec.recognitionTask(with: req) { [weak self] result, error in
            guard let self else { return }
            if let r = result {
                let text = r.bestTranscription.formattedString
                if r.isFinal { self.js("final", text); self.cleanupTask() } else { self.js("partial", text) }
            } else if let e = error as NSError? {
                // 1110 = no speech heard; anything else is a real error
                self.js(e.code == 1110 ? "final" : "error", e.code == 1110 ? "" : e.localizedDescription)
                self.cleanupTask()
            }
        }
        js("started", true)
    }

    func stop() {
        guard request != nil else { js("final", ""); return }
        stopEngine()
        file = nil   // closes the file
        if let p = filePath { js("recorded", p); filePath = nil }
        request?.endAudio()
    }

    private func stopEngine() {
        if engine.isRunning { engine.stop() }
        engine.inputNode.removeTap(onBus: 0)
    }

    private func cleanupTask() { stopEngine(); task = nil; request = nil }
}

// The mic button: the app records with the Mac's own mic and hands the page 16 kHz sound every 100 ms.
// (The web view's own mic sent only silence.) The page sends it to HQ, which writes the words while you talk.
final class MacMic {
    weak var web: WKWebView?
    private var engine = AVAudioEngine()
    private(set) var on = false
    func call(_ c: String) { DispatchQueue.main.async { self.web?.evaluateJavaScript("window.hqMic && window.hqMic.\(c)") } }
    func start() {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: begin()
        case .notDetermined: AVCaptureDevice.requestAccess(for: .audio) { ok in DispatchQueue.main.async { ok ? self.begin() : self.off() } }
        default: off()
        }
    }
    private func off() { call("failed('HQ needs the microphone. Turn on HQ in System Settings > Privacy & Security > Microphone, then click the mic again.')") }
    private func begin() {
        if on { return }
        engine = AVAudioEngine()
        let input = engine.inputNode, from = input.outputFormat(forBus: 0)
        guard from.sampleRate > 0, from.channelCount > 0,
              let to = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true),
              let conv = AVAudioConverter(from: from, to: to) else { return call("failed('No microphone found. Plug one in and click the mic again.')") }
        input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(from.sampleRate / 10), format: from) { [weak self] buf, _ in
            guard let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(buf.frameLength) * 16000 / from.sampleRate) + 32) else { return }
            var fed = false
            conv.convert(to: out, error: nil) { _, st in if fed { st.pointee = .noDataNow; return nil }; fed = true; st.pointee = .haveData; return buf }
            guard out.frameLength > 0, let p = out.int16ChannelData?[0] else { return }
            let b64 = Data(bytes: p, count: Int(out.frameLength) * 2).base64EncodedString()
            self?.call("chunk('\(b64)')")
        }
        engine.prepare()
        do { try engine.start() } catch { input.removeTap(onBus: 0); return call("failed('The mic did not start. Close any other app using it, then click the mic again.')") }
        on = true; call("started()")
    }
    func stop() {
        guard on else { call("ended()"); return }
        on = false
        engine.inputNode.removeTap(onBus: 0); engine.stop()
        call("ended()")   // queued after the last sound, so nothing is cut off
    }
}

// A clear strip along the top of the window: grab it to move the window, double-click to zoom.
final class DragBar: NSView {
    override func mouseDown(with e: NSEvent) {
        if e.clickCount == 2 { window?.zoom(nil) } else { window?.performDrag(with: e) }
    }
    override var mouseDownCanMoveWindow: Bool { true }
}

// web links leave HQ in Chrome (the owner works in Chrome); mail, Outlook and other links use their own app
func browse(_ u: URL) {
    let chrome = URL(fileURLWithPath: "/Applications/Google Chrome.app")
    if ["http", "https"].contains(u.scheme?.lowercased() ?? ""), FileManager.default.fileExists(atPath: chrome.path) {
        NSWorkspace.shared.open([u], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration())
    } else { NSWorkspace.shared.open(u) }
}
let safariUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"

// Pages inside HQ: a native web view laid over the page area (claude.ai pages can't load in a plain iframe),
// plus a hidden one that takes preview pictures of pages for the Pages grid.
final class PagePanel: NSObject, WKNavigationDelegate, WKUIDelegate {
    weak var root: NSView?
    weak var above: NSView?
    var view: WKWebView?
    var shown: URL?
    var thumbView: WKWebView?
    var queue: [(String, URL)] = []
    var busy = false
    var current: String?
    var timer: Timer?

    func make(_ w: CGFloat, _ h: CGFloat) -> WKWebView {
        let cfg = WKWebViewConfiguration(); cfg.websiteDataStore = .default()
        cfg.preferences.inactiveSchedulingPolicy = .none  // covers are drawn outside the window: keep them running
        let v = WKWebView(frame: NSRect(x: 0, y: 0, width: w, height: h), configuration: cfg)
        v.customUserAgent = safariUA; v.navigationDelegate = self; v.uiDelegate = self
        return v
    }
    func show(_ u: URL, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat) {
        guard let root else { return }
        if view == nil { let v = make(w, h); view = v; root.addSubview(v, positioned: .above, relativeTo: above) }
        guard let v = view else { return }
        v.frame = NSRect(x: x, y: root.bounds.height - y - h, width: w, height: h)
        v.isHidden = false
        if shown != u { shown = u; v.load(URLRequest(url: u)) }
    }
    func hide() { view?.isHidden = true }
    func open(_ u: URL) { browse(u) }
    // a link inside a page that opens a new tab goes to the real browser
    func webView(_ webView: WKWebView, createWebViewWith c: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = action.request.url { browse(u) }
        return nil
    }

    // covers: one page at a time. Looks every 2.5 seconds and keeps the first picture that has something on it and has
    // stopped changing; a page that never draws sends nothing, so a blank never becomes a cover.
    var started = Date()
    var lastInk = -1.0
    func thumb(_ id: String, _ u: URL) { if !queue.contains(where: { $0.0 == id }) && current != id { queue.append((id, u)) }; next() }
    func next() {
        guard !busy, !queue.isEmpty, let root, let above else { return }
        busy = true
        let (id, u) = queue.removeFirst(); current = id; started = Date(); lastInk = -1
        if thumbView == nil { let v = make(1100, 800); thumbView = v; root.addSubview(v, positioned: .below, relativeTo: above) }
        thumbView?.frame = NSRect(x: root.bounds.width + 40, y: 0, width: 1100, height: 800)  // just outside the window: rendered, never seen
        thumbView?.load(URLRequest(url: u))
        look(5)
    }
    func look(_ wait: TimeInterval) {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: wait, repeats: false) { [weak self] _ in self?.snap() }
    }
    // how much of the picture is something other than its background, 0 to 1
    func ink(_ rep: NSBitmapImageRep) -> Double {
        guard let cg = rep.cgImage else { return 0 }
        let w = 220, h = 150; var px = [UInt8](repeating: 0, count: w * h)
        guard let c = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return 0 }
        c.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        var hist = [Int](repeating: 0, count: 256); for p in px { hist[Int(p)] += 1 }
        let mode = hist.indices.max { hist[$0] < hist[$1] } ?? 0
        return Double(px.filter { abs(Int($0) - mode) > 5 }.count) / Double(px.count)
    }
    func snap() {
        guard let v = thumbView, let id = current else { busy = false; return }
        // claude.ai turns away older versions of the Mac's web engine with a message: never keep that as a cover
        v.evaluateJavaScript("/browser isn.t supported/i.test(document.body ? document.body.innerText : '')") { [weak self] r, _ in self?.shoot(v, id, refused: (r as? Bool) == true) }
    }
    func shoot(_ v: WKWebView, _ id: String, refused: Bool) {
        let c = WKSnapshotConfiguration(); c.snapshotWidth = 900
        if v.url?.host == "claude.ai" { c.rect = CGRect(x: 0, y: 50, width: 1100, height: 750) }  // without claude.ai's own top bar
        v.takeSnapshot(with: c) { [weak self] img, _ in
            guard let self, self.current == id else { return }
            let late = Date().timeIntervalSince(self.started)
            var good = false
            if let img, let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
                let i = self.ink(rep), signIn = v.url?.path.contains("login") == true
                good = i > 0.02 && !signIn && !refused && (abs(i - self.lastInk) < 0.01 || late > 30)
                self.lastInk = i
                if good, let jpg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.75]) {
                    var q = URLComponents(string: "http://127.0.0.1:4800/api/thumb")!; q.queryItems = [URLQueryItem(name: "id", value: id)]
                    var req = URLRequest(url: q.url!); req.httpMethod = "POST"; req.setValue("1", forHTTPHeaderField: "x-hq"); req.httpBody = jpg
                    URLSession.shared.dataTask(with: req).resume()
                }
            }
            if !good && !refused && late < 40 { return self.look(2.5) }
            if !good { NSLog("HQ cover: nothing to show for %@ (%.3f) %@", id, self.lastInk, v.url?.path ?? "") }
            self.current = nil; self.busy = false
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.next() }
        }
    }
}

let home = FileManager.default.homeDirectoryForCurrentUser.path
let appRoot = ProcessInfo.processInfo.environment["HQ_ROOT"] ?? "\(home)/HQ-App"
let port = 4800
let url = URL(string: "http://127.0.0.1:\(port)/")!

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, NSMenuItemValidation, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var lastDown: NSEvent?
    var lastDownAt = Date.distantPast
    var web: WKWebView!
    var server: Process?
    let panel = PagePanel()
    let dictation = Dictation()
    let mic = MacMic()
    var statusItem: NSStatusItem?
    var waiting: [(id: String, name: String)] = []
    var badge = 0

    // messages from the page: {cmd: "dictStart", words: [...]} or {cmd: "dictStop"}
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        if cmd == "dictStart" { dictation.start(words: body["words"] as? [String] ?? []) }
        if cmd == "dictStop" { dictation.stop() }
        if cmd == "micStart" { mic.start() }
        if cmd == "micStop" { mic.stop() }
        if cmd == "pageShow", let s = body["url"] as? String, let u = URL(string: s), ["https", "http"].contains(u.scheme ?? ""),
           let x = body["x"] as? Double, let y = body["y"] as? Double, let w = body["w"] as? Double, let h = body["h"] as? Double { panel.show(u, x: x, y: y, w: w, h: h) }
        if cmd == "pageHide" { panel.hide() }
        // the page asks to drag the window from an empty part of a top bar, while the button is still down
        if cmd == "drag", let e = lastDown, Date().timeIntervalSince(lastDownAt) < 0.6, NSEvent.pressedMouseButtons & 1 == 1 { window.performDrag(with: e) }
        if cmd == "thumb", let id = body["id"] as? String, let s = body["url"] as? String, let u = URL(string: s), ["https", "http"].contains(u.scheme ?? "") { panel.thumb(id, u) }
        if cmd == "title", let t = body["text"] as? String, !t.isEmpty { window.title = String(t.prefix(40)) }
        if cmd == "openPage", let s = body["url"] as? String, let u = URL(string: s), u.scheme == "https" { openPage(u, title: body["title"] as? String ?? "Page") }
    }

    // the red number on the Dock icon, like the iPhone's: chats asking you plus open Decide cards. No banners, no sounds.
    func badgeTick() {
        URLSession.shared.dataTask(with: url.appendingPathComponent("api/island")) { data, _, _ in
            guard let data = data, let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let n = j["badge"] as? Int else { return }
            let rows = (j["rows"] as? [[String: Any]] ?? []).compactMap { r -> (id: String, name: String)? in
                guard r["need"] as? Bool == true, let id = r["id"] as? String, let name = r["name"] as? String,
                      id.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil else { return nil }
                return (id, name)
            }
            DispatchQueue.main.async {
                NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil
                self.badge = n; self.waiting = rows; self.statusTick()
            }
        }.resume()
    }

    // the icon at the top of the screen: the same number as the Dock, and one click to whatever is waiting
    var menuBarOff: Bool { UserDefaults.standard.bool(forKey: "menuBarOff") }
    func statusTick() {
        if menuBarOff {
            if let s = statusItem { NSStatusBar.system.removeStatusItem(s); statusItem = nil }
            return
        }
        if statusItem == nil {
            // a full menu bar drops the newest icon behind the camera notch, so the first time it starts near the
            // system icons; after that macOS keeps wherever it was dragged to
            let spot = "NSStatusItem Preferred Position HQMenu"
            if UserDefaults.standard.object(forKey: spot) == nil { UserDefaults.standard.set(520.0, forKey: spot) }
            let s = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
            s.autosaveName = "HQMenu"
            let img = NSImage(systemSymbolName: "square.grid.2x2.fill", accessibilityDescription: "HQ")
            img?.isTemplate = true
            s.button?.image = img
            if img == nil { s.button?.title = "HQ" }
            s.button?.imagePosition = .imageLeft
            let m = NSMenu(); m.delegate = self; s.menu = m
            statusItem = s
        }
        if statusItem?.button?.image != nil { statusItem?.button?.title = badge > 0 ? " \(badge)" : "" }
    }
    func menuNeedsUpdate(_ m: NSMenu) {
        guard m === statusItem?.menu else { return }
        m.removeAllItems()
        func add(_ title: String, _ action: Selector, _ arg: String? = nil) {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: ""); i.target = self; i.representedObject = arg; m.addItem(i)
        }
        add("Open HQ", #selector(openHQ(_:)))
        add("Decisions", #selector(openHQ(_:)), "#/decisions")
        if !waiting.isEmpty {
            m.addItem(.separator())
            let head = NSMenuItem(title: "Waiting on you", action: nil, keyEquivalent: ""); head.isEnabled = false; m.addItem(head)
            for w in waiting { add(w.name, #selector(openHQ(_:)), "#/c/\(w.id)") }
        }
        m.addItem(.separator())
        add("Hide this icon", #selector(toggleMenuBar))
    }
    @objc func openHQ(_ item: NSMenuItem) {
        NSApp.activate(ignoringOtherApps: true)
        window.deminiaturize(nil); window.makeKeyAndOrderFront(nil)
        if let h = item.representedObject as? String { web.evaluateJavaScript("location.hash = '\(h)'") }
    }
    @objc func toggleMenuBar() { UserDefaults.standard.set(!menuBarOff, forKey: "menuBarOff"); statusTick() }

    // Pages open in their own HQ window (signed in to claude.ai once, then it remembers).
    var pageWindows: [NSWindow] = []
    func openPage(_ u: URL, title: String) {
        let cfg = WKWebViewConfiguration(); cfg.websiteDataStore = .default()
        let v = WKWebView(frame: .zero, configuration: cfg)
        v.customUserAgent = safariUA
        v.uiDelegate = self
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 820), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        w.title = title; w.appearance = NSAppearance(named: .darkAqua); w.backgroundColor = .black
        w.contentView = v; w.isReleasedWhenClosed = false
        w.setFrameAutosaveName("HQPage"); w.makeKeyAndOrderFront(nil)
        v.load(URLRequest(url: u))
        pageWindows.append(w)
        pageWindows.removeAll { !$0.isVisible && $0 !== w }
    }

    func applicationDidFinishLaunching(_ note: Notification) {
        startServer()
        buildMenu()
        statusTick()
        badgeTick()
        Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in self?.badgeTick() }
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        cfg.userContentController.add(self, name: "hq")
        cfg.userContentController.addUserScript(WKUserScript(source: "window.hqMacMic = true", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: cfg)
        dictation.web = web
        mic.web = web
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 800),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "HQ"
        // Solid window: nothing behind HQ shows through (v0.4).
        window.backgroundColor = NSColor(red: 0.027, green: 0.035, blue: 0.05, alpha: 1)
        window.isOpaque = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden   // no "HQ" strip across the top (v0.6)
        let root = NSView()
        root.wantsLayer = true
        root.layer?.backgroundColor = window.backgroundColor.cgColor
        web.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(web)
        let bar = DragBar(); bar.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(bar)
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: root.leadingAnchor), web.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            web.topAnchor.constraint(equalTo: root.topAnchor), web.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            bar.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 78), bar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            bar.topAnchor.constraint(equalTo: root.topAnchor), bar.heightAnchor.constraint(equalToConstant: 9),
        ])
        window.contentView = root
        NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] e in self?.lastDown = e; self?.lastDownAt = Date(); return e }
        panel.root = root; panel.above = web
        window.setFrameAutosaveName("HQMain")
        window.center()
        window.makeKeyAndOrderFront(nil)
        loadWhenReady(tries: 0)
    }

    func startServer() {
        if serverUp() { return }
        // Prefer the always-on background service (com.hq.server, or com.brady.hq.server on the first Mac); it keeps running when HQ quits.
        if let label = ["com.hq.server", "com.brady.hq.server"].first(where: { FileManager.default.fileExists(atPath: "\(home)/Library/LaunchAgents/\($0).plist") }) {
            let k = Process()
            k.executableURL = URL(fileURLWithPath: "/bin/launchctl")
            k.arguments = ["kickstart", "gui/\(getuid())/\(label)"]
            try? k.run(); k.waitUntilExit()
            for _ in 0..<20 { if serverUp() { return }; Thread.sleep(forTimeInterval: 0.25) }
            // The service is set up and kept alive by the Mac; it is only slow (just after a restart). Starting a second copy here lost the race for the port and wiped the service's log (12-22 8:18).
            return
        }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: nodePath())
        p.arguments = ["\(appRoot)/server/server.mjs"]
        p.currentDirectoryURL = URL(fileURLWithPath: appRoot)
        let logPath = "\(appRoot)/data/server.log"
        if !FileManager.default.fileExists(atPath: logPath) { FileManager.default.createFile(atPath: logPath, contents: nil) }
        if let h = FileHandle(forWritingAtPath: logPath) { h.seekToEndOfFile(); p.standardOutput = h; p.standardError = h }
        try? p.run()
        server = p
    }

    func nodePath() -> String {
        for c in ["\(appRoot)/runtime/node", "/usr/local/bin/node", "/opt/homebrew/bin/node"] where FileManager.default.isExecutableFile(atPath: c) { return c }
        return "/usr/bin/env"
    }

    func serverUp() -> Bool {
        var ok = false
        let sem = DispatchSemaphore(value: 0)
        var req = URLRequest(url: url); req.timeoutInterval = 0.5
        URLSession.shared.dataTask(with: req) { _, resp, _ in ok = (resp as? HTTPURLResponse)?.statusCode == 200; sem.signal() }.resume()
        _ = sem.wait(timeout: .now() + 1)
        return ok
    }

    func loadWhenReady(tries: Int) {
        if serverUp() || tries > 240 { web.load(URLRequest(url: url)); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.loadWhenReady(tries: tries + 1) }
    }

    // links that leave HQ open in the real browser
    // the page is reloading or crashed: never leave the mic on
    func webView(_ webView: WKWebView, didCommit nav: WKNavigation!) { if webView === web { mic.stop() } }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if webView === web { mic.stop(); webView.reload() } }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let u = action.request.url, u.host != "127.0.0.1", u.host != "localhost", action.navigationType == .linkActivated || action.targetFrame == nil {
            browse(u); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, createWebViewWith c: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // links that open a new tab: claude.ai pages stay in HQ, everything else goes to the browser
        if let u = action.request.url {
            if u.host == "claude.ai", u.path.hasPrefix("/artifact/") { openPage(u, title: "Page") } else { browse(u) }
        }
        return nil
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = NSAlert(); a.messageText = prompt
        let f = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24)); f.stringValue = defaultText ?? ""
        a.accessoryView = f; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        completionHandler(a.runModal() == .alertFirstButtonReturn ? f.stringValue : nil)
    }

    // mic for voice: only HQ's own page may use it
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == "127.0.0.1" || origin.host == "localhost" ? .grant : .deny)
    }

    // <input type=file> in the page: the normal Mac file window
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let p = NSOpenPanel()
        p.allowsMultipleSelection = parameters.allowsMultipleSelection
        p.canChooseDirectories = false; p.canChooseFiles = true
        p.beginSheetModal(for: window) { r in completionHandler(r == .OK ? p.urls : nil) }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ n: Notification) { server?.terminate() }

    func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem(); main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "r")
        appMenu.addItem(withTitle: "Menu Bar Icon", action: #selector(toggleMenuBar), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit HQ", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        let editItem = NSMenuItem(); main.addItem(editItem)
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        NSApp.mainMenu = main
    }
    @objc func reload() { web.reload() }
    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(toggleMenuBar), item.title == "Menu Bar Icon" { item.state = menuBarOff ? .off : .on }
        return true
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
