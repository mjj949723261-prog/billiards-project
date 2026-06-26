import {
  BALL_RADIUS,
  HEAD_STRING_X,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  MAX_PULL_DISTANCE,
  PLAYABLE_AREA_INSET_BOTTOM,
  PLAYABLE_AREA_INSET_LEFT,
  PLAYABLE_AREA_INSET_RIGHT,
  PLAYABLE_AREA_INSET_TOP,
  POCKET_RADIUS,
  RAIL_THICKNESS,
  RELEASE_FLASH_DURATION,
  TABLE_HEIGHT,
  TABLE_WIDTH,
} from '../constants.js?v=20260512_table_surface_restore'
import { hasDebugAlwaysDrag, hasDebugOverlay, isPortraitLayout, shouldRotateGameplayStage } from '../layout/mode.js'
import { Vec2 } from '../math.js'
import { GameClient } from '../network/game-client.js?v=20260509_room_join_snapshot_fix'

const tableSurfaceImage = typeof Image !== 'undefined' ? new Image() : null
if (tableSurfaceImage) {
  // Preload once at module scope so gameplay renderers can reuse the same table asset
  // without flashing between canvas fallback and textured table variants.
  tableSurfaceImage.src = './assets/table-surface.png'
}

/**
 * 计算台面纹理图在大画布上的裁剪源区域。
 * 当前返回全图，作为抽象接口保留以支持后续的多皮肤裁剪扩展。
 * 
 * @param {number} imageWidth - 原始贴图宽度。
 * @param {number} imageHeight - 原始贴图高度。
 * @param {number} [targetWidth=LOGICAL_WIDTH] - 目标渲染宽度。
 * @param {number} [targetHeight=LOGICAL_HEIGHT] - 目标渲染高度。
 * @returns {Object} 包含 x, y, width, height 的裁剪源矩形定义。
 */
export function resolveTableSurfaceSourceRect(
  imageWidth,
  imageHeight,
  targetWidth = LOGICAL_WIDTH,
  targetHeight = LOGICAL_HEIGHT,
) {
  // 当前台面图就是按整张等比使用的，所以这里先返回 full image；
  // 单独保留这个入口，是为了以后如果要裁切不同皮肤资源，不用改调用侧。
  return {
    x: 0,
    y: 0,
    width: imageWidth,
    height: imageHeight,
  }
}

/**
 * 获取台球桌六个球袋在画布上的渲染视觉中心坐标。
 * 相比物理碰撞的袋口位置微调了偏移，以保证视觉上球袋口与美术贴图对齐。
 * 
 * @returns {Vec2[]} 六个球袋的视觉中心坐标数组。
 */
export function getPocketVisualCenters() {
  // Pocket visuals are offset from the mathematical playfield corners so the rendered
  // jaws line up with the art, not just the idealized rectangular collision box.
  const rollAreaX = -TABLE_WIDTH / 2 + PLAYABLE_AREA_INSET_LEFT
  const rollAreaY = -TABLE_HEIGHT / 2 + PLAYABLE_AREA_INSET_TOP
  const rollAreaWidth = TABLE_WIDTH - PLAYABLE_AREA_INSET_LEFT - PLAYABLE_AREA_INSET_RIGHT
  const rollAreaHeight = TABLE_HEIGHT - PLAYABLE_AREA_INSET_TOP - PLAYABLE_AREA_INSET_BOTTOM
  const cornerPocketOffsetLeftX = -6
  const cornerPocketOffsetRightX = 15
  const topCornerPocketOffsetY = -8
  const bottomCornerPocketOffsetY = 8
  const middlePocketOffsetY = 20

  return [
    new Vec2(rollAreaX + cornerPocketOffsetLeftX, rollAreaY + topCornerPocketOffsetY),
    new Vec2(0, rollAreaY - middlePocketOffsetY),
    new Vec2(rollAreaX + rollAreaWidth + cornerPocketOffsetRightX, rollAreaY + topCornerPocketOffsetY),
    new Vec2(rollAreaX + cornerPocketOffsetLeftX, rollAreaY + rollAreaHeight + bottomCornerPocketOffsetY),
    new Vec2(0, rollAreaY + rollAreaHeight + middlePocketOffsetY),
    new Vec2(rollAreaX + rollAreaWidth + cornerPocketOffsetRightX, rollAreaY + rollAreaHeight + bottomCornerPocketOffsetY),
  ]
}

