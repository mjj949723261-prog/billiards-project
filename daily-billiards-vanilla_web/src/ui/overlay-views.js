/**
 * @file overlay-views.js
 * @description 管理全局遮罩页面的视图流转（登录/大厅/匹配面板/错误信息）。
 * 处理各个面板的 class 隐藏/显示切换，以及匹配计时器文本格式化。
 */

/**
 * document.getElementById 的简写封装。
 * @param {string} id - DOM 元素 ID。
 * @returns {HTMLElement|null} DOM 元素。
 */
function byId(id) {
  return document.getElementById(id)
}

/**
 * 将流逝的毫秒数格式化为 "MM:SS" 的时间文本。
 * @param {number} [elapsedMs=0] - 经历了的毫秒时长。
 * @returns {string} 格式化后的分秒文本。
 */
function formatElapsedTime(elapsedMs = 0) {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000))
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0')
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

/**
 * 判定当前页面环境是否启用了匹配界面 Debug 模式。
 * @param {Window} [win=window] - 当前浏览器窗口对象。
 * @returns {boolean} 若启用则返回 true，否则返回 false。
 */
export function isMatchmakingDebugEnabled(win = window) {
  const hash = win?.location?.hash || ''
  const search = win?.location?.search || ''
  const storageDebug = win?.localStorage?.getItem?.('billiards_debug') || ''
  const source = `${hash} ${search} ${storageDebug}`.toLowerCase()
  return source.includes('debug-match') || new URLSearchParams(search).get('dev') === '1'
}

/**
 * 更新界面上的匹配等待时长文本。
 * @param {number} [startedAt=0] - 匹配启动的时间戳。
 * @param {number} [now=Date.now()] - 当前时间戳。
 */
export function updateMatchmakingElapsed(startedAt = 0, now = Date.now()) {
  const elapsedTime = byId('matchmaking-elapsed-time')
  if (!elapsedTime) return
  elapsedTime.innerText = formatElapsedTime(startedAt ? now - startedAt : 0)
}

/**
 * 获取覆盖浮层中所有重点 DOM 节点的引用。
 * @returns {Object} 包含各个面板和交互按钮 DOM 引用的 Map。
 */
export function getOverlayViews() {
  return {
    authPanel: byId('auth-panel'),
    lobbyPanel: byId('lobby-panel'),
    matchmakingPanel: byId('matchmaking-panel'),
    authTabs: byId('auth-tabs'),
    loginForm: byId('login-form'),
    registerForm: byId('register-form'),
    authError: byId('error-msg'),
    lobbyError: byId('lobby-error-msg'),
    matchStatus: byId('match-status'),
    matchmakingTitle: byId('matchmaking-title'),
    matchmakingBadge: byId('matchmaking-badge'),
    matchmakingFootnote: byId('matchmaking-footnote'),
    matchmakingQueueCount: byId('matchmaking-queue-count'),
    currentRoomDisplay: byId('current-room-display'),
    roomIdVal: byId('room-id-val'),
    btnCancel: byId('btn-cancel'),
  }
}

/**
 * 切换展示登录/注册面板，隐藏大厅和匹配浮层。
 */
export function showAuthView() {
  const { authPanel, lobbyPanel, matchmakingPanel } = getOverlayViews()
  document.body?.classList.remove('matchmaking-active')
  authPanel?.classList.remove('hidden')
  lobbyPanel?.classList.add('hidden')
  matchmakingPanel?.classList.add('hidden')
}

/**
 * 切换展示大厅面板，隐藏登录和匹配浮层。
 */
export function showLobbyView() {
  const { authPanel, lobbyPanel, matchmakingPanel } = getOverlayViews()
  document.body?.classList.remove('matchmaking-active')
  authPanel?.classList.add('hidden')
  lobbyPanel?.classList.remove('hidden')
  matchmakingPanel?.classList.add('hidden')
}

