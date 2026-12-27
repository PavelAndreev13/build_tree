; Go declarations. Captures and directives: docs/query-conventions.md, part 2.

(package_clause (package_identifier) @package)

; A declaration is the whole statement; in a group, `type ( … )`, it is its own line.

; --- types --------------------------------------------------------------------------------------------------------

[(type_spec name: (type_identifier) @name) (type_alias name: (type_identifier) @name)] @def.type.alias
((type_declaration [(type_spec name: (type_identifier) @name) (type_alias name: (type_identifier) @name)]) @def.type.alias
 (#not-match? @def.type.alias "^type\\s*\\("))
(type_spec name: (type_identifier) @name type: (struct_type (field_declaration_list) @body)) @def.type.struct
(type_spec name: (type_identifier) @name type: (interface_type "{" @body)) @def.type.interface

; embedded fields and interfaces
(type_spec
  name: (type_identifier) @name
  type: (struct_type (field_declaration_list (field_declaration !name type: (_) @base))))
(type_spec name: (type_identifier) @name type: (interface_type (type_elem . (_) @base .)))

; `_` keeps a place and names nothing
((type_spec type: (struct_type (field_declaration_list
   (field_declaration name: (field_identifier) @name) @def.member.field)))
 (#not-eq? @name "_"))
((type_spec type: (interface_type (method_elem name: (field_identifier) @name) @def.member.function))
 (#set! bodiless))

; --- functions; `func (s *Server) Serve()` names the type it belongs to -------------------------------------------

(function_declaration name: (identifier) @name body: (block)? @body) @def.member.function
(method_declaration
  receiver: (parameter_list (parameter_declaration type: (_) @owner))
  name: (field_identifier) @name
  body: (block)? @body) @def.member.function

; without a body it is only a promise: the code is written elsewhere, in assembly
((function_declaration name: (identifier) @name !body) (#set! bodiless))
((method_declaration name: (field_identifier) @name !body) (#set! bodiless))

; --- constants and variables --------------------------------------------------------------------------------------

; with the field `name:` only the first of several constants matches: the grammar counts the commas to the field
((const_spec (identifier) @name value: (_)? @body) @def.member.const (#not-eq? @name "_"))
((var_spec (identifier) @name value: (_)? @body) @def.member.var (#not-eq? @name "_"))
((const_declaration (const_spec (identifier) @name)) @def.member.const
 (#not-eq? @name "_") (#not-match? @def.member.const "^const\\s*\\("))
((var_declaration (var_spec (identifier) @name)) @def.member.var
 (#not-eq? @name "_") (#not-match? @def.member.var "^var\\s*\\("))

; --- not visible from outside -------------------------------------------------------------------------------------

[(func_literal) (block)] @local
