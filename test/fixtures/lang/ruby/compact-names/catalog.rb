# Reports of the back office.
class Admin::ReportsController < Admin::BaseController
  PER_PAGE = 50

  def index
    render json: Report.all
  end
end

class Admin::AuditLog; end

class Api::V2::OrdersController < ApplicationController
  def show
    head :ok
  end
end

module Catalog
  class Item
    def title
      @title
    end
  end
end

# Full-text search over the catalog.
module Catalog::Search
  def self.run(query)
    query.split
  end
end

class Catalog::Item::Photo
  attr_reader :url
end

Catalog::PAGE_SIZE = 100
Catalog::Price = Struct.new(:amount, :currency)

def Catalog.reset!
  @items = nil
end

class << Catalog
  def warm_up
    reset!
  end
end

Catalog::Item.class_eval do
  def slug
    title.downcase
  end
end

# Finds a plugin by its key.
def Registry.lookup(key)
  Registry.all[key]
end

class ::Shelf
  def items() [] end
end
