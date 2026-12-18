# pi-cl-package-lint

Portability/style lint gate for Common Lisp source in
[pi](https://github.com/badlogic/pi-mono).

## What it does

- **Blocks violating edits.** Intercepts `write`/`edit` tool calls
  targeting `*.lisp` files and blocks the call when the resulting source
  violates any of the rules below, with a diagnostic naming the line,
  rule, and offending form.
- **`cl_lint_package` tool.** An on-demand linter for a single file or an
  entire directory tree of `.lisp` files. Returns findings per file, or
  that the source is clean.

The scanner is reader-aware — it strips `"string"` literals (with `\`
escapes), `;` line comments, `#|` nesting block comments, and
`#\character` literals (including `#\(` and `#\)`) before checking, so
commented-out or string-embedded violations are never reported.

## Rules

| Rule | Rejects | Use instead |
|---|---|---|
| `no-loop` | the `loop` macro | `do`, `dolist`, `dotimes`, `mapcar`, `reduce`, `maphash` |
| `no-while` | `while` | `do` or a loop-free form |
| `no-charp` | `charp`, `single-float-p` and similar implementation predicates (also via `#'`) | build predicates from `typep` |
| `defstruct-options` | `defstruct` slot options (`:accessor`, `:type`, `:initform`, …) | plain `defstruct` + hand-written accessors with `slot-value` |
| `defclass-options` | `defclass` slot options other than `:reader`, `:accessor`, `:initarg` (the set verified on SBCL/ECL/CCL/ABCL) | the verified slot options, or a plain slot |
| `bind-constant` | `t` or `nil` bound as an ordinary variable (lambda lists, `let`/`let*`/`flet`/`labels`) | another name (`result`, `flag`, `target`, …) |

**Not flagged (verified on SBCL/ECL/CCL/ABCL):** `defclass` with
`:reader`/`:accessor`/`:initarg` slot options, and `make-instance` with
keyword initargs. These are the pattern the multi-implementation spike
confirmed — do not "fix" them into no-arg constructors.

These are the constraints a codebase must satisfy to build across
implementations (SBCL, ECL, CCL, …). They are derived from the
portability caveats of a real multi-implementation Common Lisp project.

## Install

```bash
pi install git:github.com/blindglobe/pi-cl-package-lint@v0.1.0
```

Or try it for one invocation without adding it to settings:

```bash
pi -e git:github.com/blindglobe/pi-cl-package-lint
```

Or from a local checkout while developing:

```bash
pi install ./pi-cl-package-lint
```

## Security note

Extensions run with your full system permissions and can execute
arbitrary code. Review the source before installing.

## Layout

```text
pi-cl-package-lint/
├── package.json
├── README.md
├── CHANGELOG.md
└── extensions/
    └── cl-package-lint/
        ├── index.ts      # entry point (edit gate + cl_lint_package tool)
        └── linter.ts     # reader-aware scanner, rules, formatters
```

Companion packages: [pi-cl-parens](https://github.com/blindglobe/pi-cl-parens) (paren balance),
[pi-cl-reload](https://github.com/blindglobe/pi-cl-reload) (one-shot compile check),
[pi-cl-repl](https://github.com/blindglobe/pi-cl-repl) (persistent session),
[pi-cl-test-matrix](https://github.com/blindglobe/pi-cl-test-matrix) (multi-implementation tests).
The two gates are complementary: cl-parens catches structural damage,
cl-package-lint catches portability regressions.

## License

MIT
