package com.billiards.game.service;

import com.billiards.game.entity.UserStats;
import com.billiards.game.model.BilliardsRoom;
import com.billiards.game.repository.RoomRepository;
import com.billiards.game.repository.UserStatsMapper;
import com.billiards.game.timer.TurnTimerService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.springframework.messaging.simp.SimpMessagingTemplate;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * RoomService 单元测试类
 * 验证房间加入、断开、再来一局等核心业务逻辑
 */
class RoomServiceTest {

    @Mock
    private SimpMessagingTemplate messagingTemplate;

    @Mock
    private RoomRepository roomRepository;

    @Mock
    private TurnTimerService turnTimerService;

    @Mock
    private UserStatsMapper userStatsMapper;

    private MatchmakingService matchmakingService;

    private RoomService roomService;

    @BeforeEach
    void setUp() {
        // 初始化 Mockito 注解
        MockitoAnnotations.openMocks(this);
        matchmakingService = new MatchmakingService();
        roomService = new RoomService();
        inject(matchmakingService, "userStatsMapper", userStatsMapper);
        inject(roomService, "messagingTemplate", messagingTemplate);
        inject(roomService, "roomRepository", roomRepository);
        inject(roomService, "turnTimerService", turnTimerService);
        inject(roomService, "userStatsMapper", userStatsMapper);
        inject(roomService, "matchmakingService", matchmakingService);
    }

    /**
     * 测试玩家掉线时，是否能正确从房间中移除（在非对局状态下）
     */
    @Test
    void disconnectRemovesPlayerFromRoom() {
        BilliardsRoom room = new BilliardsRoom();
        room.setStatus(BilliardsRoom.GameStatus.WAITING);
        room.getPlayerIds().add("p1");
        room.getPlayerIds().add("p2");

        // 模拟仓库返回该房间
        when(roomRepository.findAll()).thenReturn(java.util.List.of(room));

        roomService.handleDisconnect("p1");

        // 验证玩家已从列表中移除
        assertFalse(room.getPlayerIds().contains("p1"));
        // 验证房间状态被保存
        verify(roomRepository, atLeastOnce()).save(room);
    }

    /**
     * 测试“再来一局”逻辑
     * 验证当两名玩家都准备好时，是否重置了游戏并重新开启了计时器
     */
    @Test
    void rematchClearsPreviousRoomTimerBeforeSchedulingNewOne() {
        BilliardsRoom room = new BilliardsRoom();
        room.setRoomId("ROOM1");
        room.getPlayerIds().add("p1");
        room.getPlayerIds().add("p2");
        room.setStatus(BilliardsRoom.GameStatus.PLAYING);
        room.getRematchReadyPlayers().add("p2");

        when(roomRepository.findById("ROOM1")).thenReturn(Optional.of(room));

        roomService.processRematch("p1", "ROOM1");

        // 验证是否调用了取消旧计时器的方法
        verify(turnTimerService).cancelTimer("ROOM1");
        // 验证是否开启了新的一局计时
        verify(turnTimerService, atLeastOnce()).startTimer(eq("ROOM1"), anyInt(), any());
        // 验证比分是否重置
        assertEquals(0, room.getPlayer1Score());
    }

    /**
     * 测试当房间已满（2人）时，第3名玩家尝试加入应被拒绝
     */
    @Test
    void joiningFullRequestedRoomKeepsRoomAtTwoPlayers() {
        BilliardsRoom room = new BilliardsRoom();
        room.setRoomId("ROOM1234");
        room.getPlayerIds().add("p1");
        room.getPlayerIds().add("p2");
        room.setStatus(BilliardsRoom.GameStatus.PLAYING);

        when(roomRepository.findById("ROOM1234")).thenReturn(Optional.of(room));
        when(roomRepository.findAll()).thenReturn(java.util.List.of(room));

        roomService.processJoin("p3", "ROOM1234", "访客");

        // 验证第3人未被加入
        assertFalse(room.getPlayerIds().contains("p3"));
        assertEquals(2, room.getPlayerIds().size());
        // 验证发送了错误消息给玩家 p3
        verify(messagingTemplate).convertAndSend(eq("/queue/player/p3"), (Object) any());
    }

