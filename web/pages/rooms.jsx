import Head from 'next/head';
import Script from 'next/script';
import { Users } from 'lucide-react';

// ponytail: the DOM controller owns dynamic regions; migrate it before adding React state or client navigation here.
export default function Page() {
  return <>
    <Head><title>好友房 · 听河</title></Head>
<div className="rooms-page">
<header className="room-header"><a className="brand" href="/">听河 <small>RIVERHUSH</small></a><a className="secondary" href="/">返回 AI 练习</a><span id="username"></span></header>
<main className="room-main">
<div className="page-heading"><div><span className="tiny-label">PLAY WITH FRIENDS</span><h1 className="tw:flex tw:items-center tw:gap-2"><Users aria-hidden="true" />好友房</h1><p>和熟悉的人，认真打一手。2–9 人 · 默认每次行动 60 秒。</p></div><span id="connection" role="status">正在连接…</span></div>
<p id="room-error" className="negative" role="alert"></p>
<section id="lobby" className="room-lobby">
<form id="create-room" className="panel"><h2>创建牌桌</h2><div className="room-fields">
<label>人数上限<input name="maxPlayers" type="number" min="2" max="9" defaultValue="9" required /></label>
<label>小盲<input name="smallBlind" type="number" min="1" max="10000" defaultValue="10" required /></label>
<label>大盲<input name="bigBlind" type="number" min="2" max="20000" defaultValue="20" required /></label>
<label>每人起始筹码<input name="stack" type="number" min="2" max="20000000" defaultValue="2500" required /></label>
<label>行动时限（秒）<input name="seconds" type="number" min="10" max="300" defaultValue="60" required /></label>
</div><button className="primary" type="submit">创建好友房</button></form>
<div className="panel"><form id="join-room"><h2>加入好友的牌桌</h2><label htmlFor="room-code">8 位房间码</label><input id="room-code" maxLength="8" pattern="[a-fA-F0-9]{8}" placeholder="例如 A12BC34D" required autoComplete="off" /><button className="primary" type="submit">加入房间</button></form><div id="my-rooms"></div><div id="past-rooms"></div><p className="fine">使用各自账号登录。分享邀请链接后，好友登录即可加入。</p></div>
</section>
<section id="room" hidden>
<div className="panel room-toolbar"><div><h2 id="room-title"></h2><p id="room-settings" className="fine"></p></div><div className="room-buttons"><button id="copy-invite" className="secondary">复制邀请链接</button><button id="leave-room" className="secondary">离开房间</button></div><input id="invite-link" readonly aria-label="邀请链接" /></div>
<div id="room-notice" className="panel" role="status"></div>
<div id="seats" className="room-seats"></div>
<section className="panel room-board"><span className="tiny-label" id="street">WAITING</span><h2 id="pot">等待玩家准备</h2><div id="board" className="cards board"></div><p id="turn" aria-live="polite"></p><p id="countdown" className="room-countdown"></p><div id="result"></div></section>
<div className="panel room-controls"><div className="room-buttons"><button id="ready" className="primary">准备</button><button id="start" className="primary">开始牌局</button><button id="resume" className="primary" hidden>恢复牌局</button><button id="reset" className="secondary">重新开桌</button></div>
<div id="actions" hidden><div className="room-buttons"><button data-action="fold" className="secondary">弃牌</button><button data-action="check" className="secondary">过牌</button><button data-action="call" className="primary" id="call">跟注</button></div><form id="raise-form"><label htmlFor="raise-amount">加注至（本轮总投入筹码）</label><div className="room-buttons"><input id="raise-amount" type="number" step="1" required /><button id="all-in" type="button" className="secondary">填入全押</button><button type="submit" className="primary">加注</button></div></form></div></div>
<details className="panel" open><summary>本手行动记录</summary><div id="action-log"></div></details>
</section>
<section className="panel"><div className="room-buttons"><h2>好友房历史</h2><button id="load-history" className="secondary">查看 / 刷新</button><button id="export-history" className="secondary">导出我的记录</button></div><p className="fine">仅展示本人底牌和已公开的摊牌。弃牌玩家的底牌保持隐藏。</p><div id="history"></div></section>
</main>
</div>
    <Script src="/rooms.js" strategy="afterInteractive" />
  </>;
}
