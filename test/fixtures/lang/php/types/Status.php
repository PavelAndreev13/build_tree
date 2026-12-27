<?php

namespace App\Orders;

use App\Support\Labelled;
use JsonSerializable;

interface Exportable extends JsonSerializable, Labelled
{
    const VERSION = 3;

    public string $mime { get; }

    /** Writes the value to a stream. */
    public function export($stream): void;

    public static function formats(): array;
}

/**
 * Human-readable names.
 */
trait Describes
{
    use Translates;

    private const string PREFIX = 'order.';
    protected static ?string $locale = null;

    abstract public function key(): string;

    public function label(): string
    {
        return self::PREFIX . $this->key();
    }
}

/** Life cycle of an order. */
enum Status: string implements Labelled, \JsonSerializable
{
    use Captions;

    public const DEFAULT = self::Draft;

    case Draft = 'draft';
    /** Paid in full. */
    case Paid = 'paid';
    case Sent
        = 'sent';

    public static function fromRow(array $row): self { return self::from($row['status']); }

    public function key(): string { return $this->value; }
    public function jsonSerialize(): string { return $this->value; }
}

enum Direction { case Asc; case Desc; }

final readonly class Total extends Amount
{
    public function __construct(public int $cents, private string $currency = 'EUR') {}
}

/** Temperature with a derived view. */
class Temperature
{
    /** Kelvin is the stored unit. */
    public float $kelvin = 0.0 {
        set(float $value) {
            $this->kelvin = max(0.0, $value);
        }
    }

    public float $celsius {
        get => $this->kelvin - 273.15;
        set { $this->kelvin = $value + 273.15; }
    }

    public private(set) string $unit = 'K';
}
