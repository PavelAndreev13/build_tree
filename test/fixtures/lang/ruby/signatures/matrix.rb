class Matrix
  def initialize(
    rows, # row vectors
    columns: rows.first.size,
    # value of an empty cell
    default: 0
  )
    @rows = rows
  end

  def [](row, column)
    @rows[row][column]
  end

  def []=(row, column, value)
    @rows[row][column] = value
  end

  def ==(other)
    rows == other.rows
  end

  def <=>(other) size <=> other.size end

  def +(other)
    zip(other)
  end

  def -@
    map(&:-@)
  end

  def !
    empty?
  end

  def =~(pattern)
    to_s =~ pattern
  end

  def   scale factor,
              by: 1
    map { |cell| cell * factor * by }
  end

  def label=(text) # shown above the table
    @label = text
  end

  def square? = @rows.size == columns

  def trace() =
    @rows.each_with_index.sum { |row, i| row[i] }

  def clear; end

  private def cell_at(index) = @rows.flatten[index]

  def self.import(path, separator: ',', quote: '"', headers: true, encoding: 'UTF-8', skip_blank_lines: true,
                  decimal_mark: '.', thousands_mark: ' ', row_limit: 10_000, column_limit: 256,
                  on_error: :raise, on_progress: nil, logger: nil, freeze_rows: true)
    new(path)
  end

  alias size count
  alias_method :to_str, :to_s
  undef inspect
end
