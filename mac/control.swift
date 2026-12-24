// HQ Mac Control: shows this Mac's screen to the paired phone and passes its taps and typing back.
// It opens no port. It only connects out to HQ's own server over a private socket file, and only runs when
// Mac Control is on. A menu bar icon shows whenever the phone is looking, with Stop.
import Cocoa
import ScreenCaptureKit
import CoreImage
import IOKit.pwr_mgt

func arg(_ k: String) -> String? { let a = CommandLine.arguments; guard let i = a.firstIndex(of: k), i + 1 < a.count else { return nil }; return a[i + 1] }
let sockPath = arg("--sock") ?? ""
let dry = CommandLine.arguments.contains("--dry")   // tests: report input instead of doing it
// --icon <app> <png>: save an app's icon for the phone's app list, then leave
if let i = CommandLine.arguments.firstIndex(of: "--icon"), CommandLine.arguments.count > i + 2 {
    let img = NSWorkspace.shared.icon(forFile: CommandLine.arguments[i + 1])
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 120, pixelsHigh: 120, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep); NSGraphicsContext.current?.imageInterpolation = .high
    img.draw(in: NSRect(x: 0, y: 0, width: 120, height: 120)); NSGraphicsContext.current?.flushGraphics()
    try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: CommandLine.arguments[i + 2])); exit(0)
}
guard !sockPath.isEmpty else { print("HQ starts this by itself."); exit(0) }

// ---------- the line to HQ's server ----------
final class Link {
    var fd: Int32 = -1
    let out = DispatchQueue(label: "hq.out")
    var onLine: (([String: Any]) -> Void)?
    func connect() -> Bool {
        let s = socket(AF_UNIX, SOCK_STREAM, 0); if s < 0 { return false }
        var one: Int32 = 1; setsockopt(s, SOL_SOCKET, SO_NOSIGPIPE, &one, 4)
        var a = sockaddr_un(); a.sun_family = sa_family_t(AF_UNIX)
        let b = Array(sockPath.utf8); guard b.count < 104 else { close(s); return false }
        withUnsafeMutableBytes(of: &a.sun_path) { p in for (i, c) in b.enumerated() { p[i] = c } }
        let r = withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(s, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
        if r != 0 { close(s); return false }
        fd = s; return true
    }
    func send(_ type: UInt8, _ d: Data) {
        out.async { [self] in
            guard fd >= 0 else { return }
            var n = UInt32(d.count + 1).bigEndian
            var m = Data(bytes: &n, count: 4); m.append(type); m.append(d)
            m.withUnsafeBytes { p in var off = 0; while off < m.count { let w = write(fd, p.baseAddress! + off, m.count - off); if w <= 0 { return }; off += w } }
        }
    }
    func json(_ o: [String: Any]) { if let d = try? JSONSerialization.data(withJSONObject: o) { send(74, d) } }
    func run() { // blocks; reads one JSON object per line
        var buf = Data(), tmp = [UInt8](repeating: 0, count: 65536)
        while true {
            let n = read(fd, &tmp, tmp.count); if n <= 0 { break }
            buf.append(contentsOf: tmp[0..<n])
            while let i = buf.firstIndex(of: 10) {
                let line = buf.subdata(in: buf.startIndex..<i); buf.removeSubrange(buf.startIndex...i)
                if let o = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] { if o["t"] as? String == "ack" { screen.q.async { screen.ack(o) }; continue }; DispatchQueue.main.async { self.onLine?(o) } }
            }
        }
        close(fd); fd = -1
    }
}

extension Data {
    mutating func u32(_ v: UInt32) { var x = v.bigEndian; Swift.withUnsafeBytes(of: &x) { append(contentsOf: $0) } }
    mutating func f32(_ v: CGFloat) { u32(Float32(v).bitPattern) }
}

// ---------- the screen ----------
final class Screen: NSObject, SCStreamOutput, SCStreamDelegate {
    struct Want { let id: UInt32, after: UInt32, rect: CGRect, px: CGFloat, q: CGFloat, till: Date }
    let q = DispatchQueue(label: "hq.screen"), ctx = CIContext(options: [.cacheIntermediates: false])
    var stream: SCStream?, starting = false, display = 0, last: CVPixelBuffer?, seq: UInt32 = 0, waits: [Want] = [], size = CGSize.zero, lastAsk = Date.distantPast
    var assertion: NSObjectProtocol?
    unowned let link: Link
    init(_ l: Link) { link = l }
    var on: Bool { stream != nil || starting }