/**
 * 判定当前帧是否应该为玩家绘制瞄准辅助线。
 * 仅在轮到自己出杆且未播放对手同步状态时返回 true。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {boolean} [isMyTurn=GameClient.isMyTurn] - 是否为当前玩家的回合。
 * @returns {boolean} 是否需要渲染辅助线。
 */
export function shouldRenderAimGuides(game, isMyTurn = GameClient.isMyTurn) {
  // 远端球杆展示和本地辅助线是两套语义，看到对手球杆时不应再叠加自己的预测线。
  return !game.showRemoteCue && isMyTurn
}

/**
 * 获取当前应该渲染的球杆后撤拉伸距离。
 * 支持在播放联机对手拉杆动作时返回对应的拉力后退像素。
 * 
 * @param {BilliardsGame} game - 游戏主实例.
 * @returns {number} 球杆拉拽像素距离。
 */
export function getRenderedCuePullDistance(game) {
  // 无论是谁的回合，只要有拉杆动作就显示拉杆视觉效果
  const isMyTurn = (game.currentPlayer === GameClient.playerIndex);
  if (isMyTurn) {
    return (game.isDragging || game.showRemoteCue) ? game.pullDistance : 0
  } else {
    // 对手在拉杆时，也显示拉杆动画
    return game.showRemoteCue ? game.pullDistance : 0
  }
}

/**
 * 计算球杆拉伸长度占最大允许拉伸长度的百分比。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 * @returns {number} 力度百分比比例值 (0.0 - 1.0)。
 */
export function getRenderedCuePowerRatio(game) {
  return getRenderedCuePullDistance(game) / MAX_PULL_DISTANCE
}

/**
 * Canvas 2D 绘图管线的核心帧绘制主入口。
 * 依次擦除画布、应用自适应视口缩放与旋转、绘制台尼桌面、球袋、阴影、球体、粒子动效与击球 UI。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 */
