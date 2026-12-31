"""Single operator, single transfer. Only fixed commands, steps and counters cross the UI boundary."""
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time

APP = Path(__file__).resolve().parents[2]
BACKUPS = APP / "backups"
PROJECT = os.environ.get("COMPOSE_PROJECT_NAME", "kundenraum")
CHUNK = 4 * 1024 * 1024
DOMAIN = r"(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}"
ERRORS = {
    "decrypt": "Entschlüsseln fehlgeschlagen. Prüfe Schlüssel oder Passphrase und die Vollständigkeit der Datei.",
    "archive": "Das Archiv ist unvollständig, beschädigt oder hat das falsche Format.",
    "configuration": "Serverkonfiguration unpassend. Prüfe, ob auf beiden Servern dieselbe Kundenraum-Version liegt.",
    "target": "Ziel ist bereits belegt. Für den Import wird ein leeres Projekt benötigt.",
    "conflicts": "Die Docker-Images passen nicht zur Konfiguration oder kollidieren mit vorhandenen Images.",
    "preview": "Vorschau abgelaufen oder ungültig. Prüfe die HTTPS-Domain und starte die Prüfung erneut.",
    "images": "Docker konnte die Images nicht laden. Prüfe den freien Speicher und die Serverarchitektur.",
    "databases": "Datenbanken konnten nicht gestartet oder eingespielt werden.",
    "verify": "Kunden, Konten oder Anmeldedaten stimmen nicht mit dem gesicherten Bestand überein.",
    "services": "Ein Dienst konnte nicht eingerichtet oder gestartet werden. Prüfe Docker und die Domain.",
    "build": "Docker konnte die Server-Images nicht bauen. Prüfe Speicher und Internetverbindung.",
    "prepare": "Die Konfiguration konnte nicht erstellt werden. Prüfe den Docker-Zugriff und den freien Speicher.",
    "locked": "Eine andere Sicherung oder Wiederherstellung läuft bereits.",
    "image-save": "Die Docker-Images konnten nicht gesichert werden. Prüfe den freien Speicher.",
    "restart": "Dienste konnten nicht wieder gestartet werden. Prüfe den bisherigen Server.",
}


class Rejected(Exception):
    """Only non-sensitive messages belong here."""


def require(ok, message="Dieser Schritt ist nicht mehr verfügbar. Lade die Seite neu."):
    if not ok:
        raise Rejected(message)


def execute(*args, **kwargs):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, **kwargs).stdout.decode()


def empty_target():
    require(not os.path.lexists(APP / ".env"), ERRORS["target"])
    label = "label=com.docker.compose.project=" + PROJECT
    require(not execute("docker", "ps", "-aq", "--filter", label).strip(), ERRORS["target"])
    volumes = execute("docker", "volume", "ls", "-q").splitlines()
    require(not any(v.startswith(PROJECT + "_") for v in volumes), ERRORS["target"])


def prepare(export):
    os.chdir(APP)
    os.umask(0o077)
    require(re.fullmatch(r"[a-z0-9][a-z0-9_-]*", PROJECT), "Ungültiger Projektname.")
    for tool in ("age", "age-keygen", "bash", "tar", "sha256sum", "flock", "docker"):
        require(shutil.which(tool), f"{tool} fehlt auf dem Server.")
    execute("docker", "info")
    execute("docker", "compose", "version")
    require((APP / "compose.server.yml").is_file() and not BACKUPS.is_symlink(),
            "Prüfe den Installationsordner und das Backup-Verzeichnis.")
    if export:
        require((APP / ".env").is_file(), "Export nur auf einem eingerichteten Server möglich.")
    else:
        empty_target()
    BACKUPS.mkdir(mode=0o700, exist_ok=True)


