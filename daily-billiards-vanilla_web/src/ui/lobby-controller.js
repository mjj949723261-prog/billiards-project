/**
 * @file lobby-controller.js
 * @description 管理游戏大厅界面的数据展示与点击交互。
 * 包含假数据战绩生成、玩家个人信息渲染以及快速匹配和输房号进入等动作的侦听绑定。
 */

/**
 * 依据玩家用户名或昵称哈希生成用于大厅装点氛围的战绩假数据。
 * @param {string} [seedSource='guest'] - 哈希种子来源。
 * @returns {Object} 包含段位分、胜率、总局数、战力值的假数据对象。
 */
function deriveLobbyStats(seedSource = '') {
  // 这里是纯前端展示用的假数据，占位大厅氛围，不代表服务端真实战绩。
  const seedText = String(seedSource || 'guest')
  let hash = 0
  for (const char of seedText) {
    hash = ((hash << 5) - hash) + char.charCodeAt(0)
    hash |= 0
  }

  const normalized = Math.abs(hash)
  return {
    score: 18000 + (normalized % 9000),
    winrate: `${52 + (normalized % 19)}%`,
    totalGames: 80 + (normalized % 220),
    heroValue: 68000 + (normalized % 18000),
  }
}

/**
 * 在大厅主卡片上渲染玩家昵称、用户名、段位、战绩等个人属性。
 * @param {Object} user - 玩家用户信息对象（包含 username、nickname、rankPoints）。
 */
export function renderLobbyProfile(user) {
  const profile = user || { username: 'guest', nickname: '游客玩家' }
  const stats = deriveLobbyStats(profile.username || profile.nickname)
  const rankPoints = Number.isFinite(Number(profile.rankPoints)) ? Number(profile.rankPoints) : stats.score

  document.getElementById('display-nickname').textContent = profile.nickname || '玩家'
  document.getElementById('display-username').textContent = `@${profile.username || 'guest'}`
  document.getElementById('display-rank').textContent = stats.heroValue
  document.getElementById('display-score').textContent = rankPoints
  document.getElementById('display-winrate').textContent = stats.winrate
  document.getElementById('display-total-games').textContent = stats.totalGames
}

/**
 * 绑定大厅中的所有动作（匹配、加入指定房间、退出登录等）。
 * @param {Object} actions - 大厅交互的回调方法对象。
 * @param {Function} actions.onPrimaryMatch - 触发快速匹配的回调函数。
 * @param {Function} actions.onJoinRoom - 尝试加入特定房号的回调函数。
 * @param {Function} actions.onLogout - 点击退出登录后的清理回调函数。
 */
export function bindLobbyActions({ onPrimaryMatch, onJoinRoom, onLogout }) {
  document.getElementById('btn-match').addEventListener('click', () => {
    onPrimaryMatch()
  })

  document.getElementById('btn-room-join').addEventListener('click', () => {
    const roomId = document.getElementById('room-id-input').value.trim()
    onJoinRoom(roomId)
  })

  document.getElementById('btn-room-focus').addEventListener('click', async () => {
    const roomInput = document.getElementById('room-id-input')
    roomInput.focus()
    roomInput.select()

    // 剪贴板读取只是增强体验；浏览器不支持或权限被拒绝时不影响正常输房号。
    if (!navigator.clipboard?.readText) return

    try {
      const clipboardText = (await navigator.clipboard.readText()).trim()
      if (clipboardText) {
        roomInput.value = clipboardText.slice(0, roomInput.maxLength || 8)
      }
    } catch (error) {
      console.warn('[Lobby] Unable to read clipboard room id:', error)
    }
  })

  document.getElementById('room-id-input').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    document.getElementById('btn-room-join').click()
  })

  document.getElementById('btn-logout').addEventListener('click', onLogout)
}
