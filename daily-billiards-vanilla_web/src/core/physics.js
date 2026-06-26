/**
 * @file physics.js
 * @description 处理游戏的物理模拟，包括球体运动、球与球碰撞、
 * 球与库边碰撞的检测与响应，以及进球检测。
 */

import {
  BALL_BOUNCE,
  BALL_RADIUS,
  FIXED_TIMESTEP_MS,
  MAX_PHYSICS_STEPS_PER_FRAME,
  PLAYABLE_AREA_INSET_BOTTOM,
  PLAYABLE_AREA_INSET_LEFT,
  PLAYABLE_AREA_INSET_RIGHT,
  PLAYABLE_AREA_INSET_TOP,
  POCKET_RADIUS,
  POCKET_SCORE_EFFECT_DURATION,
  TABLE_HEIGHT,
  TABLE_WIDTH,
  TURN_TIME_LIMIT,
  VELOCITY_THRESHOLD,
  WALL_BOUNCE,
} from '../constants.js?v=20260512_table_surface_restore'
import { Vec2 } from '../math.js'
import { evaluateShot } from './rules.js'
import { isBallCapturedByPocket } from './pocket-geometry.js'

const DEBUG_JITTER = typeof window !== 'undefined' && window.location.hash.includes('debug-jitter')
const BASE_FRAME_MS = 1000 / 60
// Resolve the same simulation slice multiple times so dense packs settle before
// the next render, which noticeably reduces jitter without going full server physics.
const COLLISION_ITERATIONS = 6
const POSITION_CORRECTION = 0.68
const POSITION_SLOP = 0.02
const COLLISION_EPSILON = 1e-6

/**
 * 检查球桌上是否仍有非静止的球体。
 * @param {Ball[]} balls - 待检查的球体数组。
 * @returns {boolean} 若存在任意一颗滚动中的球则返回 true，否则返回 false。
 */
function hasMovingBall(balls) {
  return balls.some(ball => {
    if (ball.pocketed) return false
    const velocity = ball.physicsVel || ball.vel
    return velocity.length() > VELOCITY_THRESHOLD
  })
}

/**
 * 记录两球碰撞事件并触发音效与粒子特效。
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {Ball} first - 参与碰撞的第一颗球。
 * @param {Ball} second - 参与碰撞的第二颗球.
 * @param {number} separation - 两球碰撞时的相对分离速度。
 */
function recordBallCollision(game, first, second, separation) {
  if (game.shotActive && !game.shotState.firstContact) {
    if (first === game.cueBall && second !== game.cueBall) game.shotState.firstContact = second
    if (second === game.cueBall && first !== game.cueBall) game.shotState.firstContact = first
  }

  game.audio.playBallCollision(Math.min(1, Math.abs(separation) / 14))
  if (Math.abs(separation) > 3) {
    const firstPos = first.physicsPos || first.pos
    const secondPos = second.physicsPos || second.pos
    const midPoint = firstPos.clone().add(secondPos).mul(0.5)
    game.collisionEffects.push({ pos: midPoint, age: 0, type: 'ball' })
  }
}

/**
 * 在给定的微小时间步长内，推算母球最先撞上的目标球。
 * 用于高精度的碰撞检测与回溯，以精准锁定首碰目标。
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {Ball[]} activeBalls - 当前桌面上的活动球数组。
 * @param {number} dtScale - 时间缩放步长。
 * @returns {Object|null} 包含碰撞时刻 time 和碰撞目标 target 的对象，若无碰撞则返回 null。
 */
function findEarliestCueBallCollision(game, activeBalls, dtScale) {
  if (!game.shotActive || game.shotState.firstContact || !game.cueBall || game.cueBall.pocketed) return null

  const cueBall = game.cueBall
  const cuePos = cueBall.physicsPos || cueBall.pos
  const cueVel = cueBall.physicsVel || cueBall.vel
  const minDistance = BALL_RADIUS * 2
  let earliest = null

  activeBalls.forEach(ball => {
    if (ball === cueBall || ball.pocketed) return

    const ballPos = ball.physicsPos || ball.pos
    const ballVel = ball.physicsVel || ball.vel
    const delta = ballPos.clone().sub(cuePos)
    const relativeVelocity = ballVel.clone().sub(cueVel)
    const a = relativeVelocity.dot(relativeVelocity)
    const b = 2 * delta.dot(relativeVelocity)
    const c = delta.dot(delta) - minDistance * minDistance

    if (c <= 0 || a <= COLLISION_EPSILON) return

    const discriminant = b * b - 4 * a * c
    if (discriminant < 0) return

    const sqrtDiscriminant = Math.sqrt(discriminant)
    const impactTime = (-b - sqrtDiscriminant) / (2 * a)
    if (impactTime < -COLLISION_EPSILON || impactTime > dtScale + COLLISION_EPSILON) return

    if (!earliest || impactTime < earliest.time) {
      earliest = { time: Math.max(0, impactTime), target: ball }
    }
  })

  return earliest
}

