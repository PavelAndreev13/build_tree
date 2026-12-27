using System;
using System.Collections;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace Books.Core
{
    public abstract class EntryWriter
    {
        public abstract void Write(char value);

        public virtual void Write(string value)
        {
            foreach (var c in value) Write(c);
        }
    }

    public class EntryList : EntryWriter, IEnumerable<int>, IDisposable
    {
        private readonly List<int> _items = new();
        public override void Write(char value) => _items.Add(value);

        public IEnumerator<int> GetEnumerator() => new Cursor(_items);

        IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();

        void IDisposable.Dispose() => _items.Clear();
    }

    public struct Cursor(List<int> items) : IEnumerator<int>
    {
        private int _next = 0;
        public int Current { get; private set; }

        object IEnumerator.Current => Current;

        public bool MoveNext()
        {
            if (_next >= items.Count) return false;
            Current = items[_next++];
            return true;
        }

        public void Reset() => _next = 0;

        public void Dispose() { }
    }

    public record Outcome(bool Ok);

    public class Outcome<T> { }

    public partial class Journal : EntryList
    {
        public partial Task SaveAsync(string path);
    }

    public partial class Journal
    {
        public async partial Task SaveAsync(string path) => await Task.Delay(path.Length);
    }

    public partial class Settings
    {
        public partial Task SaveAsync(string path);

        public async partial Task SaveAsync(string path) => await Task.Delay(path.Length);
    }
}

namespace Books.Import
{
    internal static class Codes { public const int Bad = 1; }
}

namespace Books.Export
{
    internal static class Codes { public const int Full = 2; }
}
