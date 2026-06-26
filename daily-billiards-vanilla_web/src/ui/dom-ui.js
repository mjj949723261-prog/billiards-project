/**
 * @file dom-ui.js
 * @description 负责管理游戏所有的 DOM 元素交互与 UI 显示。
 * 包含计分板更新、倒计时显示、球组状态展示以及击球力度条的实时渲染。
 */

import { GameClient } from '../network/game-client.js?v=20260509_room_join_snapshot_fix'
import { MAX_PULL_DISTANCE } from '../constants.js?v=20260512_table_surface_restore'

/**
 * 获取格式化后的玩家显示昵称（自己带“我”字后缀）。
 * 
 * @param {BilliardsGame} game - 游戏实例。
 * @param {number} playerNumber - 玩家号 (1 或 2)。
 * @returns {string} 格式化后的昵称文本。
 */
function getPlayerDisplayName(game, playerNumber) {
  const playerId = playerNumber === 1 ? game.playerIdByNumber?.[1] : game.playerIdByNumber?.[2]
  const nickname = playerId ? GameClient.playerNames?.[playerId] : ''
  if (nickname) {
    return GameClient.playerIndex === playerNumber ? `${nickname}（我）` : nickname
  }
  return playerNumber === 1 ? '玩家一' : '玩家二'
}

/**
 * 提取玩家昵称首字符作为圆形头像徽标。
 * 
 * @param {BilliardsGame} game - 游戏实例。
 * @param {number} playerNumber - 玩家号 (1 或 2)。
 * @returns {string} 徽标文本字符。
 */
function getPlayerAvatarText(game, playerNumber) {
  const displayName = getPlayerDisplayName(game, playerNumber).replace(/（我）$/, '')
  return displayName.trim().charAt(0) || String(playerNumber)
}

/**
 * 刷新 HUD UI 状态的总管理入口。
 * 包括高亮出杆玩家头像、倒计时步进显示、重画未打进球列表以及更新本地拉杆力度条。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 */
export function updateGameUi(game) {
  const shouldUseSideBySideHud = true
  const p1 = document.getElementById('player1-score')
  const p2 = document.getElementById('player2-score')

  // --- 1. 布局适配 ---
  const isP1Me = (GameClient.playerIndex === 1);
  p1.style.order = ''
  p2.style.order = ''

  const activePlayerCard = game.currentPlayer === 1 ? p1 : p2
  const inactivePlayerCard = game.currentPlayer === 1 ? p2 : p1

  // --- 2. 身份与当前回合同步 ---
  p1.querySelector('.player-name').innerText = getPlayerDisplayName(game, 1)
  p2.querySelector('.player-name').innerText = getPlayerDisplayName(game, 2)
  const p1Avatar = document.getElementById('p1-avatar')
  const p2Avatar = document.getElementById('p2-avatar')
  if (p1Avatar) p1Avatar.innerText = getPlayerAvatarText(game, 1)
  if (p2Avatar) p2Avatar.innerText = getPlayerAvatarText(game, 2)
  
  p1.classList.toggle('is-me', isP1Me)
  p2.classList.toggle('is-me', !isP1Me)

  p1.classList.toggle('active', game.currentPlayer === 1)
  p2.classList.toggle('active', game.currentPlayer === 2)
  
  // --- 3. 打击力度条渲染 ---
  // 核心逻辑：只有当前轮到的玩家是我自己时，才显示力度条数值。对手拖动时我不应看到力度。
  const isMyTurn = (game.currentPlayer === GameClient.playerIndex);
  const powerPercent = isMyTurn ? Math.min(100, (game.pullDistance / MAX_PULL_DISTANCE) * 100) : 0;
  
  const powerStripFill = document.getElementById('power-strip-fill')
  const powerStrip = document.getElementById('power-strip')
  const aimWheel = document.getElementById('aim-wheel')
  const aimWheelIndicator = document.getElementById('aim-wheel-indicator')
  
  if (powerStripFill) {
    powerStripFill.style.height = `${powerPercent}%`
    powerStripFill.style.width = ''
    powerStripFill.style.opacity = isMyTurn ? '1' : '0.35'
  }

  if (powerStrip) {
    powerStrip.classList.toggle('has-power', powerPercent > 0)
  }

  if (aimWheel) {
    // HUD 只反映本地当前是否允许瞄准，避免把对手端的输入状态误显示成自己可操作。
    aimWheel.classList.toggle('is-disabled', !isMyTurn || game.ballInHand || game.isGameOver)
    aimWheel.style.setProperty('--aim-arc-rotation', `${game.aimAngle}rad`)
    // 偏移使用固定节距循环，目的是让表盘刻度看起来连续滚动，而不是整张贴图整圈跳动。
    const aimWheelTickPitch = 52
    const aimWheelOffset = ((((game.aimAngle * 180) / Math.PI) * 88) % aimWheelTickPitch + aimWheelTickPitch) % aimWheelTickPitch
    aimWheel.style.setProperty('--aim-wheel-offset', `${aimWheelOffset}px`)
  }

  if (aimWheelIndicator) {
    aimWheelIndicator.style.transform = 'translateY(-50%)'
  }

  // --- 4. 渲染列表与计时器 ---
  updateTimerUi(game)
  renderBallList(game, 1, game.playerGroups[1])
  renderBallList(game, 2, game.playerGroups[2])
}