/**
 * 精确解决两球重叠并计算碰撞后的速度反弹。
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {Ball} first - 第一颗球。
 * @param {Ball} second - 第二颗球。
 */
function resolveExactBallCollision(game, first, second) {
  const firstPos = first.physicsPos || first.pos
  const secondPos = second.physicsPos || second.pos
  const firstVel = first.physicsVel || first.vel
  const secondVel = second.physicsVel || second.vel
  const delta = secondPos.clone().sub(firstPos)
  let distance = delta.length()
  const minDistance = BALL_RADIUS * 2

  if (distance < COLLISION_EPSILON) {
    delta.x = 1
    delta.y = 0
    distance = 1
  }

  const normal = delta.mul(1 / distance)
  if (Math.abs(distance - minDistance) > COLLISION_EPSILON) {
    const midpoint = firstPos.clone().add(secondPos).mul(0.5)
    const separationOffset = normal.clone().mul(minDistance * 0.5)
    firstPos.x = midpoint.x - separationOffset.x
    firstPos.y = midpoint.y - separationOffset.y
    secondPos.x = midpoint.x + separationOffset.x
    secondPos.y = midpoint.y + separationOffset.y
  }

  const relativeVelocity = secondVel.clone().sub(firstVel)
  const separation = relativeVelocity.dot(normal)
  recordBallCollision(game, first, second, separation)

  if (separation >= 0) return

  const impulse = -(1 + BALL_BOUNCE) * separation / 2
  const impulseVector = normal.clone().mul(impulse)
  firstVel.sub(impulseVector)
  secondVel.add(impulseVector)
}

/**
 * 更新单帧的游戏物理状态。
 * 使用固定步长（Fixed Timestep）编排球体位置更新、碰撞检测与进球状态检查。
 * 
 * @param {BilliardsGame} game - 游戏实例。
 * @param {number} [frameMs=16.67] - 当前渲染帧耗时（毫秒）。
 */
