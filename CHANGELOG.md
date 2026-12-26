# Changelog

All notable changes to `uestc-cli` are documented in this file.

## [Unreleased]

- Windows 独立版安装向导支持选择安装位置、迁移旧版、按需创建快捷方式及独立保存账号配置和缓存。卸载保留个人数据。
- Windows 托盘按独立版或脚本版检查对应的正式版文件，可在确认后下载并校验 Windows 安装包，沿用原安装位置。

## [2.1.2] - 2026-12-25

- 手机端遇到学校 WebVPN 二次验证时，可在应用内按学校提供的方式完成确认。校方提供可用验证码时，优先显示短信、企业微信选项。微信确认返回 WebVPN 后，应用会核对连接状态，再继续同步课表和考表。取消或验证失败时保留已有安排。
- Android 沿用原签名，构建号为 20102。iOS 构建号为 6，真机包需自行签名。本版仅在 GitHub 发布。
- 校园 WebVPN 单独认证失败不再触发主账号静默重登。同步页区分 WebVPN 未连接和校园账号过期，可直接打开同步设置。切换连接方式后移除旧的 WebVPN 提示。

## [2.1.1] - 2026-12-25（未公开草稿）

- 修复手机端教务直连收到不完整的 HTTP 202 响应后只有报错、无法从首页继续同步的问题。可选择「用教务网页同步」或手动读取，保留部分成功的结果。只有网页同步成功才启用后续自动更新。
- Android 沿用原签名，构建号升至 20101。iOS 构建号升至 5。相关修复已包含在 2.1.2 中。

## [2.1.0] - 2026-12-25

- Windows、macOS、Linux、Android 和 iOS 共用新版校园控制台。补齐移动端总览的成电学堂待办，新增内置运行环境的 Linux x64 桌面包。
- 全局搜索按类别展示校园服务与搜索结果，支持键盘操作。学习资源、电费与一卡通、消费分类和宿舍缴费簿同步改版。
- 选课结果逐学期核对课表，单列课表未获取的记录。学业规划中心结合已选课和学分缺口生成建议，可选用 DeepSeek。
- 本版仅通过 GitHub 发布，iPhone 安装前需自行签名。

- 重构消息中心，六个分区独立切换。支持未读与星标快捷筛选、勾选后批量整理、宽屏消息速览和手机弹窗阅读。
- 修复本科教务系统使用「考试安排」作为时间列时，考表同步和网页导入失败的问题。
- 重构消费分析页，点选趋势图、分类、日期或商户可查看交易明细，支持搜索与分页。预算、年度报告及宿舍用电分区展示，适配深色模式、窄屏和减少动态效果。
- 成绩页分为课程成绩、成绩分析、绩点模拟和教务服务，支持按学期收起和展开、点击趋势图查看课程。优化窄屏成绩布局、深色图表及待修学分校验。
- 班车假日、日程和通知筛选等日期框共用校园日历。支持点击年月切换月份、键盘选日和一键回到今天，适配深色模式和窄屏。
- 校园充电站默认选择清水河并开启每秒刷新，记住手动选择的校区和刷新开关。离开页面时停止轮询，选择插座也会保留手动暂停状态。
- 校际班车用双向车票展示下一班、后续时刻及上车点，新增工作日与周末完整时刻表。七天通勤建议按日期展开，修复总览跳转，刷新时保留正在编辑的设置。
- 学业规划中心按模块层级区分编号底色，兼容半角和全角分隔符。
- 学业规划中心将学分进度和学校审核分开展示。支持实时反推目标绩点、按模块搜索和只看缺口，未修清单可直接切换筛选并编辑本机先修规则。
- 我的日程支持点选月历日期、按周查看每天的安排和跨月跳转。日历用色点区分课程、考试和个人日程，保留本机待办和日历导出。
- 校园充电站整合空闲插座、站点分布和地图筛选。密集位置可逐级放大，列表显示插座余量，切换站点时会忽略迟到的旧请求。

- 校园控制台按日常、学习、校园生活分组。宽屏默认显示侧栏，手机底栏显示四个常用页面和可搜索的全部服务。校际班车独立成页，日程、成绩、学习资源和消息中心支持页内直达。
- 总览将常用工具、校园数据、本周日程、学期与待办分区，支持切换日期和一键回到今天。保留已固定的页面、卡片排序、主题与减少动效偏好。
- Windows 托盘按用途分组，统一账号、同步、快捷键、动态与更新子页，桌面课表适配深色主题。保留高对比度与读屏模式的原生菜单。

