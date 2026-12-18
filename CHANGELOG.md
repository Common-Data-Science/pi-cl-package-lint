# Changelog

## [0.2.0] - 2026-12-18

Updated recommendations from the multi-implementation spike
(SBCL/ECL/CCL/ABCL):

- **Removed** the `make-instance-initargs` rule. `make-instance` with
  keyword initargs is verified on all four implementations (including a
  required initarg); it is no longer flagged.
- **Added** the `defclass-options` rule: `defclass` slot options other than
  `:reader`/`:accessor`/`:initarg` (the verified set) are rejected.
  `defstruct` slot options remain rejected (plain structs + hand-written
  accessors).
- `defclass` with `:reader`/`:accessor`/`:initarg` slot options is now the
  documented, supported pattern.

## [0.1.0] - 2025-12-10

Initial release.

- Blocks `write`/`edit` tool calls on `*.lisp` files that would violate
  the portability rules: `loop`, `while`, `defstruct` slot options,
  `make-instance` keyword initargs, `charp`/`single-float-p`, and `t`/`nil`
  bound as ordinary variables.
- Registers the `cl_lint_package` tool for on-demand scanning of a file
  or directory tree, with per-line rule diagnostics.
- Reader-aware scanner: strings, `;` comments, `#|` nesting block
  comments, and `#\character` literals are skipped before checking.
