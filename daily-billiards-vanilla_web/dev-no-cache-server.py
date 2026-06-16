#!/usr/bin/env python3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import sys
from urllib.parse import urlparse


class NoCacheHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        parsed_path = urlparse(self.path)
        requested_path = parsed_path.path
        local_path = self.translate_path(requested_path)
        if requested_path != "/" and not os.path.exists(local_path):
            self.path = "/index.html"
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8081
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    server = ThreadingHTTPServer(("0.0.0.0", port), NoCacheHandler)
    print(f"Serving no-cache HTTP on 0.0.0.0:{port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
