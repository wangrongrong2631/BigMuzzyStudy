import AVFoundation
import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = CourseView()
        self.window = window
        window.makeKeyAndVisible()
        return true
    }
}

final class CourseView: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private var content: LocalContent?
    private var web: WKWebView?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 246/255, green: 244/255, blue: 252/255, alpha: 1)
        guard let root = Bundle.main.url(forResource: "course", withExtension: nil) else {
            showError(); return
        }
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = .all
        config.websiteDataStore = .default()
        let page = WKWebView(frame: .zero, configuration: config)
        page.navigationDelegate = self
        page.uiDelegate = self
        pin(page)
        web = page
        do {
            let content = try LocalContent(directory: root)
            self.content = content
            content.start { [weak self] result in
                if case .success = result { self?.web?.load(URLRequest(url: LocalContent.base)) }
                else { self?.showError() }
            }
        } catch { showError() }
    }

    private func pin(_ element: UIView) {
        element.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(element)
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            element.topAnchor.constraint(equalTo: g.topAnchor), element.bottomAnchor.constraint(equalTo: g.bottomAnchor),
            element.leadingAnchor.constraint(equalTo: g.leadingAnchor), element.trailingAnchor.constraint(equalTo: g.trailingAnchor)
        ])
    }

    private func showError() {
        web?.removeFromSuperview()
        let label = UILabel()
        label.textAlignment = .center
        label.numberOfLines = 0
        label.text = "离线课程未能启动，请退出后重试。"
        pin(label)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        decisionHandler(url?.host == LocalContent.host && url?.port == Int(LocalContent.port) ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        guard origin.host == LocalContent.host, origin.port == Int(LocalContent.port),
              frame.isMainFrame, type == .microphone else { decisionHandler(.deny); return }
        AVAudioApplication.requestRecordPermission { allowed in
            DispatchQueue.main.async { decisionHandler(allowed ? .grant : .deny) }
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.request.url?.host == LocalContent.host,
           navigationAction.request.url?.port == Int(LocalContent.port) {
            webView.load(navigationAction.request)
        }
        return nil
    }

    #if DEBUG
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard ProcessInfo.processInfo.arguments.contains("--offline-smoke") else { return }
        let script = """
        const input = await fetch('/dictation/01/001.wav').then(response => response.blob());
        const spoken = await window.transcribeOnDevice(input, new AbortController().signal);
        const video = await fetch('/video/01.mp4', {headers: {Range: 'bytes=0-15'}});
        return [spoken, video.status, window.isSecureContext].join('|');
        """
        Task { @MainActor in
            let status: String
            do {
                let value = try await webView.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
                status = String(describing: value)
            } catch {
                status = String(describing: error)
            }
            let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("offline-smoke.txt")
            try? status.write(to: url, atomically: true, encoding: .utf8)
        }
    }
    #endif
}