/**
 * 更新和控制剩余出杆时间的倒计时 UI。
 * 包含在少于 10 秒时增加紧急红色效果的控制。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 */
export function updateTimerUi(game) {
  const p1SideTimer = document.getElementById('p1-side-timer')
  const p2SideTimer = document.getElementById('p2-side-timer')
  const hudTurnTimer = document.getElementById('hud-turn-timer')

  if (p1SideTimer) {
    p1SideTimer.classList.add('hidden')
    p1SideTimer.classList.remove('urgent')
    p1SideTimer.innerText = ''
  }

  if (p2SideTimer) {
    p2SideTimer.classList.add('hidden')
    p2SideTimer.classList.remove('urgent')
    p2SideTimer.innerText = ''
  }
  
  // 直接使用已经在 game.js 中处理好的 displayedSecond
  // 如果是 -1（正在运动）或者 0（时间到），就隐藏
  const displayVal = game.displayedSecond

  if (displayVal <= 0) {
    if (hudTurnTimer) {
      hudTurnTimer.classList.add('hidden')
      hudTurnTimer.classList.remove('urgent')
      hudTurnTimer.innerText = ''
    }
  } else {
    if (hudTurnTimer) {
      hudTurnTimer.innerText = displayVal
      hudTurnTimer.classList.remove('hidden')
      hudTurnTimer.classList.toggle('urgent', displayVal <= 10)
    }
  }
}

/**
 * 渲染指定玩家在 HUD 下方尚未被打进的剩余目标球列表。
 * 开球前展示问号占位球，清空本组球后亮起 8 号球。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {number} num - 玩家号 (1 或 2)。
 * @param {string|null} group - 击打球组类别（如 solid, stripe 或 null）。
 */
export function renderBallList(game, num, group) {
  const container = document.getElementById(`p${num}-balls`)
  if (!container) return
  container.innerHTML = ''

  // 若尚未分配球组，显示 8 个空占位，避免提前暗示花色分组
  if (!group) {
    for (let index = 0; index < 8; index++) {
      container.appendChild(createPlaceholderMiniBall())
    }
    return
  }
  
  const remainingTargets = game.balls
    .filter(ball => ball.type === group)
    .filter(ball => !ball.pocketed)
    .sort((a, b) => parseInt(a.label) - parseInt(b.label))

  remainingTargets.forEach(ball => container.appendChild(createMiniBall(ball)))

  if (remainingTargets.length === 0) {
    // 清光本组后只亮出 8 号球，和真实规则一致，也能给收官阶段一个明确提示。
    const eightBall = game.balls.find(ball => ball.type === 'eight')
    if (eightBall) {
      const eightEl = createMiniBall(eightBall)
      eightEl.classList.add('eight-target')
      container.appendChild(eightEl)
    }
  }
}

/**
 * 创建带球号和配色样式的迷你球 DOM 节点，用于记分板展示。
 * 
 * @param {Ball} ball - 球体数据对象。
 * @returns {HTMLElement} 带有 mini-ball 样式的 div 节点。
 */
export function createMiniBall(ball) {
  const el = document.createElement('div')
  el.className = 'mini-ball' +
    (ball.type === 'stripe' ? ' stripe' : '') +
    (ball.pocketed ? ' pocketed' : '') +
    (ball.type === 'eight' ? ' eight' : '')
  el.style.setProperty('--ball-color', ball.color)

  const label = document.createElement('span')
  label.className = 'mini-ball-label'
  label.textContent = ball.label
  el.appendChild(label)

  return el
}

/**
 * 创建未确定球组花色时的灰色问号占位球 DOM 节点。
 * 
 * @returns {HTMLElement} 带有占位样式的 div 节点。
 */
export function createPlaceholderMiniBall() {
  const el = document.createElement('div')
  el.className = 'mini-ball placeholder'
  el.setAttribute?.('aria-hidden', 'true')
  return el
}
