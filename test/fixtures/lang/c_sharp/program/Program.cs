using System;
using System.Net.Http;
using System.Threading.Tasks;

var options = new Options(args.Length > 0 ? args[0] : Program.DefaultUrl);
using var client = new HttpClient();
const int Retries = 3;

for (var attempt = 1; attempt <= Retries; attempt++)
{
    if (await TryFetch(attempt)) return 0;
}

return 1;

async Task<bool> TryFetch(int attempt)
{
    var response = await client.GetAsync(options.Url);
    Report(attempt, response.IsSuccessStatusCode);
    return response.IsSuccessStatusCode;
}

static void Report(int attempt, bool ok) => Console.WriteLine($"{attempt}: {ok}");

internal record Options(string Url);

public partial class Program
{
    internal const string DefaultUrl = "https://example.com/";
}
