<?php

namespace App\Compat;

if (PHP_VERSION_ID >= 80300) {
    function valid(string $json): bool { return \json_validate($json); }
} else {
    /** Tells whether the text is JSON. */
    function valid(string $json): bool
    {
        \json_decode($json);
        return \json_last_error() === JSON_ERROR_NONE;
    }
}

if (\extension_loaded('mbstring')) {
    /** Length in characters. */
    function length(string $text, ?string $encoding = null): int
    {
        return \mb_strlen($text, $encoding);
    }
} else {
    function length(string $text): int { return \strlen($text); }
}

if (\PHP_OS_FAMILY === 'Windows') {
    define('NULL_DEVICE', 'NUL');
} else {
    define('NULL_DEVICE', '/dev/null');
}

if (\function_exists('sem_get')) {
    /** Lock between processes. */
    final class Lock
    {
        use SemaphoreCalls;
        private $handle;
        public function acquire(): bool { return \sem_acquire($this->handle); }
    }
} else {
    final class Lock
    {
        use FileCalls;
        private $handle;
        private string $path = '/tmp/app.lock';
        public function acquire(): bool
        {
            return \flock($this->handle, LOCK_EX);
        }
    }
}

if (\interface_exists(\Psr\Clock\ClockInterface::class)) {
    class Clock implements \Psr\Clock\ClockInterface
    {
        public function now(): \DateTimeImmutable { return new \DateTimeImmutable(); }
    }
} else {
    class Clock
    {
        public function now(): \DateTimeImmutable { return new \DateTimeImmutable(); }
    }
}

/** Level in the style of enums before PHP 8.1. */
final class Level
{
    private const HIGH = 'high';
    private string $value = self::HIGH;

    public static function HIGH(): self { return new self(); }

    public function value(): string { return $this->value; }
}

class Dump {}

function Dump(mixed $value): Dump { return new Dump(); }
