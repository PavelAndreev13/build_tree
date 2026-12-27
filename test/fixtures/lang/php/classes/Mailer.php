<?php

declare(strict_types=1);
namespace App\Mail;

use App\Contracts\Transport;
use Psr\Log\LoggerInterface;

/**
 * Sends mail through a transport.
 *
 * @see Transport
 */
abstract class Mailer extends \App\Support\Service implements Transport, \Countable
{
    use Loggable;
    use Retries, Support\Throttles {
        Support\Throttles::attempt insteadof Retries;
        Retries::attempt as protected retry;
    }

    /** Default sender. */
    public const FROM = 'noreply@example.com';
    protected const LOW = 1, HIGH = 10;

    private int $count = 0; // see count()
    protected static array $drivers = ['smtp' => 25];
    public readonly string $name;
    var $legacy;
    private $host = 'localhost', $port;

    public function __construct(
        // Where the messages go.
        private readonly Transport $transport,
        protected ?LoggerInterface $logger = null,
        int $limit = 100,
    ) {
        $this->name = static::class;
    }

    public function __destruct()
    {
        $this->flush();
    }

    abstract protected function render(string $view, array $data): string;

    /** Number of queued messages. */
    public function count(): int
    {
        return $this->count;
    }

    final public static function &drivers(): array
    {
        return self::$drivers;
    }

    public function __call(string $method, array $args): mixed
    {
        return $this->transport->$method(...$args);
    }

    private function flush(): void
    {
        static $flushed = 0;
        function mailer_trace(string $line): void {}
        $probe = new class implements \Countable {
            private int $seen = 0;
            public function count(): int { return $this->seen; }
        };
        $flushed += count($probe);
    }
}

final class NullMailer extends Mailer { protected function render(string $view, array $data): string { return ''; } }
return new class extends Mailer {
    use Quiet;
    protected function render(string $view, array $data): string { return $view; }
};
