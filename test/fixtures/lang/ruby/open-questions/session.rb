class Session < Record
  attr_reader :limit, :store
  attr_writer :status

  # Status shown to the user.
  def status
    @status || :new
  end

  def self.limit
    30
  end

  def self.call(token)
    new(token).call
  end

  def call
    renew
  end

  # Extends the life of one session.
  def renew
    touch
  end

  class << self
    # Extends the life of every session.
    def renew
      find_each(&:renew)
    end

    attr_writer :store
  end

  def ==(other)
    token == other.token
  end
  alias eql? ==
end

class Session
  def expired?
    false
  end
end

class Money
  def cents
    @cents
  end
end

# Converts a value to money.
def Money(value)
  Money.new(value)
end

module Accounts
  class User
    def User.guest
      new
    end
  end

  class User::Profile
    def avatar
      nil
    end
  end
end
