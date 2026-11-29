"""Private pipe protocol for loss-checked Linux pass boundaries and XXH3-128."""

import ctypes
import json
import os
import stat
import struct
import sys


class Hash128(ctypes.Structure):
    _fields_ = [("low", ctypes.c_uint64), ("high", ctypes.c_uint64)]


OPEN = 0x20
CLOSE_WRITE = 0x08
CLOSE_NOWRITE = 0x10
CREATE = 0x100
REPLACED = 0x40 | 0x80 | 0x200
SELF_LOST = 0x400 | 0x800
LOST = SELF_LOST | 0x2000 | 0x4000 | 0x8000
ONLYDIR_NOFOLLOW_CREATE_WATCH = 0x01000000 | 0x02000000 | 0x10000000
DIR = 0x40000000
EVENT = struct.Struct("iIII")
LOCK = ".autoindex.lock"


def identity(path, kind):
    s = os.stat(path, follow_symlinks=False)
    if not kind(s.st_mode):
        raise ValueError()
    return (s.st_dev, s.st_ino)


def lock_identity(path):
    try:
        return identity(os.path.join(path, LOCK), stat.S_ISREG)
    except FileNotFoundError:
        return None


class Watch:
    def __init__(self, path):
        self.path = path
        self.directory = identity(path, stat.S_ISDIR)
        self.lock = lock_identity(path)
        self.created = self.lock is not None
        self.open = False
        self.pairs = 0

    def event(self, mask):
        if mask == CREATE and not self.created:
            self.created = True
        elif mask == OPEN and self.created and not self.open:
            self.open = True
        elif mask == CLOSE_WRITE and self.open:
            self.open = False
            self.pairs += 1
        else:
            raise ValueError()

    def boundary(self):
        lock = lock_identity(self.path)
        if (identity(self.path, stat.S_ISDIR) != self.directory or
                (self.lock is not None and lock != self.lock) or
                (self.created and lock is None)):
            raise ValueError()
        # If a creation raced EAGAIN it has not entered the sampled interval.
        if self.created:
            self.lock = lock
        return [self.pairs, self.open]


def main():
    libc = ctypes.CDLL("libc.so.6", use_errno=True)
    xxh = ctypes.CDLL("libxxhash.so.0").XXH3_128bits
    xxh.argtypes = (ctypes.c_char_p, ctypes.c_size_t)
    xxh.restype = Hash128
    fd = libc.inotify_init1(os.O_NONBLOCK | os.O_CLOEXEC)
    if fd < 0:
        raise ValueError()
    watches = {}
    print('"ready"', flush=True)
    for line in sys.stdin:
        op, value = json.loads(line)
        if op == "add":
            watch = Watch(value)
            wd = libc.inotify_add_watch(fd, os.fsencode(value),
                                       OPEN | CLOSE_WRITE | CLOSE_NOWRITE | CREATE | REPLACED |
                                       SELF_LOST | ONLYDIR_NOFOLLOW_CREATE_WATCH)
            if wd < 0 or wd in watches or watch.boundary() != [0, False]:
                raise ValueError()
            watches[wd] = watch
            answer = True
        elif op == "drain":
            # Do not stream delayed per-event callbacks. This acknowledgement
            # follows synchronous reads on the nonblocking fd through EAGAIN.
            while True:
                try:
                    data = os.read(fd, 65536)
                except BlockingIOError:
                    break
                if not data:
                    raise ValueError()
                offset = 0
                while offset < len(data):
                    wd, mask, _, size = EVENT.unpack_from(data, offset)
                    offset += EVENT.size
                    name = data[offset:offset + size].split(b"\0", 1)[0]
                    offset += size
                    if offset > len(data) or mask & LOST or wd not in watches:
                        raise ValueError()
                    if name == os.fsencode(LOCK):
                        if mask & DIR:
                            raise ValueError()
                        watches[wd].event(mask)
            answer = [watch.boundary() for watch in watches.values()]
        elif op == "digest":
            raw = bytes.fromhex(value)
            if len(raw) > 65536:
                raise ValueError()
            h = xxh(raw, len(raw))
            answer = f"axf2-{h.high:016x}{h.low:016x}-{len(raw):x}"
        else:
            raise ValueError()
        print(json.dumps(answer), flush=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, AttributeError, struct.error):
        sys.exit(1)
