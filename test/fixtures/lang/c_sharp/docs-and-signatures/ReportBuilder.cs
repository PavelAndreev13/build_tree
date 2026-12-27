// Copyright (c) Contoso. All rights reserved.

using System;
using System.Diagnostics.CodeAnalysis;

namespace Reports;

/// <summary>
/// Builds a <see cref="Report"/> from raw rows.
/// </summary>
/// <remarks>Not thread safe.</remarks>
[Serializable]
public class ReportBuilder
{
    /// <summary>Longest accepted title.</summary>
    public const int MaxTitle = 80; // measured in characters
    public int Rows;

    // Owner of the report.
    // Shown in the footer.
    private string _owner = "";

    /** <summary>Column names.</summary> */
    public string[] Columns { get; set; } = { "id", "name" };

    /// <inheritdoc/>
    public override string ToString() => _owner;

    // TODO: cache the result
    // Counts the filled rows.
    public int CountRows() => Rows;

    // This remark belongs to nothing.

    public void Reset() => Rows = 0;

    /* Prints the report. */
    [Obsolete("Use Render"), SuppressMessage("Style", "IDE0060")]
    public void Print() { }

    /// <param name="width">Page width in points.</param>
    /// <returns>The page.</returns>
    [return: NotNull]
    public   string Render<[DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.All)] TRow>(
        [DisallowNull] TRow row, int width /* points */,
        // page height
        int height = 10)
        where TRow : class // rows are never null
    {
        /// <summary>Not a declaration of the file.</summary>
        string Line(int number) => new(' ', number);
        return Line(width * height);
    }

    /// <summary>
    /// Exports the report to a file in the given format and returns the number of written bytes, which is zero when the report has no rows and the caller did not ask for an empty document; the target file is replaced only after a successful export.
    /// </summary>
    public long Export(string path, string format, string encoding, int pageWidth, int pageHeight, int marginLeft, int marginRight, int marginTop, int marginBottom, bool includeHeader, bool includeFooter, bool compress, bool overwrite, string password = null)
    {
        return path.Length;
    }
}
