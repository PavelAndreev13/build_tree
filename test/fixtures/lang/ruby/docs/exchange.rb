#!/usr/bin/env ruby
# frozen_string_literal: true
# encoding: utf-8
# Converts amounts between currencies.
# The second line is not used.
module Exchange
  ##
  # Raised when the rate is unknown.
  class RateError < StandardError; end

  # rubocop:disable Style/ClassVars
  class Feed # :nodoc:
    # The address belongs to nobody because of the blank line.

    URL = 'https://rates.example.org/daily'
    TIMEOUT = 5 # seconds
    RETRIES = 3

=begin
Loads the table of rates.
The result is cached.
=end
    def load
      {}
    end

    # TODO: drop after the migration
    # Rates by date.
    def history
      [] # nothing yet
    end

    # Text of the last answer.
    # rubocop:disable Metrics/AbcSize
    def raw
      ''
    end

    # FIXME: remove
    def legacy
    end

    # @return [Hash] rates by currency code
    def to_h
      load
    end

    # Multiplies the amount by the rate 𝑟 of the requested day and rounds the result to the smallest unit of the target currency, so that the sum of the converted parts may differ from the converted sum by a few cents.
    def convert(amount)
      amount
    end

    # Applies to the visibility keyword, not to the method.
    private

    def cache
    end
  end
end
