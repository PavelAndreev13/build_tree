; TypeScript and TSX declarations; compiled under both grammars.
; Captures and directives: docs/query-conventions.md, part 2.

; --- statements ------------------------------------------------------------------------------------------------------
; `export` and `declare` belong to the declaration they stand before, `const` and `let` to every variable behind them.

((export_statement
   declaration: (_ name: [(identifier) @name (type_identifier) @name (nested_identifier property: (_) @name)])) @statement
 (#set! exported))
((export_statement
   declaration: (ambient_declaration (_ name: [(identifier) @name (type_identifier) @name (nested_identifier property: (_) @name)]))) @statement
 (#set! exported))
(ambient_declaration (_ name: [(identifier) @name (type_identifier) @name (nested_identifier property: (_) @name)])) @statement

((export_statement declaration: (_ (variable_declarator name: (identifier) @name))) @statement
 (#set! exported))
((export_statement declaration: (ambient_declaration (_ (variable_declarator name: (identifier) @name)))) @statement
 (#set! exported))
(ambient_declaration (_ (variable_declarator name: (identifier) @name))) @statement
(lexical_declaration (variable_declarator name: (identifier) @name)) @statement
(variable_declaration (variable_declarator name: (identifier) @name)) @statement

; --- types -----------------------------------------------------------------------------------------------------------

(class_declaration name: (type_identifier) @name body: (class_body) @body) @def.type.class
(abstract_class_declaration name: (type_identifier) @name body: (class_body) @body) @def.type.class
(interface_declaration name: (type_identifier) @name body: (interface_body) @body) @def.type.interface
(type_alias_declaration name: (type_identifier) @name value: (_) @body) @def.type.alias
(enum_declaration name: (identifier) @name body: (enum_body) @body) @def.type.enum
; `namespace A.B {}` is `B` in `A`; `declare module 'm' {}` is not a node, what it holds lies in the file
([(internal_module name: [(identifier) @name (nested_identifier object: (_) @owner property: (_) @name)] body: (statement_block)? @body)
  (module name: [(identifier) @name (nested_identifier object: (_) @owner property: (_) @name)] body: (statement_block)? @body)] @def.type.namespace)

(_ name: (type_identifier) @name (class_heritage (extends_clause value: (_) @base)))
(_ name: (type_identifier) @name (class_heritage (implements_clause (_) @base.conforms)))
(interface_declaration name: (type_identifier) @name (extends_type_clause type: (_) @base))

; --- functions ---------------------------------------------------------------------------------------------------------

(function_declaration name: (identifier) @name body: (statement_block) @body) @def.member.function
(generator_function_declaration name: (identifier) @name body: (statement_block) @body) @def.member.function
; an overload signature or `declare function`
((function_signature name: (identifier) @name) @def.member.function
 (#set! bodiless))

; --- variables ---------------------------------------------------------------------------------------------------------

; the value is the body
(lexical_declaration kind: "const" (variable_declarator name: (identifier) @name value: (_)? @body) @def.member.const)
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
(variable_declarator name: (identifier) @name value: (class (class_heritage (extends_clause value: (_) @base))))
(variable_declarator name: (identifier) @name value: (class (class_heritage (implements_clause (_) @base.conforms))))

; --- anonymous default exports -------------------------------------------------------------------------------------------

((export_statement
   value: [(function_expression !name body: (_) @body) (generator_function !name body: (_) @body)]) @def.member.function
 (#set! name "default")
 (#set! exported))
((export_statement value: (class !name body: (class_body) @body)) @def.type.class
 (#set! name "default")
 (#set! exported))
((export_statement value: (class !name (class_heritage (extends_clause value: (_) @base)))) @def.type.class
 (#set! name "default"))
((export_statement value: (class !name (class_heritage (implements_clause (_) @base.conforms)))) @def.type.class
 (#set! name "default"))

; --- class members -------------------------------------------------------------------------------------------------------

(class_body
  (method_definition
    name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]
    body: (statement_block) @body) @def.member.method)
; overload signatures and methods of `declare class`
((class_body
   (method_signature
     name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]) @def.member.method)
 (#set! bodiless))
((class_body
   (abstract_method_signature
     name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]) @def.member.method)
 (#set! bodiless))

((class_body
   [(method_definition name: (property_identifier) @name)
    (method_signature name: (property_identifier) @name)] @def.member.constructor)
 (#eq? @name "constructor"))

((class_body
   [(method_definition ["get" "set"]
      name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)])
    (method_signature ["get" "set"]
      name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)])
    (abstract_method_signature ["get" "set"]
      name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)])
   ] @def.member.property)
 (#set! accessor))

; the value is the body; a field whose value is a function is a method, and its body is the function's
(class_body
  (public_field_definition
    name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]
    value: (_)? @body) @def.member.field)
(class_body
  (public_field_definition
    name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]
    value: [(arrow_function body: (_) @body)
            (function_expression body: (_) @body)
            (generator_function body: (_) @body)]) @def.member.method)

; a member of the class itself; an instance may have one of the same name
((class_body
   (_ "static" name: [(property_identifier) @name (private_property_identifier) @name (number) @name (string (string_fragment) @name)]))
 (#set! static))

; `constructor(private readonly db: Db)` declares a field of the class
((method_definition
   name: (property_identifier) @_constructor
   parameters: (formal_parameters
     (_ [(accessibility_modifier) (override_modifier) "readonly"] pattern: (identifier) @name value: (_)? @body) @def.member.field))
 (#eq? @_constructor "constructor"))

; --- interface members ---------------------------------------------------------------------------------------------------

(interface_body
  (property_signature
    name: [(property_identifier) @name (number) @name (string (string_fragment) @name)]) @def.member.property)
((interface_body
   (method_signature
     name: [(property_identifier) @name (number) @name (string (string_fragment) @name)]) @def.member.method)
 (#set! bodiless))
((interface_body
   (method_signature ["get" "set"]
     name: [(property_identifier) @name (number) @name (string (string_fragment) @name)]) @def.member.property)
 (#set! accessor))

; --- enum members --------------------------------------------------------------------------------------------------------

(enum_body name: (property_identifier) @name @def.member.case)
(enum_body name: (string (string_fragment) @name) @def.member.case)
(enum_body
  (enum_assignment name: [(property_identifier) @name (string (string_fragment) @name)] value: (_) @body) @def.member.case)

; --- not visible from outside ------------------------------------------------------------------------------------------

; functions, object literals and classes without a name; what is the value of a name has one
[(arrow_function) (function_expression) (generator_function) (object) (class)] @local
(class_static_block) @local
; class members with a computed name
(class_body (method_definition name: (computed_property_name)) @local)
(class_body (public_field_definition name: (computed_property_name)) @local)
; `const fs = require('fs')` is an import; the brackets are those of imports.scm, so that a name is recorded once
((variable_declarator
   value: (call_expression
     function: (identifier) @_function
     arguments: (arguments . [(string) ((comment)+ . (string))] . [(comment) ","]* . ")"))) @local
 (#eq? @_function "require"))
; a statement hides what is declared in it, but for `var`
[(if_statement) (switch_statement) (for_statement) (for_in_statement) (while_statement) (do_statement)
 (try_statement) (labeled_statement) (with_statement)] @local.block
(program (statement_block) @local.block)
(internal_module body: (statement_block (statement_block) @local.block))
