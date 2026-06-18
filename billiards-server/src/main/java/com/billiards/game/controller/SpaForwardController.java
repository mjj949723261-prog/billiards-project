package com.billiards.game.controller;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Frontend SPA route fallback for deployments where Spring serves the web build.
 */
@Controller
public class SpaForwardController {

    @GetMapping({"/marry", "/marry/"})
    public String forwardMarryRoute() {
        return "forward:/index.html";
    }
}
