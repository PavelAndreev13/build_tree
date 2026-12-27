# frozen_string_literal: true

require 'json'
require "net/http"
require('set')
require 'billing/invoice'
require_relative 'billing/ledger'
require_relative '../support/logging.rb'
require './config/environment'
load 'tasks/setup.rb'
load "config/rates.rb", true

begin
  require 'oj'
rescue LoadError
  require 'json/pure'
end

require 'pry' if ENV['DEBUG']

module Billing
  require_relative 'billing/tax'

  autoload :Parser, 'billing/parser'
  autoload(:Report, "billing/report")
  autoload :Worker

  def self.export(rows)
    require 'csv'
    require_relative 'billing/export'
    require "billing/formats/#{rows.format}"
    CSV.generate { |csv| rows.each { |row| csv << row } }
  end
end

Billing.configure do |config|
  require 'erb'
  config.template = ERB.new('<%= total %>')
end

%w[time uri].each { |name| require name }
require File.expand_path('../lib/legacy', __dir__)
require_relative "plugins/#{ENV['PLUGIN']}"
Bundler.require(:default)
using Billing::Formatting
