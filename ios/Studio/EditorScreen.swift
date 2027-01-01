import SwiftUI
import WebKit

struct EditorScreen: View {
  @Environment(Session.self) private var session
  let route: Editor
  @State private var failure = false
  @State private var loading = true
  @State private var leaving = false
  var body: some View {
    NavigationStack {
      Group {
        if failure {
          ContentUnavailableView {
            Label("工作台未能打开", systemImage: "wifi.exclamationmark")
          } description: {
            Text("已提交的任务会继续运行，请先核对作品库。")
          } actions: {
            Button("重新打开") {
              loading = true
              failure = false
            }
          }
        } else {
          Workshop(url: route.url, session: session, failure: $failure, loading: $loading)
            .overlay {
              if loading {
                ProgressView("正在打开" + route.title).padding().background(
                  .regularMaterial, in: .rect(cornerRadius: 18)
                ).allowsHitTesting(false)
              }
            }
        }
      }
      .navigationTitle(route.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button("关闭") { leaving = true }
        }
      }
      .confirmationDialog(
        "未保存的输入可能丢失，已提交的任务会继续运行。", isPresented: $leaving, titleVisibility: .visible
      ) {
        Button("返回 App") { session.editor = nil }
      }
    }
  }
}

private struct Workshop: UIViewRepresentable {
  let url: URL
  let session: Session
  @Binding var failure: Bool
  @Binding var loading: Bool
  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.allowsInlineMediaPlayback = true
    let controller = config.userContentController
    controller.add(context.coordinator, name: "signedOut")
    // If the server revokes a session, never present a second login inside the editor.
    let script = """
      const check = () => {
        if (document.querySelector('form[data-op="login"]')) window.webkit.messageHandlers.signedOut.postMessage(null);
      };
      new MutationObserver(check).observe(document.body,{childList:true,subtree:true});
      check();
      """
    controller.addUserScript(
      WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    let view = WKWebView(frame: .zero, configuration: config)
    view.navigationDelegate = context.coordinator
    view.uiDelegate = context.coordinator
    context.coordinator.web = view
    view.isOpaque = false
    view.load(URLRequest(url: url))
    return view
  }
  func updateUIView(_ uiView: WKWebView, context: Context) {}
  static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
    view.stopLoading()
    view.configuration.userContentController.removeScriptMessageHandler(forName: "signedOut")
    coordinator.stop()
  }

  @MainActor
  final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler,
    WKDownloadDelegate
  {
    let parent: Workshop
    weak var web: WKWebView?
    var downloads: [WKDownload: URL] = [:]
    init(_ parent: Workshop) { self.parent = parent }

    func userContentController(
      _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
    ) {
      guard message.frameInfo.isMainFrame,
        message.frameInfo.securityOrigin.host == Session.origin.host,
        parent.session.authenticated
      else { return }
      Task { await parent.session.reset() }
    }

    func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
      guard let url = action.request.url else {
        decisionHandler(.cancel)
        return
      }
      let local =
        url.scheme == "https" && url.host == Session.origin.host && (url.port ?? 443) == 443
      // WKWebView may omit shouldPerformDownload on a direct media link.
      // Only intercept document navigations, leaving inline video range requests alone.
      let mediaLink =
        local && url.path.hasPrefix("/media/") && (action.targetFrame?.isMainFrame != false)
        && (action.navigationType == .linkActivated
          || URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(
            URLQueryItem(name: "download", value: "1")) == true)
      if mediaLink
        || (action.shouldPerformDownload
          && (local || url.absoluteString.hasPrefix("blob:\(Session.origin.absoluteString)/")))
      {
        decisionHandler(.download)
      } else if local {
        decisionHandler(.allow)
      } else {
        decisionHandler(.cancel)
        if action.navigationType == .linkActivated && url.scheme == "https"
          && action.targetFrame == nil
        {
          UIApplication.shared.open(url)
        }
      }
    }

    func webView(
      _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
      withError error: Error
    ) {
      if (error as NSError).code != NSURLErrorCancelled { parent.failure = true }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
      if (error as NSError).code != NSURLErrorCancelled { parent.failure = true }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      parent.loading = false
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { parent.failure = true }

    private var presenter: UIViewController? {
      var root = web?.window?.rootViewController
      while let next = root?.presentedViewController { root = next }
      return root
    }
    func dialog(_ message: String, confirm: Bool, done: @escaping (Bool) -> Void) {
      guard let host = presenter, !(host is UIAlertController) else {
        done(false)
        return
      }
      let alert = UIAlertController(title: "创作间", message: message, preferredStyle: .alert)
      if confirm {
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in done(false) })
      }
      alert.addAction(
        UIAlertAction(title: confirm ? "确认" : "知道了", style: .default) { _ in done(true) })
      host.present(alert, animated: true)
    }
    func webView(
      _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
      initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
    ) {
      dialog(message, confirm: true, done: completionHandler)
    }
    func webView(
      _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
      initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void
    ) {
      dialog(message, confirm: false) { _ in completionHandler() }
    }

    func webView(
      _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
    ) {
      download.delegate = self
    }
    func download(
      _ download: WKDownload, decideDestinationUsing response: URLResponse,
      suggestedFilename: String,
      completionHandler: @escaping (URL?) -> Void
    ) {
      let ext = (suggestedFilename as NSString).pathExtension.lowercased()
      guard ["mp4", "jpg", "jpeg", "png", "webp", "txt"].contains(ext) else {
        completionHandler(nil)
        dialog("请从作品库预览页分享原件。", confirm: false) { _ in }
        return
      }
      let url = FileManager.default.temporaryDirectory.appendingPathComponent(
        "studio-\(UUID()).\(ext)")
      downloads[download] = url
      completionHandler(url)
    }
    func downloadDidFinish(_ download: WKDownload) {
      guard let url = downloads.removeValue(forKey: download) else { return }
      guard let host = presenter else {
        try? FileManager.default.removeItem(at: url)
        return
      }
      let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
      share.completionWithItemsHandler = { _, _, _, _ in
        try? FileManager.default.removeItem(at: url)
      }
      host.present(share, animated: true)
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
      if let url = downloads.removeValue(forKey: download) {
        try? FileManager.default.removeItem(at: url)
      }
      dialog("下载未完成，请重试。", confirm: false) { _ in }
    }
    func stop() {
      for (download, url) in downloads {
        download.cancel { _ in try? FileManager.default.removeItem(at: url) }
      }
      downloads.removeAll()
    }
  }
}
