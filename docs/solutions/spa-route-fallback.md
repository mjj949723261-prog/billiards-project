# SPA route fallback

The web client owns routes such as `/marry`. Direct browser navigation to those
paths must return `index.html`; otherwise the static host will answer `404`
before the client-side router can start.

## Spring Boot hosted frontend

The backend contains `SpaForwardController`, which forwards `/marry` and
`/marry/` to `/index.html`. Keep those paths in the Spring Security public
matcher list so logged-out users can open the matchmaking entry page.

## Nginx hosted frontend

Use `try_files` for the frontend location:

```nginx
location / {
    try_files $uri $uri/ /index.html;
}
```

Keep API and WebSocket routes before the frontend fallback:

```nginx
location /api/ {
    proxy_pass http://billiards_server;
}

location /game-socket/ {
    proxy_pass http://billiards_server;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
}
```

## CDN/static bucket hosted frontend

Configure the host's error or rewrite rule so unknown paths return
`/index.html` with a 200 response. At minimum, verify direct visits to `/marry`
and `/marry/` both load the app shell.
