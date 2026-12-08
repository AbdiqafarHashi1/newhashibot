"""Portable locking and atomic planner state writes."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import tempfile


@contextmanager
def exclusive(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_suffix(path.suffix+'.lock').open('a+b') as lock:
        if os.name == 'nt':
            import msvcrt
            lock.seek(0, os.SEEK_END)
            if not lock.tell():
                lock.write(b'\0')
                lock.flush()
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock,fcntl.LOCK_EX)
            yield


def read_state(path):
    return json.loads(path.read_bytes()) if path.exists() else None


def save_atomic(path, state):
    path.parent.mkdir(parents=True,exist_ok=True)
    fd, staging = tempfile.mkstemp(prefix='.prop-',dir=path.parent)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as handle:
            json.dump(state,handle,allow_nan=False,separators=(',',':'))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(staging,path)
        if os.name != 'nt':
            directory = os.open(path.parent,os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    finally:
        Path(staging).unlink(missing_ok=True)