    static func displays() -> [[String: Any]] {
        var ids = [CGDirectDisplayID](repeating: 0, count: 8), n: UInt32 = 0; CGGetActiveDisplayList(8, &ids, &n)
        return ids.prefix(Int(n)).sorted { a, _ in CGDisplayIsMain(a) != 0 }.map { let b = CGDisplayBounds($0); return ["id": Int($0), "w": b.width, "h": b.height] }
    }
    static func id(_ i: Int) -> CGDirectDisplayID { let d = displays(); return CGDirectDisplayID((d.indices.contains(i) ? d[i] : d.first)?["id"] as? Int ?? Int(CGMainDisplayID())) }

    func ask(_ o: [String: Any]) {
        let d = o["d"] as? Int ?? 0, r = (o["r"] as? [Double]) ?? [0, 0, 1, 1]
        lastAsk = Date()
        if d != display { display = d; stop() }
        q.async { [self] in
            let w = Want(id: UInt32(o["id"] as? Int ?? 0), after: UInt32(max(0, o["after"] as? Int ?? 0)), rect: CGRect(x: r[0], y: r[1], width: r[2], height: r[3]), px: CGFloat(o["px"] as? Double ?? 1200), q: CGFloat(o["q"] as? Double ?? 0.5), till: Date().addingTimeInterval(8))
            waits.append(w); drain()
        }
        if stream == nil && !starting { start() }
    }
    // ---------- the live link: only the parts that changed, as good as the phone's connection can carry ----------
    final class Viewer {
        var id: UInt32 = 0, ep: UInt32 = 0, rect = CGRect(x: 0, y: 0, width: 1, height: 1), px: CGFloat = 1200
        var fresh = true, dirty = Set<Int>(), rough = Set<Int>(), n: UInt32 = 0, flying: [(n: UInt32, bytes: Int, at: Double)] = []
        var bw = 1.5e6, rtt = 0.25, moved = 0.0, timer = false
        var cost: [Double] = [0.16, 0.11, 0.11, 0.10, 0.10] // bytes per picture point at each level, learned as it goes
    }
    static let LEVELS: [(k: CGFloat, q: CGFloat)] = [(1, 0.6), (1, 0.4), (0.75, 0.4), (0.6, 0.36), (0.45, 0.32)], TILE = 64
    var viewer: Viewer?, speed = 1.5e6 // bytes a second, remembered across reconnects
    func live(_ o: [String: Any]) {
        let d = o["d"] as? Int ?? 0, r = (o["r"] as? [Double]) ?? [0, 0, 1, 1], id = UInt32(o["id"] as? Int ?? 0)
        lastAsk = Date(); if d != display { display = d; stop() }
        q.async { [self] in
            let v = viewer?.id == id ? viewer! : Viewer(); if v !== viewer { v.bw = speed }; v.id = id; viewer = v
            v.ep = UInt32(o["ep"] as? Int ?? 0); v.rect = CGRect(x: r[0], y: r[1], width: r[2], height: r[3]); v.px = CGFloat(o["px"] as? Double ?? 1200)
            v.fresh = true; v.rough = []; v.dirty = []; push()
        }
        if stream == nil && !starting { start() }
    }
    func ack(_ o: [String: Any]) { // straight on q, never behind taps and typing
        guard let v = viewer, v.id == UInt32(o["id"] as? Int ?? 0), let i = v.flying.firstIndex(where: { $0.n == UInt32(o["n"] as? Int ?? 0) }) else { return }
        let f = v.flying[i], dt = CACurrentMediaTime() - f.at; v.flying.removeFirst(i + 1)
        v.rtt = min(v.rtt * 1.01, max(0.002, dt))
        if f.bytes > 12000 { let s = Double(f.bytes) / max(0.004, dt - v.rtt * 0.9); v.bw += (min(2e7, max(5e4, s)) - v.bw) * 0.3; speed = v.bw }
        push()
    }
    func leave(_ id: UInt32) { q.async { if self.viewer?.id == id { self.viewer = nil } } }
    // which 64-point squares differ from the last picture
    func changes(_ a: CVPixelBuffer, _ b: CVPixelBuffer) -> Set<Int>? {
        let W = CVPixelBufferGetWidth(a), H = CVPixelBufferGetHeight(a), T = Screen.TILE, cols = (W + T - 1) / T, rows = (H + T - 1) / T
        guard W == CVPixelBufferGetWidth(b), H == CVPixelBufferGetHeight(b) else { return nil }
        CVPixelBufferLockBaseAddress(a, .readOnly); CVPixelBufferLockBaseAddress(b, .readOnly); defer { CVPixelBufferUnlockBaseAddress(a, .readOnly); CVPixelBufferUnlockBaseAddress(b, .readOnly) }
        guard let pa = CVPixelBufferGetBaseAddress(a), let pb = CVPixelBufferGetBaseAddress(b) else { return nil }
        let sa = CVPixelBufferGetBytesPerRow(a), sb = CVPixelBufferGetBytesPerRow(b)
        var hit = [UInt8](repeating: 0, count: cols * rows)
        hit.withUnsafeMutableBufferPointer { h in let h = h.baseAddress!
            DispatchQueue.concurrentPerform(iterations: rows) { r in
                for y in (r * T)..<min(H, (r + 1) * T) { let la = pa + y * sa, lb = pb + y * sb
                    if memcmp(la, lb, W * 4) == 0 { continue }
                    for c in 0..<cols where h[r * cols + c] == 0 { let x = c * T * 4; if memcmp(la + x, lb + x, min(T * 4, W * 4 - x)) != 0 { h[r * cols + c] = 1 } } }
            }
        }
        return Set(hit.indices.filter { hit[$0] != 0 })
    }
    // squares that touch, as a few boxes (in squares); far apart changes go as separate small pictures
    func boxes(_ t: Set<Int>, _ cols: Int) -> [CGRect] {
        var left = t, out: [CGRect] = []
        while let s = left.popFirst() { var todo = [s], x0 = s % cols, x1 = x0, y0 = s / cols, y1 = y0
            while let a = todo.popLast() { let x = a % cols, y = a / cols; x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
                for dy in -1...1 { for dx in -1...1 where x + dx >= 0 && x + dx < cols { if let f = left.remove((y + dy) * cols + x + dx) { todo.append(f) } } } }
            out.append(CGRect(x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1)) }
        let area = { (r: CGRect) in r.width * r.height }
        while out.count > 1 { // join the pair that wastes least, until there are at most 3 and none overlap
            var best = (CGFloat.infinity, 0, 0); for i in out.indices { for j in out.indices where j > i { let w = area(out[i].union(out[j])) - area(out[i]) - area(out[j]); if w < best.0 { best = (w, i, j) } } }
            if out.count <= 3 && best.0 > 6 { break }
            let u = out[best.1].union(out[best.2]); out.remove(at: best.2); out[best.1] = u }
        return out
    }
    func push() { // on q: send what changed if the line has room
        guard let v = viewer, let p = last else { return }
        let now = CACurrentMediaTime(), W = CGFloat(CVPixelBufferGetWidth(p)), H = CGFloat(CVPixelBufferGetHeight(p)), T = CGFloat(Screen.TILE), cols = (Int(W) + Screen.TILE - 1) / Screen.TILE
        let sent = v.flying.reduce(0) { $0 + $1.bytes }
        guard v.flying.isEmpty || (v.flying.count < 5 && Double(sent) < v.bw * (v.rtt * 0.6 + 0.04)) else { return }
        // the phone's picture: the part it looks at, on one fixed grid of points, so every later piece lands exactly
        let box = CGRect(x: v.rect.minX * W, y: v.rect.minY * H, width: v.rect.width * W, height: v.rect.height * H).integral.intersection(CGRect(x: 0, y: 0, width: W, height: H))
        guard box.width > 8, box.height > 8 else { return }
        let k = min(1, v.px / box.width), full = CGRect(x: 0, y: 0, width: (box.width * k).rounded(.down), height: (box.height * k).rounded(.down))
        let spot = { (b: CGRect) -> CGRect in CGRect(x: (b.minX * T - box.minX) * k, y: (b.minY * T - box.minY) * k, width: b.width * T * k, height: b.height * T * k).insetBy(dx: -3, dy: -3).integral.intersection(full) }
        var parts: [CGRect] = [], level = 0, tiles = Set<Int>()
        let seen = { (t: Int) in !spot(CGRect(x: t % cols, y: t / cols, width: 1, height: 1)).isEmpty }
        if v.fresh { parts = [full] } else if !v.dirty.isEmpty { tiles = v.dirty.filter(seen); parts = boxes(tiles, cols).map(spot).filter { !$0.isEmpty } }
        let area = { (l: [CGRect]) in Double(l.reduce(0) { $0 + $1.width * $1.height }) }
        if parts.isEmpty { // nothing new: make the rough parts sharp, a slice at a time so a tap never waits behind it
            v.dirty = []; guard !v.rough.isEmpty, v.flying.isEmpty else { return }
            if now - v.moved < 0.18 { later(v, 0.19 - (now - v.moved)); return }
            let room = max(25000, v.bw * 0.15); var rows: [Int: Set<Int>] = [:]; for t in v.rough { rows[t / cols, default: []].insert(t) }
            for r in rows.keys.sorted() { let next = tiles.union(rows[r]!), b = boxes(next, cols).map(spot).filter { !$0.isEmpty }; if !tiles.isEmpty && area(b) * v.cost[0] > room { break }; tiles = next; parts = b }
            v.rough.subtract(tiles); if parts.isEmpty { return }
        } else {
            let a = area(parts); level = Screen.LEVELS.indices.first { a * Double(Screen.LEVELS[$0].k * Screen.LEVELS[$0].k) * v.cost[$0] / v.bw < 0.045 } ?? Screen.LEVELS.count - 1
            if v.fresh { tiles = Set(0..<(cols * ((Int(H) + Screen.TILE - 1) / Screen.TILE))).filter(seen) }
            if level > 0 { v.rough.formUnion(tiles) } else { v.rough.subtract(tiles) }
            v.dirty = []; v.moved = now
        }
        let L = Screen.LEVELS[level]; var d = Data(), pics = Data(), count: UInt8 = 0, points = 0.0
        let src = CIImage(cvPixelBuffer: p).transformed(by: CGAffineTransform(translationX: -box.minX, y: box.minY - H)) // the top edge sits on 0, so pieces land on whole points
        for r in parts {
            let s = k * L.k, o = CGRect(x: r.minX * L.k, y: r.minY * L.k, width: r.width * L.k, height: r.height * L.k).integral // this level's own grid
            let big = src.clampedToExtent().applyingFilter("CILanczosScaleTransform", parameters: [kCIInputScaleKey: s, kCIInputAspectRatioKey: 1])
            let cut = CGRect(x: o.minX, y: -o.maxY, width: o.width, height: o.height)
            let img = big.transformed(by: CGAffineTransform(translationX: -cut.minX, y: -cut.minY)).cropped(to: CGRect(x: 0, y: 0, width: o.width, height: o.height))
            guard let jpg = ctx.jpegRepresentation(of: img, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: L.q]) else { continue }
            for x in [o.minX / L.k, o.minY / L.k, o.width / L.k, o.height / L.k] { pics.f32(x) }; pics.u32(UInt32(jpg.count)); pics.append(jpg); count += 1; points += Double(o.width * o.height)
        }
        guard count > 0 else { return }
        v.n &+= 1; d.u32(v.id); d.u32(v.ep); d.u32(v.n); d.append(v.fresh ? 1 : 0); d.append(count); d.u32(UInt32(full.width)); d.u32(UInt32(full.height))
        for x in [box.minX / W, box.minY / H, box.width / W, box.height / H] { d.f32(x) }; d.append(pics)
        v.fresh = false; if points > 4000 { v.cost[level] += (Double(pics.count) / points - v.cost[level]) * 0.3 }
        v.flying.append((v.n, d.count, now)); link.send(71, d)
        #if FAKE
        FileHandle.standardError.write("enc \((CACurrentMediaTime() - now) * 1000)\n".data(using: .utf8)!)
        #endif
        if !v.rough.isEmpty { later(v, 0.2) }
    }
    func later(_ v: Viewer, _ s: Double) { if v.timer { return }; v.timer = true; q.asyncAfter(deadline: .now() + s) { [self] in v.timer = false; if viewer === v { push() } } }
    func fed(_ p: CVPixelBuffer) { // on q: a new picture of the screen
        if let v = viewer { if let o = last, let c = changes(p, o) { v.dirty.formUnion(c) } else { v.fresh = true } }
        last = p; seq &+= 1; drain(); push()
    }
    func cancel(_ id: UInt32) { q.async { self.waits.removeAll { $0.id == id } } }
    func start() {
        starting = true
        #if FAKE
        if fake.W > 0 { fake.begin { p in self.q.async { self.fed(p) } }; return }
        #endif
        if assertion == nil { assertion = ProcessInfo.processInfo.beginActivity(options: [.idleDisplaySleepDisabled, .userInitiated], reason: "Phone is viewing this Mac") }
        var aid: IOPMAssertionID = 0; IOPMAssertionDeclareUserActivity("HQ Mac Control" as CFString, kIOPMUserActiveLocal, &aid) // wakes a sleeping display
        let want = Screen.id(display)
        Task {
            do {
                let c = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                guard let d = c.displays.first(where: { $0.displayID == want }) ?? c.displays.first else { throw NSError(domain: "hq", code: 1) }
                let cfg = SCStreamConfiguration(), m = CGDisplayCopyDisplayMode(d.displayID)
                cfg.width = m?.pixelWidth ?? d.width; cfg.height = m?.pixelHeight ?? d.height
                cfg.pixelFormat = kCVPixelFormatType_32BGRA; cfg.minimumFrameInterval = CMTime(value: 1, timescale: 60); cfg.showsCursor = true; cfg.queueDepth = 6
                let s = SCStream(filter: SCContentFilter(display: d, excludingWindows: []), configuration: cfg, delegate: self)
                try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: q)
                try await s.startCapture()
                await MainActor.run { self.stream = s; self.starting = false; self.size = CGDisplayBounds(d.displayID).size; menu.show(true) }
            } catch { await MainActor.run { self.starting = false; self.fail("\(error.localizedDescription)") } }
        }
    }
    func fail(_ why: String) { q.async { [self] in for w in waits { link.json(["none": Int(w.id), "error": why]) }; waits = []; if let v = viewer { link.json(["live": Int(v.id), "error": why]); viewer = nil } } }
    func stop() {
        let s = stream; stream = nil; q.async { self.last = nil }
        if let s { Task { try? await s.stopCapture() } }
        if let a = assertion { ProcessInfo.processInfo.endActivity(a); assertion = nil }
        menu.show(false)
    }
    func stream(_ s: SCStream, didStopWithError e: Error) { DispatchQueue.main.async { if self.stream === s { self.stop() } } }
    func stream(_ s: SCStream, didOutputSampleBuffer b: CMSampleBuffer, of t: SCStreamOutputType) {
        guard let a = (CMSampleBufferGetSampleAttachmentsArray(b, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first, let st = a[.status] as? Int, st == SCFrameStatus.complete.rawValue, let p = b.imageBuffer else { return }
        fed(p)
    }
    func drain() { // on q
        guard let p = last else { return }
        let now = Date()
        for w in waits where seq > w.after {
            var img = CIImage(cvPixelBuffer: p); let W = img.extent.width, H = img.extent.height
            let full = CGRect(x: 0, y: 0, width: W, height: H)
            let c = CGRect(x: w.rect.minX * W, y: (1 - w.rect.maxY) * H, width: w.rect.width * W, height: w.rect.height * H).integral.intersection(full)
            let box = c.isEmpty ? full : c
            img = img.cropped(to: box).transformed(by: CGAffineTransform(translationX: -box.minX, y: -box.minY))
            let k = min(1, w.px / box.width); if k < 0.999 { img = img.applyingFilter("CILanczosScaleTransform", parameters: [kCIInputScaleKey: k, kCIInputAspectRatioKey: 1]) }
            img = img.cropped(to: CGRect(x: 0, y: 0, width: (box.width * k).rounded(.down), height: (box.height * k).rounded(.down)))
            guard let jpg = ctx.jpegRepresentation(of: img, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: w.q]) else { continue }
            var d = Data(); var id = w.id.bigEndian, sq = seq.bigEndian
            d.append(Data(bytes: &id, count: 4)); d.append(Data(bytes: &sq, count: 4))
            for v in [box.minX / W, 1 - box.maxY / H, box.width / W, box.height / H] { var f = Float32(v).bitPattern.bigEndian; d.append(Data(bytes: &f, count: 4)) }
            d.append(jpg); link.send(70, d)
        }
        waits.removeAll { seq > $0.after || $0.till < now }
    }
    func tick() {
        q.async { [self] in let now = Date(); for w in waits where w.till < now { link.json(["none": Int(w.id)]) }; waits.removeAll { $0.till < now } }
        if stream != nil, size != CGDisplayBounds(Screen.id(display)).size { stop(); return } // the Mac's resolution changed: the next look starts over in the new shape
        q.async { [self] in let watching = viewer != nil; DispatchQueue.main.async { if watching { self.lastAsk = Date(); if self.stream == nil && !self.starting { self.start() } } else if self.stream != nil, Date().timeIntervalSince(self.lastAsk) > 12 { self.stop() } } }
    }
}

