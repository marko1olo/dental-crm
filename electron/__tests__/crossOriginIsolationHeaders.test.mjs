import assert from "node:assert/strict";
import test from "node:test";
import {
	applyAppOriginIsolationHeaders,
	getAllowedAppOrigins,
	isAppOriginUrl,
} from "../main.cjs";

test("Electron COOP/COEP/CORP isolation headers apply strictly to app origin", () => {
	const allowed = getAllowedAppOrigins(["http://127.0.0.1:45123"]);
	assert.equal(allowed.has("http://127.0.0.1:45123"), true);

	assert.equal(isAppOriginUrl("http://127.0.0.1:45123/", allowed), true);
	assert.equal(isAppOriginUrl("http://127.0.0.1:45123/assets/worker.abc.js", allowed), true);
	assert.equal(isAppOriginUrl("https://accounts.google.com/o/oauth2/v2/auth", allowed), false);
	assert.equal(isAppOriginUrl("http://127.0.0.1:9999/", allowed), false);
	assert.equal(isAppOriginUrl("data:text/html;charset=utf-8,%3Chtml%3E", allowed), false);
	assert.equal(isAppOriginUrl("file:///C:/Clinic_MVP/index.html", allowed), false);
	assert.equal(isAppOriginUrl("not-a-valid-url", allowed), false);

	// App origin gets COOP/COEP/CORP and replaces lowercase conflicting duplicates
	const appHeaders = applyAppOriginIsolationHeaders(
		"http://127.0.0.1:45123/assets/cbctSliceWorker.js",
		{
			"Content-Type": ["application/javascript"],
			"cross-origin-embedder-policy": ["unsafe-none"],
			"cross-origin-opener-policy": ["same-origin-allow-popups"],
		},
		allowed,
	);
	assert.deepEqual(appHeaders["Cross-Origin-Opener-Policy"], ["same-origin"]);
	assert.deepEqual(appHeaders["Cross-Origin-Embedder-Policy"], ["require-corp"]);
	assert.deepEqual(appHeaders["Cross-Origin-Resource-Policy"], ["same-origin"]);
	assert.deepEqual(appHeaders["Cache-Control"], ["public, max-age=31536000, immutable"]);
	assert.equal("cross-origin-embedder-policy" in appHeaders, false);
	assert.equal("cross-origin-opener-policy" in appHeaders, false);

	// External origin / OAuth MUST NOT receive COOP/COEP/CORP
	const oauthHeaders = applyAppOriginIsolationHeaders(
		"https://accounts.google.com/o/oauth2/v2/auth",
		{ "Content-Type": ["text/html"] },
		allowed,
	);
	assert.deepEqual(oauthHeaders["Content-Type"], ["text/html"]);
	assert.equal("Cross-Origin-Opener-Policy" in oauthHeaders, false);
	assert.equal("Cross-Origin-Embedder-Policy" in oauthHeaders, false);
	assert.equal("Cross-Origin-Resource-Policy" in oauthHeaders, false);

	// Null/undefined input headers are handled safely
	const emptyHeaders = applyAppOriginIsolationHeaders("http://127.0.0.1:45123/", undefined, allowed);
	assert.deepEqual(emptyHeaders["Cross-Origin-Embedder-Policy"], ["require-corp"]);
});
