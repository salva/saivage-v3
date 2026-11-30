#!/usr/bin/python3
"""Run the opt-in rc.105 synthetic journey in a fresh Linux namespace."""

import argparse
import os
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile


WORK = Path("/home/salva/g/ml/tmp")
FIXTURE_BLOCKED = 85
PUBLICATION_UNKNOWN = 86
NAMESPACE_UNKNOWN = 87


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("node", "binary", "model", "release", "chromium"):
        parser.add_argument("--" + name, required=True, type=Path)
    parser.add_argument("--public-locked-build", required=True, action="store_true",
                        help="Confirm independently reviewed complete rc.105 public tree and "
                             "the unmodified locked default Linux x86_64 build receipt "
                             "(Rust/Cargo 1.100.1) for --binary; not an attestation.")
    args = parser.parse_args()
    stage = "host prerequisites"
    try:
        if platform.system() != "Linux" or platform.machine() != "x86_64" or os.geteuid() == 0:
            raise ValueError()
        inputs = [args.node, args.binary, args.model, args.release, args.chromium]
        if not all(path.is_absolute() for path in inputs):
            raise ValueError()
        if not all(path.is_file() and os.access(path, os.X_OK)
                   for path in (args.node, args.binary, args.chromium)):
            raise ValueError()
        if not all(path.is_file() for path in (
            args.release / "dist/src/cli.js", args.release / "package.json",
            args.release / "node_modules/zod/package.json",
            args.release / "node_modules/playwright/index.mjs",
            *(args.model / name for name in ("config.json", "tokenizer.json", "model.safetensors")),
        )):
            raise ValueError()
        os.umask(0o077)
        run = Path(tempfile.mkdtemp(prefix="xerj-qualification-", dir=WORK))
        hosts = run / "hosts"
        hosts.write_text("127.0.0.1 localhost\n", encoding="ascii")
        cmd = [
            "/usr/bin/bwrap", "--unshare-user", "--unshare-net", "--unshare-pid",
            "--unshare-ipc", "--unshare-uts", "--disable-userns", "--die-with-parent",
            "--new-session", "--clearenv", "--proc", "/proc", "--dev", "/dev",
            "--size", "134217728", "--tmpfs", "/dev/shm",
            "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib",
            "--symlink", "usr/lib64", "/lib64",
            # Put the watched tree and all exact outside targets on the same
            # filesystem so stat dev_t and inotify's superblock identity agree.
            "--size", "67108864", "--tmpfs", "/fixture",
            "--size", "1073741824", "--tmpfs", "/fixture/native",
            "--size", "536870912", "--tmpfs", "/fixture/tmp",
            "--size", "16777216", "--tmpfs", "/fixture/project/.saivage",
            "--symlink", "/fixture/tmp", "/tmp",
        ]

        def bind(path, target):
            cmd.extend(("--ro-bind", str(Path(path).resolve(strict=True)), target))

        bind("/usr/lib", "/usr/lib")
        bind("/usr/lib64", "/usr/lib64")
        bind("/usr/share/fonts", "/usr/share/fonts")
        bind("/usr/share/fontconfig", "/usr/share/fontconfig")
        bind("/etc/fonts", "/etc/fonts")
        for tool in ("sh", "cat", "wc", "cmp", "ip", "git", "python3"):
            path = "/usr/bin/" + tool
            bind(path, path)
        bind(hosts, "/etc/hosts")
        bind(args.node, "/tools/node")
        bind(args.binary, "/input/xerj")
        chromium = args.chromium.resolve(strict=True)
        bind(chromium.parent, "/browser")
        bind(args.release / "dist/src", "/release/dist/src")
        bind(args.release / "node_modules", "/release/node_modules")
        bind(args.release / "package.json", "/release/package.json")
        for name in ("config.json", "tokenizer.json", "model.safetensors"):
            bind(args.model / name, "/input/model/" + name)
        entry = "/release/tests/retrieval/native/qualify.mjs"
        bind(Path(__file__).with_name("qualify.mjs"), entry)
        bind(Path(__file__).with_name("observe.py"), "/observe.py")
        cmd.extend(("--chdir", "/fixture", "--", "/tools/node", entry,
                    "/browser/" + chromium.name))
        stage = "namespace launch"
        process = subprocess.Popen(cmd, env={}, stdin=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL, close_fds=True)
    except KeyboardInterrupt:
        print("Qualification halted: namespace launch settlement unknown.", flush=True)
        return NAMESPACE_UNKNOWN
    except (OSError, ValueError):
        print(f"Qualification blocked: {stage}.", flush=True)
        return 1

    try:
        code = process.wait(timeout=1500)
    except (subprocess.TimeoutExpired, KeyboardInterrupt, OSError):
        # Cannot establish the inner phase or publication status. Do not probe,
        # signal, wait again, or clean anything. bwrap owns parent-death teardown.
        print("Qualification halted: namespace settlement unknown.", flush=True)
        return NAMESPACE_UNKNOWN
    if code == PUBLICATION_UNKNOWN:
        print("Qualification halted: prepare publication outcome unknown.", flush=True)
        return code
    if code not in (0, FIXTURE_BLOCKED):
        print("Qualification halted: abnormal namespace exit; fixture settlement unknown.", flush=True)
        return NAMESPACE_UNKNOWN
    try:
        shutil.rmtree(run)
    except OSError:
        print("Namespace exited; private scratch cleanup failed.", flush=True)
        return 1
    print("Namespace exited and private scratch removed; no state was adopted.", flush=True)
    return 0 if code == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
