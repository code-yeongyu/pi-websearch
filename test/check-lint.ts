// Developer smoke check, separate from Vitest so `npm test` never requires Bun.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Biome 2.5.14 rule -> expected Bun diagnostic and an isolated counterexample.
const failures: Record<string, [string, string]> = {
	noExplicitAny: ["typescript(no-explicit-any)", "export type Value = any;"],
	noNonNullAssertion: ["typescript(no-non-null-assertion)", "export const get = (x?: string) => x!;"],
	useConst: ["eslint(prefer-const)", "let n = 1; export const result = n;"],
	useImportType: [
		"typescript(consistent-type-imports)",
		'import { Item } from "./allowed.js"; export type Value = Item;',
	],
	useImportTypeInline: [
		"typescript(no-import-type-side-effects)",
		'import { type Item } from "./allowed.js"; export type Value = Item;',
	],
	useExportType: ["typescript(consistent-type-exports)", "interface Item { n: number } export { Item };"],
	useExportTypeInline: ["eslint(no-restricted-syntax)", "type Item = string; export { type Item };"],
	noDoubleEquals: ["eslint(eqeqeq)", "export const eq = (x: number) => x == 1;"],
	noImplicitAnyLet: ["eslint(no-restricted-syntax)", "let n; n = 1; n++; export { n };"],
	noAssignInExpressions: ["eslint(no-restricted-syntax)", "export const f = (n: number) => (n = 2) + 1;"],
	noAssignInCondition: ["eslint(no-cond-assign)", "export function f(n: number) { if ((n = 1)) return n; }"],
	noVoidTypeReturn: ["eslint(no-restricted-syntax)", "export function f(): void { return undefined; }"],
	noStringCaseMismatch: ["eslint(no-restricted-syntax)", 'export const f = (s: string) => s.toLowerCase() === "ABC";'],
	noStringCaseMismatchUpper: [
		"eslint(no-restricted-syntax)",
		'export const f = (s: string) => "a" !== s.toUpperCase();',
	],
	noThisInStatic: ["eslint(no-restricted-syntax)", "export class C { static f() { return this; } }"],
	useSimpleNumberKeys: ["eslint(no-restricted-syntax)", "export const value = { 0x1: 1 };"],
	noMisleadingInstantiator: ["eslint(no-restricted-syntax)", "export class C { new() { return this; } }"],
	noUselessContinue: ["eslint(no-restricted-syntax)", "for (let i = 0; i < 10; i++) { continue; }"],
	noUselessStringRaw: ["eslint(no-restricted-syntax)", "export const value = String.raw`text`;"],
	noFlatMapIdentity: ["unicorn(prefer-array-flat)", "export const xs = [[1]].flatMap(x => x);"],
	noUnusedFunctionParameters: ["eslint(no-unused-vars)", "export const f = (x: number, y: number) => y;"],
	noUnusedImports: ["eslint(no-unused-vars)", 'import { key } from "./allowed.js";'],
	noBannedTypes: ["typescript(no-unsafe-function-type)", "export type Callback = Function;"],
	noConstantMathMinMaxClamp: ["oxc(bad-min-max-func)", "export const f = (n: number) => Math.min(0, Math.max(1, n));"],
	noDuplicateObjectKeys: ["eslint(no-dupe-keys)", "export const obj = { a: 1, a: 2 };"],
	useIsNan: ["eslint(use-isnan)", "export const f = (n: number) => n === NaN;"],
	useValidTypeof: ["eslint(valid-typeof)", 'export const f = (n: number) => typeof n === "num";'],
	noSelfCompare: ["eslint(no-self-compare)", "export const f = (n: number) => n === n;"],
	noInvalidBuiltinInstantiation: ["unicorn(new-for-builtins)", "export const value = Map();"],
	noInvalidUseBeforeDeclaration: ["eslint(no-use-before-define)", "export const first = last; const last = 1;"],
	noConstructorReturn: ["eslint(no-constructor-return)", "export class C { constructor() { return {}; } }"],
	noMisrefactoredShorthandAssign: [
		"oxc(misrefactored-assign-op)",
		"export function f(n: number) { n += n + 2; return n; }",
	],
	noFallthroughSwitchClause: [
		"eslint(no-fallthrough)",
		"export function f(n: number) { switch(n) { case 1: n++; case 2: break; } }",
	],
	noSwitchDeclarations: [
		"eslint(no-case-declarations)",
		"export function f(n: number) { switch(n) { case 1: const x = n; return x; } }",
	],
	useIterableCallbackReturn: ["eslint(array-callback-return)", "export const xs = [1].map(x => { console.log(x); });"],
	useIterableCallbackReturnForEach: ["eslint(array-callback-return)", "[1].forEach(x => x);"],
	noDynamicNamespaceImportAccess: [
		"import(namespace)",
		'import * as mod from "./allowed.js"; export const x = mod["key"];',
	],
	noTsIgnore: ["typescript(ban-ts-comment)", "// @ts-ignore\nexport const n = 1;"],
	noEnum: ["eslint(no-restricted-syntax)", "export enum Choice { A, B }"],
	noDebugger: ["eslint(no-debugger)", "debugger;"],
	"noDuplicateTestHooks.test": [
		"vitest(no-duplicate-hooks)",
		'import { beforeEach } from "vitest"; beforeEach(() => {}); beforeEach(() => {});',
	],
	"noExportsInTest.test": [
		"eslint(no-restricted-syntax)",
		'import { it } from "vitest"; export const value = 1; it("case", () => {});',
	],
	"noFocusedTests.test": ["vitest(no-focused-tests)", 'import { it } from "vitest"; it.only("case", () => {});'],
	"noSkippedTests.test": ["vitest(no-disabled-tests)", 'import { it } from "vitest"; it.skip("case", () => {});'],
	"noIdenticalTestTitle.test": [
		"vitest(no-identical-title)",
		'import { it } from "vitest"; it("case", () => {}); it("case", () => {});',
	],
};

