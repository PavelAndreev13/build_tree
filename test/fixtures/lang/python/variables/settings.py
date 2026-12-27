"""Service configuration."""

import contextlib
import logging
import os

DEBUG = False
TIMEOUT: float = 30.0
API_URL: str
RETRY_CODES = (
    429,
    503,
)
on_event = lambda event: None
π = 3.14159
__all__ = ["DEBUG", "TIMEOUT"]
__all__ += ["API_URL"]

log = logging.getLogger(__name__)
log.level = logging.INFO
os.environ["TZ"] = "UTC"
HOST, PORT = "localhost", 8080
[first, *others] = RETRY_CODES
TIMEOUT += 5.0

if os.name == "nt":
    SEPARATOR = "\\"
    NEWLINE = "\r\n"
else:
    SEPARATOR = "/"

try:
    import orjson
except ImportError:
    orjson = None
    HAS_ORJSON = False
else:
    HAS_ORJSON = True
finally:
    LOADED = True

with contextlib.suppress(KeyError):
    HOME: str = os.environ["HOME"]

DEBUG = bool(os.environ.get("DEBUG"))


class Limits:
    MAX_ITEMS = 100
    max_bytes: int = 1 << 20
    owner: str
    MAX_ITEMS += 1

    if DEBUG:
        MAX_DEPTH = 64
    else:
        MAX_DEPTH = 16

    with contextlib.suppress(ImportError):
        import resource

        SOFT_LIMIT = resource.RLIMIT_NOFILE

    try:
        CPU_COUNT: int = len(os.sched_getaffinity(0))
    except AttributeError:
        CPU_COUNT: int = 1
