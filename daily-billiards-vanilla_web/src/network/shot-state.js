/**
 * @file shot-state.js
 * @description 处理联机击球状态的序列化、归一化、反序列化以及定点数哈希计算。
 * 旨在消除由于多端浮点数计算微弱差异导致的分叉（fork）。
 */

import { Vec2 } from '../math.js'

/** @type {number} 球状态浮点数转定点数时的精度倍数系数。 */
const BALL_STATE_PRECISION = 100

/**
 * 安全地检测一个对象是否具备指定的自有属性。
 * @param {Object} value - 被检测的目标对象。
 * @param {string} key - 自有属性名称。
 * @returns {boolean} 若拥有该属性则返回 true，否则返回 false。
 */
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

/**
 * 生成代表单个球的唯一标识符。
 * @param {Object} ballLike - 具备 type 和 label 的球体对象。
 * @returns {string} 类似 "solid:3" 或 "cue:cue" 的格式化字符串。
 */
function ballIdOf(ballLike) {
  const type = ballLike.type || 'unknown'
  const label = ballLike.label || type
  return `${type}:${label}`
}

/**
 * 将浮点数转换为定点数以规避精度损失。
 * @param {number} value - 待转换的浮点数值。
 * @returns {number} 转换后的定点数整数值。
 */
function quantize(value) {
  return Math.round(Number(value || 0) * BALL_STATE_PRECISION)
}

/**
 * 对球体状态列表进行稳定排序（按唯一标识符 id）。
 * @param {Object[]} states - 包含 id 属性的球体状态对象数组。
 * @returns {Object[]} 稳定排序后的新数组。
 */
