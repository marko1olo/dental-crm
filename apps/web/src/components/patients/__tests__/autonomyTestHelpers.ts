import assert from "node:assert/strict";

export type MockFn = {
	(...args: unknown[]): unknown;
	calls: unknown[][];
	mock: { calls: unknown[][] };
	mockReturnValue: (val: unknown) => MockFn;
	mockResolvedValue: (val: unknown) => MockFn;
};

export function createMockFn(impl?: (...args: unknown[]) => unknown): MockFn {
	const calls: unknown[][] = [];
	const fn = ((...args: unknown[]) => {
		calls.push(args);
		return impl ? impl(...args) : undefined;
	}) as MockFn;
	fn.calls = calls;
	fn.mock = { calls };
	fn.mockReturnValue = (val: unknown) => createMockFn(() => val);
	fn.mockResolvedValue = (val: unknown) => createMockFn(() => Promise.resolve(val));
	return fn;
}

export const vi = {
	fn: (impl?: (...args: unknown[]) => unknown) => createMockFn(impl),
};

function hasCalls(value: unknown): value is { calls: unknown[][] } {
	return typeof value === "function" && "calls" in value && Array.isArray(value.calls);
}

function isStringContainingMatcher(value: unknown): value is { _isStringContaining: boolean; substr: string } {
	return (
		typeof value === "object" &&
		value !== null &&
		"_isStringContaining" in value &&
		"substr" in value &&
		typeof value.substr === "string"
	);
}

export function expect(actual: unknown) {
	return {
		toBe: (expected: unknown) => assert.strictEqual(actual, expected),
		toBeFalsy: () => assert.ok(!actual, `Expected falsy, but got ${String(actual)}`),
		toBeTruthy: () => assert.ok(Boolean(actual), `Expected truthy, but got ${String(actual)}`),
		toBeNull: () => assert.strictEqual(actual, null),
		not: {
			toBeNull: () => assert.ok(actual !== null && actual !== undefined),
			toContain: (expected: string) => {
				assert.ok(
					typeof actual === "string" ? !actual.includes(expected) : true,
					`Expected "${String(actual)}" NOT to contain "${expected}"`,
				);
			},
			toHaveBeenCalled: () => {
				const count = hasCalls(actual) ? actual.calls.length : 0;
				assert.strictEqual(count, 0, `Expected function NOT to have been called, but was called ${count} times`);
			},
		},
		toContain: (expected: string) => {
			assert.ok(
				typeof actual === "string" && actual.includes(expected),
				`Expected "${String(actual)}" to contain "${expected}"`,
			);
		},
		toHaveBeenCalled: () => {
			const count = hasCalls(actual) ? actual.calls.length : 0;
			assert.ok(count > 0, "Expected function to have been called");
		},
		toHaveBeenCalledWith: (...expectedArgs: unknown[]) => {
			const calls = hasCalls(actual) ? actual.calls : [];
			const match = calls.some((callArgs) =>
				expectedArgs.every((arg, i) => {
					if (isStringContainingMatcher(arg)) {
						return typeof callArgs[i] === "string" && callArgs[i].includes(arg.substr);
					}
					return callArgs[i] === arg;
				}),
			);
			assert.ok(match, `Expected call with ${JSON.stringify(expectedArgs)}, but calls were: ${JSON.stringify(calls)}`);
		},
	};
}
