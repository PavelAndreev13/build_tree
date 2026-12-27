; Go: every mention of a type. Files of one package see each other's types without an import, so without
; these arrows a package would look like files that have nothing to do with each other.

((type_identifier) @ref
 (#not-any-of? @ref
   "_" "any" "bool" "byte" "comparable" "complex128" "complex64" "error" "float32" "float64" "int" "int16" "int32"
   "int64" "int8" "rune" "string" "uint" "uint16" "uint32" "uint64" "uint8" "uintptr"))
(qualified_type package: (package_identifier) @qual name: (type_identifier) @ref)