export function updateGamePhysics(game, frameMs = BASE_FRAME_MS) {
  const active = game.balls.filter(ball => !ball.pocketed)
  const jitterStats = game.jitterStats || (game.jitterStats = {})
  const accumulatorBefore = typeof game.physicsAccumulatorMs === 'number' ? game.physicsAccumulatorMs : 0
  const frameBudgetMs = Math.max(0, frameMs)
  let movingBeforeStep = !!game.wasMoving

  if (game.shotActive && !jitterStats.shotPeakTracking) {
    jitterStats.shotPeakTracking = true
    jitterStats.shotPeakOverlap = 0
  } else if (!game.shotActive && jitterStats.shotPeakTracking) {
    jitterStats.shotPeakTracking = false
  }

  if (typeof game.physicsAccumulatorMs !== 'number') {
    game.physicsAccumulatorMs = 0
  }
  game.physicsAccumulatorMs += frameBudgetMs

  let substeps = 0
  let settledDuringPhysicsStep = false
  // Fixed-step simulation keeps collision ordering stable even when rendering
  // slows down or a mobile browser delivers uneven frame times.
  while (game.physicsAccumulatorMs >= FIXED_TIMESTEP_MS && substeps < MAX_PHYSICS_STEPS_PER_FRAME) {
    const dtScale = FIXED_TIMESTEP_MS / BASE_FRAME_MS
    const cueCollision = findEarliestCueBallCollision(game, active, dtScale)
    let renderSnapTargets = null

    if (cueCollision) {
      // Rewind the substep to the exact first cue-ball impact so we can capture
      // the legally relevant first contact before later overlaps muddy the state.
      if (cueCollision.time > 0) {
        active.forEach(ball => {
          ball.update(cueCollision.time)
        })
      }

      resolveExactBallCollision(game, game.cueBall, cueCollision.target)

      const remainingTime = dtScale - cueCollision.time
      if (remainingTime > 0) {
        active.forEach(ball => {
          ball.update(remainingTime)
        })
      }

      renderSnapTargets = [game.cueBall, cueCollision.target]
    } else {
      active.forEach(ball => {
        ball.update(dtScale)
      })
    }

    handleRailCollisions(game, active)
    handleBallCollisions(game, active)

    // 检查进球
    active.forEach(ball => {
      if (ball.pocketed) return
      game.pockets.forEach((pocket, pocketIndex) => {
        if (isBallCapturedByPocket(ball.physicsPos || ball.pos, pocket, pocketIndex)) {
          onBallPocketed(game, ball, pocket)
        }
      })
    })

    if (renderSnapTargets) {
      renderSnapTargets.forEach(ball => {
        ball?.syncPhysicsToRender?.()
      })
    }

    game.physicsAccumulatorMs -= FIXED_TIMESTEP_MS
    substeps++

    const movingAfterStep = hasMovingBall(active)
    if (movingBeforeStep && !movingAfterStep && !game.isGameOver) {
      settledDuringPhysicsStep = true
      movingBeforeStep = false
      game.physicsAccumulatorMs = 0
      game.evaluateShot()
      break
    }
    movingBeforeStep = movingAfterStep
  }

  if (DEBUG_JITTER) {
    jitterStats.lastPhysicsFrame = {
      frameMs,
      substeps,
      accumulatorBefore,
      accumulatorAfter: game.physicsAccumulatorMs,
      cappedAccumulator: false,
      collisionPairs: jitterStats.lastCollisionPairs || 0,
      maxOverlap: jitterStats.shotPeakOverlap || jitterStats.lastMaxOverlap || 0,
    }
  }

  const deltaSeconds = frameBudgetMs / 1000
  game.releaseFlash = Math.max(0, game.releaseFlash - deltaSeconds)
  game.balls.forEach(ball => {
    ball.advancePocketAnimation?.(deltaSeconds)
  })

  // 更新进球得分动画的时间
  game.scorePocketEffects = game.scorePocketEffects
    .map(effect => ({ ...effect, age: effect.age + deltaSeconds }))
    .filter(effect => effect.age < effect.duration)
  
  // 时间耗尽逻辑
  if (game.timeLeft <= 0 && !game.isMoving()) {
    game.timeLeft = 0
  }

  // 当所有球停止移动时评估本轮结果
  if (!settledDuringPhysicsStep && game.wasMoving && !game.isMoving() && !game.isGameOver) {
    game.evaluateShot()
  }
  game.wasMoving = game.isMoving()
}

/**
 * 处理球体落入球袋（进球）时的核心逻辑。
 * 包括归零速度、触发音效、播放动画、评估本轮得分和判定犯规等。
 * 
 * @param {BilliardsGame} game - 游戏实例。
 * @param {Ball} ball - 落袋的球体实体。
 * @param {Vec2} pocketPos - 目标球袋中心点位置坐标。
 */
export function onBallPocketed(game, ball, pocketPos) {
  if (ball.pocketed) return
  ball.pocketed = true
  ball.vel = new Vec2(0, 0)
  ball.lastPocketPos = pocketPos ? pocketPos.clone() : null
  if (pocketPos && typeof ball.startPocketAnimation === 'function') {
    ball.startPocketAnimation(pocketPos)
  }
  if (pocketPos) {
    spawnPocketScoreEffect(game, pocketPos)
  }
  game.audio.playPocket()

  // 处理母球落袋
  if (ball.type === 'cue') {
    game.shotState.cuePocketed = true
    game.setStatusMessage(game.isBreakShot ? '开球犯规：白球落袋' : '犯规：白球落袋', 1800)
    game.updateUI()
    return
  }

  // 处理黑八落袋
  if (ball.type === 'eight') {
    game.shotState.eightPocketed = true
    game.setStatusMessage('黑八入袋', 1400)
    game.updateUI()
    return
  }

  game.shotState.pocketedBalls.push(ball)
  game.updateUI()
}

/**
 * 检测并处理所有球体与桌台库边（边界）的碰撞和反弹。
 * 包含了库边切向摩擦阻尼的计算。
 * @param {BilliardsGame} game - 游戏实例。
 * @param {Ball[]} activeBalls - 活动球体数组。
 */