    /**
     * 测试加入房间时，玩家昵称是否被正确解析并存储
     */
    @Test
    void joinStoresPlayerNicknameInRoomState() {
        BilliardsRoom room = new BilliardsRoom();
        room.setRoomId("ROOM1234");
        
        when(roomRepository.findById("ROOM1234")).thenReturn(Optional.of(room));
        when(roomRepository.findAll()).thenReturn(new ArrayList<>());

        roomService.processJoin("p1", "ROOM1234", "小明");

        // 验证昵称已存入映射
        assertEquals("小明", room.getPlayerNames().get("p1"));
    }

    @Test
    void autoMatchPrefersWaitingRoomWithCloserRankPoints() {
        BilliardsRoom closeRoom = new BilliardsRoom();
        closeRoom.setRoomId("ROOM-CLOSE");
        closeRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        closeRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        closeRoom.setMatchRankPoints(1000);
        closeRoom.getPlayerIds().add("u_2");
        closeRoom.setWaitingSince(1_000L);
        closeRoom.setCreatedAt(100L);

        BilliardsRoom farRoom = new BilliardsRoom();
        farRoom.setRoomId("ROOM-FAR");
        farRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        farRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        farRoom.setMatchRankPoints(1780);
        farRoom.getPlayerIds().add("u_3");
        farRoom.setWaitingSince(900L);
        farRoom.setCreatedAt(90L);

        when(roomRepository.findAll()).thenReturn(List.of(closeRoom, farRoom));
        when(userStatsMapper.findByUserId(1L)).thenReturn(stats(1L, 1030));
        when(userStatsMapper.findByUserId(2L)).thenReturn(stats(2L, 1000));
        when(userStatsMapper.findByUserId(3L)).thenReturn(stats(3L, 1780));

        roomService.processJoin("u_1", null, "接近分段玩家");

        assertEquals(List.of("u_2", "u_1"), closeRoom.getPlayerIds());
        assertEquals(1, farRoom.getPlayerIds().size());
        assertEquals("u_3", farRoom.getPlayerIds().get(0));
    }

    @Test
    void guestAutoMatchUsesDefaultRankPointsWhenChoosingRoom() {
        BilliardsRoom balancedRoom = new BilliardsRoom();
        balancedRoom.setRoomId("ROOM-BALANCED");
        balancedRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        balancedRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        balancedRoom.setMatchRankPoints(980);
        balancedRoom.getPlayerIds().add("u_8");
        balancedRoom.setWaitingSince(1_000L);
        balancedRoom.setCreatedAt(100L);

        BilliardsRoom highRankRoom = new BilliardsRoom();
        highRankRoom.setRoomId("ROOM-HIGH");
        highRankRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        highRankRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        highRankRoom.setMatchRankPoints(1500);
        highRankRoom.getPlayerIds().add("u_9");
        highRankRoom.setWaitingSince(800L);
        highRankRoom.setCreatedAt(80L);

        when(roomRepository.findAll()).thenReturn(List.of(balancedRoom, highRankRoom));
        when(userStatsMapper.findByUserId(8L)).thenReturn(stats(8L, 980));
        when(userStatsMapper.findByUserId(9L)).thenReturn(stats(9L, 1500));

        roomService.processJoin("guest_abc123", null, "游客玩家");

        assertEquals(List.of("u_8", "guest_abc123"), balancedRoom.getPlayerIds());
        assertEquals(List.of("u_9"), highRankRoom.getPlayerIds());
    }

    @Test
    void autoMatchUsesStoredRoomRankSnapshotWithoutQueryingWaitingPlayers() {
        BilliardsRoom closeRoom = new BilliardsRoom();
        closeRoom.setRoomId("ROOM-CLOSE");
        closeRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        closeRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        closeRoom.setMatchRankPoints(1000);
        closeRoom.getPlayerIds().add("u_2");
        closeRoom.setWaitingSince(1_000L);

        BilliardsRoom farRoom = new BilliardsRoom();
        farRoom.setRoomId("ROOM-FAR");
        farRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        farRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        farRoom.setMatchRankPoints(1800);
        farRoom.getPlayerIds().add("u_3");
        farRoom.setWaitingSince(900L);

        when(roomRepository.findAll()).thenReturn(List.of(closeRoom, farRoom));
        when(userStatsMapper.findByUserId(1L)).thenReturn(stats(1L, 1030));

        roomService.processJoin("u_1", null, "接近分段玩家");

        assertEquals(List.of("u_2", "u_1"), closeRoom.getPlayerIds());
        verify(userStatsMapper).findByUserId(1L);
        verify(userStatsMapper, never()).findByUserId(2L);
        verify(userStatsMapper, never()).findByUserId(3L);
    }