- 同步时保留异常响应涉及的课表和考表，网页和 Windows 托盘按每张表的更新时间刷新。兼容精简考表、中文日期和点分消费日期，取消或作废的考试退出提醒、统计和导出，补全考场占用识别。
- 校园问答区分课程上下册和学期，按指定教学周、星期与当前时间查询，单列未通过门数。Android 返回键按层收起下拉菜单、确认框和父窗口。

- 更新校园控制台和 Windows 托盘的浅色主题与动效。消息来源筛选即时生效，弹窗下拉菜单支持键盘导航，下拉刷新区分成功、部分更新和失败，并增强深色模式下确认按钮的对比度。
- Windows 托盘的删除账号确认页分别列出将清除和会保留的内容，默认选中「取消」，删除主账号时单独提醒命令行也会退出。
- 新增「选课结果」。按学期核对本人选课日志和课表，支持分批刷新、查看多轮操作、筛选与本机粘贴核对。

- 重做 Windows 托盘快捷面板，支持分组操作、深浅色、显示器缩放、键盘导航和快捷键冲突提醒。
- 托盘可添加、删除和核对本机账号，按教务资料中的学号与姓名提示重复。全局快捷键可逐项编辑、停用和恢复默认。
- 隐私模式为电量和余额卡片添加锁形标识、遮挡圆点和隐藏提示，并收起隐藏提醒所占的空白。
- 校园问答改用可拖动的小助手入口，提供六项本地快捷查询、独立设置页和适配小屏的输入框。查询时保留未发送的草稿。
- Windows 启动器按屏幕缩放加载矢量原稿导出的多尺寸校徽，修复应用窗口任务栏图标模糊的问题。

## [2.0.0] - 2026-12-24

- Ship the Windows installer, signed Android APK and unsigned iOS IPA together on GitHub. No npm publication for this version.

- Recover scheduled academic checks on network reconnection, verify the desktop runtime before launch and adapt floating widgets to monitor scaling.
- Link grade notifications to courses, link semester trends to results and export filtered academic reports as PDF on desktop and mobile.
- Add pinned navigation, category credit progress and a shared personal data center with opt-in encrypted snapshots, selective removal and previewed file transfers.
- Cover Android content while the app is in the background. Keep desktop-only device keys separate from mobile and browser preferences.


- Require a fresh ticket on primary WeChat sign-in. Confirm the saved local session before refreshing or resuming background sync.

- Require HTTPS for authenticated campus and WeChat traffic, validate login responses, and prevent credentials from crossing redirects. Legacy network login now uses `UESTC_NET_PASSWORD` instead of the SSO variable.
- Rotate local sessions at sign-in, expire desktop sessions, bind login and mailbox actions to their browser, and check campus session health before refreshing. Add hidden MFA input and `--code-stdin`.
- Package a minimal mobile runtime without source maps and disable native WebView inspection in release builds.

- Distinguish incomplete HTTP 202 responses from explicit verification prompts on desktop and mobile. Stop both safely without overwriting cached schedules or replaying requests.

- Restore dashboard routes, term filters and calendar state. Locate upcoming lessons, switch to daily schedules on narrow screens and show separate academic sync results.
- Connect free periods and shuttle advice to the schedule. Add review progress, a degree planner, draft credit estimates and an account-specific change history.
- Add the unified message reader, reminder controls, spending and energy trends, and the UESTC training portal shortcut.
- Defer desktop feature bundles, version static assets, compress the live shell, and retain successful results when queries fail or are cancelled.

## [1.3.1] - 2026-12-18

- Prefer school WebVPN for desktop dashboard EAMS queries, with direct fallback on network unavailability. Other services retain their routes.
- Offer an explicit route change after direct verification. Preserve mobile in-app verification and existing user preferences.
- Build Apple release artifacts from the release tag alongside Windows and CLI packages.

## [1.3.0] - 2026-12-18

- Integrated course planning, conflict checks and encrypted per-account drafts.
- Added in-app MFA and a Windows WebView2 launcher with separate academic and campus service routes.
- Improved dorm power recovery and limited course actions to relevant pages.

## [1.2.0] - 2026-12-17

