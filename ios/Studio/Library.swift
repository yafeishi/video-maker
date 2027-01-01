import AVKit
import SwiftUI

struct Library: View {
  @Environment(Session.self) private var session
  let data: Dashboard
  @State private var query = ""
  @State private var filter = 0

  var matches: [Work] {
    data.active.filter {
      (query.isEmpty || $0.title.localizedCaseInsensitiveContains(query))
        && (filter == 0 || (filter == 1 && $0.pending)
          || (filter == 2 && $0.completed != true && !$0.pending)
          || (filter == 3 && $0.completed == true))
    }
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(spacing: 18) {
          Picker("状态", selection: $filter) {
            Text("全部").tag(0)
            Text("进行中").tag(1)
            Text("待处理").tag(2)
            Text("已生成").tag(3)
          }.pickerStyle(.segmented)
          if matches.isEmpty {
            ContentUnavailableView("没有符合条件的作品", systemImage: "rectangle.stack")
          }
          ForEach(matches) { WorkRow(work: $0) }
        }.padding()
      }
      .background(ink)
      .navigationTitle("作品库")
      .searchable(text: $query, prompt: "搜索作品名称")
      .refreshable { await session.refresh() }
    }
  }
}

struct WorkRow: View {
  @Environment(Session.self) private var session
  let work: Work
  @State private var thumb: UIImage?

  var body: some View {
    Group {
      if work.media.isEmpty {
        Button {
          session.editor = Editor("继续创作", work.id)
        } label: {
          row
        }
      } else {
        NavigationLink {
          Preview(work: work)
        } label: {
          row
        }
      }
    }.buttonStyle(.plain)
      .task(id: work.thumbnail) {
        if let path = work.thumbnail { thumb = await session.thumbnail(path) }
      }
  }

  var row: some View {
    HStack(spacing: 14) {
      ZStack {
        card
        if let thumb {
          Image(uiImage: thumb).resizable().scaledToFill()
        } else {
          Image(systemName: work.type?.symbol ?? "doc").foregroundStyle(lime)
        }
      }.frame(width: 78, height: 78).clipShape(.rect(cornerRadius: 14))
      VStack(alignment: .leading, spacing: 5) {
        Text(work.title).font(.subheadline.bold()).lineLimit(2).multilineTextAlignment(.leading)
        HStack {
          if work.pending { ProgressView().controlSize(.mini) }
          Text("\(work.type?.title ?? "作品") · \(work.status)").lineLimit(2)
        }.font(.caption).foregroundStyle(.secondary)
      }
      Spacer()
      Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
    }.contentShape(Rectangle())
  }
}

struct Preview: View {
  @Environment(Session.self) private var session
  let work: Work
  @State private var selection = 0
  @State private var local: URL?
  @State private var player: AVPlayer?
  @State private var image: UIImage?
  @State private var error: String?
  @State private var attempt = 0

  var body: some View {
    VStack(spacing: 16) {
      if work.media.count > 1 {
        Picker("版本", selection: $selection) {
          ForEach(work.media.indices, id: \.self) { index in
            Text(work.media[index].label).tag(index)
          }
        }.pickerStyle(.segmented)
      }
      Group {
        if let image {
          Image(uiImage: image).resizable().scaledToFit()
        } else if let player {
          VideoPlayer(player: player)
        } else if let error {
          VStack {
            Text(error)
            Button("重试") { attempt += 1 }
          }
        } else {
          ProgressView("正在读取原件")
        }
      }.frame(maxWidth: .infinity, maxHeight: .infinity)
      Text(work.title).lineLimit(3).frame(maxWidth: .infinity, alignment: .leading)
      HStack {
        Button {
          player?.pause()
          session.editor = Editor(work.type == .image ? "作品详情" : "审片与发布", work.id)
        } label: {
          Label(work.type == .image ? "编辑与续作" : "审片与发布", systemImage: "slider.horizontal.3")
            .frame(maxWidth: .infinity, minHeight: 36)
        }.buttonStyle(.borderedProminent).foregroundStyle(ink)
        if let local {
          ShareLink(item: local) {
            Image(systemName: "square.and.arrow.up").frame(width: 44, height: 44)
          }
          .accessibilityLabel("保存或分享原件")
        }
      }
    }.padding()
      .navigationTitle("作品预览").navigationBarTitleDisplayMode(.inline)
      .task(id: "\(selection)-\(attempt)") {
        clear()
        error = nil
        do {
          let url = try await session.download(work, work.media[selection])
          if Task.isCancelled {
            try? FileManager.default.removeItem(at: url)
            return
          }
          local = url
          if work.type == .image {
            image = UIImage(contentsOfFile: url.path)
            if image == nil { error = "无法预览这张图片" }
          } else {
            player = AVPlayer(url: url)
          }
        } catch {
          if !Task.isCancelled { self.error = error.localizedDescription }
        }
      }
      .onDisappear { clear() }
  }
  func clear() {
    player?.pause()
    player = nil
    image = nil
    if let local { try? FileManager.default.removeItem(at: local) }
    local = nil
  }
}
