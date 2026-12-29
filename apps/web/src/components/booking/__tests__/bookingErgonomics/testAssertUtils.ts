import assert from "node:assert/strict";
import { mock } from "node:test";

export type MockSpy = ReturnType<typeof mock.fn<(...args: unknown[]) => unknown>>;

export function createSpyFn(impl?: (...args: unknown[]) => unknown): MockSpy {
	return mock.fn<(...args: unknown[]) => unknown>(impl ?? (() => undefined));
}

export function assertCalledWith(spy: MockSpy, ...expected: unknown[]): void {
	const found = spy.mock.calls.some((call) =>
		expected.every((arg, idx) => call.arguments[idx] === arg),
	);
	assert.ok(found, `Expected call with ${JSON.stringify(expected)}`);
}
