"""Reverse-engineer a program with Ghidra, for the Office's agents.

    python reverse.py analyze <program> [--out <file.binary.json>]
                              [--decompile N] [--only name1,name2] [--timeout S]
    python reverse.py check

`analyze` imports the program into a throw-away Ghidra project, runs Ghidra's
full auto-analysis headless (no window), and writes a `.binary.json` the app's
Binary viewer opens: program facts, sections, imports, exports, strings, and
every function with callers, callees, disassembly and, for the N most useful
ones (named first, then the largest), Ghidra's decompiled C. `--only` decompiles
exactly the functions you name (names or addresses) instead.

Analyses run one at a time on this computer (a lock), each with a capped Java
heap, because each takes 1-2 GB while it runs. Large programs take minutes.

Ghidra and its Java come from C:\\Users\\<you>\\Tools (ghidra_*_PUBLIC and
jdk-25*), or ANYTHING_GHIDRA_HOME and ANYTHING_GHIDRA_JDK.
"""

import argparse
import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = "ExportBinary.java"
HEAP = os.environ.get("ANYTHING_GHIDRA_HEAP", "2G")
LOCK = os.path.join(tempfile.gettempdir(), "anything-reverse.lock")


def tools_dir():
    return os.path.join(os.path.expanduser("~"), "Tools")


def newest(pattern):
    found = sorted(glob.glob(pattern))
    return found[-1] if found else None


def ghidra_home():
    home = os.environ.get("ANYTHING_GHIDRA_HOME") or newest(os.path.join(tools_dir(), "ghidra_*_PUBLIC"))
    if not home or not os.path.isdir(os.path.join(home, "support")):
        sys.exit("Ghidra isn't installed (expected " + os.path.join(tools_dir(), "ghidra_<version>_PUBLIC") + ").")
    return home


def jdk_home():
    jdk = os.environ.get("ANYTHING_GHIDRA_JDK") or newest(os.path.join(tools_dir(), "jdk-25*"))
    java = os.path.join(jdk or "", "bin", "java.exe" if os.name == "nt" else "java")
    if not jdk or not os.path.isfile(java):
        sys.exit("Java 25 for Ghidra isn't installed (expected " + os.path.join(tools_dir(), "jdk-25...") + ").")
    return jdk


def headless_cmd(home, args):
    """Ghidra's headless analyzer (its heap is capped by GHIDRA_HEADLESS_MAXMEM,
    set in analyze)."""
    name = "analyzeHeadless.bat" if os.name == "nt" else "analyzeHeadless"
    return [os.path.join(home, "support", name)] + args


class Lock:
    """One analysis at a time on this computer."""

    def __enter__(self):
        waited = False
        while True:
            try:
                os.mkdir(LOCK)
                return self
            except FileExistsError:
                # A lock older than 2 hours belongs to a crashed run.
                try:
                    if time.time() - os.path.getmtime(LOCK) > 7200:
                        os.rmdir(LOCK)
                        continue
                except OSError:
                    pass
                if not waited:
                    print("Another analysis is running; waiting for it to finish", flush=True)
                    waited = True
                time.sleep(5)

    def __exit__(self, *exc):
        try:
            os.rmdir(LOCK)
        except OSError:
            pass


def analyze(a):
    program = os.path.abspath(a.program)
    if not os.path.isfile(program):
        sys.exit("No such file: " + program)
    out = os.path.abspath(a.out or os.path.splitext(os.path.basename(program))[0] + ".binary.json")
    if not out.endswith(".binary.json"):
        out += ".binary.json"
    home, jdk = ghidra_home(), jdk_home()
    script_dir = HERE if os.path.isfile(os.path.join(HERE, SCRIPT)) else None
    if not script_dir:
        sys.exit(SCRIPT + " is missing next to reverse.py.")

    # Ghidra's settings, cache and temp files go next to it, not under AppData:
    # agents started from an app with its own view of AppData (a packaged
    # app's redirected folders) made Ghidra's script engine refuse its cache
    # ("The data file must be inside the data dir").
    data = os.path.join(tools_dir(), "ghidra-data")
    for sub in ("settings", "cache", "temp", "projects"):
        os.makedirs(os.path.join(data, sub), exist_ok=True)
    props = " ".join(f'-Dapplication.{k}dir="{os.path.join(data, v)}"' for k, v in
                     (("settings", "settings"), ("cache", "cache"), ("temp", "temp")))
    env = dict(os.environ, JAVA_HOME=jdk, GHIDRA_HEADLESS_MAXMEM=HEAP,
               GHIDRA_HEADLESS_JAVA_OPTIONS=props)
    env["PATH"] = os.path.join(jdk, "bin") + os.pathsep + env.get("PATH", "")
    with Lock():
        project = tempfile.mkdtemp(prefix="work-", dir=os.path.join(data, "projects"))
        try:
            cmd = headless_cmd(home, [
                project, "work",
                "-import", program,
                "-scriptPath", script_dir,
                "-postScript", SCRIPT, out, str(a.decompile), a.only or "-",
                "-analysisTimeoutPerFile", str(a.timeout),
                "-max-cpu", "2",
                "-deleteProject",
            ])
            started = time.time()
            print(f"Analysing {os.path.basename(program)} with Ghidra (this can take minutes)", flush=True)
            flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
            run = subprocess.run(cmd, env=env, capture_output=True, text=True, errors="replace",
                                 creationflags=flags)
            if run.returncode != 0 or not os.path.isfile(out):
                tail = "\n".join((run.stdout + run.stderr).strip().splitlines()[-25:])
                sys.exit("Ghidra couldn't analyse it:\n" + tail)
        finally:
            shutil.rmtree(project, ignore_errors=True)

    with open(out, encoding="utf-8") as f:
        data = json.load(f)
    fns = data.get("functions", [])
    decompiled = sum(1 for f in fns if f.get("decompiled"))
    p = data.get("program", {})
    print(json.dumps({
        "out": out,
        "seconds": round(time.time() - started),
        "format": p.get("format"),
        "language": p.get("language"),
        "functions": len(fns),
        "decompiled": decompiled,
        "imports": len(data.get("imports", [])),
        "exports": len(data.get("exports", [])),
        "strings": len(data.get("strings", [])),
    }, indent=2))
    print('Show it to the owner: buzz-show "' + out + '" --title "<program>: reverse engineered"')


def check(_a):
    home, jdk = ghidra_home(), jdk_home()
    print(json.dumps({"ghidra": home, "jdk": jdk, "heap": HEAP}, indent=2))


def main():
    ap = argparse.ArgumentParser(prog="reverse.py", description="Reverse-engineer a program with Ghidra.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    an = sub.add_parser("analyze", help="analyse a program into a .binary.json")
    an.add_argument("program")
    an.add_argument("--out")
    an.add_argument("--decompile", type=int, default=200, help="how many functions to decompile (default 200)")
    an.add_argument("--only", help="decompile exactly these functions (comma-separated names or addresses)")
    an.add_argument("--timeout", type=int, default=1800, help="analysis time limit in seconds")
    an.set_defaults(fn=analyze)
    ch = sub.add_parser("check", help="show where Ghidra and Java are")
    ch.set_defaults(fn=check)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
