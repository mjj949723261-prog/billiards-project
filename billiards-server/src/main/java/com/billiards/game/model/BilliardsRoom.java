package com.billiards.game.model;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * [描述] 台球房间数据模型
 * 维护对局的实时核心状态，包括玩家信息、当前出杆者、物理球位、比分、球组分配以及游戏进度等。
 */
public class BilliardsRoom {
    /** 房间唯一标识符 (8位短ID) */
    private String roomId;
    
    /** 房间内的玩家ID列表 (通常上限为2人) */
    private List<String> playerIds = new ArrayList<>();
    
    /** 玩家ID到昵称的映射，使用 LinkedHashMap 保持加入顺序 */
    private Map<String, String> playerNames = new LinkedHashMap<>();
    
    /** 当前正在进行出杆操作的玩家ID */
    private String currentTurnPlayerId;
    
    /** 房间当前的游戏状态 (等待中、进行中、已结束) */
    private GameStatus status = GameStatus.WAITING;

    /** 房间来源类型；自动匹配房和私密/邀请房必须分开，避免队列统计和匹配串房。 */
    private MatchType matchType = MatchType.PRIVATE;

    /** 自动匹配入队时固化的积分快照，避免匹配时反复查询等待玩家积分。 */
    private int matchRankPoints = 1000;

    /** 平台游戏标识；当前服务默认是台球，后续可迁移到平台匹配队列。 */
    private String matchGameId = "billiards";

    /** 匹配模式标识；当前默认 8 球。 */
    private String matchMode = "eight-ball";

    /** 匹配区域标识；当前默认全局。 */
    private String matchRegion = "global";

    /** 自动匹配入队时间戳。 */
    private long matchmakingEnqueuedAt;

    /** 房间创建时间，用于自动匹配时稳定排序。 */
    private long createdAt;

    /** 当前这一轮等待开始的时间戳；0 表示当前不处于可匹配等待中。 */
    private long waitingSince;
    
    /** 当前回合开始的时间戳 (毫秒) */
    private long turnStartTime;
    
    /** 当前回合结束/超时的绝对时间戳 (用于前端倒计时显示) */
    private long expireAt;
    
    /** 服务端当前时间戳 (用于客户端对齐时钟) */
    private long serverTime;
    
    /** 球的物理状态数据 (存储所有球的坐标、速度、是否入袋等，通常为 Map 结构) */
    private Object ballState;

    /** 最近一次稳定桌面快照，用于断线恢复和冲突回滚。 */
    private Object lastSettledBallState;

    /** 当前回合编号。 */
    private long turnId = 1L;

    /** 当前稳定桌面版本号。 */
    private long stateVersion = 1L;

    /** 当前稳定桌面的归一化哈希。 */
    private String stateHash = "INITIAL";

    /** 当前回合的一次性出杆令牌。 */
    private String shotToken = UUID.randomUUID().toString();

    /** 当前是否仍是开球杆。 */
    private boolean breakShot = true;

    /** 当前待结算出杆输入。 */
    private Object pendingShotInput;

    /** 当前待结算的客户端结果上报。 */
    private Map<String, Object> pendingShotReports = new HashMap<>();

    /** 最近一次正式出杆的唯一标识。 */
    private String lastShotId;

    /** 最近一次正式出杆的发起玩家 ID。 */
    private String lastShotPlayerId;

    /** 最近一次正式出杆的启动时间戳。 */
    private long lastShotStartedAt;

    /** 最近一次正式出杆使用的协议版本。 */
    private String lastShotProtocol;

    /** 服务端是否仍在等待最近一杆的 settled 对账。 */
    private boolean awaitingSettledSync = false;

    /** 最近一次收到 settled 对账的时间戳。 */
    private long lastSettledAt = 0;

    /** 最近一次收到 settled 对账的结果签名。 */
    private String lastSettledSignature;
    
    /** 是否处于“自由球”状态 (母球可以被玩家手动移动) */
    private boolean ballInHand = false;
    
    /** 自由球可放置的区域 (如 "table" 全场, "kitchen" 发球区) */
    private String ballInHandZone = "table";
    
    /** 玩家1的累计得分 */
    private int player1Score = 0;
    
    /** 玩家2的累计得分 */
    private int player2Score = 0;
    
    /** 玩家1所属的球组 (OPEN: 未定, SOLIDS: 全色/小花, STRIPES: 花色/大花) */
    private String player1Group = "OPEN"; 
    
    /** 玩家2所属的球组 */
    private String player2Group = "OPEN";
    
    /** 已经发送“再来一局”请求的玩家ID列表 */
    private List<String> rematchReadyPlayers = new ArrayList<>();
    
    /** 房间最大玩家容量限制 */
    private static final int MAX_PLAYERS = 2;

