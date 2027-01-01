import SwiftUI

let lime = Color(red: 0.76, green: 0.97, blue: 0.48)
let ink = Color(red: 0.065, green: 0.079, blue: 0.081)
let card = Color(white: 0.12)

@main
struct StudioApp: App {
  @State private var session = Session()
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      ZStack {
        ink.ignoresSafeArea()
        if let data = session.data {
          StudioTabs(data: data).id(data.me.id)
            .fullScreenCover(item: $session.editor, onDismiss: { Task { await session.refresh() } })
          {
            EditorScreen(route: $0)
          }
        } else if session.busy {
          ProgressView("正在打开创作间")
        } else {
          Login()
        }
      }
      .environment(session)
      .tint(lime)
      .preferredColorScheme(.dark)
      .task { await session.start() }
      .onChange(of: phase) { _, next in
        if next == .active && session.data != nil { Task { await session.refresh() } }
      }
    }
  }
}

struct Login: View {
  @Environment(Session.self) private var session
  @State private var code = ""

  var body: some View {
    GeometryReader { geometry in
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          Spacer()
          Image(systemName: "play.square.stack.fill").font(.system(size: 54)).foregroundStyle(lime)
          Text("创作间").font(.largeTitle.bold())
          Text("把想法拍成短片").font(.title3).foregroundStyle(.secondary)
          if !session.authenticated {
            SecureField("个人登录码", text: $code)
              .textContentType(.password).keyboardType(.asciiCapable)
              .padding().background(card, in: .rect(cornerRadius: 16))
              .onSubmit { enter() }
          }
          if let error = session.error { Text(error).font(.callout).foregroundStyle(.orange) }
          Button(action: enter) {
            Text(session.authenticated ? "重新同步" : "进入工作台").bold().frame(
              maxWidth: .infinity, minHeight: 42)
          }
          .buttonStyle(.borderedProminent).foregroundStyle(ink)
          .disabled(!session.authenticated && code.isEmpty)
          if session.authenticated { Button("退出登录") { Task { await session.logout() } } }
          Spacer()
          Label("studio.danghb.cn", systemImage: "lock").font(.caption).foregroundStyle(.secondary)
        }.padding(30).frame(minHeight: geometry.size.height)
      }.scrollBounceBehavior(.basedOnSize)
    }
  }
  func enter() {
    let value = code
    code = ""
    Task {
      if session.authenticated {
        await session.refresh()
      } else if !value.isEmpty {
        await session.login(value)
      }
    }
  }
}

