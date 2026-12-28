import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createKioskManager, getGlobalKioskManager } from "../kioskMode";

describe("KioskManager lifecycle safety (08Y-3)", () => {
	it("detaches prior listeners on repeated enable() and releases stale WakeLock after destroy()", async () => {
		const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

		let keydownAdds = 0;
		let keydownRemoves = 0;
		let releasedStaleCount = 0;
		const resolvers: Array<(value: { release: () => Promise<void> }) => void> = [];

		const fakeWindow = {
			addEventListener: (type: string) => {
				if (type === "keydown") keydownAdds += 1;
			},
			removeEventListener: (type: string) => {
				if (type === "keydown") keydownRemoves += 1;
			},
			dispatchEvent: () => true,
		};
		const fakeNavigator = {
			wakeLock: {
				request: () =>
					new Promise<{ release: () => Promise<void> }>((resolve) => {
						resolvers.push(resolve);
					}),
			},
		};

		Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true, writable: true });
		Object.defineProperty(globalThis, "navigator", { value: fakeNavigator, configurable: true, writable: true });

		try {
			const manager = createKioskManager({ enableWakeLock: true, inactivityTimeoutSeconds: 0 });
			const firstEnable = manager.enable();
			assert.equal(keydownAdds, 2); // capture blocker + passive activity

			// Repeated enable detaches prior listeners before re-attaching
			const secondEnable = manager.enable();
			assert.equal(keydownRemoves, 2);
			assert.equal(keydownAdds, 4);

			// Yield microtasks so both enable() calls reach navigator.wakeLock.request
			await Promise.resolve();
			await Promise.resolve();

			// Destroy while wakeLock promise(s) are still pending
			manager.destroy();
			assert.equal(keydownRemoves, 4);

			assert.ok(resolvers.length >= 1, "Expected at least one pending wakeLock request");
			for (const resolve of resolvers) {
				resolve({
					release: async () => {
						releasedStaleCount += 1;
					},
				});
			}

			const [firstRes, secondRes] = await Promise.all([firstEnable, secondEnable]);
			assert.equal(firstRes.success, false);
			assert.equal(secondRes.success, false);
			assert.equal(
				releasedStaleCount,
				resolvers.length,
				"Every stale WakeLock sentinel acquired after destroy() must be released",
			);
		} finally {
			if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
			else Reflect.deleteProperty(globalThis, "window");
			if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
			else Reflect.deleteProperty(globalThis, "navigator");
		}
	});

	it("resets global singleton on destroy() so next getGlobalKioskManager() is live while keeping local instances destroyed", async () => {
		const firstGlobal = getGlobalKioskManager({ enableWakeLock: false, inactivityTimeoutSeconds: 0 });
		const localInstance = createKioskManager({ enableWakeLock: false, inactivityTimeoutSeconds: 0 });

		// Destroying a local instance must NOT reset or damage the global singleton
		localInstance.destroy();
		const localEnableAfterDestroy = await localInstance.enable();
		assert.equal(localEnableAfterDestroy.success, false);
		assert.equal(
			getGlobalKioskManager(),
			firstGlobal,
			"Destroying a local KioskManager must not clear the global singleton",
		);

		// Destroying the global singleton keeps the old ref destroyed, yet yields a fresh live singleton next time
		firstGlobal.destroy();
		const oldGlobalEnable = await firstGlobal.enable();
		assert.equal(oldGlobalEnable.success, false);

		const recreatedGlobal = getGlobalKioskManager({ enableWakeLock: false, inactivityTimeoutSeconds: 0 });
		assert.notEqual(
			recreatedGlobal,
			firstGlobal,
			"getGlobalKioskManager() must create a new instance after destroy()",
		);
		const recreatedEnable = await recreatedGlobal.enable();
		assert.equal(recreatedEnable.success, true);
		assert.equal(recreatedGlobal.getState().isActive, true);
		recreatedGlobal.destroy();
	});
});
