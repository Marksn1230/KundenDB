"""Temporary first-run UI. Start over SSH with local port forwarding only."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import shutil
import signal
import subprocess
import sys
import time
from urllib.parse import parse_qs

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from jobs import CHUNK, Rejected, Transfer, prepare, require

HOST = "127.0.0.1"
PORT = 17653
ORIGIN = f"http://{HOST}:{PORT}"
ASSETS = {"/": ("index.html", "text/html"), "/start.js": ("start.js", "text/javascript"),
          "/style.css": ("style.css", "text/css")}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(90)

    def headers_for(self, status, content_type, length):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy",
                         "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
                         "frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")

    def send(self, status, result):
        payload = json.dumps(result).encode()
        self.headers_for(status, "application/json", len(payload))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.headers.get("Host") != f"{HOST}:{PORT}" or self.path not in ASSETS:
            return self.send(404, {})
        name, mime = ASSETS[self.path]
        payload = (HERE / name).read_bytes()
        self.headers_for(200, mime + "; charset=utf-8", len(payload))
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        if (self.headers.get("Host") != f"{HOST}:{PORT}" or self.headers.get("Origin") != ORIGIN
                or self.headers.get("Transfer-Encoding")):
            return self.send(403, {})
        job = self.server.job
        try:
            if self.path != "/download":
                token = self.server.invite if self.path == "/session" else self.server.session
                if not token or not secrets.compare_digest(self.headers.get("Authorization", "").encode(),
                                                          ("Bearer " + token).encode()):
                    return self.send(403, {})
            size = int(self.headers.get("Content-Length", "-1"))
            require(0 < size <= (CHUNK if self.path == "/chunk" else 32768), "Ungültige Anfragegröße.")
            payload = self.rfile.read(size)
            require(len(payload) == size, "Übertragung unterbrochen.")
            if self.path == "/download":
                return self.download(job, payload)
            with job.lock:
                require(not job.closing)
                if self.path == "/chunk":
                    job.chunk(self.headers.get("X-Offset"), payload)
                    result = job.state()
                else:
                    body = json.loads(payload)
                    require(isinstance(body, dict))
                    if self.path == "/session":
                        require(self.server.invite)
                        self.server.invite = None
                        self.server.session = secrets.token_urlsafe(32)
                        result = dict(session=self.server.session)
                    else:
                        result = job.action(self.path, body)
                job.idle_since = time.monotonic()
            self.send(200, result)
        except Rejected as exc:
            self.send(409, dict(error=str(exc)))
        except (ValueError, RecursionError):
            self.send(400, dict(error="Ungültige Anfrage."))
        except (OSError, subprocess.SubprocessError):
            self.send(500, dict(error="Serverzugriff fehlgeschlagen. Prüfe Docker und den freien Speicher."))

    def download(self, job, payload):
        ticket = parse_qs(payload.decode()).get("ticket", [""])[0]
        with job.lock:
            require(job.phase == "download" and job.ticket and secrets.compare_digest(job.ticket.encode(), ticket.encode()))
            job.ticket = None
            archive = job.archive
            job.downloading = True
        try:
            with archive.open("rb") as file:
                self.headers_for(200, "application/octet-stream", archive.stat().st_size)
                self.send_header("Content-Disposition", f'attachment; filename="{archive.name}"')
                self.end_headers()
                shutil.copyfileobj(file, self.wfile, length=256 * 1024)
        finally:
            with job.lock:
                job.downloading = False
                job.idle_since = time.monotonic()


class Wizard(ThreadingHTTPServer):
    def __init__(self, job):
        super().__init__((HOST, PORT), Handler)
        self.job = job
        self.timeout = 1
        self.invite = secrets.token_urlsafe(32)
        self.session = None

    def handle_error(self, request, client_address):
        # Never log browser payloads, query strings or process output.
        pass


def main():
    if sys.argv[1:] not in ([], ["--export"]):
        sys.exit("Aufruf mit --export auf dem bisherigen Server oder ohne Zusatz auf dem Ziel.")
    export = bool(sys.argv[1:])
    try:
        prepare(export)
        job = Transfer(export)
        with Wizard(job) as server:
            print("\nKundenraum · " + ("Serversicherung" if export else "Ersteinrichtung"))
            print("Diesen persönlichen Link einmal im Browser öffnen. Fenster offen lassen.\n")
            print(f"{ORIGIN}/#{server.invite}\n", flush=True)

            def close_session(*_):
                job.closing = True

            signal.signal(signal.SIGHUP, close_session)
            signal.signal(signal.SIGTERM, close_session)
            try:
                while not job.closing:
                    server.handle_request()
                    with job.lock:
                        if job.downloading or job.phase in ("installing", "restoring", "saving", "checking", "cancel"):
                            continue
                        if time.monotonic() - job.idle_since > (600 if job.phase == "done" else 1200):
                            break
            except KeyboardInterrupt:
                pass
            finally:
                with job.lock:
                    job.closing = True
                    if job.phase == "preview":
                        job.process.stdin.close()
                    if job.phase != "checking":
                        job.discard()
    except Rejected as exc:
        sys.exit(str(exc))
    except subprocess.SubprocessError:
        sys.exit("Docker oder Compose ist nicht erreichbar. Prüfe Installation und Berechtigungen.")
    except OSError:
        sys.exit("Start fehlgeschlagen. Prüfe den Ordner und ob Port 17653 bereits belegt ist.")


if __name__ == "__main__":
    main()
