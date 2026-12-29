import assert from "node:assert/strict";
import { mock } from "node:test";

export type MockSpy = ReturnType<typeof mock.fn<(...args: unknown[]) => unknown>>;

export function createSpy(impl?: (...args: unknown[]) => unknown): MockSpy {
	return mock.fn<(...args: unknown[]) => unknown>(impl ?? (() => undefined));
}

export function assertCalled(spy: MockSpy): void {
	assert.ok(spy.mock.calls.length > 0, "Expected spy to have been called");
}

export function assertNotCalled(spy: MockSpy): void {
	assert.strictEqual(
		spy.mock.calls.length,
		0,
		`Expected spy NOT to have been called, but was called ${spy.mock.calls.length} times`,
	);
}

export function assertCalledWith(spy: MockSpy, ...expectedArgs: unknown[]): void {
	const match = spy.mock.calls.some((call) =>
		expectedArgs.every((arg, i) => call.arguments[i] === arg),
	);
	assert.ok(
		match,
		`Expected call with ${JSON.stringify(expectedArgs)}, but calls were: ${JSON.stringify(spy.mock.calls.map((c) => c.arguments))}`,
	);
}