// ---------- taps and typing ----------
let KEYS: [String: CGKeyCode] = ["a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,"b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,"1":18,"2":19,"3":20,"4":21,"6":22,"5":23,"=":24,"9":25,"7":26,"-":27,"8":28,"0":29,"]":30,"o":31,"u":32,"[":33,"i":34,"p":35,"l":37,"j":38,"'":39,"k":40,";":41,"\\":42,",":43,"/":44,"n":45,"m":46,".":47,"`":50,
    "return":36,"tab":48,"space":49,"delete":51,"esc":53,"left":123,"right":124,"down":125,"up":126]
let src = CGEventSource(stateID: .hidSystemState)
var held: CGPoint?, rest = CGPoint.zero // the mouse button being down for a drag; scroll left over from rounding
func letGo() { guard let p = held else { return }; held = nil; if dry { link.json(["did": ["k": "up", "auto": true]]) } else { CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap) } }
func flags(_ m: [String]) -> CGEventFlags { var f: CGEventFlags = []; for x in m { switch x { case "cmd": f.insert(.maskCommand); case "shift": f.insert(.maskShift); case "ctrl": f.insert(.maskControl); case "alt": f.insert(.maskAlternate); default: break } }; return f }
func act(_ e: [String: Any], _ d: Int) {
    let k = e["k"] as? String ?? "", m = e["m"] as? [String] ?? []
    let b = CGDisplayBounds(Screen.id(d)), p = CGPoint(x: b.minX + b.width * min(0.9995, max(0, e["x"] as? Double ?? 0)), y: b.minY + b.height * min(0.9995, max(0, e["y"] as? Double ?? 0)))
    func mouse(_ t: CGEventType, _ btn: CGMouseButton = .left, _ n: Int64 = 1) { let ev = CGEvent(mouseEventSource: src, mouseType: t, mouseCursorPosition: p, mouseButton: btn); ev?.setIntegerValueField(.mouseEventClickState, value: n); ev?.flags = flags(m); ev?.post(tap: .cghidEventTap) }
    switch k {
    case "move": mouse(.mouseMoved)
    case "dock": // slide to the Dock's edge and lean on it, the way a hand would, so a hidden Dock comes out
        let side = UserDefaults(suiteName: "com.apple.dock")?.string(forKey: "orientation") ?? "bottom"
        let end = side == "left" ? CGPoint(x: b.minX + 1, y: b.midY) : side == "right" ? CGPoint(x: b.maxX - 1, y: b.midY) : CGPoint(x: b.midX, y: b.maxY - 1)
        let dx: CGFloat = side == "left" ? -1 : side == "right" ? 1 : 0, dy: CGFloat = dx == 0 ? 1 : 0
        for i in 0..<24 {
            let back = CGFloat(max(0, 12 - i)) * 9, ev = CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: end.x - dx * back, y: end.y - dy * back), mouseButton: .left)
            ev?.setIntegerValueField(.mouseEventDeltaX, value: Int64(dx * 9)); ev?.setIntegerValueField(.mouseEventDeltaY, value: Int64(dy * 9)); ev?.post(tap: .cghidEventTap); usleep(14000)
        }
    case "click": let n = Int64(min(3, max(1, e["n"] as? Int ?? 1))); if n == 1 { mouse(.mouseMoved) }
        if e["b"] as? String == "r" { mouse(.rightMouseDown, .right, n); mouse(.rightMouseUp, .right, n) } else { mouse(.leftMouseDown, .left, n); mouse(.leftMouseUp, .left, n) }
    case "down": held = p; mouse(.mouseMoved); mouse(.leftMouseDown)
    case "drag": held = p; mouse(.leftMouseDragged)
    case "up": held = nil; mouse(.leftMouseUp)
    case "scroll":
        if e["first"] as? Bool == true { mouse(.mouseMoved); rest = .zero }
        let wy = max(-2000, min(2000, e["dy"] as? Double ?? 0)) + rest.y, wx = max(-2000, min(2000, e["dx"] as? Double ?? 0)) + rest.x; rest = CGPoint(x: wx - wx.rounded(.towardZero), y: wy - wy.rounded(.towardZero))
        CGEvent(scrollWheelEvent2Source: src, units: .pixel, wheelCount: 2, wheel1: Int32(wy), wheel2: Int32(wx), wheel3: 0)?.post(tap: .cghidEventTap)
    case "key":
        guard let c = KEYS[(e["c"] as? String ?? "").lowercased()] else { return }
        var f = flags(m); if c >= 123 && c <= 126 { // arrows
            f.insert(.maskSecondaryFn); f.insert(.maskNumericPad) }
        for dn in [true, false] { let ev = CGEvent(keyboardEventSource: src, virtualKey: c, keyDown: dn); ev?.flags = f; ev?.post(tap: .cghidEventTap) }
    case "text":
        let u = Array(String((e["s"] as? String ?? "").prefix(2000)).utf16); var i = 0
        while i < u.count { var n = min(16, u.count - i); if i + n < u.count, UTF16.isLeadSurrogate(u[i + n - 1]) { n -= 1 }; let part = Array(u[i..<i + n])
            for dn in [true, false] { let ev = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: dn); ev?.keyboardSetUnicodeString(stringLength: part.count, unicodeString: part); ev?.flags = []; ev?.post(tap: .cghidEventTap) }
            i += n; usleep(4000) }
    default: break
    }
}