    /**
     * 构造函数
     * 初始化房间时自动生成一个唯一的 8 位短字符串作为 RoomID
     */
    public BilliardsRoom() {
        long now = System.currentTimeMillis();
        this.roomId = UUID.randomUUID().toString().substring(0, 8);
        this.createdAt = now;
        this.waitingSince = 0L;
    }

    /**
     * 将玩家添加进房间
     * @param playerId 玩家的唯一标识
     * @return 如果加入成功返回 true，如果房间已满或已在房间内返回 false (或重复处理)
     */
    public synchronized boolean addPlayer(String playerId) {
        // 如果玩家已在列表中，视为重连，直接返回成功
        if (playerIds.contains(playerId)) return true;
        
        // 检查房间人数是否已满
        if (playerIds.size() < MAX_PLAYERS) {
            if (playerIds.isEmpty()) {
                this.waitingSince = System.currentTimeMillis();
            }
            playerIds.add(playerId);
            // 当人满(2人)时，自动将状态切换为正在对局，并随机/顺序指定第一个出杆者
            if (playerIds.size() == MAX_PLAYERS) {
                this.status = GameStatus.PLAYING;
                this.currentTurnPlayerId = playerIds.get(0); 
                this.turnStartTime = System.currentTimeMillis();
                this.waitingSince = 0L;
            }
            return true;
        }
        return false;
    }

    /**
     * 重置对局状态
     * 用于在一局结束后重新开启下一局。清空比分、球组分配和物理状态，保留玩家。
     */
    public synchronized void resetGame() {
        this.status = GameStatus.PLAYING;
        // 默认让第一名玩家先开球
        this.currentTurnPlayerId = playerIds.get(0); 
        this.turnStartTime = System.currentTimeMillis();
        this.waitingSince = 0L;
        this.turnId = 1L;
        this.stateVersion = 1L;
        this.stateHash = "INITIAL";
        this.shotToken = UUID.randomUUID().toString();
        this.breakShot = true;
        this.player1Score = 0;
        this.player2Score = 0;
        this.player1Group = "OPEN";
        this.player2Group = "OPEN";
        this.ballState = null;
        this.lastSettledBallState = null;
        this.pendingShotInput = null;
        this.pendingShotReports.clear();
        this.lastShotId = null;
        this.lastShotPlayerId = null;
        this.lastShotStartedAt = 0;
        this.lastShotProtocol = null;
        this.awaitingSettledSync = false;
        this.lastSettledAt = 0;
        this.lastSettledSignature = null;
        this.rematchReadyPlayers.clear();
    }

    // --- 标准 Getter 和 Setter 方法 ---

    public String getRoomId() { return roomId; }
    public void setRoomId(String roomId) { this.roomId = roomId; }

    public List<String> getPlayerIds() { return playerIds; }
    public void setPlayerIds(List<String> playerIds) { this.playerIds = playerIds; }

    public Map<String, String> getPlayerNames() { return playerNames; }
    public void setPlayerNames(Map<String, String> playerNames) { this.playerNames = playerNames; }

    public String getCurrentTurnPlayerId() { return currentTurnPlayerId; }
    public void setCurrentTurnPlayerId(String currentTurnPlayerId) { this.currentTurnPlayerId = currentTurnPlayerId; }

    public GameStatus getStatus() { return status; }
    public void setStatus(GameStatus status) { this.status = status; }

    public MatchType getMatchType() { return matchType; }
    public void setMatchType(MatchType matchType) { this.matchType = matchType == null ? MatchType.PRIVATE : matchType; }

    public int getMatchRankPoints() { return matchRankPoints; }
    public void setMatchRankPoints(int matchRankPoints) { this.matchRankPoints = matchRankPoints; }

    public String getMatchGameId() { return matchGameId; }
    public void setMatchGameId(String matchGameId) { this.matchGameId = matchGameId; }

    public String getMatchMode() { return matchMode; }
    public void setMatchMode(String matchMode) { this.matchMode = matchMode; }

    public String getMatchRegion() { return matchRegion; }
    public void setMatchRegion(String matchRegion) { this.matchRegion = matchRegion; }

    public long getMatchmakingEnqueuedAt() { return matchmakingEnqueuedAt; }
    public void setMatchmakingEnqueuedAt(long matchmakingEnqueuedAt) { this.matchmakingEnqueuedAt = matchmakingEnqueuedAt; }

    public long getCreatedAt() { return createdAt; }
    public void setCreatedAt(long createdAt) { this.createdAt = createdAt; }

    public long getWaitingSince() { return waitingSince; }
    public void setWaitingSince(long waitingSince) { this.waitingSince = waitingSince; }

