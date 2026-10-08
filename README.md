# 听河 · Riverhush

与 AI 对弈，让每一手都有收获。

**`riverhush` 在终端与 LLM 打德州，`riverhush web` 启动并打开网页对战、学习和复盘。**

Node.js 24.9+。Web 使用 Next.js / React、Tailwind CSS 4.3.3 和 Lucide 图标，构建为静态页面，由现有 Node API 服务提供。发布包包含构建产物，使用者不需要构建前端或单独安装数据库。

## 全局安装

发布到 npm 后可在任意目录执行：

```sh
npm install -g @k1ngr4m/riverhush
```

也可以在项目目录打包安装：

```sh
npm ci
npm pack
npm install -g ./k1ngr4m-riverhush-1.2.0.tgz
```

安装后可在**任意目录**运行：

```sh
riverhush         # 终端对战
riverhush web     # 启动本地网页并打开浏览器
```

也可以 `npm install -g .` 链接本地开发目录。打包安装则不依赖原项目目录，移动或删除项目后命令仍然可用。安装包只包含程序、网页和公开配置模板，不包含你的密钥、个人配置或对战记录。

## Docker 安装与部署

安装 Docker（含 Compose），克隆项目后启动，无需在宿主机安装 Node.js：

```sh
git clone https://github.com/k1ngr4m/riverhush.git
cd riverhush
docker compose up -d --build
docker compose logs -f
```

打开 <http://127.0.0.1:7006>。镜像使用 Node.js 24，以非 root 用户运行；配置与 SQLite 记录保存在命名卷 `riverhush-data`，账号与模型配置集中保存在 `/data/accounts.sqlite3`，用户牌局保存在 `/data/users/<账号 ID>/data/poker.sqlite3`。可以在网页「模型与策略」中配置模型，或通过高级完整 JSON 设置 `language` 等选项。

停止和更新：

```sh
docker compose down
git pull
docker compose up -d --build
```

