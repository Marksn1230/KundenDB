"""Run inside the disposable Linux transfer fixture only."""
import http.client
import json
from pathlib import Path
import re
import subprocess
import sys
import threading
import time
from urllib.parse import urlencode

sys.path.insert(0, str(Path("scripts/first-start").resolve()))
from jobs import PROJECT, Rejected, empty_target
from server import HOST, PORT, ORIGIN, Transfer, Wizard, prepare

if not re.fullmatch(r"kr-transfer-[0-9a-f]{12}-(new|old)", PROJECT) or ".test-data" not in Path.cwd().parts:
    raise RuntimeError("Nur in der Wegwerf-Testinstallation starten")
export = sys.argv[1] == "export"
prepare(export)
server = Wizard(Transfer(export))
threading.Thread(target=server.serve_forever, daemon=True).start()
token = server.invite


def post(route, data=None, expected=200, **headers):
    client = http.client.HTTPConnection(HOST, PORT, timeout=60)
    fields = {"Authorization": "Bearer " + token, "Origin": ORIGIN, **headers}
    client.request("POST", "/" + route, data if isinstance(data, bytes) else json.dumps(data or {}), fields)
    result = client.getresponse()
    assert result.status == expected, (route, result.status, result.read(200))
    if route == "download" and expected == 200:
        return result
    return json.loads(result.read())


def phase(target):
    for _ in range(1200):
        status = post("state")
        if status["phase"] == target:
            return status
        assert status["phase"] != "failed", (status["step"], status["error"])
        time.sleep(0.25)
    raise RuntimeError("Timeout " + target)


post("session", expected=403, Origin="https://invalid.local")
token = post("session")["session"]
post("session", expected=403)
post("state", expected=403, Authorization="Bearer denied")
if sys.argv[1] == "install":
    # The fixture already tagged four locally built images. Use them instead of rebuilding.
    run = subprocess.run

    def prebuilt(command, **kwargs):
        if command[:2] == ["docker", "compose"] and "build" in command:
            assert command[-6:] == ["build", "--pull", "web", "keycloak", "caddy", "db"]
            return subprocess.CompletedProcess(command, 0)
        return run(command, **kwargs)

    subprocess.run = prebuilt
    options = dict(domain="transfer-kundenraum.localhost", email="test@example.at",
                   username="test.umzug", confirmed=True)
    post("install", {**options, "domain": "bad/path"}, 409)
    post("install", options)
    phase("done")
    assert post("password")["password"] in Path(".env").read_text()
    post("password", expected=409)
    post("install", options, 409)
    print("PASS Konfigurationsgenerator und einmaliger Passwortabruf")
elif export:
    phase("export")
    try:
        empty_target()
    except Rejected:
        pass
    else:
        raise AssertionError("Belegte Installation sollte abgewiesen werden")
    key = post("key")["key"]
    Path("../fixture.key").write_text(key)
    post("export", dict(confirmed=True, key=key, stop=True))
    status = phase("download")
    assert status["stopped"]
    ticket = urlencode(post("ticket")).encode()
    file = post("download", ticket)
    total = 0
    while part := file.read(4 * 1024**2):
        total += len(part)
    assert total == status["size"]
    post("download", ticket, 409)
    print("PASS Verschlüsselte Sicherung, Wartung, einmaliges Download-Ticket")
else:
    archive = Path(sys.argv[2])
    post("begin", dict(size=128 * 1024**3 + 1), 409)
    post("begin", dict(size=100))
    post("chunk", b"PGDMP", 409, **{"X-Offset": "0"})
    post("reset")
    assert not list(Path("backups").glob(".upload-*"))
    upload = post("begin", dict(size=archive.stat().st_size))
    post("chunk", b"no", 409, **{"X-Offset": "10"})
    with archive.open("rb") as file:
        while part := file.read(upload["chunk"]):
            upload = post("chunk", part, **{"X-Offset": str(upload["offset"])})
    assert upload["phase"] == "credential"
    post("preview", dict(key="invalid"))
    assert phase("credential")["error"]
    if sys.argv[1] == "key":
        post("preview", dict(key=Path("../fixture.key").read_text()))
    else:
        post("preview", dict(phrase="fixture-transfer-abc123-fake-only"))
    preview = phase("preview")
    assert not Path(".env").exists()
    assert preview["domain"] == "transfer-kundenraum.localhost"
    assert preview["counts"][0] == 1 and preview["counts"][3] >= 2 and preview["counts"][4] >= 1
    approval = dict(domain=preview["domain"], stopped=True, trusted=True, confirmation=preview["confirmation"])
    post("confirm", {**approval, "domain": "wrong.local"}, 409)
    post("confirm", {**approval, "stopped": False}, 409)
    post("confirm", approval)
    post("confirm", approval, 409)
    phase("done")
    assert not list(Path("backups").glob(".upload-*"))
    assert not list(Path("backups").glob(".transfer-*"))
    print("PASS Upload, Anmeldung, Vorschau, Bestätigung und Import mit " + sys.argv[1])
server.shutdown()
