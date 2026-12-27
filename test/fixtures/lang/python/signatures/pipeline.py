from app.retry import retry, traced


@traced
@retry(
    attempts=3,
    delay=0.5,
)
def fetch(
    url: str,  # absolute address
    timeout: float = 5.0,
    # merged with the default headers
    headers: dict | None = None,
) -> bytes:
    """
    Download a resource and return its body.

    Redirects are followed.
    """
    prefix = "https://"

    def normalize(value: str) -> str:
        return value.removeprefix(prefix)

    class Response:
        status = 200

        def read(self) -> bytes:
            return b""

    return Response().read()


async   def    drain(queue,    limit = 10):   # spacing is collapsed
    total: int = 0
    while not queue.empty() and total < limit:
        await queue.get()
        total += 1
    return total


def build_report(
    source_directory: str,
    destination_directory: str,
    *,
    include_hidden_files: bool = False,
    follow_symbolic_links: bool = False,
    maximum_depth: int = 16,
    file_name_pattern: str = "*.json",
    encoding: str = "utf-8",
    overwrite_existing: bool = False,
) -> dict[str, int]:
    """Walk the source directory, collect every file that matches the pattern, count the records of each one and write a summary into the destination directory, skipping whatever cannot be decoded with the given encoding."""
    return {}


# Only a docstring documents a function, so this one has none.
def ping() -> None:
    pass