const root = mkdtempSync(join(tmpdir(), "websearch-lint-"));
function bun(...args: string[]) {
	const result = spawnSync("bun", args, {
		cwd: root,
		stdio: ["ignore", "pipe", "pipe"],
		encoding: "utf8",
		timeout: 30000,
	});
	if (result.error) throw result.error;
	return result;
}

try {
	// given: the four original opt-outs, plus the null comparison exception
	for (const file of [".oxlintrc.json", ".oxfmtrc.json"]) copyFileSync(file, join(root, file));
	writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, types: [] } }));
	writeFileSync(
		join(root, "allowed.ts"),
		`import { join } from "path";
export interface Item {}
export const key = ({ a: join("x", "y") })["a"];
export const regex = /\\x1f/;
export const missing = (x: unknown) => x == null;
export const lower = (s: string) => s.toLowerCase() === "lower";
export function visit(): void {
	for (const n of [1]) console.log(n);
	[1].map(n => { return n + 1; });
}
`,
	);
	const options = ["lint", "--no-script", "--type-aware", "--deny-warnings"];
	const allowed = bun(...options, "allowed.ts");
	assert.equal(allowed.status, 0, allowed.stdout + allowed.stderr);

	// when: lint each counterexample in its own module, without executing it
	for (const [name, [, code]] of Object.entries(failures)) writeFileSync(join(root, `${name}.ts`), code);
	const result = bun(...options, "--format", "json", ".");
	assert.equal(result.status, 1, result.stdout + result.stderr);
	const { diagnostics }: { diagnostics: { filename: string; code: string; severity: string }[] } = JSON.parse(
		result.stdout,
	);

	// then: a parser error or an unrelated lint failure must not count as a match
	for (const [name, [rule]] of Object.entries(failures)) {
		assert.ok(
			diagnostics.some((d) => d.filename === `${name}.ts` && d.code === rule && d.severity === "error"),
			`${name}: expected ${rule}`,
		);
	}

	const fixed = bun(...options, "--fix", "useConst.ts", "useImportType.ts");
	assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr);
	assert.match(readFileSync(join(root, "useConst.ts"), "utf8"), /^const n/);
	assert.match(readFileSync(join(root, "useImportType.ts"), "utf8"), /^import type /);

	mkdirSync(join(root, "test"));
	const file = "test/format.ts";
	writeFileSync(
		join(root, file),
		`import { b } from "./b.js";\nimport { a } from "./a.js";\nexport function f() {\n  return 'ok'\n}\n`,
	);
	assert.equal(bun("fmt", "--no-script", "--check", file).status, 1);
	assert.equal(bun("fmt", "--no-script", file).status, 0);
	assert.equal(
		readFileSync(join(root, file), "utf8"),
		`import { a } from "./a.js";\nimport { b } from "./b.js";\nexport function f() {\n\treturn "ok";\n}\n`,
	);
	assert.equal(bun("fmt", "--no-script", "--check", file).status, 0);

	const malformed = "export const value = ;\n";
	writeFileSync(join(root, file), malformed);
	assert.equal(bun("fmt", "--no-script", file).status, 2);
	assert.equal(readFileSync(join(root, file), "utf8"), malformed);
	console.log(`Lint: ${Object.keys(failures).length} negative fixtures, allowed syntax and format round trip passed.`);
} finally {
	rmSync(root, { recursive: true, force: true });
}
