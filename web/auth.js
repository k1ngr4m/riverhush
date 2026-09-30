'use strict';
const $ = s => document.querySelector(s);
let register = false;
$('#auth-toggle').onclick = () => {
  register = !register;
  $('#auth-title').textContent = register ? '创建你的牌桌' : '回到你的牌桌';
  $('#auth-description').textContent = register ? '注册一个账号，开始自己的扑克练习。' : '登录后继续对局，查看你的记录与模型配置。';
  $('#auth-submit').textContent = register ? '创建账号' : '登录';
  $('#auth-toggle').textContent = register ? '已有账号？登录' : '还没有账号？创建账号';
  $('#password').autocomplete = register ? 'new-password' : 'current-password';
  $('#confirm-field').hidden = !register; $('#confirm-password').required = register;
  $('#auth-error').hidden = true;
};
$('#auth-form').onsubmit = async event => {
  event.preventDefault();
  const submit = $('#auth-submit'), error = $('#auth-error'); error.hidden = true;
  if (register && $('#password').value !== $('#confirm-password').value) { error.textContent = '两次输入的密码不一致'; error.hidden = false; return; }
  submit.disabled = true; $('#auth-toggle').disabled = true;
  try {
    const response = await fetch('/api/auth/' + (register ? 'register' : 'login'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Riverhush-Auth': '1' }, body: JSON.stringify({ username: $('#username').value, password: $('#password').value }) });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || '登录失败，请重试');
    location.replace(location.pathname === '/rooms' ? '/rooms' + location.search : '/');
  } catch (e) { error.textContent = e.message; error.hidden = false; }
  finally { submit.disabled = false; $('#auth-toggle').disabled = false; }
};
