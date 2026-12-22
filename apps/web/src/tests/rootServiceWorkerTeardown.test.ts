import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// Ratchet (canon 08N §4.1): the root repo page once shipped a rogue cache-first
// sw.js that fought the canonical 4-strategy app worker. These checks pin the
// teardown so neither the rogue worker nor the dente:// listener can silently
// regress.

const repoRoot = new URL("../../../..", import.meta.url);
const rootIndexHtmlPath = new URL("index.html", repoRoot);
const rootSwJsPath = new URL("sw.js", repoRoot);
const androidManifestPath = new URL("android/app/src/main/AndroidManifest.xml", repoRoot);
const deepLinkRouterPath = new URL(
	"../native/mobile/deepLinkAppUrlOpen.ts",
	import.meta.url,
);

test("root sw.js is a self-uninstalling tombstone, never a cache-first worker", () => {
	// Naively deleting this file strands installed clients: the old worker serves
	// the OLD index.html from its cache forever (verified live 2026-12-16), so
	// the file must stay as a tombstone that unregisters itself.
	const sw = fs.readFileSync(rootSwJsPath, "utf8");
	assert.ok(
		sw.includes("registration.unregister()"),
		"root sw.js tombstone must unregister the legacy registration",
	);
	assert.ok(
		sw.includes("caches.delete"),
		"root sw.js tombstone must wipe legacy dente-pwa-shell-* caches",
	);
	assert.ok(
		!sw.includes("caches.match"),
		"root sw.js tombstone must never serve responses from cache",
	);
});

test("root index.html must not register a service worker and must keep the uninstall migration", () => {
	const html = fs.readFileSync(rootIndexHtmlPath, "utf8");
	assert.ok(
		!html.includes("serviceWorker.register("),
		"root index.html must not register any service worker",
	);
	assert.ok(
		html.includes("unregister()"),
		"root index.html must keep the legacy-worker unregister migration",
	);
	assert.ok(
		html.includes("dente-pwa-shell-"),
		"root index.html must keep legacy dente-pwa-shell-* cache cleanup",
	);
});

test("dente:// intent-filter keeps its appUrlOpen listener in apps/web", () => {
	const manifest = fs.readFileSync(androidManifestPath, "utf8");
	assert.ok(
		manifest.includes('android:scheme="dente"'),
		"AndroidManifest must keep the dente:// VIEW intent-filter",
	);

	const router = fs.readFileSync(deepLinkRouterPath, "utf8");
	assert.ok(
		router.includes('"appUrlOpen"'),
		"dente:// intent-filter must keep a wired appUrlOpen listener (deepLinkAppUrlOpen.ts)",
	);
	assert.ok(
		router.includes("getLaunchUrl"),
		"deep-link cold start via getLaunchUrl must stay wired",
	);
});
