class Account:
    """A customer account."""

    currency: str = "EUR"

    def __init__(self, balance: float = 0.0) -> None:
        self._balance = balance
        self._note = ""

    @property
    def balance(self) -> float:
        """Money available right now."""
        return self._balance

    @balance.setter
    def balance(self, value: float) -> None:
        if value < 0:
            raise ValueError("negative balance")
        self._balance = value

    @balance.deleter
    def balance(self) -> None:
        self._balance = 0.0

    @property
    def is_empty(self) -> bool:
        return not self._balance

    def deposit(self, amount: float) -> None:
        self.balance += amount

    @property
    def note(self):  # free text
        return self._note

    @note.setter
    # stored exactly as given
    def note(self, text):
        self._note = text
