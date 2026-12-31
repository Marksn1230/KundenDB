"""Read a single credential from the private wizard pipe. Never log it."""
import json
import os
import pty
import re
import select
import signal
import subprocess
import sys
import time


def passphrase_age(command, phrase):
    # age intentionally reads passphrases from a terminal. Give it a private
    # controlling tty, not the operator's SSH session or a command line option.
    pid, master = pty.fork()
    if pid == 0:
        os.execvp("age", command)
    try:
        prompt = b""
        deadline = time.monotonic() + 20
        while b"Enter passphrase" not in prompt or b": " not in prompt:
            if len(prompt) > 1024 or not select.select([master], [], [], max(0, deadline - time.monotonic()))[0]:
                return False
            prompt += os.read(master, 256)
        os.write(master, phrase.encode() + b"\n")
        _, status = os.waitpid(pid, 0)
        pid = None
        return status == 0
    finally:
        os.close(master)
        if pid:
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)


def decrypt():
    credential = json.loads(sys.stdin.buffer.readline(32768))
    command = ["age", "-d", "-o", sys.argv[2], sys.argv[1]]
    if "key" in credential:
        lines = [s.strip() for s in credential["key"].splitlines() if s.strip() and not s.startswith("#")]
        if len(lines) != 1 or not re.fullmatch(r"AGE-SECRET-KEY-1[A-Z0-9]{58}", lines[0]):
            return False
        return subprocess.run(command[:2] + ["-i", "-"] + command[2:],
                              input=(lines[0] + "\n").encode()).returncode == 0
    phrase = credential["phrase"]
    return bool(phrase and len(phrase.encode()) <= 1024 and phrase.isprintable()
                and passphrase_age(command, phrase))


if __name__ == "__main__":
    try:
        success = decrypt()
    except (ValueError, KeyError, TypeError, OSError):
        success = False
    sys.exit(0 if success else 1)
