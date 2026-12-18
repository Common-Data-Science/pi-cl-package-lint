/**
 * cl-package-lint — portability/style lint gate for Common Lisp source.
 *
 * Intercepts write/edit tool calls targeting *.lisp files and BLOCKS the
 * call when the resulting source violates any of the project's
 * multi-implementation portability rules (see linter.ts): loop/while,
 * defstruct slot options, defclass slot options beyond the verified
 * set (:reader/:accessor/:initarg), charp-style predicates, and t/nil
 * bound as ordinary variables. `make-instance` with keyword initargs is
 * fine (verified on SBCL/ECL/CCL/ABCL) and is NOT blocked. The scanner is
 * reader-aware: strings, ; comments, #| nesting block comments, and
 * #\character literals are skipped, so commented-out or string-embedded
 * violations are never reported.
 *
 * Also registers a `cl_lint_package` tool for on-demand scanning of a
 * file or an entire directory tree of .lisp files.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { lintSource, formatLintProblem, type LintFinding } from "./linter.ts";

const LISP_RE = /\.lisp$/i;

interface EditOp {
	oldText: string;
	newText: string;
}

/** Extract the edit operations from a write or edit tool input, if any. */
function lispTargets(event: {
	toolName: string;
	input: Record<string, unknown>;
}): { path: string; resulting: string } | null {
	const { toolName, input } = event;
	if (toolName !== "write" && toolName !== "edit") return null;

	const path = input.path;
	if (typeof path !== "string" || !LISP_RE.test(path)) return null;

	try {
		if (toolName === "write") {
			const content = input.content;
			if (typeof content !== "string") return null;
			return { path, resulting: content };
		}

		// edit: apply the edits to the on-disk content, in order.
		const current = readFileSync(path, "utf8");
		const raw = input.edits;
		const ops: EditOp[] = [];
		if (Array.isArray(raw)) {
			for (const e of raw) {
				if (
					e &&
					typeof (e as EditOp).oldText === "string" &&
					typeof (e as EditOp).newText === "string"
				) {
					ops.push(e as EditOp);
				}
			}
		}
		// Legacy top-level oldText/newText form.
		if (
			typeof input.oldText === "string" &&
			typeof input.newText === "string"
		) {
			ops.push({ oldText: input.oldText, newText: input.newText });
		}
		if (ops.length === 0) return null;

		let resulting = current;
		for (const op of ops) {
			const idx = resulting.indexOf(op.oldText);
			if (idx < 0) {
				// An edit that cannot be applied will fail on its own terms;
				// don't double-report it as a lint problem.
				return null;
			}
			resulting =
				resulting.slice(0, idx) + op.newText + resulting.slice(idx + op.oldText.length);
		}
		return { path, resulting };
	} catch {
		// Unreadable file (e.g. new file being created via edit): skip.
		return null;
	}
}

/** Collect every *.lisp file under a path (file or directory). */
function collectLispFiles(path: string): string[] {
	let st;
	try {
		st = statSync(path);
	} catch {
		return [];
	}
	if (st.isFile()) return LISP_RE.test(path) ? [path] : [];
	if (!st.isDirectory()) return [];

	const out: string[] = [];
	const stack = [path];
	while (stack.length > 0) {
		const dir = stack.pop() as string;
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name !== "node_modules" && !entry.name.startsWith(".")) {
					stack.push(full);
				}
			} else if (entry.isFile() && LISP_RE.test(entry.name)) {
				out.push(full);
			}
		}
	}
	return out.sort();
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event) => {
		const target = lispTargets(event);
		if (!target) return undefined;

		const findings = lintSource(target.resulting);
		const problem = formatLintProblem(target.path, findings);
		if (problem === null) return undefined;

		return {
			block: true,
			reason:
				`${problem}\n\n` +
				`The edit was NOT applied. These are the portability rules this ` +
				`project must keep following across implementations. Rewrite the ` +
				`offending form using the suggested construct and retry.`,
		};
	});

	pi.registerTool({
		name: "cl_lint_package",
		label: "CL Package Lint",
		description:
			"Lint a Common Lisp file or directory tree for multi-implementation " +
			"portability violations: loop/while, defstruct slot options, " +
			"defclass slot options beyond :reader/:accessor/:initarg, " +
			"charp-style predicates, and t/nil bound as ordinary variables. " +
			"make-instance with keyword initargs is fine and is not flagged. " +
			"Reader-aware: strings, comments, and character literals are " +
			"skipped. Returns findings, or that the source is clean.",
		promptSnippet: "Lint .lisp files for portability violations",
		promptGuidelines: [
			"Use cl_lint_package on a directory before committing CL changes, or after external edits to .lisp files.",
		],
		parameters: Type.Object({
			path: Type.String({
				description:
					"Path to a .lisp file or a directory to scan recursively",
			}),
		}),
		async execute(_toolCallId, params) {
			const files = collectLispFiles(params.path);
			if (files.length === 0) {
				return {
					content: [
						{
							type: "text",
							text: `cl_lint_package: no .lisp files found at ${params.path}`,
						},
					],
					details: { clean: true, files: 0 },
				};
			}

			const reports: string[] = [];
			let total = 0;
			const perFile: Array<{ file: string; findings: LintFinding[] }> = [];
			for (const file of files) {
				let src: string;
				try {
					src = readFileSync(file, "utf8");
				} catch (err) {
					reports.push(`${file}: could not read (${String(err)})`);
					continue;
				}
				const findings = lintSource(src);
				perFile.push({ file, findings });
				total += findings.length;
				const problem = formatLintProblem(file, findings);
				if (problem !== null) reports.push(problem);
			}

			const summary =
				total === 0
					? `cl_lint_package: ${files.length} file${files.length === 1 ? "" : "s"} scanned, clean`
					: `cl_lint_package: ${total} issue${total === 1 ? "" : "s"} in ${perFile.filter((f) => f.findings.length > 0).length} of ${files.length} files:\n\n` +
						reports.join("\n\n");

			return {
				content: [{ type: "text", text: summary }],
				details: { clean: total === 0, files: files.length, issues: total },
			};
		},
	});
}
