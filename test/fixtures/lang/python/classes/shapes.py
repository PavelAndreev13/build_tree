"""Shapes used by the layout engine."""

import abc
from dataclasses import dataclass
from typing import Generic, TypeVar

T = TypeVar("T")


class Shape(abc.ABC):
    """Base class of every drawable shape."""

    sides = 0
    name: str = "shape"
    owner: "Canvas"

    def __init__(self, label: str) -> None:
        self.label = label

    @abc.abstractmethod
    def area(self) -> float:
        """Return the covered area."""

    async def render(self, target: "Canvas") -> None:
        await target.draw(self)

    @staticmethod
    def unit() -> "Shape":
        return Square(1.0)

    @classmethod
    def named(cls, label: str) -> "Shape":
        return cls(label)

    class Style:
        """
        Visual options of a shape.

        Kept separate so it can be shared.
        """

        color = "black"

        def reset(self):
            self.color = "black"


# A comment above a class is not its documentation.
@dataclass(frozen=True)
class Point(Generic[T], metaclass=abc.ABCMeta):
    x: T
    y: T


class Square(Shape, Generic[T]):
    def __init__(self, side: float) -> None:
        super().__init__("square")
        self.side = side

    def area(self) -> float:
        return self.side * self.side
