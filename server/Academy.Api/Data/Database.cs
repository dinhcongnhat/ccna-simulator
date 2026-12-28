using System.Data.Common;
using Npgsql;

namespace Academy.Api.Data;

public static class Database
{
    /// <summary>What the connection string leaves open. A value it names stays as it is.</summary>
    public static string Tuned(string connection)
    {
        var named = new DbConnectionStringBuilder { ConnectionString = connection }.Keys!.Cast<string>()
            .Select(k => k.Replace(" ", "")).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var all = new NpgsqlConnectionStringBuilder(connection);
        // PostgreSQL lets 100 in, and as many as that is the default here: a rush would leave none for the backup, and
        // more connections than processors do not make it faster. Who finds none free waits for a moment.
        if (!named.Contains("MaximumPoolSize") && !named.Contains("MaxPoolSize")) all.MaxPoolSize = 60;
        if (!named.Contains("MinimumPoolSize") && !named.Contains("MinPoolSize")) all.MinPoolSize = 4;
        // The same few statements come with every request: they are planned once for each connection.
        if (!named.Contains("MaxAutoPrepare")) all.MaxAutoPrepare = 100;
        return all.ConnectionString;
    }
}
