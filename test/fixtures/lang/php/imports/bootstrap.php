<?php

namespace App;

use App\Contracts\Exporter;
use Psr\Log\LoggerInterface as Logger;
use Exception;
use \DateTimeImmutable;
use App\Models as M;
use App\Events\Dispatcher, App\Events\Listener as Handler,
    App\Events\Subscriber;
use App\Http\{Request, Response as Reply};
use App\Support\{
    Collection,
    Pipeline,
    Log as Journal,
    function tap,
    const PAGE_SIZE as SIZE
};
use function App\Support\retry;
use function App\Support\str_slug as slug;
use const App\Support\LIMIT;
use function App\Math\{sum, mean as average};
use const App\Math\{PI, E};

require 'config/constants.php';
require_once __DIR__ . '/../vendor/autoload.php';
include("partials/header.php");
include_once $plugin;
$routes = require __DIR__ . '/routes.php';
require dirname(__DIR__)
    . '/helpers.php';
@include "lang/{$locale}.php";

if (PHP_SAPI === 'cli') {
    require ABSPATH . 'cli.php';
}

/** Loads one module by name. */
function load(string $name): array
{
    return require "modules/$name.php";
}

$defer = fn () => require 'late.php';
$jobs = static function () use ($plugin): void {
    require_once 'jobs.php';
};

final class Kernel extends M\Kernel implements Exporter
{
    use Concerns\Boots;

    public function boot(): void { include __DIR__ . '/boot.php'; }
}
