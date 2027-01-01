import Foundation

// Run with swiftc. The fixture is deliberately independent of production identities and works.
let fixture = """
  {
    "me":{"id":"member","name":"测试","groups":["puff"]},
    "quota":[{"name":"1K","used":4,"today":1,"limit":150,"pending":2,"reset":null}],
    "grok":{"percent":14.5,"today":1,"dirty":false},
    "items":[
      {"id":"first","owner":"member","title":"分镜","created":1,"kind":"clip","pending":false,"archived":false,"status":"草稿"},
      {"id":"second","owner":"member","title":"短片","created":2,"kind":"puff","pending":false,"archived":false,"status":"待审","completed":true},
      {"id":"third","owner":"member","title":"归档","created":3,"kind":"image","pending":false,"archived":true,"status":"已完成","completed":true,"outputs":[{"format":"png"},{"format":"jpeg"}]}
    ]
  }
  """
let data = try JSONDecoder().decode(Dashboard.self, from: Data(fixture.utf8))
precondition(!data.me.admin && data.active.count == 2)
precondition(data.quota.first?.today == 1 && data.quota.first?.used == 4 && data.balance == nil)
precondition(data.items[0].thumbnail == nil && data.items[0].media.isEmpty)
precondition(data.items[1].thumbnail == "preview/second/cover/thumb.webp")
precondition(data.items[1].media.map { $0.key } == ["zh", "en"])
precondition(data.items[2].media.map { $0.key } == ["result0", "result1"])
precondition(data.items[2].media.last?.ext == "jpeg")
for mode in Creation.allCases {
  let target = Editor("新建", mode: mode).url
  precondition(target.absoluteString == "https://studio.danghb.cn/?create=" + mode.rawValue)
}
precondition(Editor("详情", "item?create=clip").url.query == nil)
print("通过 · 角色、归档、额度、分镜、多图、双语和创作入口")
