using System;

namespace Crm
{
    public partial class Customer
    {
        private string _name = "";

        public string Name
        {
            get => _name;
            set
            {
                _name = value;
                OnNameChanged(value);
            }
        }
        // Runs after the name has changed.
        partial void OnNameChanged(string value);
    }

    public partial class Customer
    {
        private int _changes;

        partial void OnNameChanged(string value)
        {
            _changes++;
        }

        [Obsolete]
        partial void OnArchived();

#if DEBUG
        internal int Changes => _changes;
#endif
    }

#if NET8_0_OR_GREATER
    internal static class Clock
    {
        public static DateTimeOffset Now() => TimeProvider.System.GetUtcNow();
    }
#else
    internal static class Clock
    {
        public static DateTimeOffset Now() => DateTimeOffset.UtcNow;

        public static long Ticks() => Now().Ticks;
    }
#endif
}
