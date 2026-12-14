/**
 * DENTE Dental CRM — Hybrid 3D Odontogram Sprite Preloader & Runtime Fallback Tracker
 *
 * Preloads the 32 licensed adult 3D WebP sprites (266.3 KB total, 0 external CDN)
 * with async decoding and tracks failed loads for instantaneous Wheeler 2.0 vector fallback.
 */

import { getAllCanonical3dSpriteUrls } from "./tooth3dAnchorManifest";

const MAX_TRACKED_URLS = 96;
const preloadedUrls = new Set<string>();
const failedUrls = new Set<string>();
const inflightPromises = new Map<string, Promise<boolean>>();

function rememberUrl(target: Set<string>, url: string): void {
	if (target.size >= MAX_TRACKED_URLS && !target.has(url)) {
		const oldest = target.values().next().value;
		if (typeof oldest === "string") {
			target.delete(oldest);
		}
	}
	target.add(url);
}

export function markOdontogram3dSpriteFailed(url: string): void {
	rememberUrl(failedUrls, url);
}

export function hasOdontogram3dSpriteFailed(url: string): boolean {
	return failedUrls.has(url);
}

export function isOdontogram3dSpritePreloaded(url: string): boolean {
	return preloadedUrls.has(url);
}

export function resetOdontogram3dSpriteCache(): void {
	preloadedUrls.clear();
	failedUrls.clear();
	inflightPromises.clear();
}

function preloadSingleSprite(url: string): Promise<boolean> {
	if (typeof window === "undefined" || typeof Image === "undefined") {
		return Promise.resolve(false);
	}
	if (preloadedUrls.has(url)) {
		return Promise.resolve(true);
	}
	const existing = inflightPromises.get(url);
	if (existing) {
		return existing;
	}

	const promise = new Promise<boolean>((resolve) => {
		const img = new Image();
		img.decoding = "async";
		img.onload = () => {
			rememberUrl(preloadedUrls, url);
			failedUrls.delete(url);
			inflightPromises.delete(url);
			resolve(true);
		};
		img.onerror = () => {
			rememberUrl(failedUrls, url);
			inflightPromises.delete(url);
			resolve(false);
		};
		img.src = url;
	});

	inflightPromises.set(url, promise);
	return promise;
}

export function preloadOdontogram3dSprites(): Promise<{ readonly total: number; readonly loaded: number }> {
	const urls = getAllCanonical3dSpriteUrls();
	if (typeof window === "undefined" || typeof Image === "undefined") {
		return Promise.resolve({ total: urls.length, loaded: 0 });
	}
	return Promise.all(urls.map((url) => preloadSingleSprite(url))).then((results) => ({
		total: urls.length,
		loaded: results.filter(Boolean).length,
	}));
}
