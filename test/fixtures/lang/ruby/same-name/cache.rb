class Cache
  if defined?(Process::CLOCK_MONOTONIC)
    CLOCK = Process::CLOCK_MONOTONIC

    def now
      Process.clock_gettime(CLOCK)
    end
  else
    CLOCK = nil

    # Wall clock, the fallback.
    def now
      Time.now.to_f
    end
  end

  attr_reader :ttl
  attr_writer :ttl

  if method_defined?(:count)
    alias size count
  else
    # Number of live entries.
    def size
      @entries.length
    end
  end

  if RUBY_VERSION >= '3.0'
    def fetch(key, **options)
      @entries.fetch(key, options)
    end
  else
    def fetch(key, options = {})
      @entries.fetch(key, options)
    end
  end

  def name
    @name
  end

  def name=(value)
    @name = value
  end
end

module CacheRefinements
  refine Hash do
    def expired?
      false
    end
  end

  refine Hash do
    def touch
      self
    end
  end
end

# Stores values for a limited time.
class Cache
  include Enumerable

  def each(&block)
    @entries.each_value(&block)
  end
end
