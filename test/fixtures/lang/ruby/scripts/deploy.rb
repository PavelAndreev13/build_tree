#!/usr/bin/env ruby
# frozen_string_literal: true

require 'optparse'
require_relative '../lib/release'

$dry_run = false
ROOT = File.expand_path('..', __dir__)
HOST, PORT = 'example.org', 22
servers = %w[alpha beta]
logger = Object.new

# Prints one line of progress.
def log(message, level: :info)
  puts "#{level}: #{message}" unless $dry_run
end

def self.usage
  'deploy [options]'
end

def logger.warn(message)
  log(message, level: :warn)
end

namespace :db do
  task :backup do
    path = dump_path('main')
    log path
  end

  def dump_path(name)
    def nested_helper; end
    File.join(ROOT, "#{name}.sql")
  end
end

module Deployable
  extend ActiveSupport::Concern

  included do
    TARGETS = [:staging, :production]
    has_many :deploys
  end

  class_methods do
    # Newest release of the application.
    def latest
      order(:created_at).last
    end
  end
end

unless Kernel.respond_to?(:sh)
  def sh(command)
    system(command) || abort(command)
  end
end

servers.each { |server| log server }

__END__
def template
  'this text is data, not code'
end
