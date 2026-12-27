<?php

namespace Acme\Cache {
    use Acme\Clock\SystemClock;

    /** Seconds an entry lives. */
    const TTL = 60;

    /** Key-value storage. */
    interface Store
    {
        public function get(string $key): mixed;
    }

    function forget(string $key): bool { return true; }
}

/** Belongs to nothing: a namespace is not a node. */
namespace Acme\Cache\Testing {
    use Acme\Cache\Store;

    final class ArrayStore implements Store
    {
        public function get(string $key): mixed { return null; }
    }
}

namespace {
    use Acme\Cache\Testing\ArrayStore as Fake;

    function cache(): Fake { return new Fake(); }

    class_alias(Fake::class, 'Cache');
}
