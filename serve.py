"""Local web server for OsnaDrive (no caching, so updates show immediately)."""
import http.server, os, socketserver, sys, webbrowser

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
os.chdir(os.path.dirname(os.path.abspath(__file__)))

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
    def log_message(self, *args):
        pass

try:
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", PORT), Handler)
except OSError:
    print(f"Port {PORT} is busy - OsnaDrive is probably already running: http://127.0.0.1:{PORT}/")
    if "--no-browser" not in sys.argv:
        webbrowser.open(f"http://127.0.0.1:{PORT}/")
    sys.exit(0)
with httpd:
    url = f"http://127.0.0.1:{PORT}/"
    print(f"OsnaDrive running at {url}  (Ctrl+C to stop)")
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    httpd.serve_forever()