    @Test
    void autoMatchDoesNotJoinPrivateWaitingRoom() {
        BilliardsRoom privateRoom = new BilliardsRoom();
        privateRoom.setRoomId("PRIVATE1");
        privateRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        privateRoom.getPlayerIds().add("u_2");
        privateRoom.setWaitingSince(1_000L);

        when(roomRepository.findAll()).thenReturn(List.of(privateRoom));

        roomService.processJoin("u_1", null, "自动匹配玩家");

        assertEquals(List.of("u_2"), privateRoom.getPlayerIds());
        verify(roomRepository, atLeastOnce()).save(argThat(room ->
                room.getMatchType() == BilliardsRoom.MatchType.AUTO_MATCH
                        && room.getPlayerIds().contains("u_1")));
    }

    @Test
    @SuppressWarnings("unchecked")
    void matchmakingQueueCountOnlyIncludesAutoMatchWaitingRooms() throws Exception {
        BilliardsRoom autoRoom = new BilliardsRoom();
        autoRoom.setRoomId("AUTO1");
        autoRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        autoRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        autoRoom.getPlayerIds().add("u_1");

        BilliardsRoom privateRoom = new BilliardsRoom();
        privateRoom.setRoomId("PRIVATE1");
        privateRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        privateRoom.getPlayerIds().add("u_2");

        when(roomRepository.findAll()).thenReturn(List.of(autoRoom, privateRoom));

        Method buildRoomSnapshot = RoomService.class.getDeclaredMethod("buildRoomSnapshot", BilliardsRoom.class);
        buildRoomSnapshot.setAccessible(true);
        Map<String, Object> snapshot = (Map<String, Object>) buildRoomSnapshot.invoke(roomService, autoRoom);

        assertEquals(1L, snapshot.get("matchmakingQueueCount"));
        assertEquals(BilliardsRoom.MatchType.AUTO_MATCH, snapshot.get("matchType"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void adjudicateShotRespawnsCueBallWhenFoulGrantsBallInHand() throws Exception {
        BilliardsRoom room = new BilliardsRoom();
        room.setRoomId("ROOM1");
        room.getPlayerIds().add("p1");
        room.getPlayerIds().add("p2");
        room.setStatus(BilliardsRoom.GameStatus.PLAYING);
        room.setCurrentTurnPlayerId("p1");
        room.setBreakShot(false);
        room.setTurnId(7L);
        room.setStateVersion(11L);
        room.setPlayer1Group("OPEN");
        room.setPlayer2Group("OPEN");

        List<Map<String, Object>> settledState = List.of(
                ball("cue", "cue", 24.0, 0.0, 0.0, 0.0, false),
                ball("1", "solid", 140.0, 0.0, 0.0, 0.0, false));
        room.setLastSettledBallState(settledState);

        List<Map<String, Object>> reportedFinalState = List.of(
                ball("cue", "cue", 360.0, 160.0, 0.0, 0.0, true),
                ball("1", "solid", 140.0, 0.0, 0.0, 0.0, false));

        Method buildStateHash = RoomService.class.getDeclaredMethod("buildStateHash", List.class);
        buildStateHash.setAccessible(true);
        String reportedHash = (String) buildStateHash.invoke(roomService, reportedFinalState);

        Map<String, Object> report = new LinkedHashMap<>();
        report.put("finalBallState", reportedFinalState);
        report.put("finalStateHash", reportedHash);
        report.put("railContacts", 1);
        report.put("firstContactBallId", "1");

        Method adjudicateShot = RoomService.class.getDeclaredMethod("adjudicateShot", BilliardsRoom.class, Map.class);
        adjudicateShot.setAccessible(true);
        Map<String, Object> result = (Map<String, Object>) adjudicateShot.invoke(roomService, room, report);

        assertNotNull(result);
        assertEquals(true, result.get("ballInHand"));
        assertEquals("table", result.get("ballInHandZone"));

        List<Map<String, Object>> finalBallState = (List<Map<String, Object>>) result.get("finalBallState");
        Map<String, Object> cueBall = finalBallState.stream()
                .filter(ball -> "cue".equals(ball.get("type")))
                .findFirst()
                .orElseThrow();

        assertEquals(false, cueBall.get("pocketed"));
        assertEquals(-205.0, ((Number) cueBall.get("x")).doubleValue());
        assertEquals(0.0, ((Number) cueBall.get("y")).doubleValue());
        assertEquals(0.0, ((Number) cueBall.get("vx")).doubleValue());
        assertEquals(0.0, ((Number) cueBall.get("vy")).doubleValue());

        List<Map<String, Object>> expectedResolvedState = List.of(
                ball("cue", "cue", -205.0, 0.0, 0.0, 0.0, false),
                ball("1", "solid", 140.0, 0.0, 0.0, 0.0, false));
        String expectedHash = (String) buildStateHash.invoke(roomService, expectedResolvedState);
        assertEquals(expectedHash, result.get("stateHash"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void syncRoomStateDoesNotAcceptClientOwnedRuleState() {
        BilliardsRoom room = new BilliardsRoom();
        room.setRoomId("ROOM1");
        room.getPlayerIds().add("p1");
        room.getPlayerIds().add("p2");
        room.setStatus(BilliardsRoom.GameStatus.PLAYING);
        room.setCurrentTurnPlayerId("p1");
        room.setPlayer1Score(0);
        room.setPlayer2Score(0);
        room.setPlayer1Group("OPEN");
        room.setPlayer2Group("OPEN");

        when(roomRepository.findById("ROOM1")).thenReturn(Optional.of(room));

        Map<String, Object> maliciousSync = new LinkedHashMap<>();
        maliciousSync.put("balls", List.of(
                ball("cue", "cue", 0.0, 0.0, 0.0, 0.0, false),
                ball("1", "solid", 80.0, 0.0, 0.0, 0.0, false)));
        maliciousSync.put("currentPlayer", 2);
        maliciousSync.put("scores", Map.of("1", 99, "2", 0));
        maliciousSync.put("playerGroups", Map.of("1", "solid", "2", "stripe"));
        maliciousSync.put("isFinished", true);
        maliciousSync.put("winner", 1);

        Map<String, Object> result = roomService.syncRoomState("ROOM1", "p1", maliciousSync);

        assertEquals(true, result.get("accepted"));
        assertEquals(BilliardsRoom.GameStatus.PLAYING, room.getStatus());
        assertEquals("p1", room.getCurrentTurnPlayerId());
        assertEquals(0, room.getPlayer1Score());
        assertEquals(0, room.getPlayer2Score());
        assertEquals("OPEN", room.getPlayer1Group());
        assertEquals("OPEN", room.getPlayer2Group());
        verify(userStatsMapper, never()).addWin(anyLong(), anyInt());
        verify(userStatsMapper, never()).addLoss(anyLong(), anyInt());

        Map<String, Object> broadcastContent = (Map<String, Object>) result.get("broadcastContent");
        Map<String, Object> ballState = (Map<String, Object>) broadcastContent.get("ballState");
        assertFalse(ballState.containsKey("currentPlayer"));
        assertFalse(ballState.containsKey("scores"));
        assertFalse(ballState.containsKey("playerGroups"));
        assertFalse(ballState.containsKey("isFinished"));
        assertFalse(ballState.containsKey("winner"));
    }

    private static Map<String, Object> ball(String id, String type, double x, double y, double vx, double vy, boolean pocketed) {
        Map<String, Object> ball = new LinkedHashMap<>();
        ball.put("id", id);
        ball.put("type", type);
        ball.put("x", x);
        ball.put("y", y);
        ball.put("vx", vx);
        ball.put("vy", vy);
        ball.put("pocketed", pocketed);
        return ball;
    }

    private static UserStats stats(Long userId, int rankPoints) {
        UserStats stats = new UserStats(userId);
        stats.setRankPoints(rankPoints);
        return stats;
    }

    private static void inject(Object target, String fieldName, Object value) {
        try {
            java.lang.reflect.Field field = target.getClass().getDeclaredField(fieldName);
            field.setAccessible(true);
            field.set(target, value);
        } catch (ReflectiveOperationException e) {
            throw new AssertionError("Failed to inject test dependency: " + fieldName, e);
        }
    }
}