/**
 * 弹出匹配/进房等待浮层。
 * @param {string} [message='正在寻找对手...'] - 匹配状态栏显示的文字。
 * @param {Object} [options={}] - 配置项。
 * @param {string} [options.title] - 面板大标题。
 * @param {string} [options.badge] - 阶段标签。
 * @param {string} [options.footnote] - 底部标注文本。
 * @param {string} [options.roomId] - 房间号。
 * @param {string} [options.state] - 匹配面板属性值。
 * @param {string} [options.cancelLabel] - 取消按钮文字。
 * @param {number|null} [options.queueCount] - 当前匹配队列人数。
 * @param {boolean} [options.debugQueueVisible] - 是否可见人数 Debug 栏。
 */
export function showMatchmakingView(message = '正在寻找对手...', options = {}) {
  const {
    authPanel,
    lobbyPanel,
    matchmakingPanel,
    matchStatus,
    matchmakingTitle,
    matchmakingBadge,
    matchmakingFootnote,
    matchmakingQueueCount,
    currentRoomDisplay,
    roomIdVal,
    btnCancel,
  } = getOverlayViews()
  const {
    title = '正在寻找对手...',
    badge = '匹配中',
    footnote = '匹配成功后将自动进入对局。',
    roomId = '',
    state = 'matching',
    cancelLabel = '取消匹配',
    queueCount = null,
    debugQueueVisible = isMatchmakingDebugEnabled(),
  } = options

  authPanel?.classList.add('hidden')
  // 匹配浮层是叠加在大厅壳层之上的，不切走 lobby，可以保留房间输入和个人信息上下文。
  lobbyPanel?.classList.remove('hidden')
  matchmakingPanel?.classList.remove('hidden')
  document.body?.classList.add('matchmaking-active')
  matchmakingPanel?.setAttribute('data-state', state)
  if (matchStatus) {
    matchStatus.innerText = message
  }
  if (matchmakingTitle) {
    matchmakingTitle.innerText = title
  }
  if (matchmakingBadge) {
    matchmakingBadge.innerText = badge
  }
  if (matchmakingFootnote) {
    matchmakingFootnote.innerText = footnote
    matchmakingFootnote.classList.toggle('hidden', !footnote)
  }
  if (btnCancel) {
    btnCancel.innerText = cancelLabel
  }
  if (matchmakingQueueCount) {
    matchmakingQueueCount.classList.toggle('hidden', !debugQueueVisible)
    matchmakingQueueCount.innerText = `当前队列人数：${queueCount ?? '--'}`
  }
  if (currentRoomDisplay && roomIdVal) {
    if (roomId) {
      currentRoomDisplay.classList.remove('hidden')
      roomIdVal.innerText = roomId
    } else {
      currentRoomDisplay.classList.add('hidden')
      roomIdVal.innerText = ''
    }
  }
}

/**
 * 隐藏全局遮罩 UI 蒙层以展示底部 Canvas 游戏画布。
 */
export function showGameView() {
  byId('ui-layer')?.classList.add('hidden')
}

/**
 * 唤起全局遮罩蒙层。
 */
export function showOverlay() {
  byId('ui-layer')?.classList.remove('hidden')
}

/**
 * 在当前可见的面板（登录或大厅）上展示错误提示消息。
 * @param {string} message - 错误信息内容。
 */
export function showOverlayError(message) {
  const { authPanel, authError, lobbyError } = getOverlayViews()
  // 错误落到当前正在看的面板，避免用户在大厅操作时消息却悄悄出现在登录区。
  const target = authPanel?.classList.contains('hidden') ? lobbyError : authError
  if (!target) return
  target.textContent = message
  target.classList.remove('hidden')
}

/**
 * 彻底清除所有的浮层错误框提示文本。
 */
export function clearOverlayError() {
  const { authError, lobbyError } = getOverlayViews()
  for (const node of [authError, lobbyError]) {
    if (!node) continue
    node.textContent = ''
    node.classList.add('hidden')
  }
}
