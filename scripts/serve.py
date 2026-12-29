#!/usr/bin/env python3
"""Run TaxVault on this computer only: python3 scripts/serve.py, then open the address it prints.

It answers to this computer and to nothing else on the network, never keeps a log of
requests, and tells the browser not to let the page connect anywhere else.

With --demo it shows the demo for the website, as scripts/demo.py makes it.
"""

from __future__ import annotations

import argparse
import io
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"
CSP = (
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; "
    "img-src 'self' blob: data:; connect-src 'self'; worker-src 'self'; base-uri 'none'; "
    "form-action 'none'; frame-ancestors 'none'"
)
HEADERS = {
    "Content-Security-Policy": CSP,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
    "Cache-Control": "no-store",
}


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".woff2": "font/woff2", ".json": "application/json",
    }

    def do_GET(self) -> None:
        # Other names that point at this computer are refused, so a web page cannot reach in.
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        if host not in ("127.0.0.1", "localhost"):
            self.send_error(403)
            return
        super().do_GET()

    def end_headers(self) -> None:
        for name, value in HEADERS.items():
            self.send_header(name, value)
        super().end_headers()

    def list_directory(self, path):  # noqa: ANN001
        self.send_error(404)

    def log_message(self, *args) -> None:
        pass


class DemoHandler(Handler):
    """The same files, with the changes that scripts/demo.py makes."""

    def send_head(self):  # noqa: ANN201
        # Not at the top, because the app itself needs nothing from the demo.
        import demo

        path = Path(self.translate_path(self.path))
        name = "index.html" if path == WEB else path.relative_to(WEB).as_posix()
        if name not in demo.CHANGES:
            return super().send_head()
        text = demo.changed(name, (WEB / name).read_text(encoding="utf-8")).encode()
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(name))
        self.send_header("Content-Length", str(len(text)))
        self.end_headers()
        return io.BytesIO(text)


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address) -> None:  # noqa: ANN001
        # Closing a page while it loads is normal and needs no message.
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=4173)
    parser.add_argument("--demo", action="store_true", help="made-up people only, and nobody can enter anything")
    args = parser.parse_args()
    if not (WEB / "pkg" / "taxvault_wasm_bg.wasm").exists():
        print("The calculation engine is not built yet. Run: npm run build", file=sys.stderr)
        return 1
    server = Server(("127.0.0.1", args.port), partial(DemoHandler if args.demo else Handler, directory=str(WEB)))
    print(f"{'The demo of TaxVault' if args.demo else 'TaxVault'} is running at http://127.0.0.1:{args.port}  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
    return 0


if __name__ == "__main__":
    sys.exit(main())