function sortBallStates(states) {
  return [...states].sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * 将局内真实的 Ball 实体列表转化为归一化（定点数）的传输数据模型。
 * @param {Ball[]} balls - 游戏物理球体实例数组。
 * @returns {Object[]} 归一化且排好序的球体状态数据集。
 */
export function normalizeBallStateFromBalls(balls) {
  // Stable ordering + quantization gives us deterministic hashes across clients,
  // which is what lets lightweight sync decide whether two settled tables match.
  return sortBallStates(
    balls.map(ball => {
      const pos = ball.physicsPos || ball.pos || new Vec2(0, 0)
      const vel = ball.physicsVel || ball.vel || new Vec2(0, 0)
      return {
        id: ballIdOf(ball),
        type: ball.type,
        label: ball.label,
        x: quantize(pos.x),
        y: quantize(pos.y),
        vx: quantize(vel.x),
        vy: quantize(vel.y),
        pocketed: !!ball.pocketed,
      }
    }),
  )
}

/**
 * 将从网络中转传来的原始快照球体列表转化为标准的归一化数据模型。
 * @param {Object[]} ballStates - 从网络封包中提取的原始球体状态数组。
 * @returns {Object[]} 归一化后的稳定状态数据数组。
 */
export function normalizeBallStateFromSnapshot(ballStates) {
  if (!Array.isArray(ballStates)) return []
  return sortBallStates(
    ballStates.map(ball => ({
      id: ball.id || ballIdOf(ball),
      type: ball.type,
      label: ball.label,
      x: quantize(ball.x),
      y: quantize(ball.y),
      vx: quantize(ball.vx),
      vy: quantize(ball.vy),
      pocketed: !!ball.pocketed,
    })),
  )
}

/**
 * 将定点数的归一化球体数据还原为常规的浮点数数据模型。
 * @param {Object[]} normalizedStates - 归一化的球体状态数据数组。
 * @returns {Object[]} 包含标准浮点数坐标及速度的球体数据包。
 */
export function denormalizeBallState(normalizedStates) {
  return (normalizedStates || []).map(ball => ({
    id: ball.id,
    type: ball.type,
    label: ball.label,
    x: ball.x / BALL_STATE_PRECISION,
    y: ball.y / BALL_STATE_PRECISION,
    vx: ball.vx / BALL_STATE_PRECISION,
    vy: ball.vy / BALL_STATE_PRECISION,
    pocketed: !!ball.pocketed,
  }))
}

/**
 * 基于归一化球体状态计算出防精度分叉的字符串签名哈希。
 * @param {Object[]} normalizedStates - 归一化的状态数据数组。
 * @returns {string} 状态签名字符串。
 */
export function buildBallStateHash(normalizedStates) {
  return (normalizedStates || [])
    .map(ball => [
      ball.id,
      ball.x,
      ball.y,
      ball.vx,
      ball.vy,
      ball.pocketed ? 1 : 0,
    ].join(':'))
    .join('|')
}

/**
 * 构建用于传输的桌面球体停稳后的权威对账数据集。
 * @param {BilliardsGame} game - 游戏主实例。
 * @returns {Object} 包含反序列化球状态和一致性校验哈希的数据包。
 */
export function buildSettledSnapshotPayload(game) {
  const normalized = normalizeBallStateFromBalls(game.balls)
  return {
    // Send denormalized coordinates for easy application, but keep the hash built
    // from the normalized version so tiny floating-point drift does not fork rooms.
    balls: denormalizeBallState(normalized),
    stateHash: buildBallStateHash(normalized),
  }
}

/**
 * 包装生成具备防欺诈、防数据篡改的安全状态同步广播负载。
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {Object} [options={}] - 控制项选项。
 * @returns {Object} 打包好的广播数据载荷。
 */
export function buildAuthoritySafeSyncPayload(game, options = {}) {
  const payload = {
    ...buildSettledSnapshotPayload(game),
  }

  if (options.syncKind) payload.syncKind = options.syncKind
  if (options.isLive === true) payload.isLive = true
  if (hasOwn(options, 'ballInHand')) payload.ballInHand = options.ballInHand === true
  if (options.ballInHandZone) payload.ballInHandZone = options.ballInHandZone
  if (hasOwn(options, 'settledAt')) payload.settledAt = options.settledAt
  if (options.settledSignature) payload.settledSignature = options.settledSignature
  if (options.sourceShotId) payload.sourceShotId = options.sourceShotId
  if (options.shotProtocol) payload.shotProtocol = options.shotProtocol

  return payload
}

/**
 * 创建用于发送至服务端并广播的单杆击球结算报告。
 * @param {BilliardsGame} game - 游戏主实例。
 * @param {string} [senderRole='shooter'] - 发送人身份标识。
 * @returns {Object} 击球结算报告数据包。
 */
export function createShotEndReport(game, senderRole = 'shooter') {
  const settledSnapshot = buildSettledSnapshotPayload(game)
  const pocketedBallIds = game.shotState.pocketedBalls
    .map(ball => `${ball.type}:${ball.label || ball.type}`)
    .sort()

  return {
    turnId: game.turnId,
    stateVersion: game.stateVersion,
    shotToken: game.shotToken,
    senderRole,
    firstContactBallId: game.shotState.firstContact
      ? `${game.shotState.firstContact.type}:${game.shotState.firstContact.label || game.shotState.firstContact.type}`
      : null,
    pocketedBallIds,
    cuePocketed: !!game.shotState.cuePocketed,
    eightPocketed: !!game.shotState.eightPocketed,
    railContacts: Number(game.shotState.railContacts || 0),
    finalBallState: settledSnapshot.balls,
    finalStateHash: settledSnapshot.stateHash,
    isBreakShot: !!game.isBreakShot,
  }
}

/**
 * 从服务端返回的房间负载中过滤并解析出最简版的状态与回合对账元数据。
 * @param {Object} [roomLike={}] - 房间数据包。
 * @returns {Object} 对账元数据快照。
 */
export function snapshotStateFromRoomPayload(roomLike = {}) {
  return {
    turnId: roomLike.turnId ?? 1,
    stateVersion: roomLike.stateVersion ?? 1,
    shotToken: roomLike.shotToken ?? null,
    roomPhase: roomLike.status || roomLike.roomPhase || 'WAITING',
    stateHash: roomLike.stateHash || '',
  }
}
