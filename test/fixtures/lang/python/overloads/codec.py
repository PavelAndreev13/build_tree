from typing import overload


@overload
def decode(data: bytes) -> str: ...


@overload
def decode(data: None) -> None: ...


def decode(data):
    """Decode a payload, passing None through."""
    return None if data is None else data.decode()


class Registry:
    items: dict

    @overload
    def get(self, key: str) -> object: ...
    @overload
    def get(self, key: str, default: int) -> int:
        ...

    def get(self, key, default=None):
        return self.items.get(key, default)

    @overload
    @classmethod
    def load(cls, path: str) -> "Registry": ...

    @overload
    @classmethod
    def load(cls, path: None) -> None: ...

    @classmethod
    def load(cls, path):
        return cls() if path else None
