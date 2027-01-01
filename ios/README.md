# 创作间 · iPhone

## 现在用手机创作

1. 用 iPhone 的 Safari 打开 [创作间](https://studio.danghb.cn)，在分享菜单中选“添加到主屏幕”。如果出现“作为网页 App 打开”，将其打开，再点“添加”。[Apple 使用说明](https://support.apple.com/zh-cn/guide/iphone/iphea86e5236/ios)
2. 点主屏幕上的“创作间”，输入自己的登录码。网页版、主屏幕入口和原生 App 共用账号和作品，各入口可能需要分别登录。
3. 点“视频”写创意，生成分镜、检查时长和预计用量，再确认制作。关掉页面后，已提交的任务由 Mini 继续完成。返回作品库看进度，审片后核对目标账号并亲自确认发布。

需要联网。首页和登录数据不做离线缓存。主屏幕入口不需要安装原生包。

## SwiftUI 客户端

工程位于 `ios/Studio.xcodeproj`，目标为 iOS 17 及以上的 iPhone。使用 SwiftUI、WebKit 和 AVKit，无额外包依赖。原生版的三个标签页分别用于开始创作、查找及预览作品、查看运营与账号。原件下载到临时目录后可用系统分享菜单保存或转发，视频需等原片下载完成才能播放。

- 登录使用现有的 `/login` 和 `vm` 会话。客户端不保存登录码。登录时将会话写入 App 的 WebKit Cookie 存储，原生请求只访问工作台域名。退出时清除本机数据并尝试通知后台撤销会话。离线退出时服务端会话可能留到过期。
- 工作台通过 `/data` 返回用户有权查看的作品和授权。管理员可见全部，成员只看自己的作品。共享额度显示每日免费生图额度、今日已用张数和 Flow 视频余额。
- App 内打开同域工作台处理生成参数、分镜、确认、运营和发布。快捷入口 `/?create=clip` 只选择创作模式，支持 image、clip、puff 和 cards。链接不会自动提交。只有用户主动点击外部主页或作品链接时才交给系统打开。
- 平台凭据、Flow 和 Grok 的浏览器资料、视频生成和发布任务均留在 Mini。App 不对制作、发布操作进行自动重试。提交后断网时先查作品库与回执。

## 开发和验证

从仓库根目录运行以下命令。使用带有 iOS SDK 和相应模拟器的 Xcode，工程采用 Xcode 16 及以上支持的同步文件夹。

```sh
npm test
xcrun swiftc ios/Studio/StudioData.swift ios/Tests/main.swift -o /tmp/studio-model-tests
/tmp/studio-model-tests
xcodebuild -project ios/Studio.xcodeproj -scheme Studio -configuration Debug \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
xcodebuild -project ios/Studio.xcodeproj -scheme Studio -configuration Release \
  -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

如需在模拟器中运行，打开工程并选择 iPhone 模拟器，按运行。默认连接正式工作台。测试环境请在构建配置中覆盖 STUDIO_HOST_NAME，仅填写 HTTPS 主机名，并匹配后端 STUDIO_ORIGIN。检查已有作品和分镜页面即可，生成和发布都会产生实际操作。

## 真机与分发

在 Xcode 的 Studio target 选择 Signing & Capabilities，绑定有权限的 Team，核对 Bundle Identifier（当前为 `cn.danghb.studio`）后再签名。无签名构建只能验证编译。先在一台真机上验证，再考虑通过 [TestFlight](https://developer.apple.com/testflight/) 向家人分发。证书、描述文件和私有配置不提交到仓库。

真机验收应覆盖登录码输入与换号隔离、前后台恢复、相册参考图、相机权限、长分镜编辑、生成确认取消、双语回听、保存原片、外部主页、发布确认取消，以及弱网后核查任务状态。实际消耗生成额度和向平台发布需要单独确认。
