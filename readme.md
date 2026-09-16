# koishi-plugin-emojiluna-plus

## 📌 重要公告
请务必阅读：
- 本仓库是 [ChatLunaLab/emojiluna](https://github.com/ChatLunaLab/emojiluna) 的 fork，fork 基线为 `1.3.3`（commit `0a1f33d`），包名改为 `koishi-plugin-emojiluna-plus`，版本号从 `0.0.1` 重新计。
- `koishi-plugin-emojiluna` 与 `koishi-plugin-emojiluna-plus` **只能启用其中一个**：两者提供同名 Koishi 服务 `emojiluna` 与控制台事件 `emojiluna/*`，同时启用会互相覆盖。包名本身不冲突。

## 项目介绍 (Project Introduction)

### 中文
这是一个为 Koishi 机器人框架开发的**智能表情包管理插件**：自动从群聊与私聊收集表情包，交给 ChatLuna 视觉模型完成分类、命名与打标，并提供分类标签管理、检索、文件夹批量导入、WebUI 管理界面与 HTTP 接口。相对上游，本 fork 重写了自动获取链路。

### English
This is an **intelligent meme management plugin** developed for the Koishi bot framework. It automatically collects memes from group chats and private messages, utilizes the ChatLuna vision model for classification, naming, and tagging, and offers features such as tag management, search capabilities, batch folder imports, a WebUI management interface, and an HTTP API. Compared to the upstream version, this fork features a rewritten automatic acquisition pipeline.

## 项目仓库 (Repository)
- GitHub: `https://github.com/Minecraft-1314/koishi-plugin-emojiluna-plus.git`
- Issues: `https://github.com/Minecraft-1314/koishi-plugin-emojiluna-plus/issues`

## 核心指令 (Core Commands)

| 指令 (Command) | 说明 (Description) | 示例 (Example) |
|----------------|--------------------|----------------|
| `emojiluna.get <name>` | 按名称、标签、分类或 ID 取图 | `emojiluna.get 派蒙吃惊` |
| `emojiluna.add <name>` | 添加表情包，支持 `-c 分类`、`-t 标签`、`-n 不分析` | `emojiluna.add 测试 -c 动物萌宠 -t 猫,可爱` |
| `emojiluna.list` | 列表，支持 `-c -t -l -o -T` | `emojiluna.list -c 动物萌宠 -l 5` |
| `emojiluna.search <keyword>` | 关键词搜索，支持 `-l -o -T` | `emojiluna.search 柴犬 -l 5` |
| `emojiluna.delete <id>` | 删除指定表情包 | `emojiluna.delete 3f2a…` |
| `emojiluna.wipe -y` | 清空全库，必须显式确认 | `emojiluna.wipe -y` |
| `emojiluna.info` | 库存、AI 与自动获取概览 | `emojiluna.info` |
| `emojiluna.category.add / list / delete / update / cleanup` | 分类管理，删除可用 `-e` 连带删图 | `emojiluna.category.list -l 20` |
| `emojiluna.tags.list / update / cleanup` | 标签管理 | `emojiluna.tags.update <id> 猫,搞笑` |
| `emojiluna.ai.categorize / analyze <id> / retry` | 批量分类、单图分析、重试失败任务 | `emojiluna.ai.retry` |
| `emojiluna.auto.status` | 自动获取运行状态与拦截统计 | `emojiluna.auto.status` |
| `emojiluna.auto.probe [-s]` | 逐闸门判定当前或引用消息中的图片，默认试运行 | `emojiluna.auto.probe -s` |
| `emojiluna.auto.toggle [state]` | 运行时临时开关，取值 on / off / auto | `emojiluna.auto.toggle off` |
| `emojiluna.auto.reset` | 清零统计、限流与调试日志 | `emojiluna.auto.reset` |
| `emojiluna.debug [-l]` | 回看调试日志环形缓冲 | `emojiluna.debug -l 30` |

## 自动获取行为 (Auto Collect Behaviour)

判定顺序如下，任一步不通过即拦截并计数，可在 `emojiluna.auto.status` 的“拦截”行查看：

1. **生效范围**：群聊看 `collectGroup` 与 `groupScope`，私聊看 `collectDirect`。
2. **取图**：依次尝试元素的 `url`、`src`、`file`、`path` 属性。
3. **格式**：按文件魔数校验，非图片直接拒绝。
4. **大小与分辨率**：`minEmojiSize`、`maxEmojiSize`、`minEdgePixels`。
5. **内容去重**：sha256 命中内存缓存或数据库即拦截。
6. **频次**：`autoCollectMode` 为“频次达标后收集”时要求窗口内达到 `emojiFrequencyThreshold` 次。
7. **感知去重**：多帧抽样 + 均值哈希 + 差值哈希 + 亮度对比度惩罚，超过 `similarityThreshold` 视为同一张图。
8. **AI 类型过滤**：`enableImageTypeFilter` 开启时调用模型判定类型，超时或无模型按 `aiFilterFallback` 兜底，结果按内容哈希缓存。
9. **库存与限流**：`maxEmojiCount`、按会话的 `groupAutoCollectLimit`、全局 `globalDayLimit`。
10. **入库**：写入存储目录，打上 `自动获取` 与 `群:<群号>` 或 `私聊` 标签，并按 `autoAnalyze` 排队 AI 命名打标。

支持的图片来源：`http(s)://`、本地绝对路径（`C:\…\x.jpg`、`/data/x.png`）、`file://`、`data:` URI、`base64://` 内联；元素缺少这四个属性时按取图失败拦截。

## 配置项说明 (Configuration)

### 基础设置 (Basic Settings)
| 配置项 (Config) | 类型 (Type) | 默认值 (Default) | 说明 (Description) |
|----------------|-------------|-------------------|---------------------|
| `maxEmojiCount` | number | 100 | 表情包库存上限，自动获取与上传都受限于此值 |
| `maxFileSize` | number | 4 | 单个文件大小上限，单位 MB |
| `selfUrl` | string | 空 | 服务器地址，用于生成表情包外链 |
| `storagePath` | path | `./data/emojiluna` | 存储目录，相对应用根目录解析 |
| `categories` | string[] | 10 个预设 | 预定义分类 |
| `autoCategorize` | boolean | true | 启用 AI 自动分类 |
| `autoAnalyze` | boolean | true | 启用 AI 信息解析，含命名、标签与描述 |
| `autoCollect` | boolean | false | 启用自动获取表情包 |
| `collectGroup` | boolean | true | 群聊也自动获取 |
| `collectDirect` | boolean | true | 私聊也自动获取 |
| `groupScope` | string | 所有群 | 取值：所有群、仅白名单群、排除黑名单群 |
| `triggerWithName` | boolean | false | 消息文本命中表情包名时自动发图 |

### 提示词与注入 (Prompts & Injection)
| 配置项 (Config) | 类型 (Type) | 默认值 (Default) | 说明 (Description) |
|----------------|-------------|-------------------|---------------------|
| `categorizePrompt` | textarea | 见预设 | 分类提示词，占位符 `{categories}` |
| `analyzePrompt` | textarea | 见预设 | 解析提示词，占位符 `{categories}` |
| `imageFilterPrompt` | textarea | 见预设 | 图片类型过滤提示词 |
| `injectVariablesPrompt` | textarea | 见预设 | ChatLuna 变量注入提示词，占位符 `{emojis}` |
| `injectVariables` | boolean | true | 注入 `{emojis}` 变量，需要启用后端服务器 |
| `injectVariablesLimit` | number | 50 | 注入的表情包数量 |

### API 配置 (API Settings)
| 配置项 (Config) | 类型 (Type) | 默认值 (Default) | 说明 (Description) |
|----------------|-------------|-------------------|---------------------|
| `backendServer` | boolean | false | 启用 HTTP 接口，WebUI 批量上传依赖它 |
| `backendPath` | string | `/emojiluna` | HTTP 接口前缀 |
| `uploadToken` | string | 空 | 上传接口令牌，留空时自动生成，仅控制台可用 |
| `folderImportRoots` | string[] | `[]` | 允许扫描导入的服务端目录前缀，为空表示不限制 |

### 性能与并发 (Performance & Concurrency)
| 配置项 (Config) | 类型 (Type) | 默认值 (Default) | 说明 (Description) |
|----------------|-------------|-------------------|---------------------|
| `model` | dynamic | 空 | ChatLuna 模型，列表由 chatluna 注入 |
| `batchSize` | number | 6 | 上传与分析的批量处理大小 |
| `aiConcurrency` | number | 3 | AI 分析并发数 |
| `AIBatchDelay` | number | 300 | AI 任务派发间隔，单位毫秒 |
| `AIMaxAttempts` | number | 3 | AI 任务最大重试次数 |
| `AIRequestTimeout` | number | 90000 | 单次 AI 请求超时，单位毫秒 |
| `AIBackoffBase` | number | 1000 | AI 重试退避基数，单位毫秒 |

### 自动获取配置 (Auto Collect Settings)
| 配置项 (Config) | 类型 (Type) | 默认值 (Default) | 说明 (Description) |
|----------------|-------------|-------------------|---------------------|
| `minEmojiSize` | number | 10 | 最小体积，单位 KB |
| `maxEmojiSize` | number | 2 | 最大体积，单位 MB |
| `similarityThreshold` | slider | 0.9 | 感知相似度阈值 |
| `whitelistGroups` | string[] | `[]` | 白名单群号 |
| `blacklistGroups` | string[] | `[]` | 黑名单群号 |
| `autoCollectMode` | string | 立即收集 | 取值：立即收集、频次达标后收集 |
| `emojiFrequencyThreshold` | number | 3 | 频次模式下窗口内的发送次数阈值 |
| `frequencyWindow` | number | 10 | 频次统计窗口，单位分钟 |
| `minEdgePixels` | number | 0 | 图片最短边像素下限，0 表示不限制 |
| `fetchTimeout` | number | 20000 | 拉取图片超时，单位毫秒 |
| `allowLocalPaths` | boolean | true | 允许读取适配器给出的本地图片路径 |
| `localPathRoots` | string[] | `[]` | 允许读取的本地目录前缀，为空表示不限制 |
| `autoCollectQueue` | number | 2 | 自动获取后台并发数 |
| `autoCollectQueueSize` | number | 64 | 自动获取后台队列上限，超出丢弃并计数 |
| `globalDayLimit` | number | 1000 | 全局每天自动获取上限，0 表示不限制 |
| `groupAutoCollectLimit` | dict | `{}` | 按群覆盖每小时与每日上限，默认 20 与 100 |
| `autoCollectCategory` | string | 其他 | 自动获取入库时的初始分类 |
| `autoCollectNameTemplate` | string | `自动获取_{date}_{index}` | 自动获取入库名称模板，变量见下 |
| `enableImageTypeFilter` | boolean | true | 启用 AI 图片类型过滤 |
| `acceptedImageTypes` | string[] | 表情包、贴纸、梗图、漫画、动漫图片、宠物图片、艺术作品 | 允许自动获取入库的图片类型 |
| `aiFilterTimeout` | number | 20000 | AI 图片类型过滤超时，单位毫秒 |
| `aiFilterFallback` | string | 接受 | 兜底策略，取值：接受、拒绝 |

### 调试配置 (Debug Settings)
| 配置项 (Config) | 类型 (Type) | 默认值 (Default) | 说明 (Description) |
|----------------|-------------|-------------------|---------------------|
| `debug` | boolean | false | 输出调试日志 |
| `debugOnly` | string | 全部 | 取值：全部、自动获取、AI调用、HTTP接口、服务内部 |
| `logLimit` | number | 200 | 调试日志环形缓冲条数 |

## 名称模板变量 (Name Template Variables)

> 用于 `autoCollectNameTemplate`。

| 变量 (Variable) | 说明 (Description) |
|----------------|--------------------|
| `{date}` | 年月日，形如 20260915 |
| `{time}` | 时分秒，形如 153012 |
| `{sender}` | 发送者昵称，缺省回退到 ID |
| `{chat}` | 群号，私聊时为 direct |
| `{index}` | 递增序号 |

## 项目贡献者 (Contributors)

| 贡献者 (Contributor) | 贡献内容 (Contribution) |
|----------------------|-------------------------|
| ChatLunaLab | 上游 emojiluna 全部原始功能 (Original upstream work) |
| Minecraft-1314 | fork 改造 (Fork) |

（欢迎通过 Issues 或 PR 加入贡献者列表）

## 许可协议 (License)

本项目采用 MIT 许可证，详情参见 [LICENSE](LICENSE) 文件。
This project is licensed under the MIT License, see the [LICENSE](LICENSE) file for details.

## 支持我们 (Support Us)

如果这个项目对您有帮助，欢迎点亮右上角的 Star ⭐ 支持我们！
If this project is helpful to you, please feel free to star it in the upper right corner ⭐ to support us.
