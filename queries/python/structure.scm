; Python declarations. Captures and directives: docs/query-conventions.md, part 2.

; --- the file ----------------------------------------------------------------------------------------------------

(module . (comment)* . (expression_statement (string) @doc))

; --- classes -----------------------------------------------------------------------------------------------------

(class_definition name: (identifier) @name body: (block) @body) @def.type.class
; decorators widen the range
(decorated_definition definition: (class_definition name: (identifier) @name)) @def.type.class
; positional arguments are base classes; keyword arguments (metaclass=M) are not
(class_definition
  name: (identifier) @name
  superclasses: (argument_list [(identifier) (attribute) (subscript) (call)] @base))
(class_definition name: (identifier) @name body: (block . (expression_statement (string) @doc)))

; --- functions; under a class the engine turns "function" into "method" --------------------------------------------

(function_definition name: (identifier) @name body: (block) @body) @def.member.function
(decorated_definition definition: (function_definition name: (identifier) @name)) @def.member.function
(function_definition name: (identifier) @name body: (block . (expression_statement (string) @doc)))

; @property, @x.getter, @x.setter, @x.deleter
((decorated_definition
   (decorator (identifier) @_decorator)
   definition: (function_definition name: (identifier) @name)) @def.member.property
 (#eq? @_decorator "property")
 (#set! accessor))
((decorated_definition
   (decorator (attribute attribute: (identifier) @_decorator))
   definition: (function_definition name: (identifier) @name)) @def.member.property
 (#any-of? @_decorator "getter" "setter" "deleter")
 (#set! accessor))

; @overload, @typing.overload: a signature, whatever stands in its body
((decorated_definition
   (decorator [(identifier) @_decorator (attribute attribute: (identifier) @_decorator)])
   definition: (function_definition name: (identifier) @name))
 (#eq? @_decorator "overload")
 (#set! bodiless))

; --- variables: a plain name on the left; the value is the body -----------------------------------------------------

(assignment left: (identifier) @name !right) @def.member.var
(assignment
  left: (identifier) @name
  right: [(expression) (expression_list) (pattern_list) (yield)] @body) @def.member.var
; A = B = 1 declares both. A name that is followed by another assignment is declared by the name alone:
; the rest of the statement is the declaration of the names after it.
(assignment left: (identifier) @name @def.member.var right: [(assignment) (augmented_assignment)])

; In a class body a variable is a field: directly, as a later name of a chained assignment, or inside the
; if / try / with blocks of the body. A wildcard is one step down from the body: a statement, one of its clauses
; (elif, else, except, finally), a block, an enclosing assignment. Eight steps reach two blocks deep.
; The range stays the one given above: here @def is the name itself. What these patterns reach inside a method
; is local and dropped by the engine.
(class_definition body: (block
  (_ (assignment left: (identifier) @name @def.member.field))))
(class_definition body: (block
  (_ (_ (assignment left: (identifier) @name @def.member.field)))))
(class_definition body: (block
  (_ (_ (_ (assignment left: (identifier) @name @def.member.field))))))
(class_definition body: (block
  (_ (_ (_ (_ (assignment left: (identifier) @name @def.member.field)))))))
(class_definition body: (block
  (_ (_ (_ (_ (_ (assignment left: (identifier) @name @def.member.field))))))))
(class_definition body: (block
  (_ (_ (_ (_ (_ (_ (assignment left: (identifier) @name @def.member.field)))))))))
(class_definition body: (block
  (_ (_ (_ (_ (_ (_ (_ (assignment left: (identifier) @name @def.member.field))))))))))
(class_definition body: (block
  (_ (_ (_ (_ (_ (_ (_ (_ (assignment left: (identifier) @name @def.member.field)))))))))))
