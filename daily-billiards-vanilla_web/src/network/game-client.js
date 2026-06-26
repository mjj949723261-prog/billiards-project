/**
 * @file game-client.js
 * @description 使用 STOMP 和 SockJS 的 WebSocket 客户端，用于实时多人游戏协调。
 * 处理加入房间、瞄准同步、执行击球以及游戏状态快照同步。
 */

/**
 * 创建一个在内存中运行的 Key-Value 字典存储器。
 * 当且仅当浏览器隐私模式下 `localStorage` 挂掉或在测试环境运行时作为兜底存储策略。
 * 
 * @returns {Object} 具备存储接口（getItem、setItem、removeItem）的存储回退对象。
 */
function createMemoryStorage() {
    const memory = new Map();
    return {
        getItem(key) {
            return memory.has(key) ? memory.get(key) : null;
        },
        setItem(key, value) {
            memory.set(key, String(value));
        },
        removeItem(key) {
            memory.delete(key);
        }
    };
}

/** @type {Storage} 用于持久化玩家和房间数据的存储机制。 */
const storage = typeof globalThis.localStorage !== 'undefined'
    ? globalThis.localStorage
    : createMemoryStorage();

/**
 * 解析和决策多人联机游戏后端的 WebSocket 服务基础基准源地址。
 * 
 * @returns {string} 服务器网络访问根源（Origin URL）。
 */
export function resolveServerOrigin() {
    if (typeof window === 'undefined' || !window.location) {
        return 'http://127.0.0.1:8080';
    }

    if (window.BILLIARDS_SERVER_ORIGIN) {
        return window.BILLIARDS_SERVER_ORIGIN;
    }

    const { protocol, hostname } = window.location;
    const serverHostname = hostname || '127.0.0.1';
    return `${protocol}//${serverHostname}:8080`;
}

import { AuthService } from './auth-service.js';

function readDebugFlags() {
    if (typeof window === 'undefined') {
        return {
            stomp: false,
            roomFlow: false,
            syncFlow: false,
            aimFlow: false,
        };
    }

    const hash = window.location?.hash || '';
    const search = window.location?.search || '';
    const storageDebug = typeof globalThis.localStorage !== 'undefined'
        ? globalThis.localStorage.getItem('billiards_debug') || ''
        : '';
    const source = `${hash} ${search} ${storageDebug}`.toLowerCase();

    return {
        stomp: source.includes('debug-stomp'),
        roomFlow: source.includes('debug-room'),
        syncFlow: source.includes('debug-sync'),
        aimFlow: source.includes('debug-aim'),
    };
}

const DEBUG_FLAGS = readDebugFlags();

function debugLog(channel, ...args) {
    if (!DEBUG_FLAGS[channel]) return;
    console.log(...args);
}

function summarizeSyncContent(content) {
    const room = content?.room || {};
    const balls = content?.ballState?.balls || content?.ballState || content?.balls || [];
    const cueBall = Array.isArray(balls)
        ? balls.find(ball => ball?.type === 'cue')
        : null;
    return {
        syncKind: content?.syncKind || 'unknown',
        authoritative: content?.authoritative === true,
        isLive: content?.isLive === true,
        roomStatus: room?.status || content?.roomPhase || '',
        currentTurnPlayerId: room?.currentTurnPlayerId || '',
        ballInHand: room?.ballInHand ?? content?.ballInHand ?? null,
        ballInHandZone: room?.ballInHandZone || content?.ballInHandZone || '',
        cuePocketed: cueBall?.pocketed ?? null,
        cueX: cueBall?.x ?? null,
        cueY: cueBall?.y ?? null,
        turnId: room?.turnId ?? content?.turnId ?? null,
        stateVersion: room?.stateVersion ?? content?.stateVersion ?? null,
        shotToken: room?.shotToken ?? content?.shotToken ?? null,
    };
}

// Keep log formatting in one place so reconnect/sync investigations can compare
// messages across personal queue, room topic, and authoritative snapshots.

/**
 * 所有网络通信的单例客户端对象。
 */
