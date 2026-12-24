#!/usr/bin/env python3
"""Runs a command on a terminal of its own and answers each passphrase question with the next line of a file.

cryptsetup asks its passphrase on a terminal and refuses anything else when it must be typed twice, so a check that
wants the same path as a person needs one. Usage: answer.py <file with one answer per line> <command> [arguments]
Ends with the command's own exit code. The answers are never printed: the terminal does not echo them.
"""
import os
import pty
import re
import select
import sys
import time

answers = open(sys.argv[1], encoding="utf-8").read().splitlines()
pid, terminal = pty.fork()
if pid == 0:
    os.execvp(sys.argv[2], sys.argv[2:])
waiting = b""
end = time.time() + 600
while time.time() < end:
    ready, _, _ = select.select([terminal], [], [], 1)
    if not ready:
        continue
    try:
        chunk = os.read(terminal, 4096)
    except OSError:
        break
    if not chunk:
        break
    os.write(1, chunk)
    waiting += chunk
    if re.search(rb"(Enter|Verify) passphrase[^\n]*: ?$", waiting):
        waiting = b""
        if not answers:
            sys.exit("answer.py: one more question than there are answers")
        time.sleep(0.3)  # the question is printed just before the terminal is made ready for the answer
        os.write(terminal, answers.pop(0).encode() + b"\n")
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
