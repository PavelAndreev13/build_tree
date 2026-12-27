using System;

namespace Drawing.Shapes;

public delegate void ShapeChanged(Shape sender, int revision);

public delegate TResult Projection<in TShape, out TResult>(TShape shape) where TShape : Shape;

public interface INamed
{
    string Name { get; }
}

public interface ILayer : INamed, IDisposable
{
    const int MaxDepth = 16;
    event ShapeChanged Changed;
    Shape this[int index] { get; set; }

    void Add(Shape shape);

    static abstract ILayer Create(string name);

    bool IsUnnamed() => Name.Length == 0;

    void IDisposable.Dispose() => Add(null);

    enum Blend { Normal, Multiply }
}

[Flags]
public enum Edges : byte
{
    None = 0,
    Left = 1, Right = 2,
    [Obsolete("Use Left | Right")]
    Both = Left | Right,
    @fixed
}

public abstract class Shape(string name)
{
    public readonly record struct Point(double X, double Y);

    protected internal string Name => name;

    public abstract double Area { get; }

    public abstract void Draw(Point origin);
}

public sealed class Group<TItem>(string name)
    : Shape(name)
    where TItem : Shape
{
    private sealed class Node
    {
        internal TItem Item;
        internal Node Next;
    }

    public override double Area => 0;

    public override void Draw(Point origin) { }
}

public record Style(string Color, int Width = 1);

public sealed record class DashedStyle(string Color, int Dash) : Style(Color)
{
    public int Gap { get; init; } = 2;
}

public readonly ref struct Scanner
{
    private readonly ReadOnlySpan<char> _text;
}

file static class Cache;
