namespace Billing;

public readonly struct Money
{
    private readonly long _cents;

    public Money(long cents) => _cents = cents;

    public static Money operator +(Money left, Money right) => new(left._cents + right._cents);

    public static Money operator checked +(Money left, Money right) => new(checked(left._cents + right._cents));

    public static Money operator -(Money value) => new(-value._cents);

    public static Money operator -(Money left, Money right) => new(left._cents - right._cents);

    public static bool operator ==(Money left, Money right) => left._cents == right._cents;

    public static bool operator !=(Money left, Money right) => !(left == right);

    public static bool operator true(Money value) => value._cents != 0;

    public static bool operator false(Money value) => value._cents == 0;

    public static Money operator >>>(Money value, int shift) => new(value._cents >>> shift);

    public static implicit operator Money(long cents) => new(cents);

    public static explicit operator decimal(Money value) => value._cents / 100m;

    public static explicit operator System.TimeSpan(Money value)
    {
        return new System.TimeSpan(value._cents);
    }

    public override bool Equals(object other) => other is Money money && money._cents == _cents;

    public override int GetHashCode() => _cents.GetHashCode();

    public string Format() => Format("C");

    public string Format(string pattern) => ((decimal)this).ToString(pattern);

    public string Format<TCulture>(TCulture culture)
        where TCulture : System.IFormatProvider
    {
        return ((decimal)this).ToString(culture);
    }
}

public interface IExchange
{
    Money Convert(Money value, string currency);
    Money Convert(decimal value, string currency);
}

public class Rate
{
    public decimal Factor { get; set; }
}

public class Rate<TSource> : Rate
{
    public TSource Source { get; set; }
}