class Transfer:
    def __init__(self, export):
        self.export = export
        self.lock = threading.RLock()
        self.idle_since = time.monotonic()
        self.phase = "export" if export else "welcome"
        self.data = {}
        self.upload = self.archive = self.process = None
        self.recipient = self.ticket = None
        self.closing = self.downloading = False
        self.step = self.error = ""

    def state(self):
        return dict(self.data, phase=self.phase, step=self.step, error=self.error, chunk=CHUNK, source=self.export,
                    free=shutil.disk_usage(BACKUPS).free)

    def discard(self):
        if self.upload:
            self.upload.unlink(missing_ok=True)
            self.upload = None

    def begin(self, size):
        require(self.phase == "welcome")
        require(type(size) is int and 20 < size <= 128 * 1024**3, "Ungültige Dateigröße. Maximal 128 GiB.")
        empty_target()
        require(shutil.disk_usage(BACKUPS).free > 2 * size + 1024**3,
                "Zu wenig freier Speicher. Für die Prüfung sind zwei Dateigrößen plus 1 GiB erforderlich.")
        with tempfile.NamedTemporaryFile(dir=BACKUPS, prefix=".upload-", delete=False) as file:
            self.upload = Path(file.name)
        self.phase = "upload"
        self.data = dict(size=size, offset=0)

    def chunk(self, offset, body):
        require(self.phase == "upload" and str(self.data["offset"]) == offset,
                "Der Upload ist nicht mehr synchron. Lade die Seite neu.")
        require(0 < len(body) <= min(CHUNK, self.data["size"] - self.data["offset"]))
        if self.data["offset"] == 0:
            require(body.startswith(b"age-encryption.org/v1\n"), "Bitte ein verschlüsseltes .tar.age-Backup auswählen.")
        with self.upload.open("r+b") as file:
            file.seek(self.data["offset"])
            file.write(body)
        self.data["offset"] += len(body)
        if self.data["offset"] == self.data["size"]:
            self.phase = "credential"

    def start(self, phase, task, *args):
        self.phase, self.step, self.error = phase, "prepare", ""
        threading.Thread(target=self.worker, args=(task, args), daemon=False).start()

    def worker(self, task, args):
        try:
            task(*args)
        except Exception:
            with self.lock:
                if self.phase == "cancel":
                    self.phase, self.data, self.error = "welcome", {}, ""
                else:
                    self.error = ERRORS.get(self.step, "Vorgang fehlgeschlagen. Prüfe Docker, Speicher und Serverstatus.")
                    if not self.closing and self.phase == "checking" and self.upload and self.step == "decrypt":
                        self.phase = "credential"
                    else:
                        self.discard()
                        self.phase = "failed"
                self.process = None
        else:
            with self.lock:
                self.phase = "download" if self.export else "done"
                self.process = None
        finally:
            self.idle_since = time.monotonic()

    def transfer(self, credential=None, stop=False):
        args = ["bash", "scripts/server-transfer.sh"]
        env = os.environ.copy()
        if self.export:
            args += ["create", "--move" if stop else "--update"]
            env["UPDATE_RECIPIENT"] = self.recipient
        else:
            args += ["restore", str(self.upload), "--wizard"]
        with subprocess.Popen(args, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, start_new_session=True, text=True,
                              encoding="utf-8", errors="replace") as child:
            self.process = child
            if not self.export:
                child.stdin.write(json.dumps(credential) + "\n")
                child.stdin.flush()
            for line in child.stdout:
                line = line.rstrip()
                with self.lock:
                    step = re.fullmatch(r"KUNDENRAUM_(?:RESTORE|BACKUP)_STEP=([a-z0-9-]+)", line)
                    if step:
                        self.step = step[1]
                        if self.step == "archive" and not self.export:
                            self.discard()
                    elif line.startswith("KUNDENRAUM_PREVIEW=") and self.phase == "checking":
                        fields = line.split("=", 1)[1].split()
                        if (self.closing or len(fields) != 6 or not re.fullmatch(DOMAIN, fields[0]) or len(fields[0]) > 253
                                or not all(re.fullmatch(r"[0-9]{1,16}", n) for n in fields[1:])):
                            child.stdin.close()
                            continue
                        self.data = dict(domain=fields[0], counts=list(map(int, fields[1:])),
                                         confirmation=secrets.token_urlsafe(24))
                        self.phase = "preview"
                    elif self.export and line.startswith("Umzugsbackup erstellt: "):
                        path = Path(line.split(": ", 1)[1])
                        if (path.parent == BACKUPS and re.fullmatch(r"kundenraum-\d{8}T\d{6}Z-\d+\.tar\.age", path.name)
                                and not path.is_symlink() and path.is_file()):
                            self.archive = path
                            self.data = dict(filename=path.name, size=path.stat().st_size, stopped=stop)
            require(child.wait() == 0 and (self.archive if self.export else self.phase == "restoring"))

    def install(self, domain, email, username):
        import fcntl
        with (BACKUPS / ".server-transfer.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            empty_target()
            compose = ["docker", "compose", "-p", PROJECT, "-f", "compose.server.yml"]
            # Use the same config generator as the documented installation.
            with tempfile.TemporaryDirectory(dir=BACKUPS) as temp:
                staging = Path(temp)
                (staging / "deploy").mkdir()
                shutil.copyfile("scripts/setup-server.mjs", staging / "setup.mjs")
                shutil.copyfile("deploy/.env.example", staging / "deploy/.env.example")
                execute("docker", "run", "--rm", "--mount", f"type=bind,source={staging},target=/work",
                        "--workdir", "/work", "node:26.15.1-bookworm-slim", "node", "setup.mjs",
                        "--domain", domain, "--email", email, "--admin-username", username)
                config = (staging / ".env").read_bytes()
                password = re.search(rb"^INITIAL_ADMIN_PASSWORD=([0-9a-f]{64})$", config, re.M)[1].decode()
                execute(*compose, "--env-file", str(staging / ".env"), "config", "--quiet")
                empty_target()
                with (APP / ".env").open("xb") as file:
                    file.write(config)
                    if os.getuid() == 0 and os.getenv("SUDO_UID"):
                        os.fchown(file.fileno(), int(os.environ["SUDO_UID"]), -1)
            for self.step, command in (
                ("build", "build --pull web keycloak caddy db"),
                ("databases", "up -d --wait db identity-db restore-db"),
                ("databases", "run --rm -T migrate"),
                ("services", "up -d keycloak"),
                ("services", "run --rm -T bootstrap"),
                ("services", "run --rm --no-deps -T identity-config"),
                ("services", "up -d --wait --wait-timeout 240 security-controller web caddy worker"),
            ):
                subprocess.run([*compose, *command.split()], check=True, stdin=subprocess.DEVNULL,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with self.lock:
                self.data = dict(domain=domain, username=username)
                self.password = password

    def action(self, route, body):
        if route == "/begin":
            self.begin(body.get("size"))
        elif route == "/preview":
            require(self.phase == "credential" and set(body) in ({"phrase"}, {"key"}))
            value = next(iter(body.values()))
            require(isinstance(value, str) and 0 < len(value) <= 4096, "Schlüssel oder Passphrase fehlt.")
            self.start("checking", self.transfer, body)
        elif route == "/confirm":
            require(self.phase == "preview" and self.data["confirmation"] == body.get("confirmation"))
            require(body.get("stopped") is True and body.get("trusted") is True and
                    body.get("domain") == self.data["domain"], "Bestätige die genaue Domain und beide Hinweise.")
            self.phase = "restoring"
            self.process.stdin.write(self.data["domain"] + "\n")
            self.process.stdin.close()
        elif route == "/reset":
            require(self.phase in ("preview", "upload", "credential", "failed") and not self.export)
            if self.phase == "preview":
                self.phase = "cancel"
                self.process.stdin.close()
            else:
                empty_target()
                self.discard()
                self.phase, self.data, self.error = "welcome", {}, ""
        elif route == "/install":
            require(self.phase == "welcome" and body.get("confirmed") is True)
            domain, email, user = (body.get(k) for k in ("domain", "email", "username"))
            require(all(isinstance(v, str) and len(v) <= 253 for v in (domain, email, user))
                    and re.fullmatch(DOMAIN, domain) and re.fullmatch(r"[a-zA-Z0-9._+-]+@" + DOMAIN, email)
                    and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._@-]{2,63}", user),
                    "Prüfe Domain, E-Mail und Benutzernamen.")
            empty_target()
            self.start("installing", self.install, domain, email, user)
        elif route == "/password":
            require(self.phase == "done" and getattr(self, "password", None))
            password, self.password = self.password, None
            return dict(password=password)
        elif route == "/key":
            require(self.phase == "export")
            key = execute("age-keygen")
            self.recipient = execute("age-keygen", "-y", input=key.encode()).strip()
            return dict(key=key)
        elif route == "/export":
            require(self.phase == "export" and self.recipient and body.get("confirmed") is True
                    and type(body.get("stop")) is bool)
            key = body.get("key")
            require(isinstance(key, str) and len(key) <= 4096 and
                    re.fullmatch(r"(?:#[^\n]*\n)*AGE-SECRET-KEY-1[A-Z0-9]{58}\s*", key)
                    and execute("age-keygen", "-y", input=key.encode()).strip() == self.recipient,
                    "Bitte den zuletzt heruntergeladenen Schlüssel auswählen.")
            self.start("saving", self.transfer, None, body["stop"])
        elif route == "/ticket":
            require(self.phase == "download" and not self.downloading, "Ein Download läuft bereits.")
            self.ticket = secrets.token_urlsafe(32)
            return dict(ticket=self.ticket)
        elif route != "/state":
            raise Rejected("Unbekannte Aktion.")
        return self.state()