export function drawGame(game) {
  const { canvas, ctx } = game
  const isPortrait = shouldRotateGameplayStage(document, window)
  const showDebugOverlay = hasDebugOverlay(window)
  const rollAreaX = -TABLE_WIDTH / 2 + PLAYABLE_AREA_INSET_LEFT
  const rollAreaY = -TABLE_HEIGHT / 2 + PLAYABLE_AREA_INSET_TOP
  const rollAreaWidth = TABLE_WIDTH - PLAYABLE_AREA_INSET_LEFT - PLAYABLE_AREA_INSET_RIGHT
  const rollAreaHeight = TABLE_HEIGHT - PLAYABLE_AREA_INSET_TOP - PLAYABLE_AREA_INSET_BOTTOM

  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.save()
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.scale(game.renderScale, game.renderScale)
  if (isPortrait) {
    ctx.rotate(Math.PI / 2)
  }

  if (tableSurfaceImage && tableSurfaceImage.complete && tableSurfaceImage.naturalWidth > 0) {
    // Prefer the authored table art when it is ready, but keep the procedural
    // fallback below so the game stays playable even if the asset is missing.
    const sourceRect = resolveTableSurfaceSourceRect(
      tableSurfaceImage.naturalWidth,
      tableSurfaceImage.naturalHeight,
      LOGICAL_WIDTH,
      LOGICAL_HEIGHT,
    )
    ctx.shadowColor = 'rgba(0, 0, 0, 0.24)'
    ctx.shadowBlur = 12
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 12
    ctx.drawImage(
      tableSurfaceImage,
      sourceRect.x,
      sourceRect.y,
      sourceRect.width,
      sourceRect.height,
      -LOGICAL_WIDTH / 2,
      -LOGICAL_HEIGHT / 2,
      LOGICAL_WIDTH,
      LOGICAL_HEIGHT,
    )
    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = 0
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 0
  } else {
  // 这一整段是 canvas 兜底台面。就算外部图片丢失、缓存未命中或本地静态资源路径异常，游戏也能继续跑。

  // Table shadow
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)'
  ctx.shadowBlur = 40
  ctx.shadowOffsetX = 10
  ctx.shadowOffsetY = 15
  const woodOuterGrad = ctx.createLinearGradient(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, TABLE_WIDTH / 2, TABLE_HEIGHT / 2)
  woodOuterGrad.addColorStop(0, '#4a2812')
  woodOuterGrad.addColorStop(0.45, '#6b4220')
  woodOuterGrad.addColorStop(1, '#2b1408')
  ctx.fillStyle = woodOuterGrad
  ctx.fillRect(-LOGICAL_WIDTH / 2, -LOGICAL_HEIGHT / 2, LOGICAL_WIDTH, LOGICAL_HEIGHT)
  
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 0

  ctx.fillStyle = 'rgba(240, 194, 138, 0.12)'
  ctx.fillRect(-LOGICAL_WIDTH / 2 + 8, -LOGICAL_HEIGHT / 2 + 8, LOGICAL_WIDTH - 16, 12)
  ctx.fillStyle = 'rgba(18, 8, 2, 0.22)'
  ctx.fillRect(-LOGICAL_WIDTH / 2 + 10, LOGICAL_HEIGHT / 2 - 18, LOGICAL_WIDTH - 20, 10)

  // Cloth (green) with radial gradient
  const clothGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, TABLE_WIDTH)
  clothGrad.addColorStop(0, '#2c8b5a')
  clothGrad.addColorStop(0.45, '#1a7547')
  clothGrad.addColorStop(1, '#0b4126')
  ctx.fillStyle = clothGrad
  ctx.fillRect(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, TABLE_WIDTH, TABLE_HEIGHT)
  const clothSheen = ctx.createLinearGradient(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, TABLE_WIDTH / 2, TABLE_HEIGHT / 2)
  clothSheen.addColorStop(0, 'rgba(255,255,255,0.08)')
  clothSheen.addColorStop(0.32, 'rgba(255,255,255,0.02)')
  clothSheen.addColorStop(0.65, 'rgba(0,0,0,0.06)')
  clothSheen.addColorStop(1, 'rgba(0,0,0,0.14)')
  ctx.fillStyle = clothSheen
  ctx.fillRect(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, TABLE_WIDTH, TABLE_HEIGHT)
  ctx.save()
  ctx.globalAlpha = 0.08
  ctx.strokeStyle = '#dcefdc'
  ctx.lineWidth = 1
  for (let y = -TABLE_HEIGHT; y <= TABLE_HEIGHT; y += 18) {
    ctx.beginPath()
    ctx.moveTo(-TABLE_WIDTH / 2, y)
    ctx.lineTo(TABLE_WIDTH / 2, y + 90)
    ctx.stroke()
  }
  ctx.restore()

  // Cushions (inner border of the cloth)
  const cushionThickness = 12
  const railShadowGrad = ctx.createLinearGradient(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, TABLE_WIDTH / 2, TABLE_HEIGHT / 2)
  railShadowGrad.addColorStop(0, '#103621')
  railShadowGrad.addColorStop(0.5, '#0e4d2f')
  railShadowGrad.addColorStop(1, '#0a321f')
  ctx.fillStyle = railShadowGrad
  // Top cushion
  ctx.fillRect(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, TABLE_WIDTH, cushionThickness)
  // Bottom cushion
  ctx.fillRect(-TABLE_WIDTH / 2, TABLE_HEIGHT / 2 - cushionThickness, TABLE_WIDTH, cushionThickness)
  // Left cushion
  ctx.fillRect(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, cushionThickness, TABLE_HEIGHT)
  // Right cushion
  ctx.fillRect(TABLE_WIDTH / 2 - cushionThickness, -TABLE_HEIGHT / 2, cushionThickness, TABLE_HEIGHT)
  ctx.fillStyle = 'rgba(84, 176, 113, 0.32)'
  ctx.fillRect(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, TABLE_WIDTH, 2.5)
  ctx.fillRect(-TABLE_WIDTH / 2, TABLE_HEIGHT / 2 - cushionThickness, TABLE_WIDTH, 2)
  ctx.fillRect(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, 2.5, TABLE_HEIGHT)
  ctx.fillRect(TABLE_WIDTH / 2 - cushionThickness, -TABLE_HEIGHT / 2, 2, TABLE_HEIGHT)

  // Diamonds (Sights)
  ctx.fillStyle = 'rgba(248, 228, 193, 0.72)'
  const diamondDistX = TABLE_WIDTH / 4
  const diamondDistY = TABLE_HEIGHT / 2
  for (let i = 1; i <= 3; i++) {
    // Top & Bottom rails
    ctx.beginPath(); ctx.arc(-TABLE_WIDTH / 2 + i * diamondDistX, -TABLE_HEIGHT / 2 - RAIL_THICKNESS / 2, 3, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(-TABLE_WIDTH / 2 + i * diamondDistX, TABLE_HEIGHT / 2 + RAIL_THICKNESS / 2, 3, 0, Math.PI * 2); ctx.fill()
  }
  for (let i = 1; i <= 1; i++) {
    // Left & Right rails
    ctx.beginPath(); ctx.arc(-TABLE_WIDTH / 2 - RAIL_THICKNESS / 2, -TABLE_HEIGHT / 2 + i * diamondDistY, 3, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(TABLE_WIDTH / 2 + RAIL_THICKNESS / 2, -TABLE_HEIGHT / 2 + i * diamondDistY, 3, 0, Math.PI * 2); ctx.fill()
  }

  if (game.ballInHand && game.ballInHandZone === 'kitchen') {
    ctx.fillStyle = 'rgba(255, 248, 196, 0.08)'
    ctx.fillRect(-TABLE_WIDTH / 2, -TABLE_HEIGHT / 2, HEAD_STRING_X + TABLE_WIDTH / 2, TABLE_HEIGHT)
    ctx.strokeStyle = 'rgba(255, 248, 196, 0.55)'
    ctx.lineWidth = 2
    ctx.setLineDash([10, 8])
    ctx.beginPath()
    ctx.moveTo(HEAD_STRING_X, -TABLE_HEIGHT / 2)
    ctx.lineTo(HEAD_STRING_X, TABLE_HEIGHT / 2)
    ctx.stroke()
    ctx.setLineDash([])
  }

  ctx.fillStyle = '#0a0a0a'
  game.pockets.forEach(pocket => {
    // Add pocket depth with radial gradient
    const pocketGrad = ctx.createRadialGradient(pocket.x, pocket.y, POCKET_RADIUS * 0.4, pocket.x, pocket.y, POCKET_RADIUS)
    pocketGrad.addColorStop(0, '#000000')
    pocketGrad.addColorStop(1, '#111111')
    ctx.fillStyle = pocketGrad
    
    ctx.beginPath()
    ctx.arc(pocket.x, pocket.y, POCKET_RADIUS, 0, Math.PI * 2)
    ctx.fill()
    
    // Inner shadow effect for pocket
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(pocket.x, pocket.y, POCKET_RADIUS - 1.5, 0, Math.PI * 2)
    ctx.stroke()

    const pocketLipGrad = ctx.createRadialGradient(pocket.x, pocket.y, POCKET_RADIUS * 0.7, pocket.x, pocket.y, POCKET_RADIUS + 4)
    pocketLipGrad.addColorStop(0, 'rgba(90, 51, 21, 0)')
    pocketLipGrad.addColorStop(0.72, 'rgba(90, 51, 21, 0.55)')
    pocketLipGrad.addColorStop(1, 'rgba(231, 193, 135, 0.22)')
    ctx.strokeStyle = pocketLipGrad
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(pocket.x, pocket.y, POCKET_RADIUS + 2, 0, Math.PI * 2)
    ctx.stroke()
  })
  }

  if (showDebugOverlay) {
    ctx.fillStyle = 'rgba(59, 130, 246, 0.16)'
    ctx.fillRect(rollAreaX, rollAreaY, rollAreaWidth, rollAreaHeight)
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.85)'
    ctx.lineWidth = 2
    ctx.strokeRect(rollAreaX, rollAreaY, rollAreaWidth, rollAreaHeight)

    const pocketVisuals = getPocketVisualCenters()
    ctx.lineWidth = 2
    pocketVisuals.forEach(pocket => {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.45)'
      ctx.beginPath()
      ctx.arc(pocket.x, pocket.y, POCKET_RADIUS, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = 'rgba(185, 28, 28, 0.95)'
      ctx.beginPath()
      ctx.arc(pocket.x, pocket.y, POCKET_RADIUS, 0, Math.PI * 2)
      ctx.stroke()
    })
  }

  // Draw ball shadows first to prevent overlapping issues
  game.balls.forEach(ball => {
    if (ball.pocketed) return;
    ctx.save()
    ctx.translate(ball.renderPos.x, ball.renderPos.y)
    ctx.beginPath()
    ctx.arc(2, 4, BALL_RADIUS, 0, Math.PI * 2) // Offset shadow slightly down-right
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)'
    ctx.filter = 'blur(4px)'
    ctx.fill()
    ctx.restore()
  })

  game.scorePocketEffects.forEach((effect) => {
    const progress = Math.min(1, effect.age / effect.duration)
    const fade = 1 - progress
    const ringRadius = POCKET_RADIUS * (0.38 + progress * 0.92)
    ctx.fillStyle = `rgba(255, 236, 150, ${fade * 0.42})`
    ctx.beginPath()
    ctx.arc(effect.pos.x, effect.pos.y, ringRadius, 0, Math.PI * 2)
    ctx.fill()

    ctx.strokeStyle = `rgba(255, 210, 72, ${fade * 0.95})`
    ctx.lineWidth = 3.8 - progress * 2
    ctx.beginPath()
    ctx.arc(effect.pos.x, effect.pos.y, ringRadius, 0, Math.PI * 2)
    ctx.stroke()

    ctx.fillStyle = `rgba(255, 249, 210, ${fade})`
    ctx.beginPath()
    ctx.arc(effect.pos.x, effect.pos.y, 4.5 + progress * 1.8, 0, Math.PI * 2)
    ctx.fill()

    effect.sparks.forEach((spark, index) => {
      const travel = spark.speed * progress
      const px = effect.pos.x + Math.cos(spark.angle) * travel
      const py = effect.pos.y + Math.sin(spark.angle) * travel
      const color = index % 3 === 0 ? '255,245,188' : index % 3 === 1 ? '255,207,84' : '255,154,72'
      ctx.fillStyle = `rgba(${color}, ${fade * 0.96})`
      ctx.beginPath()
      ctx.arc(px, py, Math.max(0.4, spark.radius * (1 - progress * 0.72)), 0, Math.PI * 2)
      ctx.fill()
    })
  })

  // Draw Collision Effects
  game.collisionEffects.forEach(effect => {
    const ratio = effect.age / 15
    const opacity = 1 - ratio
    ctx.save()
    ctx.translate(effect.pos.x, effect.pos.y)
    if (effect.type === 'rail') {
      ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 0.5})`
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(0, 0, 5 + ratio * 20, 0, Math.PI * 2)
      ctx.stroke()
    } else {
      ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 0.4})`
      ctx.beginPath()
      ctx.arc(0, 0, 2 + ratio * 15, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
    })

    game.balls.forEach(ball => ball.draw(ctx))
  if (game.releaseFlash > 0 && !game.cueBall.pocketed) {
    const flashRatio = game.releaseFlash / RELEASE_FLASH_DURATION
    ctx.strokeStyle = `rgba(255, 236, 179, ${flashRatio * 0.8})`
    ctx.lineWidth = 4 * flashRatio
    ctx.beginPath()
    ctx.arc(game.cueBall.renderPos.x, game.cueBall.renderPos.y, BALL_RADIUS + 10 + (1 - flashRatio) * 18, 0, Math.PI * 2)
    ctx.stroke()
  }

  if (game.ballInHand && !game.isGameOver) {
    const isMyTurn = (game.currentPlayer === game.playerIndex);
    ctx.strokeStyle = game.cuePlacementValid ? (isMyTurn ? 'rgba(255,255,255,0.8)' : 'rgba(255,255,255,0.4)') : 'rgba(239,68,68,0.9)'
    ctx.lineWidth = 3
    ctx.setLineDash([10, 6])
    ctx.beginPath()
    ctx.arc(game.cueBall.renderPos.x, game.cueBall.renderPos.y, BALL_RADIUS + 8, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
  }

  if (!game.ballInHand && !game.isMoving() && !game.cueBall.pocketed && !game.isGameOver) {
    drawAimAndCue(game, ctx)
  }

  ctx.restore()
}
/**
 * 在桌面球体处于静止状态时，绘制瞄准线、预测轨迹点、球杆贴图及力度反馈指示条。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {CanvasRenderingContext2D} ctx - Canvas 绘图上下文。
 */
