import Foundation
import WebKit

@MainActor
final class NativeTransport: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    private weak var webView: WKWebView?
    private let entryURL: URL
    private let webDirectory: URL
    private let capabilities: Set<String>
    private let handler = WeakScriptMessageHandler()
    private var generation: UInt64 = 0
    private var connectionID: String?
    private var connectionGeneration: UInt64?
    private var challengeID: String?
    private var challengeGeneration: UInt64?
    private var activeNavigation: WKNavigation?
    private var navigating = false

    var onMessage: (@MainActor (String, String) -> Void)?
    var onConnectionOpened: (@MainActor (String) -> Void)?
    var onConnectionClosed: (@MainActor (String) -> Void)?

    init(entryURL: URL, webDirectory: URL, capabilities: Set<String>) {
        self.entryURL = entryURL.resolvingSymlinksInPath().standardizedFileURL
        self.webDirectory = webDirectory.resolvingSymlinksInPath().standardizedFileURL
        self.capabilities = capabilities
        super.init()
        handler.delegate = self
    }

    func install(on webView: WKWebView) {
        self.webView = webView
        webView.configuration.userContentController.add(handler, name: "cocreateApps")
        webView.navigationDelegate = self
    }

    func send(_ serializedMessage: String, on connection: String) {
        guard isCurrent(connection), let webView,
              let frame = jsonString([
                "connectionId": connection,
                "message": serializedMessage
              ]) else { return }
        webView.callAsyncJavaScript(
            "window.__cocreateAppsReceive(message)",
            arguments: ["message": frame],
            in: nil,
            in: .page
        ) { _, _ in }
    }

    func tearDown() {
        invalidateConnection()
        webView?.navigationDelegate = nil
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "cocreateApps")
        handler.delegate = nil
        webView = nil
        onMessage = nil
        onConnectionOpened = nil
        onConnectionClosed = nil
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == "cocreateApps", trustedMainFrame(message.frameInfo),
              let body = message.body as? String,
              let frame = jsonObject(body) else { return }

        if frame["type"] as? String == "cocreate:connect" {
            startHandshake()
            return
        }

        if let challengeID, frame["type"] as? String == "cocreate:ready",
           frame["challengeId"] as? String == challengeID,
           challengeGeneration == generation {
            self.challengeID = nil
            challengeGeneration = nil
            connectionID = UUID().uuidString
            connectionGeneration = generation
            guard let connectionID,
                  let handshake = jsonString(["protocolVersion": 1, "capabilities": capabilities.sorted()]) else { return }
            onConnectionOpened?(connectionID)
            deliver(["type": "cocreate:handshake", "connectionId": connectionID, "message": handshake],
                    connection: connectionID)
            return
        }

        guard let connectionID, isCurrent(connectionID),
              frame["connectionId"] as? String == connectionID else { return }
        if frame["close"] as? Bool == true {
            invalidateConnection()
        } else if let serialized = frame["message"] as? String {
            onMessage?(connectionID, serialized)
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        navigating = true
        activeNavigation = navigation
        generation &+= 1
        invalidateConnection()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard activeNavigation === navigation else { return }
        activeNavigation = nil
        navigating = false
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        navigationFailed(navigation)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        navigationFailed(navigation)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        navigating = true
        activeNavigation = nil
        generation &+= 1
        invalidateConnection()
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let target = navigationAction.targetFrame, target.isMainFrame else {
            decisionHandler(navigationAction.targetFrame == nil ? .cancel : .allow)
            return
        }
        decisionHandler(isEntry(navigationAction.request.url) ? .allow : .cancel)
    }

    private func navigationFailed(_ navigation: WKNavigation) {
        guard activeNavigation === navigation else { return }
        activeNavigation = nil
        navigating = false
        invalidateConnection()
        startHandshake()
    }

    private func trustedMainFrame(_ frame: WKFrameInfo) -> Bool {
        guard frame.isMainFrame, frame.webView === webView, !navigating,
              frame.securityOrigin.`protocol`.lowercased() == "file",
              frame.securityOrigin.host.isEmpty,
              isEntry(frame.request.url), isEntry(webView?.url) else { return false }
        return true
    }

    private func isEntry(_ url: URL?) -> Bool {
        guard let url, url.isFileURL else { return false }
        let file = url.resolvingSymlinksInPath().standardizedFileURL
        let root = webDirectory.path.hasSuffix("/") ? webDirectory.path : webDirectory.path + "/"
        return file.path == entryURL.path && file.path.hasPrefix(root)
    }

    private func isCurrent(_ identifier: String) -> Bool {
        connectionID == identifier && connectionGeneration == generation && !navigating && isEntry(webView?.url)
    }

    private func invalidateConnection() {
        let previous = connectionID
        connectionID = nil
        connectionGeneration = nil
        challengeID = nil
        challengeGeneration = nil
        if let previous { onConnectionClosed?(previous) }
    }

    private func startHandshake() {
        guard connectionID == nil, challengeID == nil, !navigating,
              let webView, isEntry(webView.url) else { return }
        let challenge = UUID().uuidString
        challengeID = challenge
        challengeGeneration = generation
        deliverChallenge(challenge)
    }

    private func deliverChallenge(_ identifier: String) {
        guard challengeID == identifier, challengeGeneration == generation, !navigating,
              let webView, isEntry(webView.url),
              let serialized = jsonString(["type": "cocreate:challenge", "challengeId": identifier]) else { return }
        webView.callAsyncJavaScript(
            "window.__cocreateAppsReceive(message)",
            arguments: ["message": serialized],
            in: nil,
            in: .page
        ) { _, _ in }
    }

    private func deliver(_ value: [String: Any], connection: String) {
        guard isCurrent(connection), let webView, let serialized = jsonString(value) else { return }
        webView.callAsyncJavaScript(
            "window.__cocreateAppsReceive(message)",
            arguments: ["message": serialized],
            in: nil,
            in: .page
        ) { _, _ in }
    }

    private func jsonObject(_ value: String) -> [String: Any]? {
        guard let data = value.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data),
              let dictionary = object as? [String: Any] else { return nil }
        return dictionary
    }

    private func jsonString(_ value: [String: Any]) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]) else { return nil }
        return String(data: data, encoding: .utf8)
    }
}

@MainActor
private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var delegate: WKScriptMessageHandler?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        delegate?.userContentController(userContentController, didReceive: message)
    }
}