// ---------- the menu bar icon ----------
final class MenuIcon: NSObject {
    var item: NSStatusItem?
    func show(_ on: Bool) {
        if on, item == nil {
            let i = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength); i.button?.image = NSImage(systemSymbolName: "iphone.radiowaves.left.and.right", accessibilityDescription: "Phone is viewing this Mac"); i.button?.contentTintColor = .systemBlue
            let m = NSMenu(); m.addItem(withTitle: "Your phone is viewing this Mac", action: nil, keyEquivalent: ""); m.addItem(.separator())
            let s = NSMenuItem(title: "Stop and turn Mac Control off", action: #selector(off), keyEquivalent: ""); s.target = self; m.addItem(s); i.menu = m; item = i
        } else if !on, let i = item { NSStatusBar.system.removeStatusItem(i); item = nil }
    }
    @objc func off() { link.json(["off": true]); screen.stop() }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let menu = MenuIcon(), link = Link(), screen = Screen(link)
var lastWork = Date(), lastStatus = ""
func status(_ force: Bool = false) {
    let o: [String: Any] = ["status": true, "v": 3, "screen": dry || CGPreflightScreenCaptureAccess(), "ax": dry || AXIsProcessTrusted(), "displays": Screen.displays().map { ["w": $0["w"]!, "h": $0["h"]!] }]
    let d = (try? JSONSerialization.data(withJSONObject: o, options: .sortedKeys)).flatMap { String(data: $0, encoding: .utf8) } ?? ""
    if force || d != lastStatus { lastStatus = d; link.json(o) }
}
link.onLine = { o in
    lastWork = Date()
    switch o["t"] as? String {
    case "frame": screen.ask(o)
    case "live": screen.live(o)
    case "leave": screen.leave(UInt32(o["id"] as? Int ?? 0)); letGo()
    case "cancel": screen.cancel(UInt32(o["id"] as? Int ?? 0))
    case "stop": screen.stop()
    case "quit": screen.stop(); exit(0)
    case "ask": // the Mac's own permission questions; only the owner can say yes
        if !CGPreflightScreenCaptureAccess() { CGRequestScreenCaptureAccess() }
        if !AXIsProcessTrusted() { AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary) }
        status(true)
    case "in": let d = o["d"] as? Int ?? 0; for e in (o["e"] as? [[String: Any]] ?? []).prefix(200) { if dry { // tests: say it, and remember a held button the way act does
            #if FAKE
            fake.input(e)
            #endif
            if e["k"] as? String == "down" { held = .zero } else if e["k"] as? String == "up" { held = nil }
            link.json(["did": e]) } else { act(e, d) } }
    default: status(true)
    }
}
Thread.detachNewThread {
    var misses = 0
    while misses < 30 { // HQ restarts now and then: keep trying for half a minute, then bow out
        if link.connect() { misses = 0; DispatchQueue.main.async { status(true) }; link.run(); DispatchQueue.main.async { letGo(); screen.q.async { screen.viewer = nil }; screen.stop() } }
        misses += 1; sleep(1)
    }
    exit(0)
}
Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in screen.tick(); status(); if !screen.on, Date().timeIntervalSince(lastWork) > 1800 { exit(0) } }
app.run()
