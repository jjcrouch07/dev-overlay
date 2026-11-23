// A floating panel that shows the dashboard's #follow page on top of whatever is on screen, without taking
// keyboard focus. It slides in when the mouse touches the right screen edge (or on the hotkey) and slides out
// shortly after the mouse leaves it.
//
//   DashboardOverlay [--url http://127.0.0.1:47321/#follow] [--width 0.7] [--show] [--only-app <bundle id>] [--any-app]
//
// It only appears while cmux (bundle id com.cmuxterm.app) is the front app, and hides when another app comes
// to the front. `--only-app` picks a different app; `--any-app` turns the rule off.
// Hotkey: Control+Option+D toggles it. Quit: from a terminal, `pkill DashboardOverlay`.
import Cocoa
import WebKit
import Carbon.HIToolbox

func argValue(_ name: String) -> String? {
    guard let i = CommandLine.arguments.firstIndex(of: name), i + 1 < CommandLine.arguments.count else { return nil }
    return CommandLine.arguments[i + 1]
}

let pageURL = argValue("--url") ?? "http://127.0.0.1:47321/#follow"
let widthFraction = CGFloat(Double(argValue("--width") ?? "0.7") ?? 0.7)
let startShown = CommandLine.arguments.contains("--show")
/// The app that must be in front for the overlay to appear, or nil for any app.
let onlyApp: String? = CommandLine.arguments.contains("--any-app") ? nil : (argValue("--only-app") ?? "com.cmuxterm.app")

let edgeDwell: TimeInterval = 0.15   // mouse must rest on the edge this long, so a fast swipe doesn't trigger it
let leaveDelay: TimeInterval = 0.5   // mouse must be away this long before it hides
let slideTime: TimeInterval = 0.18
let openGrace: TimeInterval = 2.5   // after opening, stays up this long even if the mouse never enters (hotkey, --show)

/// A panel that never becomes the key window, so showing it or clicking in it leaves cmux's typing focus alone.
final class OverlayPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

/// Lets the first click act on a link instead of only activating the window.
final class FirstClickWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    // The panel is never the key window, and WebKit then gets no mouse-moved events at all (measured: zero), so the page's
    // hover handlers never fire. Forwarded NSEvents are ignored too. Instead the poll timer tells the page where the pointer
    // is, and the page (window.__cdHover, injected below) dispatches mouseenter/leave/over/out/move itself.
    func forwardHover(screenPoint: NSPoint) {
        guard let win = window else { return }
        let p = convert(win.convertPoint(fromScreen: screenPoint), from: nil)
        // WKWebView is flipped, so p is already measured from the top-left in CSS pixels.
        evaluateJavaScript("window.__cdHover&&window.__cdHover(\(Int(p.x)),\(Int(p.y)))", completionHandler: nil)
    }
}

final class Overlay: NSObject, WKNavigationDelegate {
    let panel: OverlayPanel
    let web: FirstClickWebView
    var shown = false
    var edgeSince: Date?
    var awaySince: Date?
    var shownAt = Date()
    var entered = false
    var lastHover = NSPoint(x: -1, y: -1)

    override init() {
        let config = WKWebViewConfiguration()
        let js = """
        (function(){var prev=[];window.__cdHover=function(x,y){var t=document.elementFromPoint(x,y),chain=[];for(var e=t;e;e=e.parentElement)chain.push(e);
        var o={bubbles:false,cancelable:false,clientX:x,clientY:y,view:window};
        for(var i=0;i<prev.length;i++)if(chain.indexOf(prev[i])<0)prev[i].dispatchEvent(new MouseEvent('mouseleave',o));
        if(prev[0]!==chain[0]){if(prev[0])prev[0].dispatchEvent(new MouseEvent('mouseout',{bubbles:true,clientX:x,clientY:y,view:window}));if(t)t.dispatchEvent(new MouseEvent('mouseover',{bubbles:true,clientX:x,clientY:y,view:window}))}
        for(var j=chain.length-1;j>=0;j--)if(prev.indexOf(chain[j])<0)chain[j].dispatchEvent(new MouseEvent('mouseenter',o));
        if(t)t.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:x,clientY:y,view:window}));prev=chain}})();
        """
        config.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        web = FirstClickWebView(frame: .zero, configuration: config)
        panel = OverlayPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        super.init()
        web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        panel.contentView = web
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        // A non-key panel only gets hover (mouse-moved) events when it asks for them; without this the page's :hover and
        // mouseenter handlers stall until something else wakes the window.
        panel.acceptsMouseMovedEvents = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        load()
    }

