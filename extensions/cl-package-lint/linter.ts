/**
 * Common Lisp portability / style linter.
 *
 * Checks hand-written CL source against a fixed set of rules aimed at
 * multi-implementation development (the constraints shared by SBCL, ECL,
 * CCL, and friends when a codebase must build everywhere):
 *
 *   - no-loop            — the `loop` macro (not portable; use do/dolist/
 *                          mapcar/reduce/maphash or explicit recursion)
 *   - no-while           — `while` (treat as non-standard; use `do`)
 *   - no-charp           — `charp` / `single-float-p` and similar
 *                          implementation predicates (build them from `typep`)
 *   - defstruct-options  — `defstruct` slot options (:accessor, :type,
 *                          :initform, :readers, ...) (plain structs plus
 *                          hand-written accessors instead)
 *   - make-instance-initargs — keyword initargs to `make-instance`
 *                          (build with a no-arg constructor + setf instead)
 *   - bind-constant      — `t` or `nil` bound as an ordinary variable in a
 *                          lambda list or a let/flet/labels binding
 *
 * The scanner is reader-aware in the same pragmatic sense as the paren
 * checker: strings (with \ escapes), ; line comments, #| nesting block
 * comments, and #\character literals (including #\( and #\)) are skipped
 * before any check runs, so commented-out or string-embedded violations
 * are never reported.
 */

/** A single lint finding. */
export interface LintFinding {
	/** 1-based line of the offending form. */
	line: number;
	/** Rule identifier (see the list above). */
	rule: string;
	/** Human-readable description. */
	message: string;
	/** Short source snippet of the offending form. */
	snippet: string;
}

/** A parsed s-expression node (atom or list). */
interface Node {
	text: string;
	line: number;
	/** null for atoms; the element nodes for lists. */
	children: Node[] | null;
}

/**
 * Strip comments, string contents, and character literals from source,
 * preserving line numbers (newlines are kept; other stripped characters
 * become spaces). What remains is safe to tokenize: no violation can hide
 * inside a string or a comment, and #\( cannot be mistaken for a form.
 */
export function stripForLint(src: string): string {
	let out = "";
	let i = 0;
	const n = src.length;
	let blockNesting = 0;

	while (i < n) {
		const c = src[i];

		if (blockNesting > 0) {
			if (c === "#" && src[i + 1] === "|") {
				blockNesting++;
				out += "  ";
				i += 2;
			} else if (c === "|" && src[i + 1] === "#") {
				blockNesting--;
				out += "  ";
				i += 2;
			} else {
				out += c === "\n" ? "\n" : " ";
				i++;
			}
			continue;
		}

		if (c === ";") {
			// Line comment: skip to (but not past) the newline.
			while (i < n && src[i] !== "\n") i++;
			continue;
		}

		if (c === "#") {
			if (src[i + 1] === "|") {
				// Nesting block comment.
				blockNesting = 1;
				out += "  ";
				i += 2;
				continue;
			}
			if (src[i + 1] === "\\") {
				// Character literal: replace with a neutral #\z so a
				// #\( or #\) can never be counted as a paren.
				i += 2;
				out += "#\\z";
				if (i < n && /[A-Za-z]/.test(src[i])) {
					while (i < n && /[A-Za-z0-9-]/.test(src[i])) i++;
				} else if (i < n) {
					i++;
				}
				continue;
			}
			out += "#";
			i++;
			continue;
		}

		if (c === '"') {
			// String literal: keep the quotes, blank the contents
			// (newlines preserved so line numbers stay correct).
			out += '"';
			i++;
			while (i < n && src[i] !== '"') {
				if (src[i] === "\\") {
					out += src[i + 1] === "\n" ? "\n" : "  ";
					i += 2;
					continue;
				}
				out += src[i] === "\n" ? "\n" : " ";
				i++;
			}
			out += '"';
			if (i < n) i++;
			continue;
		}

		out += c;
		i++;
	}

	return out;
}

/**
 * Parse stripped code into top-level forms. Unbalanced input is tolerated:
 * a form that runs to EOF is reported as-is (paren balance is the paren
 * checker's job, not this linter's).
 */
