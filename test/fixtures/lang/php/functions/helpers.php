<?php

/**
 * Helpers loaded by Composer through "files".
 */

/** Seconds before a call is given up. */
const TIMEOUT = 30;
const RETRIES = 3, BACKOFF = [1, 2, 4];

// Root of the installation.
define('APP_ROOT', __DIR__);
defined('APP_DEBUG') or define('APP_DEBUG', false);

if (!defined('APP_ENV')) {
    define('APP_ENV', getenv('ENV') ?: 'local');
}

foreach (['small', 'large'] as $size) {
    define('SIZE_' . $size, strlen($size));
}

# Turns any value into a list.
# Null gives an empty list.
function wrap(mixed $value): array
{
    if ($value === null) {
        return [];
    }
    return is_array($value) ? $value : [$value];
}

function &registry(): array { static $items = []; return $items; }

if (!function_exists('array_find')) {
    /**
     * Polyfill for PHP 8.4.
     *
     * @return mixed the first match or null
     */
    function array_find(array $array, callable $callback): mixed
    {
        foreach ($array as $key => $value) {
            if ($callback($value, $key)) {
                return $value;
            }
        }
        return null;
    }
}

/* Builds a URL out of its parts. */
function build_url(
    string $scheme,
    string $host,
    ?int $port = null,
    string $path = '/',
    array $query = [],
    ?string $fragment = null,
    ?string $user = null,
    ?string $password = null,
    bool $trailingSlash = false,
    string|Stringable|null $signature = null,
): string {
    return $scheme . '://' . $host . $path;
}

function boot(): void
{
    function booted(): bool { return true; }
    class BootReport { public int $steps = 0; }
    define('BOOTED', true);
    $step = 1;
}

$shout = fn (string $text): string => strtoupper($text);
$log = function (string $line) use ($shout): void {
    define('LOGGED', $shout($line));
};
