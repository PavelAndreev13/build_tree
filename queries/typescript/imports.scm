; TypeScript and TSX imports and local exports; compiled under both grammars.
; Captures and directives: docs/query-conventions.md, part 2.

; --- import ... from './x' -------------------------------------------------------------------------------------------

(import_statement source: (string) @spec) @import
((import_statement "type" source: (string)) @import (#set! typeOnly))

; import d from
((import_clause (identifier) @alias @binding) (#set! name "default"))
; import { a, b as c, type T } from
(import_specifier name: (_) @name alias: (_)? @alias) @binding
((import_specifier "type" name: (_)) @binding (#set! typeOnly))
; import * as ns from
((namespace_import (identifier) @alias) @binding (#set! name "*"))

; import x = require('y')
(import_statement (import_require_clause (identifier) @alias source: (string) @spec)) @import
((import_statement "type" (import_require_clause)) @import (#set! typeOnly))

; --- export ... from './x' -------------------------------------------------------------------------------------------

((export_statement source: (string) @spec) @import (#set! reexport))
((export_statement "*" source: (string)) @import (#set! star))
((export_statement "type" source: (string)) @import (#set! typeOnly))
(export_statement
  (export_clause (export_specifier name: (_) @name alias: (_)? @alias) @binding)
  source: (string))
((export_specifier "type" name: (_)) @binding (#set! typeOnly))
; export * as ns from
((namespace_export (_) @alias) @binding (#set! name "*"))

; --- import('./x') and require('./x') with a string argument ----------------------------------------------------------
; A comment is no argument, so any number of them may stand around the string. The shorter `. (comment)* . (string)` does
; not match without a comment, and `. (comment)* .)` does not match with two.

((call_expression function: (import) arguments: (arguments . [(string) @spec ((comment)+ . (string) @spec)])) @import
 (#set! dynamic))
((call_expression
   function: (identifier) @_function
   arguments: (arguments . [(string) @spec ((comment)+ . (string) @spec)] . [(comment) ","]* . ")")) @import
 (#eq? @_function "require")
 (#set! dynamic))

; What a declaration takes from the call. Only the pattern above tells an import from any other `require(...)`: without
; its @spec there is no fact.
; const x = require('y')
(variable_declarator
  name: (identifier) @alias
  value: (call_expression function: (identifier) @_function) @import
  (#eq? @_function "require"))
; const { a, b: c } = require('y')
(variable_declarator
  name: (object_pattern (shorthand_property_identifier_pattern) @name @binding)
  value: (call_expression function: (identifier) @_function) @import
  (#eq? @_function "require"))
(variable_declarator
  name: (object_pattern (object_assignment_pattern left: (shorthand_property_identifier_pattern) @name) @binding)
  value: (call_expression function: (identifier) @_function) @import
  (#eq? @_function "require"))
; the key is a name, a string or a number; a computed one, `[b]: c`, has no name in the text
(variable_declarator
  name: (object_pattern (pair_pattern
    key: [(property_identifier) (string) (number)] @name
    value: [(identifier) @alias (assignment_pattern left: (identifier) @alias)]) @binding)
  value: (call_expression function: (identifier) @_function) @import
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