- **成电学堂 MOOC 全链路接入**：新增 `uestc mooc semesters / courses / todos / course <id>` 与今日简报待办提醒，支持课程、作业/考试 DDL 与课程公告只读同步。
- **图书馆实时座位与研修室接入**：新增 `uestc lib seats` 与 `uestc lib rooms`，通过官方 3 跳 IDAS CAS 认证与 WebVPN 只读查询清水河/沙河校区、楼层与分区实时空位。
- **本科教务 EAMS 扩展**：新增培养方案完成度审计（`uestc eams plan`）、全校开课与蹭课检索（`uestc eams courses`）、评教状态检测（`uestc eams eval`）、教材清单（`uestc eams textbooks`）、脱敏选课日志（`uestc eams elect-log`）、重修申请（`uestc eams restudy`）与欠费资助状态（`uestc eams payment`）。
- **融合门户与免认证公开公告源扩展**：新增办事大厅流程进度（`portal flows`）、门户新闻中心（`portal news`）、校园七日热文（`portal hot`）、全校应用检索（`portal apps`）、正版软件资源（`portal resources`）、官方校历同步与节假日标注（`calendar --sync` / `calendar --holidays`），以及免认证研究生院官网公告（`notice grad`）、成电新闻网公告与学术讲座（`notice lectures`）和学生邮箱只读命令行（`uestc mail`）。
- **控制台卡片升级与安全加固**：扩展 `#view-plan`、`#view-grade`、`#view-search`、`#view-inbox` 纯 DOM/无内联样式按需加载卡片；完成全面对抗性审查并加固 `runDoctor` 隔离探测、财务列白名单、外链签名剥离、`schema_changed` 严格断言、服务实例单例化及失败关闭守卫。

## [1.1.0] - 2026-12-17

- **教务同步与导入增强**：取消控制台强制 WebVPN，按账号加密保存直连/WebVPN 教务线路；正确处理 HTTP 202 安全校验与重复登录提示，在线受阻时支持直接从教务网页导入课表与考表；支持教学周内每 6 小时自动同步课表和考表。
- **全校自习室与空教室升级**：改用全校开课表查询未排课教室（修复默认自习室查询 403），自动排除已知考试、已批借用与教务公告考区，并支持本机标记临时占用。
- **会话过期态体验优化**：渐进加载阶段先核验统一身份认证状态，会话已过期或未登录时跳过必返 401 的实时模块请求，直接保留本地缓存、公开公告与顶部单条扫码恢复入口。
- **前端开发期 TS 编译与静态安全门禁**：引入开发期 `esbuild`（仅 `devDependencies`，发布包保持零运行时依赖）构建 `src/ui/client/` 严格类型前端模块，并在 `npm run typecheck` 中对完整在线/静态脚本运行 TypeScript 作用域与安全红线校验。
- **跨平台体验与生态同步**：新增 macOS 双击启动器 `scripts/campus-macos.command`；将 `skills/uestc-cli/SKILL.md` 同步升级至 `1.1.0`；`test/dashboard.test.ts` 支持自动探测本机 Chrome / Edge / Chromium 运行全量浏览器回归测试。

## [1.0.0]

- 新增独立成绩、日程和消费页面，支持首页布局、横幅、日课表、单双周对比、考试月历联动与通知批量收藏。
- 新增学科雷达、学期对比、单科绩点影响、分类学分规划、个人成绩报告、研究生教务只读查询和按课表推荐自习室。
- 新增跨校区通勤建议、消费年度报告、商户分类、宿舍缴费记录和离校用电提醒。
- 支持多账号配置、独立演示模式、离线控制台、本地记录加密备份和校园服务诊断。
- 增加 Windows x64 独立安装包构建脚本。托盘支持快捷键、账号切换、课表置顶和可选的启动同步与后台检查。

## [0.4.0]

- 新增智能复习排期、冲突避让、可选自动重排、专注计时和待办中心。
- 考表支持手动与定时只读核对、变更对照和桌面提醒，修复考试改期后复习进度失联。
- Windows 托盘支持桌面课表及可选加密队列恢复。修复同一时刻多个任务漏提醒。
- 修复跨年通知的年份推断和不规则采样导致的用电异常误报。

## [0.3.0]

- 首页优先显示本地数据，在线模块独立刷新和重试。修复余额警告滞后、跨日与休眠提醒、学期错配，支持校历校正。
- 新增学业统计、单科绩点模拟、学分进度、考试周复习任务、历史课表、单次调停补课、教务变更对比及高清图片。
- 通知支持跨页检索、截止时间、日程和附件管理，收件箱支持双栏阅读。
- 增加消费热力图、月度比较、流水 Excel、每日用电估算、异常提示及电费均摊。
- 支持系统或定时主题、快捷入口、配置备份、个人数据清理，以及可选的 Windows 托盘提醒和正式版更新。
- 拆分控制台视图，新增截图回归、学期匹配与托盘测试。