function handleRailCollisions(game, activeBalls) {
  const RAIL_FRICTION = 0.96; // 库边切向摩擦力：使沿库边滑行的球自然减速
  const pocketProximity = POCKET_RADIUS * 1.35
  activeBalls.forEach(ball => {
    const pos = ball.physicsPos || ball.pos
    const vel = ball.physicsVel || ball.vel
    const leftLimit = -TABLE_WIDTH / 2 + PLAYABLE_AREA_INSET_LEFT
    const rightLimit = TABLE_WIDTH / 2 - PLAYABLE_AREA_INSET_RIGHT
    const topLimit = -TABLE_HEIGHT / 2 + PLAYABLE_AREA_INSET_TOP
    const bottomLimit = TABLE_HEIGHT / 2 - PLAYABLE_AREA_INSET_BOTTOM
    
    const nearTopLeftPocket = game.pockets[0] && Vec2.distance(pos, game.pockets[0]) < pocketProximity
    const nearTopMiddlePocket = game.pockets[1] && Vec2.distance(pos, game.pockets[1]) < pocketProximity
    const nearTopRightPocket = game.pockets[2] && Vec2.distance(pos, game.pockets[2]) < pocketProximity
    const nearBottomLeftPocket = game.pockets[3] && Vec2.distance(pos, game.pockets[3]) < pocketProximity
    const nearBottomMiddlePocket = game.pockets[4] && Vec2.distance(pos, game.pockets[4]) < pocketProximity
    const nearBottomRightPocket = game.pockets[5] && Vec2.distance(pos, game.pockets[5]) < pocketProximity
    
    // 左右库边碰撞检测
    if (pos.x < leftLimit) {
      const enteringLeftPocket = nearTopLeftPocket || nearBottomLeftPocket
      if (!enteringLeftPocket) {
          const impact = Math.abs(vel.x)
          pos.x = leftLimit
          vel.x *= -WALL_BOUNCE
          vel.y *= RAIL_FRICTION // 加入切向摩擦
          if (game.shotActive) {
            game.shotState.railContacts++
            if (game.shotState.firstContact) game.shotState.railContactsAfterHit++
          }
          game.audio.playRailHit(Math.min(1, impact / 18))
          if (impact > 2) game.collisionEffects.push({ pos: new Vec2(-TABLE_WIDTH/2, pos.y), age: 0, type: 'rail' })
      }
    }
    if (pos.x > rightLimit) {
      const enteringRightPocket = nearTopRightPocket || nearBottomRightPocket
      if (!enteringRightPocket) {
          const impact = Math.abs(vel.x)
          pos.x = rightLimit
          vel.x *= -WALL_BOUNCE
          vel.y *= RAIL_FRICTION // 加入切向摩擦
          if (game.shotActive) {
            game.shotState.railContacts++
            if (game.shotState.firstContact) game.shotState.railContactsAfterHit++
          }
          game.audio.playRailHit(Math.min(1, impact / 18))
          if (impact > 2) game.collisionEffects.push({ pos: new Vec2(TABLE_WIDTH/2, pos.y), age: 0, type: 'rail' })
      }
    }

    // 上下库边碰撞检测
    if (pos.y < topLimit) {
      const enteringTopPocket = nearTopLeftPocket || nearTopMiddlePocket || nearTopRightPocket
      if (!enteringTopPocket) {
          const impact = Math.abs(vel.y)
      pos.y = topLimit
          vel.y *= -WALL_BOUNCE
          vel.x *= RAIL_FRICTION // 加入切向摩擦
          if (game.shotActive) {
            game.shotState.railContacts++
            if (game.shotState.firstContact) game.shotState.railContactsAfterHit++
          }
          game.audio.playRailHit(Math.min(1, impact / 18))
          if (impact > 2) game.collisionEffects.push({ pos: new Vec2(pos.x, -TABLE_HEIGHT/2), age: 0, type: 'rail' })
      }
    }
    if (pos.y > bottomLimit) {
      const enteringBottomPocket = nearBottomLeftPocket || nearBottomMiddlePocket || nearBottomRightPocket
      if (!enteringBottomPocket) {
          const impact = Math.abs(vel.y)
      pos.y = bottomLimit
          vel.y *= -WALL_BOUNCE
          vel.x *= RAIL_FRICTION // 加入切向摩擦
          if (game.shotActive) {
            game.shotState.railContacts++
            if (game.shotState.firstContact) game.shotState.railContactsAfterHit++
          }
          game.audio.playRailHit(Math.min(1, impact / 18))
          if (impact > 2) game.collisionEffects.push({ pos: new Vec2(pos.x, TABLE_HEIGHT/2), age: 0, type: 'rail' })
      }
    }
  })
}