function drawAimAndCue(game, ctx) {
  const isMyTurn = shouldRenderAimGuides(game)
  const cueRenderPos = game.cueBall.renderPos || game.cueBall.pos

  // 只有轮到我时，才根据我的鼠标位置更新本地瞄准角度
  if (isMyTurn && game.hasPointerInput && hasDebugAlwaysDrag(window) && !game.isDragging && !game.adjustingAimWheel) {
    const hoverAim = game.mousePos.clone().sub(cueRenderPos)
    if (hoverAim.length() > 4) game.aimAngle = Math.atan2(hoverAim.y, hoverAim.x)
  }

  const ang = game.aimAngle
  const direction = new Vec2(Math.cos(ang), Math.sin(ang))
  const powerRatio = getRenderedCuePowerRatio(game)
  if (shouldRenderAimGuides(game)) {
    const guide = game.getAimGuide(direction)
    const guideAlpha = 0.28 + powerRatio * 0.45
    const guideWidth = 1.5 + powerRatio * 2.5

    ctx.strokeStyle = `rgba(255,255,255,${guideAlpha})`
    ctx.lineWidth = guideWidth
    ctx.setLineDash([8, 6])
    ctx.beginPath()
    ctx.moveTo(cueRenderPos.x, cueRenderPos.y)
    ctx.lineTo(guide.hitPoint.x, guide.hitPoint.y)
    ctx.stroke()
    ctx.setLineDash([])

    ctx.fillStyle = 'rgba(255,255,255,0.28)'
    ctx.beginPath()
    ctx.arc(guide.hitPoint.x, guide.hitPoint.y, 4 + powerRatio * 3, 0, Math.PI * 2)
    ctx.fill()

    if (guide.type === 'ball') {
      // 目标球命中预览和母球偏转预览必须同时出现，否则玩家会误以为辅助线只预测第一段路径。
      drawBallGuide(game, ctx, guide, direction)
      
      ctx.save()
      ctx.globalAlpha = 0.3
      ctx.beginPath()
      ctx.arc(guide.hitPoint.x, guide.hitPoint.y, BALL_RADIUS, 0, Math.PI * 2)
      ctx.fillStyle = 'white'
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.restore()
    }
  }

  drawCueStick(game, ctx, ang, powerRatio)
  
  // Draw Power Bar
  if (isMyTurn && (game.isDragging || game.showRemoteCue)) {
      drawPowerBar(game, ctx, powerRatio)
  }
}

