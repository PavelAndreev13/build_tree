import sys
import time

if sys.platform == "win32":
    import msvcrt

    def lock(fd: int) -> None:
        msvcrt.locking(fd, msvcrt.LK_LOCK, 1)

    def read_key() -> str:
        """Read one key press."""
        return msvcrt.getwch()

else:
    import fcntl

    def lock(fd: int, blocking: bool = True) -> None:
        fcntl.flock(fd, fcntl.LOCK_EX if blocking else fcntl.LOCK_NB)

    def read_key() -> str:
        return sys.stdin.read(1)


if sys.version_info >= (3, 11):

    class Clock:
        def now(self) -> float:
            return time.monotonic()

        def precise(self) -> bool:
            return True

else:

    class Clock:
        def now(self) -> float:
            return time.time()

        def drift(self) -> float:
            return 0.5


try:
    from uvloop import Loop

    class Scheduler(Loop):
        def spawn(self, job):
            return self.create_task(job)

except ImportError:

    class Scheduler(object):
        def spawn(self, job):
            return job()


class Terminal:
    if sys.platform == "win32":

        def width(self) -> int:
            return 80

    else:

        def width(self) -> int:
            return 120
