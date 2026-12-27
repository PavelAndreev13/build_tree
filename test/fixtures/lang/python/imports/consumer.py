"""One module, many ways to import."""

from __future__ import annotations

import os
import os.path
import numpy as np
import xml.etree.ElementTree as ET
import json, sys
from collections import OrderedDict, defaultdict as dd
from . import helpers
from .models import User, Group as Team
from ..core.config import settings
from typing import (
    TYPE_CHECKING,
    Any,
)
from .constants import *
import typing

if TYPE_CHECKING:
    import socket
    from .session import Session

if typing.TYPE_CHECKING:
    from os import PathLike

try:
    import tomllib
except ImportError:
    import tomli as tomllib


def export_csv(rows: list[Any]) -> str:
    import csv
    from io import StringIO

    if rows:
        from . import formatting as fmt
    if TYPE_CHECKING:
        from .types import Row
    return ""


class Loader:
    def load(self):
        import yaml

        return yaml

    async def refresh(self):
        from ..net import client, Request as Req

        return client, Req