/**
 * 在 Canvas 侧边绘制彩色渐变（绿黄红）的击球力度指示器。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {CanvasRenderingContext2D} ctx - Canvas 绘图上下文。
 * @param {number} powerRatio - 力度百分比比例值 (0.0 - 1.0)。
 */
function drawPowerBar(game, ctx, powerRatio) {
    const barWidth = 12
    const barHeight = 120
    const x = LOGICAL_WIDTH / 2 + 25
    const y = -barHeight / 2
    
    ctx.save()
    // Bar Background
    ctx.fillStyle = 'rgba(0,0,0,0.5)'
    ctx.fillRect(x, y, barWidth, barHeight)
    
    // Canvas 版保持连续渐变，和 DOM/Pixi 版本共用同一强度语义，但不强行共享实现。
    const grad = ctx.createLinearGradient(x, y + barHeight, x, y)
    grad.addColorStop(0, '#16a34a') // Green
    grad.addColorStop(0.5, '#fbbf24') // Yellow
    grad.addColorStop(1, '#dc2626') // Red
    
    ctx.fillStyle = grad
    const currentBarHeight = barHeight * powerRatio
    ctx.fillRect(x, y + barHeight - currentBarHeight, barWidth, currentBarHeight)
    
    // Border
    ctx.strokeStyle = 'white'
    ctx.lineWidth = 1
    ctx.strokeRect(x, y, barWidth, barHeight)
    
    // Label
    ctx.fillStyle = 'white'
    ctx.font = 'bold 10px sans-serif'
    ctx.textAlign = 'center'
    ctx.rotate(Math.PI / 2)
    ctx.fillText('POWER', 0, -x - 15)
    ctx.restore()
}

