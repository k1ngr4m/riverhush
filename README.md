# 听河 · Riverhush

与 AI 对弈，让每一手都有收获。

**`riverhush` 在终端与 LLM 打德州，`riverhush web` 启动并打开网页对战、学习和复盘。**

Node.js 24.9+，没有第三方运行依赖，不需要 Python、构建前端或单独安装数据库。

## 全局安装

在项目目录中执行：

```sh
npm pack
npm install -g ./riverhush-1.0.0.tgz
```

安装后可在**任意目录**运行：

```sh
riverhush         # 终端对战
riverhush web     # 启动本地网页并打开浏览器
```

也可以 `npm install -g .` 链接本地开发目录。打包安装则不依赖原项目目录，移动或删除项目后命令仍然可用。安装包只包含程序、网页和公开配置模板，不包含你的密钥、个人配置或对战记录。本项目尚未发布到 npm registry。

## 数据与原版本迁移

配置固定保存在 `~/.riverhush/config.json`，牌库默认 `~/.riverhush/data/poker.sqlite3`。工作目录、升级或重新安装不会改变数据位置。

旧版本数据可直接导入，无需 Python：

```sh
riverhush migrate /absolute/path/to/riverhush
```

迁移会保留手牌、未完成对局、笔记、收藏和原模型配置，密钥文件路径转换为绝对路径。原文件保持不变；相同 ID 的已有记录不会被覆盖。已有目标配置时也不会覆盖它。

可以通过 `RIVERHUSH_HOME` 环境变量或 `--home /目录` 指定另一套配置和牌库；对战和网页要使用同一个数据目录。

## 终端对战

```sh
riverhush --opponent deepseek
riverhush --opponent practice    # 离线陪练，无需密钥
riverhush --hands 10
riverhush --resume
riverhush models
```

不传 `--opponent` 时使用配置中的 `default_opponent`。迁移后沿用原来的默认对手；新安装模板默认离线陪练。

| 输入 | 动作 |
| --- | --- |
| `f` / `fold` | 弃牌 |
| `x` / `check` | 过牌 |
| `c` / `call` | 跟注 |
| `r 12` / `raise 12` | 本轮加注**至** 12 筹码 |
| `a` | 合法时全押 |
| `q` / Ctrl+C | 保存当前对局并退出 |

**输入单位是整数筹码。** 默认 1 BB = 2 筹码，`r 12` 是加注至 6 BB。每次行动显示合法动作和加注范围，空回车不会自动下注。每个动作后同步保存，中断后用 `riverhush --resume` 继续。

支持 2–9 人无限注德州（默认 2 人）、100 BB、小盲 1 / 大盲 2、每手重置筹码、按钮轮换，无抽水和前注。支持多人行动顺序、短额全押与重新加注限制、主池和边池分别结算、超额筹码返还、平分底池和最佳五张牌比较。同一个牌库只推进一手未完成对局；终端对局与网页下注共用互斥锁，网页仍可查看记录。结束后可查看对手底牌，包括弃牌结束的手牌。

## 模型与策略

在 Web「模型与策略」点击「添加模型」或卡片上的「配置对手」，直接填写 API 地址、模型名称、密钥文件路径 / 环境变量、超时和策略提示；勾选「设为默认对手」后，直接运行 `riverhush` 即可使用。生成参数和完整 JSON 保留在高级选项中。也可编辑 `~/.riverhush/config.json`。新启动的对局读取最新配置；续局沿用保存的模型名和策略。

「策略预设」提供偏 GTO、紧凶 TAG、松凶 LAG、跟注站、极紧型 Nit、疯狂型 Maniac、剥削型、短筹码型、特定弱点型。选择会填入策略提示，可继续自定义，保存后 CLI 和网页的新对局都会使用。不会改动模型连接或牌桌筹码。本地离线陪练不支持这些 LLM 提示词预设；剥削型目前只基于本手已提供的信息，短码训练可在完整配置中将 `stack_bb` 调为 20。

模板见 [config.example.json](config.example.json)，内置 `practice`、`deepseek`、`llm`、`local`。可添加多个配置，每次选择其中一个对手。

- `base_url`：模型 API 前缀，程序追加 `/chat/completions`。
- `model`：供应商提供的模型 ID。
- `strategy`：独立策略提示，内置 LLM 默认偏 GTO，可改成紧凶、松凶或自定义训练策略。
- `api_key`：可直接填写密钥字符串，留空则使用其他密钥来源。
- `api_key_env`：密钥环境变量**名称**，例如 `DEEPSEEK_API_KEY`。
- `api_key_file`：可选密钥文件路径；相对路径以配置文件所在目录为基准。优先级：非空环境变量 → 非空 `api_key` → 密钥文件。
- `timeout_seconds`：1–120 秒。超时或非法输出由本地策略执行当次动作，并明确标记「备用」。
- `parameters`：按供应商支持程度填写 `temperature`、`max_tokens` / `max_completion_tokens`（二选一）、`reasoning_effort`、`thinking`、`response_format`。

