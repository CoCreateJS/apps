import UIKit
import WebKit

@MainActor
final class HostViewController: UIViewController {
    private let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
    private var nativeTransport: NativeTransport?
    private var nativeRequests: NativeRequests?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor)
        ])
        do {
            let app = try AppConfiguration.load()
            let evaluator = app.capabilities.contains("apps.ios")
                ? NativeEvaluate(authorization: app.nativeAuthorization) : nil
            let executor: NativeRequests.Executor? = evaluator.map { evaluator in
                { request, context in try await evaluator.evaluateResponse(request, context: context) }
            }
            let capabilities = AppConfiguration.activeCapabilities(
                configured: app.capabilities, executorAvailable: executor != nil)
            let transport = NativeTransport(entryURL: app.entry, webDirectory: app.webDirectory,
                                            capabilities: capabilities)
            let requests = NativeRequests(capabilities: capabilities, executor: executor) { [weak transport] connection, message in
                transport?.send(message, on: connection)
            }
            transport.onConnectionOpened = { [weak requests] in requests?.openConnection($0) }
            transport.onConnectionClosed = { [weak requests] in requests?.closeConnection($0) }
            transport.onMessage = { [weak requests] connection, message in
                requests?.receive(message, on: connection)
            }
            transport.install(on: webView)
            nativeTransport = transport
            nativeRequests = requests
            webView.loadFileURL(app.entry, allowingReadAccessTo: app.webDirectory)
        } catch {
            let message = UILabel()
            message.text = "Unable to load app: \(error.localizedDescription)"
            message.numberOfLines = 0
            message.textAlignment = .center
            message.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(message)
            NSLayoutConstraint.activate([
                message.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
                message.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
                message.centerYAnchor.constraint(equalTo: view.centerYAnchor)
            ])
        }
    }

    func shutDown() {
        nativeRequests?.tearDown()
        nativeRequests = nil
        nativeTransport?.tearDown()
        nativeTransport = nil
        webView.stopLoading()
    }
}