/**
 * 绘制目标球被碰击后的预测滑行轨迹，以及母球发生偏转后的滑行轨迹虚线。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {CanvasRenderingContext2D} ctx - Canvas 绘图上下文。
 * @param {Object} guide - 瞄准引导数据包。
 * @param {Vec2} direction - 击球瞄准的方向向量。
 */
function drawBallGuide(game, ctx, guide, direction) {
  const targetBall = guide.ball
  const targetPhysicsPos = targetBall.physicsPos || targetBall.pos
  const targetRenderPos = targetBall.renderPos || targetPhysicsPos
  const targetDirection = guide.normal.clone().normalize()
  const targetTravel = game.getProjectedTravel(targetPhysicsPos, targetDirection, 240)
  const targetEnd = targetRenderPos.clone().add(targetDirection.clone().mul(targetTravel))
  const incoming = direction.clone().normalize()
  const cueDot = incoming.dot(guide.normal)
  const cueDeflect = incoming.clone().sub(guide.normal.clone().mul(cueDot))
  const cueDeflectLength = cueDeflect.length()

  ctx.strokeStyle = 'rgba(255, 223, 128, 0.72)'
  ctx.lineWidth = 2.5
  ctx.setLineDash([10, 5])
  ctx.beginPath()
  ctx.moveTo(targetRenderPos.x, targetRenderPos.y)
  ctx.lineTo(targetEnd.x, targetEnd.y)
  ctx.stroke()
  ctx.setLineDash([])

  if (cueDeflectLength > 0.05) {
    const cueDirection = cueDeflect.clone().normalize()
    const cueTravel = game.getProjectedTravel(guide.cueImpact, cueDirection, 140)
    const cueEnd = guide.cueImpact.clone().add(cueDirection.clone().mul(cueTravel))
    ctx.strokeStyle = 'rgba(196, 230, 255, 0.65)'
    ctx.lineWidth = 2
    ctx.setLineDash([6, 6])
    ctx.beginPath()
    ctx.moveTo(guide.cueImpact.x, guide.cueImpact.y)
    ctx.lineTo(cueEnd.x, cueEnd.y)
    ctx.stroke()
    ctx.setLineDash([])
  }

  ctx.fillStyle = 'rgba(255, 223, 128, 0.34)'
  ctx.beginPath()
  ctx.arc(guide.contactPoint.x, guide.contactPoint.y, 3.5, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = 'rgba(255,255,255,0.85)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(targetRenderPos.x, targetRenderPos.y, BALL_RADIUS + 5, 0, Math.PI * 2)
  ctx.stroke()

  ctx.fillStyle = 'rgba(255, 223, 128, 0.18)'
  ctx.beginPath()
  ctx.arc(targetRenderPos.x, targetRenderPos.y, BALL_RADIUS + 8, 0, Math.PI * 2)
  ctx.fill()
}

/**
 * 根据当前的后撤拉力和出杆角度绘制精细渐变的台球杆。
 * 
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {CanvasRenderingContext2D} ctx - Canvas 绘图上下文。
 * @param {number} angle - 瞄准旋转角度（弧度）。
 * @param {number} powerRatio - 拉杆力度百分比比例值 (0.0 - 1.0)。
 */
function drawCueStick(game, ctx, angle, powerRatio) {
  ctx.save()
  ctx.translate(game.cueBall.renderPos.x, game.cueBall.renderPos.y)
  ctx.rotate(angle + Math.PI)
  // 这里同样只读渲染态 pull，保证鼠标拖拽、触控拖拽、远端回放都能得到一致的球杆后撤效果。
  const pull = getRenderedCuePullDistance(game)
  const cueBase = BALL_RADIUS + 2 + pull
  const tipLength = 6
  const ferruleLength = 8
  const shaftLength = 224
  const wrapLength = 68
  const buttLength = 74
  const totalLength = tipLength + ferruleLength + shaftLength + wrapLength + buttLength

  const shaftGradient = ctx.createLinearGradient(cueBase, 0, cueBase + tipLength + ferruleLength + shaftLength, 0)
  shaftGradient.addColorStop(0, '#d8eef7')
  shaftGradient.addColorStop(0.08, '#f8f1dc')
  shaftGradient.addColorStop(0.55, '#e8c98d')
  shaftGradient.addColorStop(1, '#be8b4c')

  const buttGradient = ctx.createLinearGradient(cueBase + tipLength + ferruleLength + shaftLength, 0, cueBase + totalLength, 0)
  buttGradient.addColorStop(0, '#7c4f25')
  buttGradient.addColorStop(0.55, '#4b2f18')
  buttGradient.addColorStop(1, '#24150d')

  ctx.fillStyle = '#1d90bf'
  ctx.fillRect(cueBase, -1.1, tipLength, 2.2)

  ctx.fillStyle = '#f1e7cf'
  ctx.fillRect(cueBase + tipLength, -1.8, ferruleLength, 3.6)

  ctx.beginPath()
  ctx.moveTo(cueBase + tipLength + ferruleLength, -2.4)
  ctx.lineTo(cueBase + tipLength + ferruleLength + shaftLength, -5.4)
  ctx.lineTo(cueBase + tipLength + ferruleLength + shaftLength, 5.4)
  ctx.lineTo(cueBase + tipLength + ferruleLength, 2.4)
  ctx.closePath()
  ctx.fillStyle = shaftGradient
  ctx.fill()

  ctx.beginPath()
  ctx.moveTo(cueBase + tipLength + ferruleLength + shaftLength, -5.4)
  ctx.lineTo(cueBase + tipLength + ferruleLength + shaftLength + wrapLength, -7)
  ctx.lineTo(cueBase + tipLength + ferruleLength + shaftLength + wrapLength + buttLength, -8.2)
  ctx.lineTo(cueBase + tipLength + ferruleLength + shaftLength + wrapLength + buttLength, 8.2)
  ctx.lineTo(cueBase + tipLength + ferruleLength + shaftLength + wrapLength, 7)
  ctx.lineTo(cueBase + tipLength + ferruleLength + shaftLength, 5.4)
  ctx.closePath()
  ctx.fillStyle = buttGradient
  ctx.fill()

  ctx.fillStyle = '#101010'
  ctx.fillRect(cueBase + tipLength + ferruleLength + shaftLength - 1, -6.4, wrapLength + 2, 12.8)

  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
  ctx.beginPath()
  ctx.moveTo(cueBase + tipLength + ferruleLength + 14, -1.3)
  ctx.lineTo(cueBase + tipLength + ferruleLength + shaftLength + 6, -3.2)
  ctx.lineTo(cueBase + tipLength + ferruleLength + shaftLength + wrapLength + buttLength - 18, -2.2)
  ctx.lineWidth = 1.1
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'
  ctx.stroke()

  ctx.fillStyle = `rgba(255, 236, 179, ${0.32 + powerRatio * 0.5})`
  ctx.beginPath()
  ctx.ellipse(cueBase + 7, 0, 8, 4.2, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}
