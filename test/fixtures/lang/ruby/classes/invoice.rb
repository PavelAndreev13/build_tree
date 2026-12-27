# frozen_string_literal: true

module Billing
  # One bill sent to a customer.
  class Invoice < ApplicationRecord
    include Comparable
    include Taxable, Billing::Auditable
    extend Forwardable
    prepend Tracing

    LIMIT = 10_000
    CURRENCIES = %w[EUR USD].freeze
    @@count = 0
    @registry = {}

    # Number printed on the bill.
    attr_reader :id
    attr_accessor :total, :note
    attr_writer :status
    private attr_reader :ledger

    has_many :lines, dependent: :destroy
    scope :paid, -> { where(state: :paid) }

    # Builds the object without saving it.
    def initialize(id, ledger: Ledger.new)
      @id = id
      @ledger = ledger
    end

    def self.build(attrs)
      new(attrs.fetch(:id))
    end

    class << self
      # Bills whose date has passed.
      def overdue(on: Date.today)
        where('due < ?', on)
      end

      attr_accessor :gateway
    end

    def paid?; @status == :paid; end

    define_method(:archived?) { !@archived_at.nil? }

    def close!
      note = "closed"
      formatter = Class.new do
        def call(value)
          value.to_s
        end
      end
      update!(note: formatter.new.call(note))
    end

    private_class_method def self.table_key
      :invoices
    end

    private

    def number=(value)
      @id = value
    end

    class Line
      attr_reader :price, :amount
    end

    module Rounding
      extend self

      def round_up(value) value.ceil end
    end
  end
end