DeepSeek 模板使用 `https://api.deepseek.com` 和 `deepseek-flash`。密钥文件支持纯密钥，或带有唯一一条 `sk-` 密钥的多行说明。文件内容只作为文本读取，不会执行。也可以在 `~/.riverhush/config.json` 的 `opponents.deepseek` 中直接添加：

```json
"api_key": "sk-你的密钥"
```

网页返回的密钥显示为 `••••••••`，保存其他配置时会保留原值；在完整 JSON 中填写新值可替换，设为 `""` 或删除字段可清除内联密钥。自动保存的配置文件权限为仅当前用户可读写。

本地模型模板使用 `http://127.0.0.1:11434/v1`，需先启动相应模型服务并填写已安装模型名称。没有鉴权的本机服务可将 `api_key_env` 留空，不配置 `api_key_file`。

模型只看到自己的手牌、当前公共牌、筹码、公开历史和合法动作，不能看到你的底牌或剩余牌堆。摘要在对局完成后供复盘查看。每次行动只调用一次 API，不自动重试，也不会保存原始错误响应或密钥。

**偏 GTO 是策略倾向，不是精确均衡保证。** `practice` 使用固定平衡启发式，其文字策略字段仅作说明。复盘权益使用均匀随机对手范围，不能代替求解器。

## 网页对局与复盘

```sh
riverhush web
riverhush web --port 8090
riverhush web --no-open          # 只启动，不打开浏览器
```

默认地址 `http://127.0.0.1:8080`，仅本机可访问。保持这个终端运行；Ctrl+C 停止服务。再次执行 `riverhush web` 会打开已经运行的工作台。

打开网页默认进入「开始对局」。选择已配置的模型，点击「开始对局」，即可过牌、跟注、弃牌或加注；加注框填写本轮总投入筹码，「填入全押」只填入金额，点击「加注」才会提交。模型思考时按钮禁用。每一步自动保存，刷新或重启后可继续，CLI 留下的手牌也可在网页续局。结束后点击「复盘这一手」，或开始下一手（按钮轮换）。

网页包含对局筛选、统计、逐步回放、阶段跳转、隐藏底牌、行动摘要、收藏笔记、JSON 导出、169 种起手牌学习表和赔率计算器。终端完成对局后点击「刷新数据」。`←` / `→` 切换节点，空格播放。

决策分析只使用该玩家当时可见的信息，进行 1,000 次模拟，展示摊牌权益、底池赔率、SPR 和参考动作。最大抽样误差约 ±3 个百分点（95%）；范围假设和权益实现率误差不在其内。不提供虚构的精确 EV 损失或 GTO 得分，也未导入 EasyGTO 的付费数据。

```sh
riverhush demo --hands 12 --seed 42    # 无 API 调用的演示数据
riverhush export hands.json          # 不覆盖同名文件
```

演示数据不计入个人战绩。导出不包含剩余牌堆或未结束对局的对手底牌；续局和完整备份请保留 SQLite 数据库。

## 开发与检查

```sh
npm test
npm start
npm run web
```

测试覆盖牌型和行动顺序、下注校验、1,000 手随机对局筹码守恒、全押结算、持久化续局、旧数据迁移、模型端点模拟、隐藏信息、CLI 跨目录运行，以及 Web 启动和保存。测试不调用外部 API。

运行时使用 Node.js 自带的 [SQLite](https://nodejs.org/download/release/v24.9.0/docs/api/sqlite.html)，部分 Node 版本会显示其试验性提示。全局命令由 npm 的 [bin 字段](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#bin) 安装。

网络使用供应商的 [Chat Completions 协议](https://api-docs.deepseek.com/api/create-chat-completion/)，保留 TLS 验证，支持系统 CA 和代理环境变量。历史列表目前整库读取，约一万手后再增加索引分页。

### 自定义牌桌人数

运行 `riverhush --players 6` 开始 6 人桌：你占一个座位，其余 5 位电脑分别决策。网页在「你的牌桌」中选择 2–9 人后开始对局；当前手牌结束后可以更改人数。所有电脑使用所选模型及策略，各自只能看到自己的底牌和公开信息。

在 `~/.riverhush/config.json` 设置 `"players": 6` 可更改默认人数；旧配置未填写时仍为 2 人。续局保留原有人数。多人记录可以逐步复盘，显示各座位的行动、弃牌状态和边池获胜者。学习页的翻前范围表仍是标注的双人示例，不能当作多人桌求解结果。

重新加注采用 [Poker TDA 第 47 条](https://www.pokertda.com/view-poker-tda-rules/)的逐玩家判断：不足一次完整加注的短额全押不会重开已行动玩家的加注权限；累计达到完整加注时可以重开。

项目已更名为 **听河 · Riverhush**，命令为 `riverhush` / `riverhush web`。新安装默认使用 `~/.riverhush`；旧安装若仅存在 `~/.riverroom`，会继续读取旧数据目录，也兼容旧的 `RIVERROOM_HOME` 环境变量。
