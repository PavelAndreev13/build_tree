using System.Collections.Generic;
using System.Linq;

namespace Text.Tools;

public static class TextExtensions
{
    public static int WordCount(this string text) => text.Split(' ').Length;

    public static bool IsBlank<T>(this IReadOnlyList<T> items) => items.Count == 0;

    extension(string text)
    {
        public int LineCount => text.Split('\n').Length;

        public string Shorten(int length)
        {
            return text[..length];
        }
    }

    extension(string)
    {
        public static string Rule(char mark) => new(mark, 40);
    }

    extension<T>(IEnumerable<T> source) where T : notnull
    {
        public bool IsEmpty => !source.Any();
    }
}

public class Counter
{
    public int Value { get; private set; }

    public void operator +=(int step) => Value += step;
}

public record Cat(string Name);

public record Dog(string Name);

public union Pet(Cat, Dog);

public union Answer<T>(T, string)
{
    public bool IsText => Value is string;
}

public interface IMergeable<TSelf> where TSelf : IMergeable<TSelf>
{
    static abstract TSelf operator +(TSelf left, TSelf right);
}

#region Interop
public unsafe struct Packet
{
    public fixed byte Payload[16];
}
#endregion
