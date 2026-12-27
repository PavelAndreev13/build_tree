#nullable enable
using System;
using System.Runtime.InteropServices;

namespace Warehouse;

public abstract class StoreBase
{
    protected StoreBase(string code) => Code = code;

    public string Code { get; }

    protected abstract int Capacity { get; }
    public abstract void Flush();
}

public sealed class Inventory : StoreBase
{
    public const int DefaultCapacity = 64, MaxCapacity = 4096;
    private const string Prefix = "inv";
    private static readonly object Gate = new();
    private int _count, _version = 1;
    [ThreadStatic]
    private static int s_depth;
    private readonly Func<int, int> _grow = size => size * 2;
    private string[] _items = new string[DefaultCapacity];
    private EventHandler? _audited;

    public event EventHandler? Emptied;
    public event Action<string>? Added, Removed;

    static Inventory() => s_depth = 0;
    public Inventory(string code)
        : base(code)
    {
        _count = 0;
    }

    public Inventory() : this(Prefix) { }

    ~Inventory() => Flush();

    public event EventHandler Audited
    {
        add { _audited += value; }
        remove { _audited -= value; }
    }

    public int Count => _count;
    public string Label { get; private set; } = "main";
    public required string Owner { get; init; }

    protected override int Capacity
    {
        get => _items.Length;
    }

    public string this[int index]
    {
        get { return _items[index]; }
        set { _items[index] = value; }
    }

    public int this[string item] => Array.IndexOf(_items, item);

    [DllImport("kernel32.dll")]
    private static extern bool Beep(uint frequency, uint duration);

    public override void Flush()
    {
        const int limit = 8;
        int Drain(int size)
        {
            Func<int, int> half = value => value / 2;
            return half(size);
        }
        _count = Drain(_count + limit);
        Emptied?.Invoke(this, EventArgs.Empty);
    }
}
