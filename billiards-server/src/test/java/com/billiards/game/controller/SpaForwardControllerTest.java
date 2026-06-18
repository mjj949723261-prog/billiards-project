package com.billiards.game.controller;

import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.forwardedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class SpaForwardControllerTest {

    private final MockMvc mockMvc = MockMvcBuilders
            .standaloneSetup(new SpaForwardController())
            .build();

    @Test
    void marryRouteFallsBackToSpaIndex() throws Exception {
        mockMvc.perform(get("/marry"))
                .andExpect(status().isOk())
                .andExpect(forwardedUrl("/index.html"));
    }

    @Test
    void marryRouteWithTrailingSlashFallsBackToSpaIndex() throws Exception {
        mockMvc.perform(get("/marry/"))
                .andExpect(status().isOk())
                .andExpect(forwardedUrl("/index.html"));
    }
}