struct StudioTabs: View {
  @Environment(Session.self) private var session
  @Environment(\.scenePhase) private var phase
  let data: Dashboard
  @State private var tab = 0
  @State private var logout = false
  var body: some View {
    TabView(selection: $tab) {
      NavigationStack {
        ScrollView {
          VStack(alignment: .leading, spacing: 22) {
            HStack {
              Text("今天想做什么？").font(.title.bold())
              Spacer()
              Image(systemName: "play.square.stack.fill").font(.title2).foregroundStyle(lime)
            }
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
              ForEach(Creation.allCases, id: \.self) { mode in
                Button {
                  session.editor = Editor(mode.title, mode: mode)
                } label: {
                  VStack(alignment: .leading, spacing: 7) {
                    HStack {
                      Image(systemName: mode.symbol).font(.title2)
                      Spacer()
                      Image(systemName: "arrow.up.right").font(.footnote)
                    }.padding(.bottom, 8)
                    Text(mode.title).font(.headline)
                    Text(mode.detail).font(.caption).opacity(0.8)
                  }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
                    .foregroundStyle(mode == .clip ? ink : .white)
                    .background(mode == .clip ? lime : card, in: .rect(cornerRadius: 20))
                }.buttonStyle(.plain)
              }
            }
            Usage(data: data)
            HStack {
              Text("最近作品").font(.headline)
              Spacer()
              Button("全部作品") { tab = 1 }.font(.subheadline)
            }
            if data.active.isEmpty { Text("新建的分镜和作品会出现在这里。").foregroundStyle(.secondary) }
            ForEach(data.active.prefix(4)) { WorkRow(work: $0) }
          }.padding()
        }.background(ink).refreshable { await session.refresh() }
          .navigationTitle("创作间").navigationBarTitleDisplayMode(.inline)
      }.tabItem { Label("创作", systemImage: "plus.square") }.tag(0)
      Library(data: data).tabItem { Label("作品库", systemImage: "rectangle.stack") }.tag(1)
      NavigationStack {
        List {
          Section {
            Label(data.me.name, systemImage: "person.crop.circle")
            Text(data.me.admin ? "管理员 · 可查看全部作品" : "创作成员 · 仅查看自己的作品").foregroundStyle(.secondary)
          }
          Section {
            tool("提示词手册", "guide", "book")
            if data.me.groups.contains("puff") { tool("泡芙运营", "ops", "chart.bar") }
            if data.me.admin {
              tool("账号管理", "admin", "person.2")
            } else if !data.me.groups.isEmpty {
              tool("发布账号", "accounts", "person.2")
            }
            tool("已归档", "archive", "archivebox")
          }
          Section { Usage(data: data).listRowInsets(EdgeInsets()) }
          Button("退出登录", role: .destructive) { logout = true }
        }.navigationTitle("我的").refreshable { await session.refresh() }
          .confirmationDialog("退出创作间？", isPresented: $logout) {
            Button("退出登录", role: .destructive) { Task { await session.logout() } }
          }
      }.tabItem { Label("我的", systemImage: "person") }.tag(2)
    }
    .safeAreaInset(edge: .top) {
      if let error = session.error {
        Button(error) { Task { await session.refresh() } }.font(.callout).padding(8)
      }
    }
    .task(id: phase) {
      while !Task.isCancelled && phase == .active {
        let pending = session.data?.items.contains(where: \.pending) == true
        do { try await Task.sleep(for: .seconds(pending ? 5 : 60)) } catch { break }
        if session.editor == nil { await session.refresh() }
      }
    }
  }
  func tool(_ title: String, _ page: String, _ symbol: String) -> some View {
    Button {
      session.editor = Editor(title, page)
    } label: {
      Label(title, systemImage: symbol)
    }
  }
}

struct Usage: View {
  let data: Dashboard
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("共享额度").font(.headline)
      ForEach(data.quota, id: \.name) { q in
        VStack(alignment: .leading, spacing: 5) {
          HStack {
            Text("\(q.name) · 今天已用 \(q.today) 张").bold()
            Spacer()
            Text("每日免费 \(q.limit.map(String.init) ?? "—") 张")
          }
          if let limit = q.limit, limit > 0 {
            ProgressView(value: Double(min(limit, q.used)), total: Double(limit))
          }
          Text(
            "本轮已用 \(q.used) 张" + (q.pending > 0 ? " · 制作中 \(q.pending) 张" : "")
              + (q.reset.map {
                " · "
                  + Date(timeIntervalSince1970: $0 / 1000).formatted(
                    .dateTime.month().day().hour().minute()) + " 重置"
              } ?? " · 首张起算 24 小时")
          )
          .foregroundStyle(.secondary)
        }
      }
      Text("按北京时间统计已确认出图，未登记的站外用量不计入。").foregroundStyle(.secondary)
      Divider()
      if let b = data.balance {
        Text("Flow 视频 · \(b.credits) 点" + (data.balanceDirty == true ? " · 待更新" : ""))
      }
      if let g = data.grok {
        Text(
          "Grok 周用量 \(g.percent.map { $0.formatted() + "%" } ?? "待同步") · 今天生成 \(g.today) 条"
            + (g.dirty ? " · 待更新" : ""))
        Text("周用量还包含其他 Grok 操作。").foregroundStyle(.secondary)
      }
    }.font(.caption).padding(16).background(card, in: .rect(cornerRadius: 20))
  }
}
