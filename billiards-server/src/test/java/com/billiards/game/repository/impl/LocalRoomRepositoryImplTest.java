package com.billiards.game.repository.impl;

import com.billiards.game.model.BilliardsRoom;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LocalRoomRepositoryImplTest {

    @Test
    void findWaitingRoomPrefersRoomThatAlreadyHasOneWaitingPlayer() {
        LocalRoomRepositoryImpl repository = new LocalRoomRepositoryImpl();

        BilliardsRoom emptyRoom = new BilliardsRoom();
        emptyRoom.setRoomId("EMPTY001");
        emptyRoom.setCreatedAt(100L);
        emptyRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        emptyRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        emptyRoom.setWaitingSince(0L);

        BilliardsRoom occupiedWaitingRoom = new BilliardsRoom();
        occupiedWaitingRoom.setRoomId("WAIT001");
        occupiedWaitingRoom.setCreatedAt(200L);
        occupiedWaitingRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        occupiedWaitingRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        occupiedWaitingRoom.getPlayerIds().add("p1");
        occupiedWaitingRoom.setWaitingSince(500L);

        repository.save(emptyRoom);
        repository.save(occupiedWaitingRoom);

        Optional<BilliardsRoom> result = repository.findWaitingRoom();

        assertTrue(result.isPresent());
        assertEquals("WAIT001", result.get().getRoomId());
    }

    @Test
    void findWaitingRoomChoosesEarliestWaitingSinglePlayerRoom() {
        LocalRoomRepositoryImpl repository = new LocalRoomRepositoryImpl();

        BilliardsRoom earlierRoom = new BilliardsRoom();
        earlierRoom.setRoomId("WAIT001");
        earlierRoom.setCreatedAt(100L);
        earlierRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        earlierRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        earlierRoom.getPlayerIds().add("p1");
        earlierRoom.setWaitingSince(1_000L);

        BilliardsRoom laterRoom = new BilliardsRoom();
        laterRoom.setRoomId("WAIT002");
        laterRoom.setCreatedAt(200L);
        laterRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        laterRoom.setMatchType(BilliardsRoom.MatchType.AUTO_MATCH);
        laterRoom.getPlayerIds().add("p2");
        laterRoom.setWaitingSince(2_000L);

        repository.save(laterRoom);
        repository.save(earlierRoom);

        Optional<BilliardsRoom> result = repository.findWaitingRoom();

        assertTrue(result.isPresent());
        assertEquals("WAIT001", result.get().getRoomId());
    }

    @Test
    void findWaitingRoomIgnoresPrivateRooms() {
        LocalRoomRepositoryImpl repository = new LocalRoomRepositoryImpl();

        BilliardsRoom privateRoom = new BilliardsRoom();
        privateRoom.setRoomId("PRIVATE1");
        privateRoom.setStatus(BilliardsRoom.GameStatus.WAITING);
        privateRoom.getPlayerIds().add("p1");

        repository.save(privateRoom);

        Optional<BilliardsRoom> result = repository.findWaitingRoom();

        assertFalse(result.isPresent());
    }
}
