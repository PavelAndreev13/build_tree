<?php

namespace App\V1 {
    use App\Support\{Facades\Cache, Facades\Log as Journal};

    enum State
    {
        /** Nothing is running. */
        case Idle;
        case Busy;

        public static function Idle(): self
        {
            return self::Idle;
        }
    }

    interface Job
    {
        /** Used when the job names no priority. */
        const priority = 10;

        public function priority(): int;
    }

    function endpoint(): string { return '/v1'; }

    class Client
    {
        public function send(string $body): void {}
    }
}

namespace App\V2 {
    function endpoint(): string { return '/v2'; }

    class Client
    {
        public function send(string $body): void {}
        public function close(): void {}
    }
}
