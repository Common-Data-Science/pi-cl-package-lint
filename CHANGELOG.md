# Changelog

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
