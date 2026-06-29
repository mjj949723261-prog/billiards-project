/**
 * @file pocket-geometry.js
 * @description 处理球桌袋口的进球几何与碰撞判定。
 * 包含袋口边缘深度、袋角走廊碰撞通道及捕获半径等三维投影数学计算。
 */

import {
  BALL_RADIUS,
  PLAYABLE_AREA_INSET_BOTTOM,
  PLAYABLE_AREA_INSET_LEFT,
  PLAYABLE_AREA_INSET_RIGHT,
  PLAYABLE_AREA_INSET_TOP,
  POCKET_CAPTURE_RADIUS,
  POCKET_RADIUS,
  TABLE_HEIGHT,
  TABLE_WIDTH,
} from '../constants.js?v=20260512_table_surface_restore'
import { Vec2 } from '../math.js'

/** @type {number} 底袋/顶袋口判定区（落袋过渡）的最大深度（像素）。 */
const CORNER_POCKET_MOUTH_DEPTH = BALL_RADIUS * 0.18
/** @type {number} 中袋口判定区（落袋过渡）的最大深度（像素）。 */
const SIDE_POCKET_MOUTH_DEPTH = BALL_RADIUS * 0.55
/** @type {number} 底袋/顶袋口有效捕获区域的半宽度（像素）。 */
const CORNER_MOUTH_HALF_WIDTH = POCKET_RADIUS * 0.98
/** @type {number} 中袋口有效捕获区域的半宽度（像素）。 */
const SIDE_MOUTH_HALF_WIDTH = POCKET_RADIUS * 1.08

/**
 * 获取球桌六个球袋口的几何边界中心坐标（用于物理捕获计算）。
 * @returns {Vec2[]} 六个球袋口物理几何中心点的坐标数组。
 */
export function getPocketMouthCenters() {
  const rollAreaX = -TABLE_WIDTH / 2 + PLAYABLE_AREA_INSET_LEFT
  const rollAreaY = -TABLE_HEIGHT / 2 + PLAYABLE_AREA_INSET_TOP
  const rollAreaWidth = TABLE_WIDTH - PLAYABLE_AREA_INSET_LEFT - PLAYABLE_AREA_INSET_RIGHT
  const rollAreaHeight = TABLE_HEIGHT - PLAYABLE_AREA_INSET_TOP - PLAYABLE_AREA_INSET_BOTTOM

  return [
    new Vec2(rollAreaX, rollAreaY),
    new Vec2(0, rollAreaY),
    new Vec2(rollAreaX + rollAreaWidth, rollAreaY),
    new Vec2(rollAreaX, rollAreaY + rollAreaHeight),
    new Vec2(0, rollAreaY + rollAreaHeight),
    new Vec2(rollAreaX + rollAreaWidth, rollAreaY + rollAreaHeight),
  ]
}

/**
 * 获取指定球袋的边界捕获几何描述（包括轴向、正切向量及袋宽信息）。
 * @param {Vec2} pocketCenter - 球袋的逻辑中心坐标。
 * @param {number} pocketIndex - 球袋索引（0 - 5）。
 * @returns {Object|null} 球袋捕获几何描述对象，若索引越界则返回 null。
 */
export function getPocketCaptureProfile(pocketCenter, pocketIndex) {
  const mouth = getPocketMouthCenters()[pocketIndex]
  if (!mouth) return null

  const centerDelta = pocketCenter.clone().sub(mouth)
  const centerDepth = centerDelta.length()
  const axis = centerDelta.clone().normalize()
  const tangent = new Vec2(-axis.y, axis.x)
  const isSidePocket = pocketIndex === 1 || pocketIndex === 4

  return {
    center: pocketCenter,
    mouth,
    axis,
    centerDepth,
    tangent,
    captureRadius: POCKET_CAPTURE_RADIUS,
    mouthDepth: isSidePocket ? SIDE_POCKET_MOUTH_DEPTH : CORNER_POCKET_MOUTH_DEPTH,
    mouthHalfWidth: isSidePocket ? SIDE_MOUTH_HALF_WIDTH : CORNER_MOUTH_HALF_WIDTH,
  }
}

/**
 * 判定球体当前是否被某个特定的球袋捕获（进球）。
 * 包含了袋角走廊（Jaw corridor） and 袋口深度的双轴投影物理判定。
 * @param {Vec2} ballPos - 球体的逻辑位置坐标。
 * @param {Vec2} pocketCenter - 球袋的逻辑中心坐标。
 * @param {number} pocketIndex - 球袋索引（0 - 5）。
 * @returns {boolean} 若球体已被该球袋捕获进球则返回 true，否则返回 false。
 */
export function isBallCapturedByPocket(ballPos, pocketCenter, pocketIndex) {
  const profile = getPocketCaptureProfile(pocketCenter, pocketIndex)
  if (!profile) return false

  const mouthDelta = ballPos.clone().sub(profile.mouth)
  const depth = mouthDelta.dot(profile.axis)
  if (depth < profile.mouthDepth) return false

  const lateral = Math.abs(mouthDelta.dot(profile.tangent))
  const insideJawCorridor = depth <= profile.centerDepth + BALL_RADIUS * 0.9
  if (insideJawCorridor) {
    return lateral <= profile.mouthHalfWidth
  }

  return Vec2.distance(ballPos, profile.center) < profile.captureRadius
}