`docker compose down` 保留数据卷；`docker compose down -v` 会删除配置和所有记录。部署默认只向宿主机回环地址发布端口，参见 [Docker 端口发布文档](https://docs.docker.com/engine/network/port-publishing/)。容器通过 `RIVERHUSH_HOST=0.0.0.0` 接收端口转发，本机直接运行仍默认监听 `127.0.0.1`。应用保留本机 Host 与请求来源校验；如需换成 8090，请同时将 Compose 端口改为 `127.0.0.1:8090:8090`，并给服务添加 `command: ["web", "--no-open", "--port", "8090"]`。

终端对战与网页使用同一数据卷，切换前先停止网页服务：

```sh
docker compose stop
docker compose run --rm riverhush play
# 继续已保存对局
docker compose run --rm riverhush --resume
# 恢复网页服务
docker compose up -d
```

也可不用 Compose，在项目目录直接构建运行（此示例显式使用 7006）：

```sh
docker build -t riverhush:local .
docker run -d --init --name riverhush \
  -p 127.0.0.1:7006:7006 \
  -v riverhush-data:/data riverhush:local web --no-open --port 7006
docker stop riverhush
docker rm riverhush
docker run --rm -it --init -v riverhush-data:/data riverhush:local play
```

直接运行示例的卷名与 Compose 自动加项目前缀的卷名不同，请固定使用一种方式管理数据。使用环境变量提供模型密钥时，将对应变量通过 Compose 的 `environment` 或 `docker run -e POKER_API_KEY` 传入；不要将密钥写入 Dockerfile。容器中的 `localhost` 指向容器自身，并非宿主机。

## Ubuntu 服务器与 SSH 对战

已安装 `/etc/systemd/system/riverhush.service` 的 Linux 服务器上，直接执行 `riverhush web` 会调用 `sudo systemctl start riverhush.service`（可能提示 sudo 密码），启动后即可关闭 SSH。端口、数据目录沿用服务配置；修改配置后执行 `sudo systemctl restart riverhush`。服务内部运行不会再次调用 systemctl。

systemd 模式不再需要 `web.env` 或 `web.json`。升级旧服务时，删除服务文件中的 `EnvironmentFile=/home/ubuntu/.riverhush/web.env` 和旧密码环境变量，再执行 `sudo systemctl daemon-reload`、`sudo systemctl restart riverhush`。本机前台模式仍使用自动生成的 `web.json` 识别运行端口。未安装 systemd 服务时，`riverhush web` 保持原来的前台启动方式；已安装服务但需要临时前台运行时使用 `riverhush web --foreground --port 7006 --no-open`，并先停止占用同一牌库的服务。

可以把程序、模型配置和全部对战记录放在服务器，电脑只负责 SSH 终端和浏览器显示。以下以 `ubuntu@49.235.23.27` 为例，服务器需已安装 Git 和 Docker Compose，且 `ubuntu` 用户有 Docker 使用权限。

在本机登录，然后在服务器部署：

```sh
ssh ubuntu@49.235.23.27
git clone https://github.com/k1ngr4m/riverhush.git
cd riverhush
docker compose up -d --build
```

已有项目目录时进入原目录更新即可。Web 在服务器后台运行，SSH 断开后仍可使用；Docker 启动后自动恢复未被手动停止的服务。配置和 SQLite 都保存在服务器的 Compose 数据卷内，更新容器不会清空数据。

### 在本机浏览器使用服务器 Web

在本机另开一个终端，建立 SSH 端口转发并保持连接：

```sh
ssh -N -L 127.0.0.1:7006:127.0.0.1:7006 -o ExitOnForwardFailure=yes ubuntu@49.235.23.27
```

打开 <http://127.0.0.1:7006>，看到的就是服务器上的 Web；模型请求、配置保存、对战和复盘都在服务器执行。访问权限复用 SSH 登录，不需要向公网开放 7006。当前应用校验 Host，因此转发时本地与服务器端口保持一致；若 7006 已占用，按上面的 Docker 部署说明把服务器与本地转发都改为 8090。

### 通过 SSH 终端对战

在服务器项目目录执行，CLI 与 Web 使用同一个数据卷：

```sh
docker compose stop riverhush
docker compose run --rm riverhush play
# 输入 q 保存退出；下次继续：
docker compose run --rm riverhush --resume
# 退出终端对战后重新启动 Web：
docker compose up -d
```

也可从本机直接打开服务器对战终端：

```sh
ssh -t ubuntu@49.235.23.27 'cd ~/riverhush && docker compose stop riverhush && docker compose run --rm riverhush play; cd ~/riverhush && docker compose up -d'
```

每个动作都会保存；意外断线后重新连接并执行 `--resume`。Docker 的 CLI 容器和 Web 容器切换使用，避免跨容器的进程锁冲突；同一套数据供一位真人与 AI 对战，不是多个真人联机牌桌。

### 直接通过服务器 IP 和端口访问

在服务器的项目目录创建 `.env`（已被 Git 忽略），填入以下内容：

```dotenv
RIVERHUSH_BIND=0.0.0.0
RIVERHUSH_PUBLIC_ORIGIN=http://49.235.23.27:7006
```

然后执行：

```sh
chmod 600 .env
docker compose up -d --build
```

在云服务器安全组允许 TCP 7006 入站；若启用了 UFW，也需允许该端口。打开 <http://49.235.23.27:7006>，在网页注册自己的账号并登录。每个账号独立保存牌桌、记录和模型配置。
HTTP 不加密登录密码和对战内容。长期公网使用应在 HTTPS 反向代理后访问，设置 `RIVERHUSH_PUBLIC_ORIGIN=https://你的域名`，让代理保留原始 Host，并将 `RIVERHUSH_BIND` 改回 `127.0.0.1`；也可使用上面的 SSH 隧道加密访问。

不用 Docker 时，在服务器安装 Node.js 24.9+ 后也可执行 `RIVERHUSH_HOST=0.0.0.0 RIVERHUSH_PUBLIC_ORIGIN=http://49.235.23.27:7006 riverhush web --no-open --port 7006`。账号数据位于服务器用户的 `~/.riverhush/users/`；不要与 Docker 数据卷混用。

## 用户注册与登录

Web 使用用户名和密码注册、登录，支持退出登录；不再使用 `RIVERHUSH_WEB_PASSWORD` 或浏览器 Basic Auth。用户名为 3–32 位英文字母、数字、横线或下划线（不区分大小写），密码为 12–128 个字符。注册后自动进入自己的工作空间，默认使用离线陪练。

账号、会话和所有用户的模型配置集中保存在 `~/.riverhush/accounts.sqlite3`；`user_configs` 表以 `user_id` 隔离配置，用户牌库继续保存在 `~/.riverhush/users/<账号 ID>/`。密码使用随机盐和 scrypt 哈希保存，登录会话有效期为 7 天，服务重启仍有效，退出立即撤销当前会话。HTTPS 部署会给 Cookie 添加 Secure 标记。备份时保留整个 `~/.riverhush` 目录。

用户在「模型与策略」填写自己的 API Key；网页账号不能读取服务器环境变量，支持公网 HTTPS 和内网 IP 的 HTTP/HTTPS 模型接口（10.x.x.x、172.16–31.x.x、192.168.x.x），例如 `http://10.1.41.51:1234/v1`。模型服务需能从运行 Riverhush 的服务器访问。旧版 CLI 数据和模型密钥保留在原目录，不会自动分配给第一个注册者。

SSH 登录服务器后，可使用网页账号的数据进行终端对战或导出（SSH 用户本身拥有这些本地数据的访问权限）：

```sh
riverhush --user alice
riverhush --user alice --resume
riverhush export hands.json --user alice
```

将旧版记录导入你已注册的账号：

```sh
riverhush migrate ~/.riverhush --user alice
```

迁移保留原数据，不覆盖账号的配置；请在网页重新填写自己的模型密钥。不传 `--user` 的 CLI 继续使用旧版数据目录。

## 真人好友房

打开网页侧栏「好友房」或 `/rooms`，使用各自账号登录。房主创建房间后分享邀请链接或 8 位房间码，2–9 位玩家入座并准备，再由房主开始。默认每次行动 **60 秒**，建房时可设为 10–300 秒。好友房使用训练筹码，独立于个人 AI 练习。

服务器校验每次行动并每秒同步牌桌；超时能过牌则过牌，否则弃牌。刷新或断线后从「好友房」返回原座位，断线不会暂停计时。服务重启会保存并暂停未结束牌局，仍在座的玩家确认继续后由房主恢复计时。

每手结算后筹码继承，所有人重新准备才能开始下一手。开局后座位固定；玩家离开仍会按时限完成本手。有人离开、需要新玩家加入或有人输光时，在当前手结束后由房主「重新开桌」，重置筹码并开放座位。房主主动离开时转交给仍在座的玩家。

对局中只显示自己的底牌；摊牌时公开未弃牌玩家的底牌。弃牌底牌和未摊牌赢家底牌不会自动公开。好友房历史、逐步回放和导出遵守相同规则，离开后仍可从历史房间查看本人参与的牌局。

共享房间和记录保存在 `RIVERHUSH_HOME/rooms.sqlite3`（默认 `~/.riverhush/rooms.sqlite3`），备份时和账号数据库一起保留。好友房由单个 Web 进程处理，不启动多个共享同一数据目录的服务实例。公网访问沿用上文的来源地址与端口配置；HTTPS 反向代理无需额外 WebSocket 设置。

### CLI 加入好友房

CLI 和网页可以在同一房间对战，不需要停止 Web 服务，也不需要本地访问服务器的数据库。使用现有网页账号，密码在终端交互输入且不回显、不保存。

```sh
# 从自己的电脑加入服务器上的房间
riverhush room A12BC34D --server http://49.235.23.27:7006 --user alice

# 创建好友房（行动时限默认 60 秒）
riverhush room create --server http://49.235.23.27:7006 --user alice

# 登录后自动返回当前好友房；没有房间时提示输入房间码或 create
riverhush room --server http://49.235.23.27:7006 --user alice

# 没有账号时，加 --register 创建账号；此后登录不再加该参数
riverhush room A12BC34D --server http://49.235.23.27:7006 --user alice --register
```

服务器地址也可以通过 `RIVERHUSH_SERVER` 环境变量设置。不指定时读取 `RIVERHUSH_PUBLIC_ORIGIN`，最后默认 `http://127.0.0.1:7006`，适合直接在已运行服务的 Ubuntu 上使用。建房可附加 `--players 6 --seconds 60 --small-blind 10 --big-blind 20 --stack 2500`。HTTP 连接沿用网页的传输方式；部署 HTTPS 后将 `--server` 改为相应 HTTPS 地址。

| 房间内输入 | 操作 |
| --- | --- |
| `ready` / `unready` | 准备 / 取消准备；重启暂停时用 ready 确认继续 |
| `start` / `resume` | 房主开局或开始下一手 / 恢复暂停牌局 |
| `f` / `x` / `c` | 弃牌 / 过牌 / 跟注 |
| `r 60` / `a` | 本轮加注至 60 筹码 / 合法时全押 |
| `status` / `history` | 刷新牌桌 / 查看当前房间的本人历史记录 |
| `export hands.json` | 导出当前房间本人参与的记录，不覆盖已有文件 |
| `reset yes` | 房主在手牌结束后重新开桌、重置筹码 |
| `leave yes` | 离开房间；进行中的手牌仍按时限自动行动 |
| `q` / Ctrl+C | 断开 CLI，保留座位；计时继续，重新登录可回到房间 |

牌桌每秒自动同步；网络恢复后重新获取状态，不自动重复提交未确认的下注。终端支持实时剩余秒数。好友房使用服务器身份和权限，`--user` 在此表示远程登录账号，不是读取本地账号数据。

## 数据与原版本迁移

无账号 CLI 的配置固定保存在 `~/.riverhush/config.json`，牌库默认 `~/.riverhush/data/poker.sqlite3`。工作目录、升级或重新安装不会改变数据位置。

旧版本数据可直接导入，无需 Python：

```sh
riverhush migrate /absolute/path/to/riverhush
```

迁移会保留手牌、未完成对局、笔记、收藏和原模型配置。原文件保持不变；相同 ID 的已有记录不会被覆盖。已有目标配置时也不会覆盖它。

可以通过 `RIVERHUSH_HOME` 环境变量或 `--home /目录` 指定另一套配置和牌库；对战和网页要使用同一个数据目录。

## 终端对战

```sh
riverhush --opponent deepseek
riverhush --opponent practice    # 离线陪练，无需密钥
riverhush --hands 10
riverhush --resume
riverhush models
```

在 `~/.riverhush/config.json` 顶层设置 `"language": "en"` 可将 CLI 对战提示、操作说明和结算切换为英文；`"zh"` 为中文，未配置时默认中文。续局也读取当前语言设置。对手名称和自定义策略保持配置原文，网页语言不受影响。

直接运行 `riverhush` 遇到未完成对局时，可输入 `d` 选择放弃，再输入 `yes` 二次确认，删除该手未完成记录并开始新局；放弃的手牌不计入战绩。回车、取消或关闭输入都会保留原对局，使用 `riverhush --resume` 继续。

不传 `--opponent` 时使用配置中的 `default_opponent`。迁移后沿用原来的默认对手；新安装模板默认离线陪练。

| 输入 | 动作 |
| --- | --- |
| `f` / `fold` | 弃牌 |
| `x` / `check` | 过牌 |
| `c` / `call` | 跟注 |
| `r 12` / `raise 12` | 本轮加注**至** 12 筹码 |
| `a` | 合法时全押 |
| `q` / Ctrl+C | 保存当前对局并退出 |

**输入单位是整数筹码。** 默认 1 BB = 20 筹码，`r 60` 是加注至 3 BB。每次行动显示合法动作和加注范围，空回车不会自动下注。每个动作后同步保存，中断后用 `riverhush --resume` 继续。

支持 2–9 人无限注德州（默认 2 人）、125 BB（2500 筹码）、小盲 10 / 大盲 20、每手继承上一手结算筹码（退出重启也保留），任一玩家输光后结束牌桌；CLI 用 `--new-session`、网页用「重置筹码，重新开桌」开启新桌、按钮轮换，无抽水和前注。支持多人行动顺序、短额全押与重新加注限制、主池和边池分别结算、超额筹码返还、平分底池和最佳五张牌比较。同一个牌库只推进一手未完成对局；终端对局与网页下注共用互斥锁，网页仍可查看记录。结束后可查看对手底牌，包括弃牌结束的手牌。

## 模型与策略

在 Web「模型与策略」先新增供应商，填写名称、API Base URL 和 API Key（免鉴权服务可留空），保存后点击「获取模型列表」选择添加，或手动填写模型 ID。获取列表不会自动启用全部模型。然后在「对手与策略」添加对手，选择供应商、已配置模型、超时和打法，可设为默认对手。删除仍被对手引用的供应商或模型前，须先调整对手配置。

网页和 `riverhush --user alice` 共用总库中的配置。密钥只保存在供应商处，浏览器返回圆点占位；不修改则保留，清空保存则删除。新账号只有本地陪练，不继承服务器模型密钥。旧账号的 `config.json` 首次读取时自动迁入总库，相同地址和密钥归并为一个供应商；原文件保留备份，迁移成功后不再读写其中的模型设置。迁移失败会报错并保留原文件。

无账号的 CLI 仍可编辑 `~/.riverhush/config.json`。新启动的对局读取最新配置；续局沿用保存的模型名和策略。

「策略预设」提供偏 GTO、紧凶 TAG、松凶 LAG、跟注站、极紧型 Nit、疯狂型 Maniac、剥削型、短筹码型、特定弱点型。选择会填入策略提示，可继续自定义，保存后 CLI 和网页的新对局都会使用。不会改动模型连接或牌桌筹码。本地离线陪练不支持这些 LLM 提示词预设；剥削型目前只基于本手已提供的信息，短码训练可在完整配置中将 `stack_bb` 调为 20。

无账号 CLI 模板见 [config.example.json](config.example.json)，内置 `practice`、`llm`、`local`。可添加多个配置，每次选择其中一个对手。

- `base_url`：模型 API 前缀，程序追加 `/chat/completions`。
- `model`：供应商提供的模型 ID。
- `strategy`：独立策略提示，内置 LLM 默认偏 GTO，可改成紧凶、松凶或自定义训练策略。
- `api_key`：可直接填写密钥字符串，留空则使用其他密钥来源。
- `api_key_env`：密钥环境变量**名称**，例如 `DEEPSEEK_API_KEY`。优先级：非空环境变量 → 非空 `api_key`。
- `timeout_seconds`：1–120 秒。超时或非法输出由本地策略执行当次动作，并明确标记「备用」。
- `parameters`：按供应商支持程度填写 `temperature`、`max_tokens` / `max_completion_tokens`（二选一）、`reasoning_effort`、`thinking`、`response_format`。两个 token 参数不做本地数值或类型校验，按 JSON 原值传递，由供应商接口判断是否有效。

DeepSeek 模板使用 `https://api.deepseek.com` 和 `deepseek-flash`。在 `~/.riverhush/config.json` 的 `opponents.deepseek` 中直接添加：

```json
"api_key": "sk-你的密钥"
```

网页返回的密钥显示为 `••••••••`，保存其他配置时会保留原值；在完整 JSON 中填写新值可替换，设为 `""` 或删除字段可清除内联密钥。自动保存的配置文件权限为仅当前用户可读写。

本地模型模板使用 `http://127.0.0.1:11434/v1`，需先启动相应模型服务并填写已安装模型名称。没有鉴权的本机服务可将 `api_key_env` 留空，将 `api_key` 留空。

模型只看到自己的手牌、当前公共牌、筹码、公开历史和合法动作，不能看到你的底牌或剩余牌堆。摘要在对局完成后供复盘查看。每次行动只调用一次 API，不自动重试，也不会保存原始错误响应或密钥。模型行动保存接口返回的 `usage`（输入、输出、总 token，以及供应商提供的思考和缓存明细）；响应已收到但动作解析失败时也保留用量。未收到用量时记为 `null`，历史记录不会补算。

**偏 GTO 是策略倾向，不是精确均衡保证。** `practice` 使用固定平衡启发式，其文字策略字段仅作说明。复盘权益使用均匀随机对手范围，不能代替求解器。

## CLI 的 Jev 决策助手

在网页「模型与策略 → Jev 决策助手」启用助手，填写 TypeSafe API Key 并保存。默认基础地址为 `https://api.typesafe.ai/v1`，模型为 `jev-latest`。

使用同一网页账号启动终端：`riverhush --user 用户名`（续局加 `--resume`；自定义数据目录需使用同一个 `--home`）。配置在 CLI 启动时读取，修改后需重新启动。轮到你行动时输入 `help`，即可获取推荐动作、整体判断置信度，以及按概率从高到低排列的全部候选动作（含不同加注金额），然后自行输入动作继续。候选动作概率与整体置信度是不同指标，都不是扑克胜率。

请求只发送你的手牌、公共牌、公开下注历史和合法动作，不发送对手底牌或牌堆。加注建议从最小加注、半池、满池和全押的合法候选中选择，数额表示本轮总投入筹码。置信度不是胜率，也不是 GTO 保证。未配置、超时或接口错误会显示提示，牌局保持原状。

不使用网页账号时，可在本地配置中填写 `jev`：

```json
"jev": {
  "base_url": "https://api.typesafe.ai/v1",
  "model": "jev-latest",
  "api_key": "",
  "api_key_env": "TYPESAFE_API_KEY",
  "timeout_seconds": 30
}
```

本地密钥优先从所指定的环境变量读取；网页账号使用表单保存的密钥。`"jev": null` 禁用助手。接口采用 [TypeSafe System One 协议](https://docs.typesafe.ai/introduction/quickstart)。

## 网页对局与复盘

```sh
riverhush web
riverhush web --port 8090
riverhush web --no-open          # 只启动，不打开浏览器
```

默认地址 `http://127.0.0.1:8080`，仅本机可访问。保持这个终端运行；Ctrl+C 停止服务。再次执行 `riverhush web` 会打开已经运行的工作台。

打开网页默认进入「开始对局」。选择已配置的模型，设置小盲、大盲和每人起始资金（新安装默认 10 / 20 / 2500，已有配置继续保留），点击「开始对局」，即可过牌、跟注、弃牌或加注；加注框填写本轮总投入筹码，「填入全押」只填入金额，点击「加注」才会提交。模型思考时按钮禁用。每一步自动保存，也可点击「暂存对局」后关闭页面，下次点击「继续当前对局」恢复原来的筹码、手牌和行动位置；刷新或重启后可继续，CLI 留下的手牌也可在网页续局。结束后点击「复盘这一手」，或开始下一手（按钮轮换）。

网页包含对局筛选、统计、逐步回放、阶段跳转、隐藏底牌、行动摘要、收藏笔记、JSON 导出、169 种起手牌学习表和赔率计算器。终端完成对局后点击「刷新数据」。`←` / `→` 切换节点，空格播放。

决策分析只使用该玩家当时可见的信息，进行 1,000 次模拟，展示摊牌权益、底池赔率、SPR 和参考动作。最大抽样误差约 ±3 个百分点（95%）；范围假设和权益实现率误差不在其内。不提供虚构的精确 EV 损失或 GTO 得分，也未导入 EasyGTO 的付费数据。

```sh
riverhush demo --hands 12 --seed 42    # 无 API 调用的演示数据
riverhush export hands.json          # 不覆盖同名文件
```

演示数据不计入个人战绩。导出不包含剩余牌堆或未结束对局的对手底牌；续局和完整备份请保留 SQLite 数据库。

## 开发与检查

```sh
npm ci
npm run build
npm test
npm start
npm run web
```

Web 源码在 `web/pages/`，样式入口为 `web/globals.css`；修改后运行 `npm run build` 并刷新浏览器。Next.js 静态导出位于 `web/out/`，`npm pack` 自动构建，Docker 使用多阶段构建。Next.js、React、Tailwind 和 Lucide 仅用于构建，运行时沿用原来的 Node 服务、账号校验与 SQLite。

登录/注册使用 React 状态与事件。练习、复盘、设置和好友房页面使用 JSX，暂时复用 `web/public/` 中的 DOM 控制器，保留现有业务行为；这些页面使用整页导航，不混用 React 状态与控制器管理同一动态区域。后续改动相应功能时，再逐块迁移其状态与渲染。

测试覆盖牌型和行动顺序、下注校验、1,000 手随机对局筹码守恒、全押结算、持久化续局、旧数据迁移、模型端点模拟、隐藏信息、CLI 跨目录运行，以及 Web 启动和保存。测试不调用外部 API。

运行时使用 Node.js 自带的 [SQLite](https://nodejs.org/download/release/v24.9.0/docs/api/sqlite.html)，CLI 会隐藏 SQLite 的试验性提示，避免打断输入；其他警告仍正常显示。全局命令由 npm 的 [bin 字段](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#bin) 安装。

网络使用供应商的 [Chat Completions 协议](https://api-docs.deepseek.com/api/create-chat-completion/)，保留 TLS 验证，支持系统 CA 和代理环境变量。历史列表目前整库读取，约一万手后再增加索引分页。

### 自定义牌桌人数

运行 `riverhush --players 6` 开始 6 人桌：你占一个座位，其余 5 位电脑分别决策。网页在「你的牌桌」中选择 2–9 人后开始对局；当前手牌结束后可以更改人数。各电脑座位可选择不同的已配置对手，各自使用对应模型和策略，只能看到自己的底牌和公开信息。

在 `~/.riverhush/config.json` 设置 `"players": 6` 可更改默认人数；旧配置未填写时仍为 2 人。续局保留原有人数。多人记录可以逐步复盘，显示各座位的行动、弃牌状态和边池获胜者。学习页的翻前范围表仍是标注的双人示例，不能当作多人桌求解结果。

重新加注采用 [Poker TDA 第 47 条](https://www.pokertda.com/view-poker-tda-rules/)的逐玩家判断：不足一次完整加注的短额全押不会重开已行动玩家的加注权限；累计达到完整加注时可以重开。

项目已更名为 **听河 · Riverhush**，命令为 `riverhush` / `riverhush web`。新安装默认使用 `~/.riverhush`；旧安装若仅存在 `~/.riverroom`，会继续读取旧数据目录，也兼容旧的 `RIVERROOM_HOME` 环境变量。

### 各座位对手与随机分配

`player_types` 引用 `opponents` 中已配置的对手标识，第一项固定为真人，其余依次对应 AI 1、AI 2 等。例如，已配置 `glm`、`claude`、`deepseek` 后：

```json
"players": 6,
"player_types": ["human", "glm", "claude", "deepseek", "random", "deepseek"]
```

每个座位使用该对手自己的 API 地址、模型、密钥和策略。`random` 从当前 `opponents` 中独立随机抽取一个对手（包括离线陪练，可以重复）；`"player_types": "random"` 表示所有电脑随机。`profile` 或未填写的电脑座位使用 `default_opponent`，CLI 的 `--opponent` 和网页「默认对手」可覆盖这个默认选择。数组最多 9 项，超过当前人数的项暂不使用。

随机结果、模型名和策略在开局时写入记录，续局不会重新抽取；连接参数与密钥从各自配置读取，密钥不写入对战记录。旧版按策略类型保存的手牌仍可续局。

网页「各座位对手」可以逐个选择或「全部随机」。紧凶、松凶、偏 GTO 等策略在「模型与策略」中为每个对手设置；它们不是 `player_types` 的取值，除非你恰好用这些名称作为对手标识。
