/**
 * apps/api/src/migration/bundleProgressBus.ts
 *
 * In-process bounded pub-sub for live bundle execution SSE streaming.
 * No PG transactions are held while streaming progress events.
 */

import type { BundleProgressEvent } from "@dental/shared";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";

type BundleProgressListener = (event: BundleProgressEvent) => void;

const latestBundleProgress = new BoundedTtlMap<string, BundleProgressEvent>({
	maxEntries: 256,
	ttlMs: 30 * 60_000,
});

const listenersByBundle = new BoundedTtlMap<
	string,
	Set<BundleProgressListener>
>({
	maxEntries: 256,
	ttlMs: 30 * 60_000,
});

export function emitBundleProgress(event: BundleProgressEvent): void {
	latestBundleProgress.set(event.bundleId, event);
	const listeners = listenersByBundle.get(event.bundleId);
	if (!listeners || listeners.size === 0) return;

	for (const listener of [...listeners]) {
		try {
			listener(event);
		} catch {
			listeners.delete(listener);
		}
	}
}

export function getLatestBundleProgress(
	bundleId: string,
): BundleProgressEvent | null {
	return latestBundleProgress.get(bundleId) ?? null;
}

export function subscribeBundleProgress(
	bundleId: string,
	listener: BundleProgressListener,
): () => void {
	let listeners = listenersByBundle.get(bundleId);
	if (!listeners) {
		listeners = new Set<BundleProgressListener>();
		listenersByBundle.set(bundleId, listeners);
	}
	listeners.add(listener);

	return () => {
		const current = listenersByBundle.get(bundleId);
		if (!current) return;
		current.delete(listener);
		if (current.size === 0) {
			listenersByBundle.delete(bundleId);
		}
	};
}