export const GameClient = {
    /** @type {Object|null} STOMP over WebSocket 客户端实例。 */
    stompClient: null,
    /** @type {Object|null} 当前房间消息的订阅对象。 */
    roomSubscription: null,
    subscribedRoomId: null,
    /** @type {string} 当前连接状态 ('idle', 'connecting', 'connected')。 */
    connectionState: 'idle',
    reconnectAttempts: 0,
    maxReconnectAttempts: 5,
    reconnectDelay: 2000,
    reconnectTimer: null,
    lastConnectionParams: null,  // 保存最后的连接参数用于重连
    /** @type {string} 当前玩家的唯一持久化 ID。 */
    get playerId() {
        // 如果已登录，优先使用用户 ID；否则使用随机 ID（仅用于游客或未登录状态）
        const user = AuthService.getUser();
        if (user) {
            return 'u_' + user.id;
        }

        let id = sessionStorage.getItem('billiards_player_id');
        if (!id) {
            id = 'guest_' + Math.random().toString(36).substr(2, 9);
            sessionStorage.setItem('billiards_player_id', id);
        }
        return id;
    },
    /** @type {string|null} 当前所在的房间 ID。 */
    roomId: null,
    /** @type {string} 玩家显示的昵称。 */
    get nickname() {
        const user = AuthService.getUser();
        if (user) return user.nickname;
        return sessionStorage.getItem('billiards_nickname') || '';
    },
    set nickname(val) {
        sessionStorage.setItem('billiards_nickname', val);
    },
    /** @type {Object<string, string>} 玩家 ID 到昵称的映射。 */
    playerNames: {},
    /** @type {boolean} 当前是否轮到本客户端击球。 */
    isMyTurn: false,
    /** @type {boolean} 是否启用轻量裁决协议。 */
    lightweightAuthorityEnabled: true,
    /** @type {string} 当前房间阶段。 */
    roomPhase: 'WAITING',

    /**
     * 检测当前页面运行环境是否缺失 SockJS 或 Stomp 联机底层核心依赖包。
     * 
     * @returns {string[]} 缺失的依赖模块名称数组，全部健全则返回空数组。
     */
    getMissingRealtimeDependencies() {
        const missing = [];
        if (typeof globalThis.SockJS === 'undefined') missing.push('SockJS');
        if (typeof globalThis.Stomp === 'undefined') missing.push('Stomp');
        return missing;
    },

    /**
     * 建立多人联机网络服务的主连接入口。
     * 检测依赖完整度、为已登录账户注入 Bearer Token 鉴权头、连接服务端并自动订阅个人信道与房间主题。
     * 
     * @param {string} nickname - 玩家本次的昵称。
     * @param {Function} [onConnected] - 联机管道成功连通后的回调函数。
     * @param {string|null} [requestedRoomId=null] - 期望直接加入的特定房间 ID。
     */
    connect(nickname, onConnected, requestedRoomId = null) {
        if (this.connectionState === 'connecting' || this.connectionState === 'connected') {
            return;
        }

        const missingDependencies = this.getMissingRealtimeDependencies();
        if (missingDependencies.length > 0) {
            const reason = `联机依赖加载失败：${missingDependencies.join(', ')}`;
            if (window.handleConnectionError) {
                window.handleConnectionError(reason);
                return;
            }
            throw new Error(reason);
        }

        // Save the original join intent so automatic reconnect can rebuild the
        // same room session without asking the UI layer to restitch state.
        this.lastConnectionParams = { nickname, onConnected, requestedRoomId };
        this.nickname = nickname;
        this.connectionState = 'connecting';

        const socket = new SockJS(`${resolveServerOrigin()}/game-socket`);
        this.stompClient = Stomp.over(socket);
        this.stompClient.debug = (msg) => debugLog('stomp', '[STOMP]', msg);

        // 配置心跳：客户端每 10 秒发送，期望服务端每 10 秒发送
        this.stompClient.heartbeat.outgoing = 10000;
        this.stompClient.heartbeat.incoming = 10000;

        // 构建 STOMP 连接头部，包含 JWT (如果已登录)
        const headers = {};
        const token = AuthService.getToken();
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }

        this.stompClient.connect(headers, () => {
            debugLog('roomFlow', '[Realtime] Connected', { playerId: this.playerId, requestedRoomId });
            this.connectionState = 'connected';
            this.reconnectAttempts = 0;  // 重置重连计数

            // Explicit room joins subscribe early so a slow personal-queue echo
            // cannot leave the UI stuck in "joining" while room snapshots are already flowing.
            if (requestedRoomId) {
                this.roomId = requestedRoomId;
                storage.setItem('billiards_room_id', this.roomId);
                this.subscribeToRoom(this.roomId);
            }

            // 订阅个人消息队列，用于接收房间分配等信息
            this.stompClient.subscribe('/queue/player/' + this.playerId, (sdkEvent) => {
                const msg = JSON.parse(sdkEvent.body);
                debugLog(msg.type === 'ERROR' ? 'syncFlow' : 'roomFlow', '[Realtime] Personal message', {
                    type: msg.type,
                    roomId: msg.roomId,
                    senderId: msg.senderId,
                });
                if (msg.type === 'JOIN') {
                    this.roomId = msg.roomId;
                    storage.setItem('billiards_room_id', this.roomId);
                    debugLog('roomFlow', '[Realtime] Joined room', { roomId: this.roomId });
                    this.subscribeToRoom(this.roomId);
                }

                // Personal-queue JOIN / ERROR / ROOM_SNAPSHOT must go through the
                // same dispatcher as topic traffic, or explicit room entry can
                // dead-end in UI state that never sees the recovery snapshot.
                this.onMessageReceived(msg);
            });

            // 发送加入房间请求
            this.stompClient.send("/app/game.join", {}, JSON.stringify({
                type: 'JOIN',
                senderId: this.playerId,
                roomId: requestedRoomId,
                content: { nickname: this.nickname }
            }));

            if (onConnected) onConnected();
        }, (error) => {
            debugLog('roomFlow', '[Realtime] Connection error', { error, attempts: this.reconnectAttempts });
            this.connectionState = 'idle';
            this.cleanupConnection();

            // 尝试自动重连
            if (this.reconnectAttempts < this.maxReconnectAttempts) {
                this.attemptReconnect();
            } else {
                // 超过最大重连次数，通知用户
                this.roomId = null;
                this.isMyTurn = false;
                this.lastConnectionParams = null;
                if (window.handleConnectionError) {
                    const message = error?.message || error?.toString?.() || '连接游戏服务器失败';
                    window.handleConnectionError(message + `（已重试 ${this.reconnectAttempts} 次）`);
                    return;
                }
                alert('连接游戏服务器失败，请确保后端服务已启动');
            }
        });

        // 监听 WebSocket 断开事件
        socket.onclose = () => {
            debugLog('roomFlow', '[Realtime] WebSocket closed');
            if (this.connectionState === 'connected') {
                this.connectionState = 'idle';
                this.handleUnexpectedDisconnect();
            }
        };
    },

    /**
     * 在联机中途遭遇网络闪断时，执行基于指数退避时间惩罚的自动重新连接重试。
     */
    attemptReconnect() {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
        }

        this.reconnectAttempts++;
        const delay = this.reconnectDelay * Math.min(this.reconnectAttempts, 3);  // 指数退避，最多 6 秒

        debugLog('roomFlow', `[Realtime] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})`);

        // 更新 UI 显示重连状态
        if (window.updateGameplayRoomChrome) {
            window.updateGameplayRoomChrome();
        }

        this.reconnectTimer = setTimeout(() => {
            if (this.lastConnectionParams) {
                const { nickname, onConnected, requestedRoomId } = this.lastConnectionParams;
                this.connect(nickname, onConnected, requestedRoomId);
            }
        }, delay);
    },

    /**
     * 拦截和处置未被预期的网络管道闭合事件，根据当前游戏进行状态分流调度重连或退出流程。
     */
    handleUnexpectedDisconnect() {
        debugLog('roomFlow', '[Realtime] Unexpected disconnect detected');

        // 如果在游戏中，尝试重连
        if (this.roomId && this.reconnectAttempts < this.maxReconnectAttempts) {
            this.attemptReconnect();
        } else {
            // 否则清理状态
            this.roomId = null;
            this.isMyTurn = false;
            if (window.handleConnectionError) {
                window.handleConnectionError('连接已断开');
            }
        }
    },

    /**
     * 安全彻底地清理及关闭当前的 WebSocket 连接与所有 STOMP 订阅管道。
     */
    cleanupConnection() {
        // 清理重连定时器
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        if (this.roomSubscription) {
            this.roomSubscription.unsubscribe();
            this.roomSubscription = null;
        }

        if (this.stompClient) {
            try {
                if (this.stompClient.connected) {
                    this.stompClient.disconnect(() => {});
                }
            } catch (error) {
                console.warn('disconnect failed', error);
            }
            this.stompClient = null;
        }
    },

    /**
     * 主动退出对局或撤销自动匹配，完全复位本地所有的网络联机状态。
     */
    cancelMatchmaking() {
        this.connectionState = 'idle';
        this.isMyTurn = false;
        this.roomId = null;
        this.reconnectAttempts = 0;
        this.lastConnectionParams = null;
        storage.removeItem('billiards_room_id');
        this.cleanupConnection();
    },

    /**
     * 订阅指定的联机房间主题，使本地可以接收该房间内其他玩家和系统的动作广播。
     * 
     * @param {string} roomId - 目标房间 ID。
     */
    subscribeToRoom(roomId) {
        if (this.roomSubscription && this.subscribedRoomId === roomId) {
            return;
        }
        if (this.roomSubscription) {
            this.roomSubscription.unsubscribe();
        }
        this.subscribedRoomId = roomId;
        this.roomSubscription = this.stompClient.subscribe('/topic/room/' + roomId, (sdkEvent) => {
            this.onMessageReceived(JSON.parse(sdkEvent.body));
        });
    },

    /**
     * 网络核心通信的路由消息分发总控制器。
     * 解析 STOMP 传输的所有事件负载（包括加入、击球、微调瞄准、同步、超时、聊天及状态对账等），并派发到各子系统。
     * 
     * @param {Object} msg - 接收到的完整消息数据包。
     */
    onMessageReceived(msg) {
        if (msg.type === 'AIM') {
            debugLog('aimFlow', '[Realtime] AIM', {
                roomId: msg.roomId,
                senderId: msg.senderId,
                aimAngle: msg.content?.aimAngle,
                pullDistance: msg.content?.pullDistance,
            });
        } else if (msg.type === 'SYNC_STATE') {
            debugLog('syncFlow', '[Realtime] SYNC_STATE', summarizeSyncContent(msg.content));
        } else {
            debugLog('roomFlow', '[Realtime] Room message', {
                type: msg.type,
                roomId: msg.roomId,
                senderId: msg.senderId,
            });
        }
        switch(msg.type) {
            case 'JOIN':
                if (msg.content && window.handleGameStart) {
                    const data = msg.content;
                    const roomObj = data.room || data;
                    const finalRoomId = msg.roomId || roomObj.roomId || roomObj.id;
                    this.isMyTurn = (roomObj.currentTurnPlayerId === this.playerId);
                    this.roomPhase = roomObj.status || this.roomPhase;
                    
                    const mergedRoom = { ...roomObj, ...data, roomId: finalRoomId, _msgType: 'JOIN' };
                    window.handleGameStart(mergedRoom);
                }
                break;
            case 'GAME_START':
                {
                    const data = msg.content;
                    const roomObj = data.room || data;
                    const finalRoomId = msg.roomId || roomObj.roomId || roomObj.id;
                    this.playerNames = roomObj.playerNames || this.playerNames || {};
                    this.isMyTurn = (roomObj.currentTurnPlayerId === this.playerId);
                    this.roomPhase = roomObj.status || this.roomPhase;
                    
                    const mergedRoom = { ...roomObj, ...data, roomId: finalRoomId, _msgType: 'GAME_START' };
                    if (window.handleGameStart) window.handleGameStart(mergedRoom);
                }
                break;
            case 'AIM':
                if (msg.senderId !== this.playerId && window.handleRemoteAim) {
                    window.handleRemoteAim(msg.content);
                }
                break;
            case 'SHOT_START_ACCEPTED':
                if (msg.content) {
                    const roomObj = msg.content.room || {};
                    this.roomPhase = roomObj.status || 'RESOLVING';
                    if (window.handleShotStartAccepted) {
                        window.handleShotStartAccepted(msg.content, msg.senderId);
                    }
                }
                break;
            case 'SHOT_RESULT':
                if (msg.content) {
                    const roomObj = msg.content.room || {};
                    this.roomPhase = roomObj.status || 'PLAYING';
                    this.isMyTurn = roomObj.currentTurnPlayerId === this.playerId;
                    if (window.handleShotResult) {
                        window.handleShotResult(msg.content);
                    }
                }
                break;
            case 'ROOM_SNAPSHOT':
                if (msg.content && window.handleRoomSnapshot) {
                    const roomObj = msg.content.room || {};
                    this.roomPhase = roomObj.status || this.roomPhase;
                    this.isMyTurn = roomObj.currentTurnPlayerId === this.playerId;
                    window.handleRoomSnapshot(msg.content);
                }
                break;
            case 'SYNC_STATE':
                // 普通玩家的 live sync 仍然只在“不是我自己发送”时接收，
                // 但 SYSTEM 发来的 authoritative sync 必须始终处理，
                // 否则当前出杆方会错过白球摆放确认、settled 对账与解锁状态。
                if (window.handleRemoteStateSync) {
                    const isSystem = msg.senderId === 'SYSTEM';
                    const isAuthoritative = msg.content?.authoritative === true;
                    if (isSystem || isAuthoritative || msg.senderId !== this.playerId) {
                        window.handleRemoteStateSync(msg.content);
                    }
                }
                // 计时器同步逻辑，所有人都要对齐时间
                // 修复：兼容后端发送的轻量级同步，并强制通过 room 对象纠偏 currentPlayerId
                if (msg.senderId === 'SYSTEM' && msg.content && window.game) {
                    const data = msg.content;
                    const roomObj = data.room || {};
                    const expireAt = data.expireAt || roomObj.expireAt;
                    const serverTime = data.serverTime || roomObj.serverTime;
                    this.roomPhase = roomObj.status || this.roomPhase;
                    
                    // 核心逻辑：强制同步当前出杆者，解决“倒计时归零不换人”的 UI 延迟或状态不一致问题
                    if (roomObj.currentTurnPlayerId) {
                        this.isMyTurn = (roomObj.currentTurnPlayerId === this.playerId);
                        
                        // 寻找对应玩家 ID 的本地玩家索引 (1 或 2)
                        const pIds = roomObj.playerIds || [];
                        const pIndex = pIds.indexOf(roomObj.currentTurnPlayerId) + 1;
                        
                        // 修复：增加防抖和状态保护
                        // 如果本地已经由于倒计时归零锁定了回合，而服务器发来的还是旧玩家，我们选择“抗命”，直到服务器发来正确的新玩家
                        const isSwitchingOnServer = (pIndex !== window.game.currentPlayer);
                        const isWaitingForServerCorrectSwitch = (window.game.isTurnLocked && !isSwitchingOnServer);

                        if (pIndex > 0 && isSwitchingOnServer && !isWaitingForServerCorrectSwitch) {
                            debugLog('syncFlow', '[Realtime] Server turn correction', {
                                fromPlayer: window.game.currentPlayer,
                                toPlayer: pIndex,
                                roomId: msg.roomId,
                            });
                            
                            window.game.currentPlayer = pIndex;
                            window.game.isTurnLocked = false; // 解除时间到锁死
                            window.game.shotActive = false;   // 解除击球运动中锁死
                            window.game.isDragging = false;   // 清理拖拽状态
                            window.game.pullDistance = 0;     // 清理拉杆距离
                            window.game.statusMessage = "";   // 清理过时的提示
                            
                            window.game.updateUI(); // 触发 UI 渲染更新
                        }
                    }

                    if (expireAt !== undefined) {
                        window.game.syncTimer(roomObj.turnStartTime || 0, expireAt, serverTime);
                    }
                }
                break;
            case 'REMATCH':
                if (msg.senderId !== this.playerId && window.handleRemoteRematch) {
                    window.handleRemoteRematch(msg.content);
                }
                break;
            case 'CHAT':
                if (msg.senderId !== this.playerId && window.handleRemoteChat) {
                    window.handleRemoteChat(msg.content, msg.senderId);
                }
                break;
            case 'TURN_TIMEOUT':
                {
                    const data = msg.content;
                    const room = data.room || data;
                    this.playerNames = room.playerNames || this.playerNames || {};
                    this.isMyTurn = (room.currentTurnPlayerId === this.playerId);
                    this.roomPhase = room.status || 'PLAYING';
                    if (window.handleTurnSwitch) window.handleTurnSwitch(data);
                }
                break;
            case 'PLAYER_LEFT':
                if (msg.content?.room?.status) {
                    this.roomPhase = msg.content.room.status;
                }
                if (msg.senderId !== this.playerId && window.game) {
                    window.game.setStatusMessage('对手已断开连接', 5000);
                }
                break;
            case 'PLAYER_RECONNECTED':
                if (msg.senderId !== this.playerId && window.game) {
                    window.game.setStatusMessage('对手已重新连接', 3000);
                }
                break;
            case 'ERROR':
                if (msg.content && typeof msg.content === 'object' && msg.content.code === 'STALE_SETTLED_SYNC') {
                    if (window.handleSyncRejected) {
                        window.handleSyncRejected(msg.content);
                    }
                } else if (window.handleRoomError) {
                    window.handleRoomError(msg.content);
                }
                break;
        }
    },

    /**
     * 将本地玩家的出杆击球事件数据包发送至后端广播。
     * 
     * @param {Object} shootData - 包含出杆参数（如力度比例和出杆角度）的击球数据。
     */
    sendShoot(shootData) {
        if (!this.stompClient || !this.roomId) return;
        this.stompClient.send("/app/game.shoot", {}, JSON.stringify({
            type: 'SHOOT',
            senderId: this.playerId,
            roomId: this.roomId,
            content: shootData
        }));
    },

    sendShotStartRequest(shotData) {
        if (!this.stompClient || !this.roomId) return;
        this.stompClient.send("/app/game.shotStart", {}, JSON.stringify({
            type: 'SHOT_START_REQUEST',
            senderId: this.playerId,
            roomId: this.roomId,
            content: shotData,
        }));
    },

    sendShotEndReport(reportData) {
        if (!this.stompClient || !this.roomId) return;
        this.stompClient.send("/app/game.shotEnd", {}, JSON.stringify({
            type: 'SHOT_END_REPORT',
            senderId: this.playerId,
            roomId: this.roomId,
            content: reportData,
        }));
    },

    /**
     * 广播玩家在瞄准过程中实时的角度拖动和拉杆长度，以驱动对手画面中的球杆同步后退与瞄准虚线旋转。
     * 
     * @param {Object} aimData - 包含当前角度与拉伸长度的瞄准数据。
     */
    sendAim(aimData) {
        if (!this.stompClient || !this.roomId) return;
        this.stompClient.send("/app/game.aim", {}, JSON.stringify({
            type: 'AIM',
            senderId: this.playerId,
            roomId: this.roomId,
            content: aimData
        }));
    },

    /**
     * 广播发送当前的棋盘球体状态及坐标快照，使同房间对手的状态与本地对齐（如白球在手自由移位时）。
     * 
     * @param {Object} gameStateData - 封装好的对局状态及球体位置数据集。
     */
    sendSync(gameStateData) {
        if (!this.stompClient || !this.roomId) return;
        this.stompClient.send("/app/game.sync", {}, JSON.stringify({
            type: 'SYNC_STATE',
            senderId: this.playerId,
            roomId: this.roomId,
            content: gameStateData
        }));
    },

    /**
     * 向服务器发送准备开启新一轮比赛（再来一局）的就绪状态。
     */
    sendRematch() {
        if (!this.stompClient || !this.roomId) return;
        this.stompClient.send("/app/game.rematch", {}, JSON.stringify({
            type: 'REMATCH',
            senderId: this.playerId,
            roomId: this.roomId,
            content: "READY"
        }));
    },

    /**
     * 发送一条文字消息，在房间内的玩家聊天窗口中进行广播展示。
     * 
     * @param {string} text - 文字聊天内容。
     */
    sendChat(text) {
        if (!this.stompClient || !this.roomId) return;
        this.stompClient.send("/app/game.chat", {}, JSON.stringify({
            type: 'CHAT',
            senderId: this.playerId,
            roomId: this.roomId,
            content: text
        }));
    },

    usesLightweightAuthority() {
        return this.lightweightAuthorityEnabled;
    }
};
