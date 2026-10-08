import Head from 'next/head';
import { useState } from 'react';
import { LogIn, UserPlus } from 'lucide-react';

export default function Auth() {
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setError('');
    if (register && form.get('password') !== form.get('confirm-password')) {
      setError('两次输入的密码不一致'); return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/auth/' + (register ? 'register' : 'login'), {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Riverhush-Auth': '1' },
        body: JSON.stringify({ username: form.get('username'), password: form.get('password') }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '登录失败，请重试');
      location.replace(location.pathname === '/rooms' ? '/rooms' + location.search : '/');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  const Icon = register ? UserPlus : LogIn;
  return <div className="auth-page">
    <Head><title>登录 · 听河 Riverhush</title></Head>
    <main className="auth-panel">
      <a className="brand" href="/" aria-label="听河首页"><span className="brand-mark">r.</span><span>听河<small>RIVERHUSH</small></span></a>
      <span className="tiny-label">PLAY. REFLECT. REPEAT.</span>
      <h1 id="auth-title">{register ? '创建你的牌桌' : '回到你的牌桌'}</h1>
      <p id="auth-description">{register ? '注册一个账号，开始自己的扑克练习。' : '登录后继续对局，查看你的记录与模型配置。'}</p>
      <form id="auth-form" onSubmit={submit}>
        <label htmlFor="username">用户名</label>
        <input id="username" name="username" autoComplete="username" pattern="[A-Za-z0-9_\-]{3,32}" minLength="3" maxLength="32" required aria-describedby="username-help" />
        <small id="username-help">3–32 位英文字母、数字、横线或下划线</small>
        <label htmlFor="password">密码</label>
        <input id="password" name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} minLength="12" maxLength="128" required aria-describedby="password-help" />
        <small id="password-help">12–128 个字符</small>
        {register && <div id="confirm-field"><label htmlFor="confirm-password">确认密码</label><input id="confirm-password" name="confirm-password" type="password" autoComplete="new-password" minLength="12" maxLength="128" required /></div>}
        <p id="auth-error" role="alert" hidden={!error}>{error}</p>
        <button id="auth-submit" className="primary tw:flex tw:items-center tw:justify-center tw:gap-2" type="submit" disabled={busy}><Icon size={18} aria-hidden="true" />{busy ? '请稍候…' : register ? '创建账号' : '登录'}</button>
      </form>
      <button id="auth-toggle" className="text-button" type="button" disabled={busy} onClick={() => { setRegister(!register); setError(''); }}>{register ? '已有账号？登录' : '还没有账号？创建账号'}</button>
      <p className="fine">每个账号拥有独立的牌桌、对战记录和模型配置。</p>
    </main>
  </div>;
}