/**
 * 采用多次迭代算法检测并解决桌面所有活动球体之间的碰撞和重叠。
 * 能够有效防止球体高密度接触时的抖动穿透现象。
 * @param {BilliardsGame} game - 游戏实例。
 * @param {Ball[]} activeBalls - 活动球体数组。
 */
function handleBallCollisions(game, activeBalls) {
  let maxOverlap = 0
  let collisionPairs = 0
  const orderedBalls = [...activeBalls].sort((first, second) => {
    const firstKey = `${first.type}:${first.label}`
    const secondKey = `${second.type}:${second.label}`
    return firstKey.localeCompare(secondKey)
  })

  for (let iteration = 0; iteration < COLLISION_ITERATIONS; iteration++) {
    let iterationMaxOverlap = 0
    for (let i = 0; i < orderedBalls.length; i++) {
      for (let j = i + 1; j < orderedBalls.length; j++) {
        const first = orderedBalls[i]
        const second = orderedBalls[j]
        const firstPos = first.physicsPos || first.pos
        const secondPos = second.physicsPos || second.pos
        const firstVel = first.physicsVel || first.vel
        const secondVel = second.physicsVel || second.vel
        const delta = secondPos.clone().sub(firstPos)
        let distance = delta.length()
        const minDistance = BALL_RADIUS * 2

        if (distance >= minDistance) continue

        if (distance < 1e-6) {
          delta.x = 1
          delta.y = 0
          distance = 1
        }

        const normal = delta.mul(1 / distance)
        const overlap = minDistance - distance
        collisionPairs++
        maxOverlap = Math.max(maxOverlap, overlap)
        iterationMaxOverlap = Math.max(iterationMaxOverlap, overlap)
        const correctionMagnitude = Math.max(0, overlap - POSITION_SLOP) * 0.5 * POSITION_CORRECTION

        if (correctionMagnitude > 0) {
          const correction = normal.clone().mul(correctionMagnitude)
          firstPos.sub(correction)
          secondPos.add(correction)
        }

        const relativeVelocity = secondVel.clone().sub(firstVel)
        const separation = relativeVelocity.dot(normal)

        if (iteration === 0) recordBallCollision(game, first, second, separation)

        if (separation >= 0) continue

        const impulse = -(1 + BALL_BOUNCE) * separation / 2
        const impulseVector = normal.clone().mul(impulse)
        firstVel.sub(impulseVector)
        secondVel.add(impulseVector)
      }
    }

    if (DEBUG_JITTER && iterationMaxOverlap > 0) {
      console.log(`[JitterLog] Collision iteration ${iteration + 1}: maxOverlap=${iterationMaxOverlap.toFixed(3)}px`)
    }
  }

  if (game.jitterStats) {
    game.jitterStats.lastMaxOverlap = maxOverlap
    game.jitterStats.lastCollisionPairs = collisionPairs
    if (game.jitterStats.shotPeakTracking) {
      game.jitterStats.shotPeakOverlap = Math.max(game.jitterStats.shotPeakOverlap || 0, maxOverlap)
    }
  }
}

/**
 * 在指定位置（通常是球袋中心）生成进球得分的爆炸放射状火花粒子特效。
 * @param {BilliardsGame} game - 游戏实例。
 * @param {Vec2} position - 特效生成的中心点位置坐标。
 */
function spawnPocketScoreEffect(game, position) {
  game.scorePocketEffects.push({
    pos: position.clone(),
    age: 0,
    duration: POCKET_SCORE_EFFECT_DURATION,
    sparks: Array.from({ length: 12 }, (_, index) => {
      const angle = (Math.PI * 2 * index) / 12 + (index % 2) * 0.12
      const speed = 12 + (index % 4) * 4
      return {
        angle,
        speed,
        radius: 1.8 + (index % 3) * 0.7,
      }
    }),
  })
}
