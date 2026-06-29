/**
 * @file matchmaking-panel.js
 * @description 动态生成并挂载匹配等待浮层（面板）的 HTML 结构。
 */

/** @type {string} 匹配等待面板 DOM 的唯一 ID。 */
export const MATCHMAKING_PANEL_ID = 'matchmaking-panel'

/**
 * 拼装匹配面板的 HTML 字符串。
 * @returns {string} 匹配面板的 HTML 片段。
 */
export function createMatchmakingPanelHtml() {
  return `
    <div id="matchmaking-panel" class="panel hidden" data-state="matching">
      <div class="matchmaking-backdrop"></div>
      <div class="matchmaking-shell">
        <div class="matchmaking-dialog">
          <div class="matchmaking-stage">
            <div class="matchmaking-status-pane">
              <div class="matchmaking-dialog-body">
                <h2 id="matchmaking-title">正在匹配对手...</h2>
                <p id="match-status" class="hidden">正在连接游戏服务器...</p>
                <div class="matchmaking-elapsed" aria-live="polite">
                  <span class="matchmaking-meta-label">等待时间</span>
                  <strong id="matchmaking-elapsed-time">00:00</strong>
                </div>
                <p id="matchmaking-queue-count" class="matchmaking-debug-line hidden">当前队列人数：--</p>
              </div>
            </div>

            <div class="matchmaking-side-pane">
              <div id="current-room-display" class="matchmaking-room-card hidden">
                <div class="matchmaking-room-copy">
                  <span class="matchmaking-room-label">当前房间号</span>
                  <strong id="room-id-val">----</strong>
                </div>
                <button id="btn-copy-room" type="button" class="match-dialog-chip">复制房间号</button>
              </div>

              <div class="matchmaking-actions">
                <button id="btn-cancel" class="matchmaking-primary-action">取消匹配</button>
                <p id="matchmaking-footnote" class="matchmaking-footnote hidden">匹配成功后将自动进入对局。</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `
}

/**
 * 确保匹配浮层已被追加挂载到页面上。
 * @param {HTMLElement} [parent=document.getElementById('ui-layer')] - 挂载的父节点元素。
 */
export function ensureMatchmakingPanel(parent = document.getElementById('ui-layer')) {
  if (!parent || document.getElementById(MATCHMAKING_PANEL_ID)) return

  const template = document.createElement('template')
  template.innerHTML = createMatchmakingPanelHtml().trim()
  parent.appendChild(template.content)
}
