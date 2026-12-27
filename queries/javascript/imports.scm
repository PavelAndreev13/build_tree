; JavaScript imports and local exports.
; Captures and directives: docs/query-conventions.md, part 2.

; --- import ... from './x' -------------------------------------------------------------------------------------------

(import_statement source: (string) @spec) @import

; import d from
((import_clause (identifier) @alias @binding) (#set! name "default"))
; import { a, b as c, b } from
(import_specifier name: _ @name alias: (_)? @alias) @binding
; import * as ns from
((namespace_import (identifier) @alias) @binding (#set! name "*"))


; --- export ... from './x' -------------------------------------------------------------------------------------------

((export_statement source: (string) @spec) @import (#set! reexport))
((export_statement "*" source: (string)) @import (#set! star))
(export_statement
  (export_clause (export_specifier name: _ @name alias: _? @alias) @binding)
  source: (string))
; export * as ns from
((namespace_export (_) @alias) @binding (#set! name "*"))

; --- import('./x') and require('./x') with a string argument ----------------------------------------------------------

((call_expression function: (import) arguments: (arguments . (string) @spec)) @import
 (#set! dynamic))
((call_expression function: (identifier) @_function arguments: (arguments . (string) @spec .)) @import
 (#eq? @_function "require")
 (#set! dynamic))

; const x = require('y')
(variable_declarator
  name: (identifier) @alias
  value: (call_expression function: (identifier) @_function arguments: (arguments . (string) .)) @import
  (#eq? @_function "require"))
; const { a, b: c } = require('y')
(variable_declarator
  name: (object_pattern (shorthand_property_identifier_pattern) @name @binding)
  value: (call_expression function: (identifier) @_function arguments: (arguments . (string) .)) @import
  (#eq? @_function "require"))
(variable_declarator
  name: (object_pattern (object_assignment_pattern left: (shorthand_property_identifier_pattern) @name) @binding)
  value: (call_expression function: (identifier) @_function arguments: (arguments . (string) .)) @import
  (#eq? @_function "require"))
(variable_declarator
  name: (object_pattern (pair_pattern key: (property_identifier) @name value: [(identifier) @alias (assignment_pattern left: (identifier) @alias)]) @binding)
  value: (call_expression function: (identifier) @_function arguments: (arguments . (string) .)) @import
  (#eq? @_function "require"))

; inside a function an import runs when the function does
(function_declaration body: (statement_block) @lazy)
(generator_function_declaration body: (statement_block) @lazy)
(function_expression body: (statement_block) @lazy)
(generator_function body: (statement_block) @lazy)
(arrow_function body: (_) @lazy)
(method_definition body: (statement_block) @lazy)

; --- local exports -----------------------------------------------------------------------------------------------------

; export { a, b as c }
(export_statement !source (export_clause (export_specifier name: (_) @name alias: (_)? @alias) @export))
; export default foo
((export_statement "default" value: (identifier) @name) @export (#set! alias "default"))
; export default class Foo {} / export default function foo() {}
((export_statement "default" declaration: (_ name: (_) @name)) @export (#set! alias "default"))

; module.exports = foo / module.exports = function foo() {} / module.exports = class Foo {}
((assignment_expression
   left: (member_expression) @_exports
   right: [(identifier) @name (function_expression name: (_) @name) (generator_function name: (_) @name) (class name: (_) @name)]) @export
 (#eq? @_exports "module.exports")
 (#set! alias "default"))
; module.exports = { a, b: c }
((assignment_expression
   left: (member_expression) @_exports
   right: (object [(shorthand_property_identifier) @name @export (pair key: (property_identifier) @alias value: (identifier) @name) @export]))
 (#eq? @_exports "module.exports"))
; exports.a = b / module.exports.a = b
((assignment_expression
   left: (member_expression object: (_) @_exports property: (property_identifier) @alias)
   right: (identifier) @name) @export
 (#match? @_exports "^(module\\.)?exports$"))