    func load() {
        guard let url = URL(string: pageURL) else { return }
        web.load(URLRequest(url: url))
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let html = "<body style='font:15px -apple-system;padding:24px;background:#16181b;color:#d7d9dc'>The dashboard server isn't running at \(pageURL).<br>Type <code>dashboard</code> in a cmux terminal, then move the mouse away and back.</body>"
        web.loadHTMLString(html, baseURL: nil)
    }

    func screenUnderMouse() -> NSScreen {
        let p = NSEvent.mouseLocation
        return NSScreen.screens.first { NSMouseInRect(p, $0.frame, false) } ?? NSScreen.main ?? NSScreen.screens[0]
    }

    /// Where the panel rests when shown, and where it starts when hidden (just off the right edge).
    func frames(on screen: NSScreen) -> (shown: NSRect, hidden: NSRect) {
        let area = screen.visibleFrame
        let w = max(480, area.width * widthFraction)
        let shown = NSRect(x: area.maxX - w, y: area.minY, width: w, height: area.height)
        return (shown, shown.offsetBy(dx: w, dy: 0))
    }

    /// True when the overlay may be on screen: no app rule, or that app is in front.
    func appAllows() -> Bool {
        guard let wanted = onlyApp else { return true }
        return NSWorkspace.shared.frontmostApplication?.bundleIdentifier == wanted
    }

    func show() {
        guard !shown, appAllows() else { return }
        let f = frames(on: screenUnderMouse())
        panel.setFrame(f.hidden, display: false)
        panel.orderFrontRegardless()
        panel.setFrame(f.shown, display: true, animate: true)
        shown = true
        awaySince = nil
        shownAt = Date()
        entered = false
    }

    func hide() {
        guard shown else { return }
        let f = frames(on: screenUnderMouse())
        panel.setFrame(f.hidden, display: true, animate: true)
        shown = false
        DispatchQueue.main.asyncAfter(deadline: .now() + slideTime + 0.1) { [weak self] in
            guard let self = self, !self.shown else { return }
            self.panel.orderOut(nil)
        }
        edgeSince = nil
    }

    func toggle() { shown ? hide() : show() }

    /// Runs ~12 times a second. Polling the mouse position needs no special permission.
    func tick() {
        if !appAllows() {
            // Another app came to the front: put the panel away and forget any edge dwell.
            edgeSince = nil
            if shown { hide() }
            return
        }
        let p = NSEvent.mouseLocation
        let screen = screenUnderMouse()
        if shown {
            let inside = NSMouseInRect(p, panel.frame.insetBy(dx: -8, dy: -8), false)
            if !inside && lastHover.x >= 0 { lastHover = NSPoint(x: -1, y: -1); web.forwardHover(screenPoint: NSPoint(x: -10000, y: -10000)) } // pointer left: let the page end its hover
            if inside {
                awaySince = nil; entered = true
                if p != lastHover { lastHover = p; web.forwardHover(screenPoint: p) }
            }
            else if !entered && Date().timeIntervalSince(shownAt) < openGrace { awaySince = nil }
            else if let since = awaySince { if Date().timeIntervalSince(since) >= leaveDelay { hide() } }
            else { awaySince = Date() }
        } else {
            let atEdge = p.x >= screen.frame.maxX - 2
            if atEdge {
                if let since = edgeSince { if Date().timeIntervalSince(since) >= edgeDwell { show() } }
                else { edgeSince = Date() }
            } else { edgeSince = nil }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory) // no Dock icon, no menu bar
let overlay = Overlay()
// An accessory app with no key window is a prime App Nap candidate: macOS coalesces its timers and delays event delivery
// to the web view for seconds at a time, which looks like hover freezing. Opt out for the life of the process.
let noNap = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: "Dashboard overlay needs prompt hover and animation")

Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { _ in overlay.tick() }

// Control+Option+D
var hotKeyRef: EventHotKeyRef?
var handlerSpec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in
    DispatchQueue.main.async { overlay.toggle() }
    return noErr
}, 1, &handlerSpec, nil, nil)
RegisterEventHotKey(UInt32(kVK_ANSI_D), UInt32(controlKey | optionKey), EventHotKeyID(signature: OSType(0x4344_4F56), id: 1), GetApplicationEventTarget(), 0, &hotKeyRef)

if startShown { DispatchQueue.main.async { overlay.show() } }
app.run()
