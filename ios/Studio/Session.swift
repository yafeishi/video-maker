import SwiftUI
import WebKit

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) { completionHandler(nil) }
}

struct StudioError: LocalizedError {
  var message: String
  var errorDescription: String? { message }
}

@MainActor @Observable
final class Session {
  static let origin = URL(string: "https://studio.danghb.cn")!
  private let web = WKWebsiteDataStore.default()
  private var cookie: HTTPCookie?
  private var generation = UUID()
  private var refreshing = false
  private let client: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.httpCookieStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForRequest = 30
    return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
  }()
  let thumbnails = NSCache<NSString, UIImage>()
  var data: Dashboard?
  var busy = true
  var error: String?
  var editor: Editor?
  var authenticated: Bool { cookie != nil }

  private func removeTemporaryCopies() {
    let files = try? FileManager.default.contentsOfDirectory(
      at: FileManager.default.temporaryDirectory, includingPropertiesForKeys: nil)
    for url in files ?? [] where url.lastPathComponent.hasPrefix("studio-") {
      try? FileManager.default.removeItem(at: url)
    }
  }

  func start() async {
    removeTemporaryCopies()
    thumbnails.countLimit = 50
    cookie = await web.httpCookieStore.allCookies().first {
      $0.domain == Self.origin.host && $0.name == "vm" && $0.isSecure && $0.isHTTPOnly
    }
    if authenticated { await refresh() }
    busy = false
  }

  private func request(_ path: String, post: [String: String]? = nil) throws -> URLRequest {
    var req = URLRequest(url: Self.origin.appending(path: path))
    if let post {
      req.httpMethod = "POST"
      req.setValue(Self.origin.absoluteString, forHTTPHeaderField: "Origin")
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      req.httpBody = try JSONEncoder().encode(post)
    }
    if let cookie { req.setValue("vm=\(cookie.value)", forHTTPHeaderField: "Cookie") }
    return req
  }

  private func validate(_ response: URLResponse, epoch: UUID, body: Data? = nil) async throws
    -> HTTPURLResponse
  {
    guard generation == epoch, let http = response as? HTTPURLResponse else {
      throw CancellationError()
    }
    if http.statusCode == 401 && authenticated {
      await reset()
      throw CancellationError()
    }
    guard http.statusCode == 200 else {
      let info = body.flatMap { try? JSONDecoder().decode([String: String].self, from: $0) }
      throw StudioError(message: info?["error"] ?? "工作台暂时不可用，请稍后重试")
    }
    return http
  }

  func login(_ code: String) async {
    guard !busy, !authenticated else { return }
    busy = true
    defer { busy = false }
    error = nil
    do {
      let epoch = generation
      let (body, response) = try await client.data(for: request("login", post: ["code": code]))
      let http = try await validate(response, epoch: epoch, body: body)
      guard let value = http.value(forHTTPHeaderField: "Set-Cookie"),
        let result = HTTPCookie.cookies(
          withResponseHeaderFields: ["Set-Cookie": value], for: Self.origin
        )
        .first(where: {
          $0.name == "vm" && $0.isSecure && $0.isHTTPOnly && $0.domain == Self.origin.host
        })
      else { throw StudioError(message: "登录状态无法保存，请重新登录") }
      await web.httpCookieStore.setCookie(result)
      cookie = result
      await refresh()
    } catch { self.error = error.localizedDescription }
  }

  func refresh() async {
    guard authenticated, !refreshing else { return }
    let epoch = generation
    refreshing = true
    defer { if generation == epoch { refreshing = false } }
    do {
      let (body, response) = try await client.data(for: request("data"))
      _ = try await validate(response, epoch: epoch, body: body)
      guard epoch == generation else { return }
      data = try JSONDecoder().decode(Dashboard.self, from: body)
      error = nil
    } catch {
      if epoch == generation && !Task.isCancelled { self.error = "同步失败，请检查网络后重试" }
    }
  }

  func logout() async {
    let req = try? request("logout", post: [:])
    await reset()
    if let req { _ = try? await client.data(for: req) }
  }

  func reset() async {
    generation = UUID()
    refreshing = false
    busy = true
    cookie = nil
    editor = nil
    data = nil
    error = nil
    thumbnails.removeAllObjects()
    removeTemporaryCopies()
    await web.removeData(
      ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
    busy = false
  }

  func thumbnail(_ path: String) async -> UIImage? {
    if let image = thumbnails.object(forKey: path as NSString) { return image }
    let epoch = generation
    do {
      let (bytes, response) = try await client.data(for: request(path))
      _ = try await validate(response, epoch: epoch)
      guard generation == epoch, let image = UIImage(data: bytes) else { return nil }
      thumbnails.setObject(image, forKey: path as NSString)
      return image
    } catch { return nil }
  }

  func download(_ work: Work, _ media: Work.Media) async throws -> URL {
    let epoch = generation
    let (temporary, response) = try await client.download(
      for: request("media/\(work.id)/\(media.key)"))
    let http = try await validate(response, epoch: epoch)
    let prefix = work.type == .image ? "image/" : "video/"
    guard http.mimeType?.hasPrefix(prefix) == true else { throw StudioError(message: "未能读取原片") }
    try Task.checkCancellation()
    guard epoch == generation else { throw CancellationError() }
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(
      "studio-\(UUID()).\(media.ext)")
    try FileManager.default.moveItem(at: temporary, to: url)
    return url
  }
}
