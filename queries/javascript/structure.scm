; JavaScript declarations. Captures and directives: docs/query-conventions.md, part 2.

; --- statements ------------------------------------------------------------------------------------------------------
; `export` belongs to the declaration it stands before, `const`, `let`, `var` and `using` to every variable behind them.

((export_statement declaration: (_ name: (identifier) @name)) @statement
 (#set! exported))
((export_statement declaration: (_ (variable_declarator name: (identifier) @name))) @statement
 (#set! exported))
([(lexical_declaration (variable_declarator name: (identifier) @name))
  (variable_declaration (variable_declarator name: (identifier) @name))
  (using_declaration (variable_declarator name: (identifier) @name))] @statement)

; --- types -----------------------------------------------------------------------------------------------------------

(class_declaration name: (identifier) @name body: (class_body) @body) @def.type.class
(class_declaration name: (identifier) @name (class_heritage (_) @base))

; --- functions ---------------------------------------------------------------------------------------------------------

(function_declaration name: (identifier) @name body: (statement_block) @body) @def.member.function
(generator_function_declaration name: (identifier) @name body: (statement_block) @body) @def.member.function

; --- variables ---------------------------------------------------------------------------------------------------------

; the value is the body
(lexical_declaration kind: "const" (variable_declarator name: (identifier) @name value: (_)? @body) @def.member.const)
(using_declaration (variable_declarator name: (identifier) @name value: (_)? @body) @def.member.const)
(lexical_declaration kind: "let" (variable_declarator name: (identifier) @name value: (_)? @body) @def.member.var)
((variable_declaration (variable_declarator name: (identifier) @name value: (_)? @body) @def.member.var)
 (#set! hoisted))

; a variable whose value is a function is a function, and its body is the function's
(variable_declarator
  name: (identifier) @name
  value: [(arrow_function body: (_) @body)
          (function_expression body: (_) @body)
          (generator_function body: (_) @body)]) @def.member.function
; a variable whose value is a class is a class
(variable_declarator name: (identifier) @name value: (class body: (class_body) @body)) @def.type.class
(variable_declarator name: (identifier) @name value: (class (class_heritage (_) @base)))

; --- anonymous default exports -------------------------------------------------------------------------------------------

((export_statement
   value: [(function_expression !name body: (_) @body) (generator_function !name body: (_) @body)]) @def.member.function
 (#set! name "default")
 (#set! exported))
((export_statement value: (class !name body: (class_body) @body)) @def.type.class
 (#set! name "default")
 (#set! exported))
((export_statement value: (class !name (class_heritage (_) @base))) @def.type.class
 (#set! name "default"))

; --- CommonJS ------------------------------------------------------------------------------------------------------------

; `exports.list = function () {}`, `module.exports.List = class {}`
((expression_statement
   (assignment_expression
     left: (member_expression object: (_) @_exports property: (property_identifier) @name)
     right: [(arrow_function body: (_) @body) (function_expression body: (_) @body) (generator_function body: (_) @body)])) @def.member.function
 (#match? @_exports "^(module\\.)?exports$")
 (#set! exported))
((expression_statement
   (assignment_expression
     left: (member_expression object: (_) @_exports property: (property_identifier) @name)
     right: (class (class_heritage (_) @base)? body: (class_body) @body))) @def.type.class
 (#match? @_exports "^(module\\.)?exports$")
 (#set! exported))

; `module.exports = function list() {}`, `module.exports = class List {}`
((expression_statement
   (assignment_expression
     left: (member_expression) @_exports
     right: [(function_expression name: (identifier) @name body: (_) @body)
             (generator_function name: (identifier) @name body: (_) @body)])) @def.member.function
 (#eq? @_exports "module.exports")
 (#set! exported))
((expression_statement
   (assignment_expression
     left: (member_expression) @_exports
     right: (class name: (identifier) @name (class_heritage (_) @base)? body: (class_body) @body))) @def.type.class
 (#eq? @_exports "module.exports")
 (#set! exported))
((expression_statement
   (assignment_expression
     left: (member_expression) @_exports
     right: [(arrow_function body: (_) @body)
             (function_expression !name body: (_) @body)
             (generator_function !name body: (_) @body)])) @def.member.function
 (#eq? @_exports "module.exports")
 (#set! name "default")
 (#set! exported))
((expression_statement
   (assignment_expression
     left: (member_expression) @_exports
     right: (class !name (class_heritage (_) @base)? body: (class_body) @body))) @def.type.class
 (#eq? @_exports "module.exports")
 (#set! name "default")
 (#set! exported))

; --- class members -------------------------------------------------------------------------------------------------------

(class_body
  (method_definition
    name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]
    body: (statement_block) @body) @def.member.method)
((class_body (method_definition name: (property_identifier) @name) @def.member.constructor)
 (#eq? @name "constructor"))
((class_body
   (method_definition ["get" "set"]
     name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]) @def.member.property)
 (#set! accessor))

; the value is the body; a field whose value is a function is a method, and its body is the function's
(class_body
  (field_definition
    property: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]
    value: (_)? @body) @def.member.field)
(class_body
  (field_definition
    property: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]
    value: [(arrow_function body: (_) @body)
            (function_expression body: (_) @body)
            (generator_function body: (_) @body)]) @def.member.method)

; a member of the class itself; an instance may have one of the same name
((class_body
   [(method_definition "static" name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)])
    (field_definition "static" property: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)])])
 (#set! static))

; --- not visible from outside ------------------------------------------------------------------------------------------

; functions, object literals and classes without a name; what is the value of a name has one
[(arrow_function) (function_expression) (generator_function) (object) (class)] @local
(class_static_block) @local
; class members with a computed name
(class_body (method_definition name: (computed_property_name)) @local)
(class_body (field_definition property: (computed_property_name)) @local)
; `const fs = require('fs')` is an import
((variable_declarator value: (call_expression function: (identifier) @_function arguments: (arguments . (string) .))) @local
 (#eq? @_function "require"))
; a statement hides what is declared in it, but for `var`
[(if_statement) (switch_statement) (for_statement) (for_in_statement) (while_statement) (do_statement)
 (try_statement) (labeled_statement) (with_statement)] @local.block
(program (statement_block) @local.block)
