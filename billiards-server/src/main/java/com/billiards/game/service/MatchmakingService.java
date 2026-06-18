package com.billiards.game.service;

import com.billiards.game.entity.UserStats;
import com.billiards.game.model.BilliardsRoom;
import com.billiards.game.repository.UserStatsMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.Collection;
import java.util.Comparator;
import java.util.Optional;

@Service
public class MatchmakingService {

    private static final Logger log = LoggerFactory.getLogger(MatchmakingService.class);

    public static final int DEFAULT_MATCH_RANK_POINTS = 1000;
    private static final int MATCH_RANK_BASE_WINDOW = 150;
    private static final int MATCH_RANK_WINDOW_STEP = 100;
    private static final long MATCH_RANK_WINDOW_STEP_MS = 15_000L;
    private static final int MATCH_RANK_WINDOW_MAX = 800;

    @Autowired
    private UserStatsMapper userStatsMapper;

    public Optional<BilliardsRoom> findBestAutoMatchRoom(Collection<BilliardsRoom> rooms, String joiningPlayerId) {
        int joiningRankPoints = resolveRankPoints(joiningPlayerId);
        long now = System.currentTimeMillis();

        return rooms.stream()
                .filter(room -> room.getMatchType() == BilliardsRoom.MatchType.AUTO_MATCH)
                .filter(room -> room.getStatus() == BilliardsRoom.GameStatus.WAITING)
                .filter(room -> room.getPlayerIds().size() < 2)
                .map(room -> MatchCandidate.from(room, now))
                .min(Comparator
                        .comparingInt((MatchCandidate candidate) -> computeAutoMatchTier(candidate, joiningRankPoints, now))
                        .thenComparingInt(candidate -> Math.abs(candidate.rankPoints() - joiningRankPoints))
                        .thenComparing(Comparator.comparingInt(MatchCandidate::playerCount).reversed())
                        .thenComparingLong(MatchCandidate::enqueuedAtSortValue)
                        .thenComparingLong(candidate -> candidate.room().getCreatedAt())
                        .thenComparing(candidate -> candidate.room().getRoomId()))
                .map(MatchCandidate::room);
    }

    public void captureAutoMatchSnapshot(BilliardsRoom room, String firstPlayerId) {
        room.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        room.setMatchRankPoints(resolveRankPoints(firstPlayerId));
        room.setMatchGameId(defaultIfBlank(room.getMatchGameId(), "billiards"));
        room.setMatchMode(defaultIfBlank(room.getMatchMode(), "eight-ball"));
        room.setMatchRegion(defaultIfBlank(room.getMatchRegion(), "global"));
        room.setMatchmakingEnqueuedAt(room.getWaitingSince() > 0 ? room.getWaitingSince() : System.currentTimeMillis());
    }

    public long countAutoMatchQueuedPlayers(Collection<BilliardsRoom> rooms) {
        return rooms.stream()
                .filter(room -> room.getMatchType() == BilliardsRoom.MatchType.AUTO_MATCH)
                .filter(room -> room.getStatus() == BilliardsRoom.GameStatus.WAITING)
                .mapToLong(room -> room.getPlayerIds().size())
                .sum();
    }

    private int computeAutoMatchTier(MatchCandidate candidate, int joiningRankPoints, long now) {
        if (candidate.playerCount() == 0) {
            return 2;
        }

        int rankGap = Math.abs(candidate.rankPoints() - joiningRankPoints);
        long enqueuedAt = candidate.enqueuedAt();
        long waitedMs = enqueuedAt > 0 ? Math.max(0, now - enqueuedAt) : 0;
        int relaxedWindow = MATCH_RANK_BASE_WINDOW
                + (int) ((waitedMs / MATCH_RANK_WINDOW_STEP_MS) * MATCH_RANK_WINDOW_STEP);
        int allowedWindow = Math.min(MATCH_RANK_WINDOW_MAX, relaxedWindow);
        return rankGap <= allowedWindow ? 0 : 1;
    }

    private int resolveRankPoints(String playerId) {
        if (playerId == null || playerId.isBlank()) {
            return DEFAULT_MATCH_RANK_POINTS;
        }

        if (playerId.startsWith("u_")) {
            try {
                Long userId = Long.parseLong(playerId.substring(2));
                UserStats stats = userStatsMapper.findByUserId(userId);
                if (stats != null) {
                    return stats.getRankPoints();
                }
            } catch (Exception e) {
                log.warn("读取玩家积分失败，回退默认分: playerId={}", playerId, e);
            }
        }

        return DEFAULT_MATCH_RANK_POINTS;
    }

    private String defaultIfBlank(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value;
    }

    private record MatchCandidate(BilliardsRoom room, int rankPoints, int playerCount, long enqueuedAt) {
        static MatchCandidate from(BilliardsRoom room, long now) {
            long enqueuedAt = room.getMatchmakingEnqueuedAt() > 0
                    ? room.getMatchmakingEnqueuedAt()
                    : room.getWaitingSince();
            if (enqueuedAt <= 0 && !room.getPlayerIds().isEmpty()) {
                enqueuedAt = now;
            }
            return new MatchCandidate(room, room.getMatchRankPoints(), room.getPlayerIds().size(), enqueuedAt);
        }

        long enqueuedAtSortValue() {
            return enqueuedAt > 0 ? enqueuedAt : Long.MAX_VALUE;
        }
    }
}