export function parseForms(code: string): Node[] {
	const forms: Node[] = [];
	let i = 0;
	let line = 1;
	const n = code.length;

	const isBlank = (ch: string): boolean =>
		ch === " " || ch === "\t" || ch === "\r";

	const skipSpace = (): void => {
		while (i < n) {
			if (code[i] === "\n") {
				line++;
				i++;
			} else if (isBlank(code[i])) {
				i++;
			} else break;
		}
	};

	const parseAtom = (): Node => {
		const startLine = line;
		const start = i;
		while (
			i < n &&
			!isBlank(code[i]) &&
			code[i] !== "\n" &&
			code[i] !== "(" &&
			code[i] !== ")"
		) {
			i++;
		}
		return { text: code.slice(start, i), line: startLine, children: null };
	};

	const parseList = (): Node => {
		const startLine = line;
		i++; // consume '('
		const children: Node[] = [];
		for (;;) {
			skipSpace();
			if (i >= n) break;
			if (code[i] === ")") {
				i++;
				break;
			}
			if (code[i] === "(") {
				children.push(parseList());
			} else {
				children.push(parseAtom());
			}
		}
		return { text: "", line: startLine, children };
	};

	for (;;) {
		skipSpace();
		if (i >= n) break;
		if (code[i] === "(") {
			forms.push(parseList());
		} else {
			parseAtom(); // stray top-level atom; harmless for linting
		}
	}

	return forms;
}

/** Render a node back to a one-line snippet (truncated). */
function render(node: Node, max = 72): string {
	let s: string;
	if (node.children === null) {
		s = node.text;
	} else {
		s = "(" + node.children.map((c) => render(c, 24)).join(" ") + ")";
	}
	if (s.length > max) s = s.slice(0, max - 1) + "…";
	return s;
}

/** The head symbol of a form, or null if the head is not an atom. */
function headName(form: Node): string | null {
	const head = form.children?.[0];
	return head && head.children === null ? head.text : null;
}

/** The first list child of a node, or null. */
function firstList(node: Node): Node | null {
	for (const c of node.children ?? []) {
		if (c.children !== null) return c;
	}
	return null;
}

/** Walk a node and all descendants. */
function walk(node: Node, fn: (n: Node) => void): void {
	fn(node);
	if (node.children) {
		for (const c of node.children) walk(c, fn);
	}
}

/** Implementation predicates to reject (build them from `typep` instead). */
const BAD_PREDICATES = new Set(["charp", "single-float-p"]);

/** `t` / `nil` may not be bound as ordinary variables. */
function isConstantName(name: string): boolean {
	return name === "t" || name === "nil";
}

/** Check binding names in a lambda list: (arg &optional x (y 1) &key z ...) */
function checkBindingNames(
	list: Node,
	findings: LintFinding[],
	context: string,
): void {
	for (const el of list.children ?? []) {
		if (el.children === null) {
			// Keyword like &optional/&key/&rest/&whole/&aux: not a name.
			if (el.text.startsWith("&")) continue;
			if (isConstantName(el.text)) {
				findings.push({
					line: el.line,
					rule: "bind-constant",
					message:
						`\`t\` and \`nil\` are defined constants and may not appear in ` +
						`the ${context} (SBCL folds them; pick another name such as ` +
						`\`result\`, \`flag\`, or \`target\`)`,
					snippet: render(el),
				});
			}
		} else {
			// Destructuring / defaulted binding: the car is the name.
			const car = el.children[0];
			if (
				car &&
				car.children === null &&
				isConstantName(car.text)
			) {
				findings.push({
					line: car.line,
					rule: "bind-constant",
					message:
						`\`t\` and \`nil\` are defined constants and may not be bound in ` +
						`the ${context}`,
					snippet: render(el),
				});
			}
		}
	}
}

/** Check let/flet/labels-style binding vectors. */
function checkLetBindings(
	bindings: Node,
	findings: LintFinding[],
	context: string,
): void {
	for (const el of bindings.children ?? []) {
		if (el.children === null) {
			if (isConstantName(el.text)) {
				findings.push({
					line: el.line,
					rule: "bind-constant",
					message:
						`\`t\` and \`nil\` are defined constants and may not be bound as ` +
						`variables in ${context}`,
					snippet: render(el),
				});
			}
		} else {
			const car = el.children[0];
			if (
				car &&
				car.children === null &&
				isConstantName(car.text)
			) {
				findings.push({
					line: car.line,
					rule: "bind-constant",
					message:
						`\`t\` and \`nil\` are defined constants and may not be bound as ` +
						`variables in ${context}`,
					snippet: render(el),
				});
			}
		}
	}
}

