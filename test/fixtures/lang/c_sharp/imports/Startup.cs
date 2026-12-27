// Licensed to the Contoso Foundation under the MIT license.
extern alias Legacy;

global using System.Linq;
global using static System.Math;
global using Json = System.Text.Json.JsonSerializer;

using System;
using System.IO;
using static System.Globalization.CultureInfo;
using Env = System.Environment;
using Headers = System.Collections.Generic.Dictionary<string, string>;
using Endpoint = (string Host, int Port);
using Legacy::Contoso.Billing;
using global::Contoso.Web.Routing;
#if NET8_0_OR_GREATER
using System.Collections.Frozen;
#else
using System.Collections.Immutable;
#endif

[assembly: System.Runtime.CompilerServices.InternalsVisibleTo("Contoso.Web.Tests")]

namespace Contoso.Web
{
    using Hosting;
    using Log = Contoso.Diagnostics.Logger;

    public static class Startup
    {
        public static Headers ReadHeaders(Endpoint endpoint)
        {
            using var reader = new StringReader(Env.MachineName);
            using (Log.Scope("headers"))
            {
                return new Headers { [reader.ReadLine()!] = endpoint.Host };
            }
        }
    }

    namespace Internal
    {
        internal static class Defaults
        {
            public const int Port = 8080;
        }
    }
}

namespace Contoso.Web.Testing
{
    using System.Threading.Tasks;

    public static class Probe
    {
        public static Task<bool> PingAsync(string url) => Task.FromResult(url.Length > 0);
    }
}
