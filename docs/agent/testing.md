# Testing

A test earns its place by catching one specific break. **Name the break** before writing it: which production change turns this test red, and is that change a bug? When the answer is "any edit" or "a design decision", the change ships without that test.

This file decides whether a change gets a test. It overrides any skill or habit that adds a test per change: rows marked "none" below are the approved exceptions to test-first workflows.

## Which changes get a test

| Change | Test |
|---|---|
| Bug fix | One regression test, red before the fix |
| Branching logic in machine control, Replay, inventory ledger, roast save, billing, plan gates | One case per branch that changes an outcome |
| Parser, decoder, register map, calculation | Table-driven cases with literal expected values |
| Recovery path that protects data or a running roast | The failure and the recovered state |
| UI layout, styling, copy, design tokens | None |
| Wiring: re-export, prop pass-through, config, constants, types | None |
| Refactor with unchanged behavior | None new. Existing tests pass unedited |

## Shape

- **Entry point.** Add cases to the test file of the public entry point: the hook, API function, or widget a caller uses. A new test file follows a new public entry point, and nothing smaller.
- **Outcome.** Assert what a caller or operator observes: return value, store state, rendered text, the request sent to the sidecar or Supabase.
- **Real modules.** Mock the boundary only: sidecar HTTP, Supabase, Tauri APIs, timers. A file that needs more than three `vi.mock` calls is testing at the wrong level; move up to the entry point and fake the boundary.
- **Literal expectations.** Write expected values by hand. A value computed by the code under test passes whatever that code does.
- **Behavior names.** One behavior per `it`, named after the behavior, e.g. `rejects a charge when BT is disconnected`.

## Where structural rules go

A rule about how code is written belongs to a static gate, where it runs on every file and costs nothing to maintain:

| Rule about | Home |
|---|---|
| Imports and layer boundaries | `.dependency-cruiser.cjs` |
| Syntax and API usage | biome or eslint rule |
| Types, constants, exhaustiveness | `tsgo` |
| Repo-wide facts (i18n keys, registry sync, CSP, versions) | `scripts/check-*.mjs` |

A test that reads a source file as text, asserts a class name or token value, or only checks that a mock was called is a structural rule in the wrong home. Move it to the table above or delete it.

## Existing tests

- A test that goes red on an intentional change and names no break: delete it in the same change and say so in the reply.
- A test that goes red and names a real break: the code is wrong. Fix the code.
- Coverage is a signal for finding unprotected branches in the first table. The repo sets no coverage threshold and no test-count goal.

## Done

For each test added, the reply states the break it catches in one line. This is the mutation check: a realistic one-line change to production code (wrong constant, wrong branch, missing side effect, empty return) that the test turns red on.

## Sources

Each rule above traces to one of these.

- Software Engineering at Google, ch. 12 "Unit Testing": Strive for Unchanging Tests, Test via Public APIs, Test State Not Interactions, Test Behaviors Not Methods. https://abseil.io/resources/swe-book/html/ch12.html
- Google Testing Blog, "Change-Detector Tests Considered Harmful". https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html
- Google Testing Blog, "Code Coverage Best Practices": coverage as a signal, not a target. https://testing.googleblog.com/2020/08/code-coverage-best-practices.html
- Kent C. Dodds, "Write tests. Not too many. Mostly integration." and the Testing Trophy: static analysis first, mock less. https://kentcdodds.com/blog/write-tests
- superpowers `test-driven-development/writing-good-tests.md`: Name the Break, Exercise the Real Thing, the Mutation Check, and the warning sign "the test greps source text".
- `jonmumm/skills` `testing-trophy` skill: anti-patterns (implementation details, excessive mocking, library internals, snapshot abuse). https://www.skills.sh/jonmumm/skills/testing-trophy

## Enforcement

`pnpm lint` runs `@vitest/eslint-plugin` on `src/**/*.{test,spec}.{ts,tsx}` (block in `eslint.config.js`): every test asserts, no conditional logic or conditional `expect`, no skipped, focused, or commented-out tests, snapshots of 20 lines at most, and no `node:fs` import.

Violations that predate the rules are baselined in `eslint-suppressions.json`; a new one fails lint. When you fix baselined violations, shrink the baseline with `pnpm exec eslint src --prune-suppressions`. A test that reads a real fixture file (a workbook, a PDF) takes an `eslint-disable-next-line no-restricted-imports` with the fixture named in the comment.

## Enforcement candidates (not installed)

- `eslint-plugin-testing-library` (`no-node-access`, `no-container`): applies only after tests move to `@testing-library/react`. Tests mount with `createRoot` today.
- Stryker mutation testing on the first table's modules: measures whether tests catch breaks, where coverage only measures execution.
