<?php

namespace App\Http;

/** Orders over HTTP. */
#[Route('/orders', name: 'orders')]
#[Tag('shop')]
final class OrderController extends /* framework */ Controller
{
    #[Deprecated('use the setting')]
    public const LIMIT = 50;

    #[Inject] private Clock $clock;

    /** @var array<int, Order> */
    #[
        Lazy,
        Cached(60),
    ]
    protected array $seen = [];

    public function __construct(
        /** Reads and writes orders. */
        #[Autowire('orders')]
        private OrderRepository $orders,
        #[\SensitiveParameter] string $token = '',
    ) {
    }

    /**
     * Shows one order.
     *
     * @param int $id
     */
    #[Route(
        '/orders/{id}', // relative to the prefix
        methods: ['GET'],
    )]
    #[Can('view')] public function show(
        #[MapEntity] int $id, // primary key
        /* html or json */ string $format = '#[html]',
    ): Response {
        return $this->render($this->orders->find($id), $format);
    }

    // phpcs:ignore Generic.Files.LineLength
    #[Route('/orders')]
    public   function   index( # every order
        int $page = 1
    )
    {
    }

    /** Removes an order. */
    // @phpstan-ignore-next-line
    public function destroy(int $id) { $this->orders->remove($id); }

    // Belongs to nothing: a blank line follows.

    public function edit(int $id): Response { return $this->show($id, 'form'); }
}

enum Format
{
    #[Label('Web page')]
    case Html;
}

#[Pure]
/* Between the attribute and the function: not a description. */
function order_url(#[MapEntity] int $id): string { return "/orders/$id"; }

#[Attribute(Attribute::TARGET_PROPERTY)] class Cached {}

#[Internal] trait Renders {}

#[Internal]
interface Renderable {}
