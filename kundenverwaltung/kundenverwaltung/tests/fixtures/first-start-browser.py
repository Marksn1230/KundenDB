"""Real loopback UI with disposable storage and simulated external commands."""
import io
from pathlib import Path
import sys
import tempfile
import time
import threading

sys.path.insert(0, str(Path("scripts/first-start").resolve()))
import jobs
from server import ORIGIN, Wizard


def fixture_command(*args, **kwargs):
    if args[0] == "age-keygen":
        return "age1test" if "-y" in args else "AGE-SECRET-KEY-1" + "A" * 58 + "\n"
    if args[0] == "docker":
        return ""
    raise AssertionError(args)


class Fixture(jobs.Transfer):
    def transfer(self, credential=None, stop=False):
        if self.export:
            self.archive = jobs.BACKUPS / "kundenraum-test.tar.age"
            self.archive.write_bytes(b"age-encryption.org/v1\nfixture")
            self.data = dict(filename=self.archive.name, stopped=stop, size=self.archive.stat().st_size)
            return
        assert credential == dict(phrase="test")
        with self.lock:
            self.discard()
            self.data = dict(domain="kunden.example.at", counts=[142, 428, 7, 9, 4], confirmation="sample")
            self.process = type("Process", (), {"stdin": io.StringIO()})
            self.phase = "preview"
        while not self.process.stdin.closed:
            time.sleep(0.1)
        if self.phase != "restoring":
            raise jobs.Rejected()

    def install(self, domain, email, username):
        self.data = dict(domain=domain, username=username)
        self.password = "start-test"


with tempfile.TemporaryDirectory() as root:
    jobs.APP = jobs.BACKUPS = Path(root)
    jobs.execute = fixture_command
    with Wizard(Fixture(sys.argv[1] == "export")) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        print(f"{ORIGIN}/#{server.invite}", flush=True)
        sys.stdin.buffer.read(1)
        server.shutdown()
        if server.job.phase == "preview":
            server.job.process.stdin.close()