/** Check a form for keyword elements (defstruct slot options, initargs). */
function checkKeywordChildren(
	form: Node,
	findings: LintFinding[],
	rule: string,
	message: string,
): void {
	for (const c of form.children ?? []) {
		if (c.children === null && c.text.startsWith(":")) {
			findings.push({ line: c.line, rule, message, snippet: render(form) });
		}
	}
}

const DEFUN_HEADS = new Set([
	"defun",
	"defmacro",
	"defgeneric",
	"defmethod",
]);
const LET_HEADS = new Set(["let", "let*"]);
const FLET_HEADS = new Set(["flet", "labels"]);

/** Lint one source string. Returns findings in source order. */
export function lintSource(src: string): LintFinding[] {
	const forms = parseForms(stripForLint(src));
	const findings: LintFinding[] = [];

	// Every rule is checked at EVERY node, not just top-level forms: a
	// `loop` or `let` nested inside a `defun` must be caught too.
	const checkNode = (node: Node): void => {
		if (node.children === null) {
			const base = node.text.replace(/^#'/, "");
			if (BAD_PREDICATES.has(base)) {
				findings.push({
					line: node.line,
					rule: "no-charp",
					message:
						`\`${base}\` is not portable here — build the predicate from ` +
						"\`typep\` instead (e.g. \`(defun is-char (c) (typep c 'character))\`)",
					snippet: render(node),
				});
			}
			return;
		}

		const head = headName(node);
		if (head === null) return;

		switch (head) {
			case "loop":
				findings.push({
					line: node.line,
					rule: "no-loop",
					message:
						"the `loop` macro is not portable here — use `do`, `dolist`, " +
						"`dotimes`, `mapcar`, `reduce`, or `maphash`",
					snippet: render(node),
				});
				break;
			case "while":
				findings.push({
					line: node.line,
					rule: "no-while",
					message:
						"`while` is not standard here — use `do` or a loop-free form",
					snippet: render(node),
				});
				break;
			case "defstruct":
				checkKeywordChildren(
					node,
					findings,
					"defstruct-options",
					"`defstruct` slot options (:accessor, :type, :initform, ...) are " +
						"not accepted everywhere — use a plain defstruct plus " +
						"hand-written accessors with slot-value",
				);
				break;
			case "make-instance":
				checkKeywordChildren(
					node,
					findings,
					"make-instance-initargs",
					"keyword initargs to `make-instance` are rejected on some " +
						"implementations — build with a no-arg constructor plus " +
						"`setf` on `slot-value`",
				);
				break;
			default:
				if (DEFUN_HEADS.has(head)) {
					const lambdaList = firstList(node);
					if (lambdaList) checkBindingNames(lambdaList, findings, `lambda list of \`${head}\``);
				} else if (head === "lambda") {
					const lambdaList = firstList(node);
					if (lambdaList) checkBindingNames(lambdaList, findings, "`lambda` list");
				} else if (LET_HEADS.has(head) || FLET_HEADS.has(head)) {
					const bindings = firstList(node);
					if (bindings) checkLetBindings(bindings, findings, `\`${head}\``);
				}
				break;
		}
	};

	for (const form of forms) walk(form, checkNode);

	findings.sort((a, b) => a.line - b.line);
	return findings;
}

/**
 * Format findings as a human/LLM-readable diagnostic.
 * Returns null when there are no findings.
 */
export function formatLintProblem(path: string, findings: LintFinding[]): string | null {
	if (findings.length === 0) return null;
	const parts: string[] = [
		`cl-package-lint: ${findings.length} issue${findings.length === 1 ? "" : "s"} in ${path}:`,
	];
	for (const f of findings) {
		parts.push(`  line ${f.line} [${f.rule}]: ${f.message}`);
		parts.push(`      ${f.snippet}`);
	}
	return parts.join("\n");
}
