import Head from 'next/head';
import Script from 'next/script';
import { Spade, History, BookOpen, SlidersHorizontal, Users } from 'lucide-react';

// ponytail: the DOM controller owns dynamic regions; migrate it before adding React state or client navigation here.
export default function Page() {
  return <>
    <Head><title>听河 · Riverhush</title></Head>

  <a className="skip" href="#main">跳转到内容</a>
  <aside className="sidebar">
    <a className="brand" href="/" aria-label="听河首页"><span className="brand-mark">r.</span><span>听河<small>RIVERHUSH</small></span></a>
    <div className="workspace-label">你的扑克工作台</div>
    <nav aria-label="主导航">
      <a className="nav" href="/rooms"><Users className="nav-symbol" aria-hidden="true" />好友房</a>
      <button className="nav active" data-page="play"><Spade className="nav-symbol" aria-hidden="true" />开始对局</button>
      <button className="nav" data-page="replay"><History className="nav-symbol" aria-hidden="true" />对局复盘<span className="nav-number" id="nav-count">0</span></button>
      <button className="nav" data-page="study"><BookOpen className="nav-symbol" aria-hidden="true" />策略学习</button>
      <button className="nav" data-page="settings"><SlidersHorizontal className="nav-symbol" aria-hidden="true" />模型与策略</button>
    </nav>
    <div className="sidebar-tip"><span className="tiny-label">PLAY. REFLECT. REPEAT.</span><p>终端与网页都能对局，<br />每一手自动存档。</p><button className="text-button start-cli">打开对局指南 ↗</button></div>
    <div className="sidebar-bottom"><span className="status-dot"></span>个人工作空间<small>对战记录保存在服务器</small></div>
  </aside>
  <main id="main">
    <header className="topbar"><div>工作空间 <span>/</span> <b id="breadcrumb">开始对局</b></div><div className="top-actions"><span className="local-label" id="account-name"></span><button id="logout" className="quiet">退出登录</button><button id="refresh" className="quiet">刷新数据</button></div></header>
    <div id="error" role="alert" hidden></div>
    <section id="page-play" className="page">
      <div className="page-heading"><div><h1>与模型对局</h1><p id="play-rules">双人无限注德州 · 训练筹码 · 每手自动保存</p></div><button className="secondary start-cli">CLI 对局指南 ↗</button></div>
      <div className="play-layout">
        <section className="panel replay" aria-label="当前牌局">
          <div className="panel-heading replay-heading"><div><span id="play-number" className="tiny-label">YOUR NEXT HAND</span><h2 id="play-match">选好对手，开始一手牌。</h2></div><span id="play-street" className="tag">等待发牌</span></div>
          <div id="play-opponents" className="opponents-grid" hidden></div><div id="play-table" className="table-scene">
            <div className="table-rim"></div>
            <div className="seat villain"><div className="seat-meta"><span id="play-villain-name">模型对手</span><span id="play-villain-position" className="position">BB</span></div><div id="play-villain-cards" className="cards"></div><div id="play-villain-stack" className="stack">— BB</div></div>
            <div className="community"><span className="pot-label">POT</span><div id="play-pot" className="pot">0 BB</div><div id="play-board" className="cards board"></div><div id="play-caption" className="table-caption">准备就绪，即可发牌</div></div>
            <div className="seat hero"><div id="play-hero-cards" className="cards"></div><div className="seat-meta"><span>你 <small>HERO</small></span><span id="play-hero-position" className="position">BTN / SB</span></div><div id="play-hero-stack" className="stack">— BB</div></div>
            <div id="play-turn" className="turn-badge">READY</div>
          </div>
          <div className="play-control-area">
            <p id="play-status" role="status">正在读取牌局…</p>
            <div id="play-actions" hidden>
              <div className="play-basic-actions"><button className="secondary" data-play-action="fold">弃牌</button><button className="secondary" data-play-action="check">过牌</button><button id="play-call" className="primary" data-play-action="call">跟注</button></div>
              <form id="play-raise-form"><label htmlFor="play-amount" id="play-raise-label">加注至（筹码）</label><div className="play-raise-input"><input id="play-amount" type="number" min="1" step="1" required /><button id="play-allin" className="secondary" type="button">填入全押</button><button className="primary" type="submit">加注</button></div><p id="play-raise-hint" className="fine"></p></form>
            </div>
            <div id="play-result" hidden><div id="play-result-text" className="settlement" role="status"></div><button id="play-review" className="secondary">复盘这一手 ↗</button></div>
            <p id="play-error" className="negative" role="alert"></p>
          </div>
        </section>
        <aside className="play-aside">
          <section className="panel play-setup"><div className="panel-heading"><h2>你的牌桌</h2><span className="tag">2–9 PLAYERS</span></div><label htmlFor="play-players">牌桌人数（含你）</label><select id="play-players"><option value="">使用配置人数</option><option value="2">2 人 · 你 + 1 位电脑</option><option value="3">3 人 · 你 + 2 位电脑</option><option value="4">4 人 · 你 + 3 位电脑</option><option value="5">5 人 · 你 + 4 位电脑</option><option value="6">6 人 · 你 + 5 位电脑</option><option value="7">7 人 · 你 + 6 位电脑</option><option value="8">8 人 · 你 + 7 位电脑</option><option value="9">9 人 · 你 + 8 位电脑</option></select><label htmlFor="play-small-blind">小盲（筹码）</label><input id="play-small-blind" type="number" min="1" max="10000" step="1" required /><label htmlFor="play-big-blind">大盲（筹码）</label><input id="play-big-blind" type="number" min="2" max="20000" step="1" required /><label htmlFor="play-starting-stack">起始资金（每人筹码）</label><input id="play-starting-stack" type="number" min="1" max="20000000" step="1" required /><label htmlFor="play-opponent">默认对手（用于 profile 座位）</label><select id="play-opponent"></select><p id="play-strategy" className="fine"></p><div className="seat-types-heading"><h3>各座位对手</h3><button id="play-random-types" className="text-button" type="button">全部随机</button></div><div id="play-player-types"></div><p className="fine">每个座位使用所选对手的模型、密钥和策略。随机从已配置对手中抽取，每手固定，可重复。默认座位配置可在「模型与策略」的高级配置中修改。</p><button id="play-start" className="primary" disabled>开始对局</button><button id="play-new-session" className="secondary" hidden>重置筹码，重新开桌</button><button id="play-resume" className="primary" hidden>继续当前对局</button><button id="play-save" className="secondary" hidden>暂存对局</button><button id="play-sync" className="text-button">刷新当前牌局</button><p className="fine">每步自动保存到你的账号；暂存后可关闭页面，下次点击「继续当前对局」。也可以在终端使用 riverhush --user 你的用户名 --resume 继续。</p></section>
          <section className="panel actions-panel"><div className="panel-heading"><h2>本手行动</h2><span className="muted">自动记录</span></div><div id="play-history" className="action-list"><p className="fine">发牌后显示行动记录</p></div></section>
        </aside>
      </div>
    </section>
    <section id="page-replay" className="page" hidden>
      <div className="page-heading"><div><h1>对局复盘</h1><p>回到决策发生的那一刻，理解你的选择。</p></div><div className="heading-actions"><a href="/api/export" className="button secondary">导出记录 ↗</a><button className="primary" data-page="play">＋ 开始网页对局</button></div></div>
      <div className="data-toolbar"><div className="segment" aria-label="数据来源"><button data-source="real">我的对局</button><button data-source="demo">演示对局</button></div><p id="data-description">加载本地牌库中…</p></div>
      <div className="stats" id="stats" aria-live="polite"></div>
      <div className="desk">
        <section className="hand-library panel" aria-label="手牌库">
          <div className="panel-heading"><h2>手牌库</h2><span id="hand-count" className="muted">0 手</span></div>
          <div className="library-filters"><input id="search" type="search" placeholder="搜索手牌 / 模型 / 编号" aria-label="搜索手牌" /><select id="filter" aria-label="筛选手牌"><option value="all">全部结果</option><option value="win">盈利</option><option value="loss">亏损</option><option value="star">已收藏</option><option value="unfinished">待续局</option></select></div>
          <div id="hands" className="hand-list"></div>
        </section>
        <section className="replay panel" aria-label="手牌回放">
          <div id="replay-empty" className="empty"><span className="empty-mark">♠</span><h2>从一手牌开始</h2><p>在网页或终端完成对局，回到这里逐步复盘。<br />也可以生成演示数据，先熟悉工作台。</p><code>riverhush</code><button className="secondary start-cli">查看启动指南</button></div>
          <div id="replay-content" hidden>
            <div className="panel-heading replay-heading"><div><span className="tiny-label" id="hand-number"></span><h2 id="match-name"></h2></div><button id="bookmark" className="quiet" aria-pressed="false">☆ 收藏</button></div>
            <div id="street-tabs" className="street-tabs" aria-label="跳转到阶段"></div>
            <div id="opponents" className="opponents-grid" hidden></div><div id="replay-table" className="table-scene">
              <div className="table-rim"></div>
              <div className="seat villain"><div className="seat-meta"><span id="villain-name"></span><span id="villain-position" className="position"></span></div><div id="villain-cards" className="cards"></div><div id="villain-stack" className="stack"></div></div>
              <div className="community"><span className="pot-label">POT</span><div id="pot" className="pot"></div><div id="board" className="cards board"></div><div id="table-caption" className="table-caption"></div></div>
              <div className="seat hero"><div id="hero-cards" className="cards"></div><div className="seat-meta"><span>你 <small>HERO</small></span><span id="hero-position" className="position"></span></div><div id="hero-stack" className="stack"></div></div>
              <div id="turn-badge" className="turn-badge"></div>
            </div>
            <div id="replay-pots" className="pot-results settlement" role="status" hidden></div><div className="replay-controls"><div className="control-buttons"><button id="prev" className="square secondary" aria-label="上一步">←</button><button id="autoplay" className="secondary">播放</button><button id="next" className="square secondary" aria-label="下一步">→</button></div><input id="step" type="range" min="0" defaultValue="0" aria-label="回放节点" /><span id="step-label" className="mono"></span></div>
            <div className="replay-options"><label><input type="checkbox" id="reveal" />显示对手手牌</label><span>← → 切换节点 · 空格播放</span></div>
            <div className="notes"><div className="panel-heading"><h2>复盘笔记</h2><span id="note-status" role="status" className="muted"></span></div><textarea id="note" rows="3" placeholder="当时给对手什么范围？这个尺寸想让哪些牌跟注？" aria-label="复盘笔记"></textarea><button id="save-note" className="secondary">保存笔记</button></div>
          </div>
        </section>
        <aside className="insights" aria-label="分析与行动线">
          <section className="analysis panel"><div className="panel-heading"><h2>决策透镜</h2><span className="tag">学习辅助</span></div><p className="muted analysis-intro">只看当时的信息，重新思考这一步。</p><div id="analysis-context"></div><button id="analyze" className="primary" disabled>分析此节点</button><div id="analysis-output" aria-live="polite"><p className="fine">均匀随机范围权益 + 底池赔率。<br />启发式建议，非 GTO 求解器。</p></div></section>
          <section className="actions-panel panel"><div className="panel-heading"><h2>行动线</h2><span className="muted">点击回到决策前</span></div><div id="actions" className="action-list"><p className="muted">选择一手牌查看行动</p></div></section>
        </aside>
      </div>
    </section>
    <section id="page-study" className="page" hidden>
      <div className="page-heading"><div><h1>策略学习</h1><p>从翻前结构到跟注赔率，把直觉变成可解释的决策。</p></div><span className="tag">HEADS-UP · 100 BB</span></div>
      <div className="study-layout"><section className="panel range-panel"><div className="panel-heading"><h2>BTN / SB 首入底池</h2><span className="tag">启发式示意</span></div><p className="muted">对子在对角线 · 同花在右上 · 非同花在左下</p><div id="range" className="range-grid" aria-label="169 种起手牌范围"></div><div className="range-legend"><span><i className="range-swatch high"></i>更多加注</span><span><i className="range-swatch mid"></i>混合策略</span><span><i className="range-swatch low"></i>更多跟入 / 弃牌</span></div><p className="fine">此表展示本地陪练的翻前首入底池混合权重。它不是 EasyGTO 数据或精确解算范围；LLM 会依据自己的策略提示独立决策。</p></section>
      <aside className="study-aside"><section className="panel range-detail"><span className="tiny-label">起手牌观察</span><h2 id="range-hand">AKs</h2><div id="range-mix"></div><p>位置让你在翻后最后行动。强牌可以建立底池，弱牌需要考虑可玩性；混合策略不代表每次都选同一个动作。</p></section><section className="panel calculator"><div className="panel-heading"><h2>底池赔率练习</h2></div><label>当前底池（含对手下注）<input id="calc-pot" type="number" min="1" defaultValue="10" step="any" /></label><label>你需要跟注<input id="calc-call" type="number" min="0" defaultValue="5" step="any" /></label><div id="calc-result" className="calc-result" aria-live="polite"></div><p className="fine">所需权益 = 跟注 /（当前底池 + 跟注）。这是无后续下注时的盈亏平衡点；翻后还要考虑权益实现率和反向隐含赔率。</p></section></aside></div>
      <section className="study-notes"><article><span>01 / 位置</span><h2>单挑，按钮也是小盲</h2><p>按钮翻前先行动，翻后最后行动。相同的手牌，在不同位置可以有不同的处理方式。</p></article><article><span>02 / 尺寸</span><h2>先问下注的目的</h2><p>价值下注希望更差的牌跟注；诈唬希望更好的牌弃掉。结合牌面、范围与剩余筹码选择尺寸。</p></article><article><span>03 / 复盘</span><h2>好决策也会输一手</h2><p>隐藏对手手牌，回到行动前写下你的假设。再看摊牌和摘要，区分决策质量与发牌结果。</p></article></section>
    </section>
    <section id="page-settings" className="page" hidden>
      <div className="page-heading"><div><h1>模型与策略</h1><p>供应商与模型仅对当前账号生效。先保存供应商，再选择模型并配置对手。</p></div></div>
      <section className="panel config-panel"><div className="panel-heading"><h2>CLI 设置</h2></div><label htmlFor="cli-language">终端语言</label><select id="cli-language"><option value="zh">中文</option><option value="en">English（英文）</option></select><p className="fine">选择后自动保存，下次启动当前账号的 CLI 时生效。</p><p id="cli-language-status" role="status"></p></section>
      <section className="panel config-panel">
        <div className="panel-heading"><h2>Jev 决策助手</h2><span className="tag">CLI · help</span></div>
        <p className="fine">轮到你行动时输入 help，发送你的手牌与公开牌局，获取建议；你仍需自行输入动作。网页账号配置请用 riverhush --user 用户名读取。</p>
        <form id="jev-form">
          <label className="check-label"><input id="jev-enabled" type="checkbox" />启用 Jev 助手</label>
          <fieldset id="jev-fields" className="model-fields"><legend>TypeSafe 连接</legend>
            <label>API 基础地址<input id="jev-url" type="url" required maxLength="4000" placeholder="https://api.typesafe.ai/v1" /><small>包含 /v1，不包含 /systemone。</small></label>
            <label>模型 ID<input id="jev-model" required maxLength="4000" placeholder="jev-latest" /></label>
            <label>API Key<input id="jev-key" type="password" maxLength="4000" autoComplete="new-password" /><small>已有密钥显示为圆点；清空并保存可删除。</small></label>
            <label>超时（秒）<input id="jev-timeout" type="number" min="1" max="120" step="1" required /></label>
          </fieldset>
          <div className="heading-actions"><button id="save-jev" className="primary">保存助手</button><button id="cancel-jev" type="button" className="secondary">取消</button></div>
          <p id="jev-status" role="status"></p>
        </form>
      </section>
      <div id="provider-workspace" className="provider-workspace">
        <aside className="panel provider-sidebar"><div className="panel-heading"><h2>模型供应商</h2><button id="add-provider" className="secondary">＋ 新增</button></div><div id="provider-list"></div></aside>
        <div className="provider-detail panel">
          <form id="provider-form"><div className="panel-heading"><h2 id="provider-title">新增供应商</h2><div className="heading-actions"><button id="delete-provider" type="button" className="quiet">删除供应商</button><button id="cancel-provider" type="button" className="secondary">取消</button><button id="save-provider" className="primary">保存配置</button></div></div>
            <div className="provider-fields"><label>名称<input id="provider-name" required maxLength="4000" placeholder="例如 DeepSeek" autoComplete="off" /></label><label>API Base URL<input id="provider-url" required type="url" placeholder="https://api.example.com/v1" autoComplete="off" /><small>支持内网地址，如 http://10.1.41.51:1234/v1；不包含 /chat/completions 或 /models。</small></label><label>API Key<input id="provider-key" type="password" maxLength="4000" placeholder="服务无需鉴权时可留空" autoComplete="new-password" /><small>已保存的密钥以圆点显示；不修改则保留，清空后保存则删除密钥。</small></label></div>
            <p id="provider-status" role="status"></p>
          </form>
          <section className="provider-models"><div className="panel-heading"><h2>已配置模型</h2><div className="heading-actions"><button id="fetch-models" className="secondary">获取模型列表</button><button id="manual-model" className="secondary">＋ 手动添加</button></div></div>
            <label className="sr-only" htmlFor="provider-model-search">搜索模型 ID</label><input id="provider-model-search" type="search" placeholder="搜索模型 ID" />
            <p id="catalog-status" role="status"></p><div id="provider-model-list"></div>
            <form id="manual-model-form" hidden><label>模型 ID<input id="manual-model-id" required maxLength="4000" placeholder="输入完整模型 ID" /></label><div className="heading-actions"><button className="primary">保存模型</button><button id="cancel-manual-model" type="button" className="secondary">取消</button></div></form>
            <div id="model-catalog" hidden><h3>可选模型</h3><p className="fine">点击添加后才会保存到当前供应商。</p><div id="model-catalog-list"></div></div>
          </section>
        </div>
      </div>
      <div className="panel-heading opponents-heading"><h2>对手与策略</h2><button id="add-model" className="primary">＋ 添加对手</button></div>
      <div id="model-cards" className="model-cards"></div>
      <p id="settings-status" className="settings-status" role="status"></p>
      <section id="model-panel" className="panel config-panel" hidden>
        <div className="panel-heading"><h2 id="model-title">编辑模型</h2><span className="tag">保存到你的账号</span></div>
        <form id="model-form">
          <fieldset className="model-fields"><legend>对手信息</legend>
            <label>对手标识<input id="model-id" required pattern="[a-zA-Z0-9_-]{1,40}" maxLength="40" placeholder="例如 deepseek" autoComplete="off" /><small>用于 riverhush --opponent 标识；保存后不可改名。</small></label>
            <label>显示名称<input id="model-name" required maxLength="4000" placeholder="例如 DeepSeek · 平衡型" /></label>
          </fieldset>
          <fieldset id="connection-fields" className="model-fields"><legend>模型连接 · OpenAI 兼容接口</legend>
            <label id="model-url-label">API 地址<input id="model-url" type="url" required placeholder="https://api.deepseek.com" autoComplete="off" /><small>填写基础地址，不需要 /chat/completions。</small></label>
            <label id="model-provider-label" hidden>供应商<select id="model-provider"></select></label><label id="model-selection-label" hidden>模型<select id="model-selection"></select></label><label id="model-text-label">模型名称<input id="model-model" required placeholder="deepseek-flash" autoComplete="off" /></label>
            <label hidden>密钥环境变量<input id="model-key-env" pattern="[A-Za-z_][A-Za-z0-9_]*" placeholder="例如 DEEPSEEK_API_KEY" autoComplete="off" /><small>填变量名。读取顺序：环境变量 → config.json 的 api_key；本机免鉴权可都留空。</small></label>
            <label>请求超时（秒）<input id="model-timeout" type="number" required min="1" max="120" step="1" /></label>
          </fieldset>
          <fieldset className="model-fields"><legend>对战策略</legend>
            <label className="field-wide">策略预设<select id="strategy-preset"></select><small>选择预设后仍可修改策略文字；点击「保存模型」才会生效。</small></label>
            <label className="field-wide">策略提示<textarea id="model-strategy" required maxLength="4000" rows="4"></textarea><small id="strategy-help">默认偏 GTO；可以改成紧凶、松凶，或写出你想练习的打法。</small></label>
            <label className="check-field field-wide"><input id="model-default" type="checkbox" />设为默认对手</label>
          </fieldset>
          <details id="model-advanced" className="model-advanced"><summary>高级生成参数</summary><label htmlFor="model-parameters" className="fine">JSON 参数，可配置 token 上限、temperature 和思考模式。</label><textarea id="model-parameters" rows="6" spellCheck="false"></textarea></details>
          <div className="config-footer"><p id="model-status" role="status"></p><div className="heading-actions"><button id="cancel-model" type="button" className="secondary">取消</button><button id="save-model" type="submit" className="primary">保存模型</button></div></div>
        </form>
      </section>
      <details id="advanced-config" className="panel config-panel"><summary>高级：完整配置 JSON</summary><p className="muted">牌桌规则等设置可在这里编辑。api_key 可直接填写密钥；•••••••• 表示保留已保存的密钥，填空字符串或删除字段可清除。</p><form id="config-form"><label className="sr-only" htmlFor="config-editor">JSON 模型与牌桌配置</label><textarea id="config-editor" rows="24" spellCheck="false"></textarea><div className="config-footer"><p>新启动的 CLI 对局使用保存后的配置。</p><button className="primary" type="submit">保存完整配置</button></div><div id="config-status" role="status"></div></form></details>
    </section>
    <footer>听河 · Riverhush <span>本地对局 / 持续学习</span><span>训练筹码 · 无抽水</span></footer>
  </main>
  <dialog id="cli-dialog"><div className="dialog-heading"><h2>从终端开始一手牌</h2><button id="close-dialog" className="quiet" aria-label="关闭指南">✕</button></div><p>在任意目录打开终端，输入 riverhush 即可对局。</p><h3>先试一局 · 无需 API Key</h3><code>riverhush --opponent practice</code><h3>与你的 DeepSeek 对局</h3><p>在 config.json 中填写 api_key，或设置 DEEPSEEK_API_KEY 环境变量。</p><code>riverhush --opponent deepseek</code><h3>本地模型 / 中断续局</h3><code>riverhush --opponent local<br />riverhush --resume</code><h3>想先看看复盘？</h3><code>riverhush demo --hands 12</code><p className="fine">完成后点击工作台「刷新数据」。演示牌局与真实对局分开展示。</p></dialog>

    <Script src="/app.js" strategy="afterInteractive" />
  </>;
}