    public long getTurnStartTime() { return turnStartTime; }
    public void setTurnStartTime(long turnStartTime) { this.turnStartTime = turnStartTime; }

    public long getExpireAt() { return expireAt; }
    public void setExpireAt(long expireAt) { this.expireAt = expireAt; }

    public long getServerTime() { return serverTime; }
    public void setServerTime(long serverTime) { this.serverTime = serverTime; }

    public Object getBallState() { return ballState; }
    public void setBallState(Object ballState) { this.ballState = ballState; }

    public Object getLastSettledBallState() { return lastSettledBallState; }
    public void setLastSettledBallState(Object lastSettledBallState) { this.lastSettledBallState = lastSettledBallState; }

    public long getTurnId() { return turnId; }
    public void setTurnId(long turnId) { this.turnId = turnId; }

    public long getStateVersion() { return stateVersion; }
    public void setStateVersion(long stateVersion) { this.stateVersion = stateVersion; }

    public String getStateHash() { return stateHash; }
    public void setStateHash(String stateHash) { this.stateHash = stateHash; }

    public String getShotToken() { return shotToken; }
    public void setShotToken(String shotToken) { this.shotToken = shotToken; }

    public boolean isBreakShot() { return breakShot; }
    public void setBreakShot(boolean breakShot) { this.breakShot = breakShot; }

    public Object getPendingShotInput() { return pendingShotInput; }
    public void setPendingShotInput(Object pendingShotInput) { this.pendingShotInput = pendingShotInput; }

    public Map<String, Object> getPendingShotReports() { return pendingShotReports; }
    public void setPendingShotReports(Map<String, Object> pendingShotReports) { this.pendingShotReports = pendingShotReports; }

    public String getLastShotId() { return lastShotId; }
    public void setLastShotId(String lastShotId) { this.lastShotId = lastShotId; }

    public String getLastShotPlayerId() { return lastShotPlayerId; }
    public void setLastShotPlayerId(String lastShotPlayerId) { this.lastShotPlayerId = lastShotPlayerId; }

    public long getLastShotStartedAt() { return lastShotStartedAt; }
    public void setLastShotStartedAt(long lastShotStartedAt) { this.lastShotStartedAt = lastShotStartedAt; }

    public String getLastShotProtocol() { return lastShotProtocol; }
    public void setLastShotProtocol(String lastShotProtocol) { this.lastShotProtocol = lastShotProtocol; }

    public boolean isAwaitingSettledSync() { return awaitingSettledSync; }
    public void setAwaitingSettledSync(boolean awaitingSettledSync) { this.awaitingSettledSync = awaitingSettledSync; }

    public long getLastSettledAt() { return lastSettledAt; }
    public void setLastSettledAt(long lastSettledAt) { this.lastSettledAt = lastSettledAt; }

    public String getLastSettledSignature() { return lastSettledSignature; }
    public void setLastSettledSignature(String lastSettledSignature) { this.lastSettledSignature = lastSettledSignature; }

    public boolean isBallInHand() { return ballInHand; }
    public void setBallInHand(boolean ballInHand) { this.ballInHand = ballInHand; }

    public String getBallInHandZone() { return ballInHandZone; }
    public void setBallInHandZone(String ballInHandZone) { this.ballInHandZone = ballInHandZone; }

    public int getPlayer1Score() { return player1Score; }
    public void setPlayer1Score(int player1Score) { this.player1Score = player1Score; }

    public int getPlayer2Score() { return player2Score; }
    public void setPlayer2Score(int player2Score) { this.player2Score = player2Score; }

    public String getPlayer1Group() { return player1Group; }
    public void setPlayer1Group(String player1Group) { this.player1Group = player1Group; }

    public String getPlayer2Group() { return player2Group; }
    public void setPlayer2Group(String player2Group) { this.player2Group = player2Group; }

    public List<String> getRematchReadyPlayers() { return rematchReadyPlayers; }
    public void setRematchReadyPlayers(List<String> rematchReadyPlayers) { this.rematchReadyPlayers = rematchReadyPlayers; }

    /**
     * 游戏状态枚举类
     */
    public enum GameStatus {
        /** 等待玩家加入 */
        WAITING, 
        /** 对局正在进行中 */
        PLAYING, 
        /** 一杆已被接受，本地正在运动，等待结果裁决。 */
        RESOLVING,
        /** 因断线或争议暂时暂停。 */
        PAUSED,
        /** 对局已结算完成 */
        FINISHED
    }

    /**
     * 房间匹配来源枚举。
     */
    public enum MatchType {
        /** 自动匹配队列创建的房间，可以被其他自动匹配玩家补位。 */
        AUTO_MATCH,
        /** 指定房间号、邀请或私房创建的房间，不参与自动匹配队列。 */
        PRIVATE
    }
}
