import Foundation

enum StudioSite {
  static let origin: URL = {
    #if os(iOS)
      guard let host = Bundle.main.object(forInfoDictionaryKey: "StudioHost") as? String,
        !host.isEmpty, host.range(of: "^[a-zA-Z0-9.-]+$", options: .regularExpression) != nil
      else { preconditionFailure("Invalid STUDIO_HOST_NAME") }
    #else
      let host = "studio.test"
    #endif
    return URL(string: "https://" + host)!
  }()
}

struct Dashboard: Decodable {
  struct Member: Decodable {
    var id, name: String
    var groups: [String]
    var admin: Bool { id == "admin" }
  }
  struct Pool: Decodable {
    var name: String
    var used, today, pending: Int
    var limit: Int?
    var reset: Double?
  }
  struct Balance: Decodable {
    var credits: Int
    var at: Double
  }
  var me: Member
  var items: [Work]
  var quota: [Pool]
  var balance: Balance?
  var balanceDirty: Bool?
  var active: [Work] { items.filter { !$0.archived } }
}

enum Creation: String, CaseIterable {
  case image, clip, puff, cards
  var title: String {
    switch self {
    case .image: "图片"
    case .clip: "视频"
    case .puff: "泡芙双语"
    case .cards: "知识口播"
    }
  }
  var detail: String {
    switch self {
    case .image: "生图与改图"
    case .clip: "先写分镜"
    case .puff: "中英两版"
    case .cards: "配音与字幕"
    }
  }
  var symbol: String {
    switch self {
    case .image: "photo.on.rectangle.angled"
    case .clip: "video"
    case .puff: "pawprint"
    case .cards: "waveform"
    }
  }
}

struct Work: Decodable, Identifiable {
  struct Output: Decodable { var format: String? }
  struct Media: Hashable { var key, label, ext: String }
  var id, title, owner, kind, status: String
  var created: Double
  var pending, archived: Bool
  var completed: Bool?
  var outputs: [Output]?
  var type: Creation? { Creation(rawValue: kind) }
  var thumbnail: String? {
    guard completed == true, type != nil else { return nil }
    let key = type == .puff || type == .cards ? "cover" : "result0"
    return "preview/\(id)/\(key)/thumb.webp"
  }
  var media: [Media] {
    guard completed == true else { return [] }
    switch type {
    case .image, .clip:
      return (outputs ?? []).prefix(4).enumerated().map { n, out in
        let ext = out.format?.lowercased() ?? ""
        let suffix =
          ["jpg", "jpeg", "png", "webp", "mp4", "mov"].contains(ext)
          ? ext : (type == .clip ? "mp4" : "jpg")
        return Media(key: "result\(n)", label: "\(type?.title ?? "") \(n + 1)", ext: suffix)
      }
    case .puff, .cards:
      let zh = Media(key: "zh", label: "中文版", ext: "mp4")
      return type == .puff ? [zh, Media(key: "en", label: "英文版", ext: "mp4")] : [zh]
    case nil: return []
    }
  }
}

struct Editor: Identifiable {
  let id = UUID()
  let title, page: String
  var creation: Creation?
  init(_ title: String, _ page: String = "", mode: Creation? = nil) {
    self.title = title
    self.page = page
    self.creation = mode
  }
  var url: URL {
    var parts = URLComponents(url: StudioSite.origin.appendingPathComponent(""), resolvingAgainstBaseURL: false)!
    if !page.isEmpty { parts.fragment = page }
    if let creation { parts.queryItems = [URLQueryItem(name: "create", value: creation.rawValue)] }
    return parts.url!
  }
}
