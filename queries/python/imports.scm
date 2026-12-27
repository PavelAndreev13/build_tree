; Python imports. Captures and directives: docs/query-conventions.md, part 2.

; import a.b / import a.b as c / import a, b: one import per module
(import_statement name: (dotted_name) @spec @import)
(import_statement name: (aliased_import name: (dotted_name) @spec alias: (identifier) @alias) @import)

; from M import a, b as c
(import_from_statement module_name: (_) @spec) @import
(import_from_statement name: (dotted_name) @name @binding)
(import_from_statement name: (aliased_import name: (dotted_name) @name alias: (identifier) @alias) @binding)
; from M import *
((import_from_statement (wildcard_import)) @import (#set! star))

; from __future__ import annotations
(future_import_statement "__future__" @spec) @import
(future_import_statement name: (dotted_name) @name @binding)
(future_import_statement name: (aliased_import name: (dotted_name) @name alias: (identifier) @alias) @binding)

; if TYPE_CHECKING: / if typing.TYPE_CHECKING: -- the branch that is taken only by a type checker
((if_statement condition: (identifier) @_flag consequence: (block) @typeonly)
 (#eq? @_flag "TYPE_CHECKING"))
((if_statement condition: (attribute attribute: (identifier) @_flag) consequence: (block) @typeonly)
 (#eq? @_flag "TYPE_CHECKING"))

; an import inside a function runs when the function does
(function_definition body: (block) @lazy)