- 校内通知、群发消息、待办和学生邮箱未读邮件独立分页。连接学生邮箱后，阅读单封邮件可同步并核对真实已读状态。

- 首页支持检查登录状态、微信扫码恢复、按模块刷新和跨日更新。
- 新增个人日程、冲突提示、日历提醒、成绩与绩点分析、空教室收藏、校园卡消费分析和全局搜索。
- 新增学工部、竞赛和大创公告，支持正文检索、收藏、置顶及收件箱翻页。
- 新增卡片布局与主题偏好、隐私模式、桌面提醒和可选 Windows 托盘启动器。
- `eams sync` 默认同步全部类型考试，支持 `--type`，按学期和考试类型保存教务缓存。

## [0.2.0]

### Added
- 在线首页按登录账号显示姓名，新增教务处和学工部链接。
- 校园通知支持正文阅读与本地已读记录。群发消息支持查看详情、单条已读和跨页全部已读，后两项会同步至融合门户。
- 本学期考试可按北京时间筛选已考完和未考完场次，导出始终包含全部场次。

### Changed
- 控制台的课表、考表导出弹窗新增 CSV，默认选择 Excel，保留日历导出。
- 调整本地控制台五个视图的布局和配色，新增小屏底部导航、未读消息筛选及深浅色偏好记忆。
- 顶部导航和浏览器标签页随主题切换彩色、白色校徽，离线快照也包含两种版本。
- 总览和校际班车页每分钟按北京时间自动更新下一班车、候车分钟数和后续班次，离线快照保留导出时刻。

### Fixed
- 修复连堂课程色块只占单元格顶部的问题。课程按钮覆盖实际起止节次，重叠课程保留各自的时间范围。

## [0.1.0] - 2026-12-14

### Added
- **核心架构与零依赖 CLI**：基于 Node.js >= 20 标准库实现的 TypeScript ESM 命令行工具，注册 `uestc` 与 `uestc-cli` 双入口，支持全局安装与 `npx uestc-cli` 免安装运行。
- **统一身份认证与会话隔离**：实现 IDAS AES-CBC 密码加密、BFP 设备指纹、终端纯 TS ISO/IEC 18004 二维码微信扫码、MFA reauth 分步流程、`AES-256-GCM` + `scrypt` 加密会话存储（`0700/0600` 原子写入与祖先符号链接校验）以及跨账号切换自动隔离清理。
- **四通道安全 HTTP 与 WebVPN**：实现 `campus` / `wechat` / `power_gateway` / `portal_srun` 主机白名单、手动逐跳重定向、响应体上限、WebVPN AES-128-CFB 透明代理与两跳握手，以及子系统 20 分钟就绪复用和并发单飞去重。
- **成电今日一屏简报 (`uestc today`)**：聚合教学周、今日/明日课表、未结束考试倒计时、宿舍实时电费与 30 日趋势、一卡通、收件箱、在借图书、校内通知、下一班校车及智能告警，支持优雅降级与 `--offline`。
- **本地可视化校园控制台 (`uestc ui`)**：零依赖内置 Web 控制台，提供今日总览、7×12 冲突合并周课表、30 日电费 SVG 趋势图、OPAC 图书馆与教师实时检索、消息与校车时刻 5 个视图，支持深浅色切换及 `--export-html` 脱敏离线快照导出。
- **本科与研究生教务**：支持 `eams sync` 本地加密课表/考表离线缓存、双引擎课表解析与 `.ics` 导出、成绩/GPA/平时成绩、考表与 `.ics` 导出、学籍、空教室，以及研究生系统自适应解析。
- **校园生活与校园网**：融合门户公网直连电费与一卡通、365 天电量趋势预测、OPAC 书目检索与精确馆藏架位 `lib detail`、成电教师主页检索 `teacher search`、融合门户收件箱 `portal inbox`、清水河/沙河班车实时倒计时 `bus next`、校历及深澜 SRUN 7 种校园网接入。
- **多 Agent 技能分发与开源工程化**：提供标准 `skills/uestc-cli/SKILL.md`、多 Agent 自动安装脚本 `scripts/postinstall.mjs`（原生适配 DeepSeek Harness/DSH、Claude Code、Codex、Cursor、Antigravity、OpenClaw，支持 `--dsh` 与自定义 `DSH_HOME`）、跨平台 GitHub Actions CI/Release 流水线、`SECURITY.md` 与 `CONTRIBUTING.md`。
