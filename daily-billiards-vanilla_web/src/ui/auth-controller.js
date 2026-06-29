/**
 * @file auth-controller.js
 * @description 处理用户登录和注册界面的 DOM 交互。
 * 绑定注册、登录和游客模式的点击动作与输入框读取。
 */

import { AuthService } from '../network/auth-service.js'

/**
 * 绑定登录与注册界面的 DOM 点击动作及表单提交逻辑。
 * 
 * @param {Object} actions - 回调动作集合对象。
 * @param {Function} actions.onLoggedIn - 成功登录账号后的回调函数。
 * @param {Function} actions.onGuestMode - 点击以游客模式试玩后的回调函数。
 * @param {Function} actions.showError - 显示表单校验或请求错误的回调函数。
 * @param {Function} actions.clearError - 清理错误提示框的回调函数。
 */
export function bindAuthActions({ onLoggedIn, onGuestMode, showError, clearError }) {
  document.getElementById('tab-login').addEventListener('click', () => {
    // 切换 tab 时主动清理错误，避免注册失败信息残留到登录表单里造成误导。
    document.getElementById('tab-login').classList.add('active')
    document.getElementById('tab-register').classList.remove('active')
    document.getElementById('login-form').classList.remove('hidden')
    document.getElementById('register-form').classList.add('hidden')
    clearError()
  })

  document.getElementById('tab-register').addEventListener('click', () => {
    document.getElementById('tab-register').classList.add('active')
    document.getElementById('tab-login').classList.remove('active')
    document.getElementById('register-form').classList.remove('hidden')
    document.getElementById('login-form').classList.add('hidden')
    clearError()
  })

  document.getElementById('btn-login').addEventListener('click', async () => {
    const user = document.getElementById('login-username').value.trim()
    const pass = document.getElementById('login-password').value
    if (!user || !pass) return showError('请输入用户名和密码')

    try {
      await AuthService.login(user, pass)
      clearError()
      onLoggedIn(AuthService.getUser())
    } catch (err) {
      showError(err.message)
    }
  })

  document.getElementById('btn-register').addEventListener('click', async () => {
    const user = document.getElementById('reg-username').value.trim()
    const nick = document.getElementById('reg-nickname').value.trim()
    const email = document.getElementById('reg-email').value.trim()
    const pass = document.getElementById('reg-password').value

    if (!user || !nick || !email || !pass) return showError('请填写所有注册信息')

    try {
      await AuthService.register({ username: user, nickname: nick, email, password: pass })
      alert('注册成功，请登录')
      document.getElementById('tab-login').click()
    } catch (err) {
      showError(err.message)
    }
  })

  document.getElementById('btn-guest-play').addEventListener('click', () => {
    clearError()
    // 游客模式绕过后端账号体系，但后续大厅/进房/对局仍沿用同一套入口。
    onGuestMode({ nickname: '游客玩家', username: 'guest' })
  })
}
