import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { handleProtocolUrl } from "../main.cjs";
import { isPathAllowed, isProtectedDesktopDataPath, parseProtocolViewerParams, validateEntryInsideRoot } from "../src/pathGuard.cjs";

function makeStudyRoot() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "dente-e4a-studyroot-"));
	const studyDir = path.join(root, "study-2026-01-01");
	fs.mkdirSync(studyDir, { recursive: true });
	fs.writeFileSync(path.join(studyDir, "IM-0001.dcm"), "fake-dcm-bytes", "utf8");
	return { root, studyDir };
}

function collectLaunches() {
	const calls = [];
	const launcher = async (params) => {
		calls.push(params);
		return { success: true };
	};
	return { calls, launcher };
}

test("pathGuard rejects traversal and UNC/device paths, accepts paths inside allowed roots", (t) => {
	const { root, studyDir } = makeStudyRoot();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));

	const allowed = [root];

	const rejectedCases = [
		["traversal_dots", path.join(studyDir, "..", "..", "etc")],
		["absolute_outside_root", "/etc/passwd"],
		["url_encoded_traversal_decoded", "%2e%2e/%2e%2e/etc/passwd"],
		["double_encoded_traversal", "%252e%252e%252fetc"],
		["unc_share", "\\\\attacker\\share\\study"],
		["device_namespace", "\\\\.\\C:\\study"],
		["empty_path", "   "],
	];
	for (const [label, candidate] of rejectedCases) {
		const verdict = isPathAllowed(candidate, allowed);
		assert.equal(verdict.allowed, false, `expected rejection for ${label}: ${candidate}`);
		assert.ok(verdict.reason, `expected a rejection reason for ${label}`);
	}

	const okVerdict = isPathAllowed(studyDir, allowed);
	assert.equal(okVerdict.allowed, true, `legit study dir inside root must be allowed, got ${okVerdict.reason}`);
	assert.equal(path.resolve(okVerdict.resolvedPath), path.resolve(studyDir));

	const noRoots = isPathAllowed(studyDir, []);
	assert.equal(noRoots.allowed, false);

	// RT-1: double-encoded traversal, null byte in entryName, and case-insensitive PGDATA protection
	assert.equal(isPathAllowed(path.join(root, "%252e%252e", "x"), allowed).allowed, false);
	assert.equal(validateEntryInsideRoot(root, "%2e%2e/evil.dcm").allowed, false);
	assert.equal(validateEntryInsideRoot(root, "ok\0.dcm").allowed, false);
	assert.equal(isProtectedDesktopDataPath(path.join(root, "PGDATA")), true);
	assert.equal(isProtectedDesktopDataPath(path.join(root, "pgdata", "base")), true);
	assert.equal(isProtectedDesktopDataPath(path.join(root, "pgdata.failed-update-2026")), true);
	assert.equal(isProtectedDesktopDataPath(path.join(root, "vault.secrets.bin")), true);
	assert.equal(isProtectedDesktopDataPath(studyDir), false);
});

test("pathGuard rejects symlink escape out of the allowed root", (t) => {
	const { root } = makeStudyRoot();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-e4a-outside-"));
	t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }));
	const symlinkPath = path.join(root, "sneaky-link");
	fs.symlinkSync(outsideDir, symlinkPath, "dir");
	const verdict = isPathAllowed(symlinkPath, [root]);
	assert.equal(verdict.allowed, false, "symlink resolving outside the root must be rejected");
});

test("parseProtocolViewerParams enforces a parameter whitelist for custom protocol URLs", () => {
	const ok = parseProtocolViewerParams("dental-dicom://launch/?viewer=picasso&studyPath=/tmp/study");
	assert.equal(ok.ok, true);
	assert.equal(ok.params.viewerId, "picasso");
	assert.equal(ok.params.studyPath, "/tmp/study");
	assert.equal("exePath" in ok.params, false);

	const disallowedExe = parseProtocolViewerParams("dente-ct://launch/?exe=C:\\Windows\\System32\\calc.exe");
	assert.equal(disallowedExe.ok, false);

	const unknownParam = parseProtocolViewerParams("dente-ct://launch/?path=/tmp/study&evil=1");
	assert.equal(unknownParam.ok, false);

	const wrongScheme = parseProtocolViewerParams("https://launch/?path=/tmp/study");
	assert.equal(wrongScheme.ok, false);
});

test("handleProtocolUrl rejects traversal, exe substitution and extra params; accepts legit study path", async (t) => {
	const { root, studyDir } = makeStudyRoot();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));

	await t.test("../../ traversal studyPath is rejected and nothing is launched", async () => {
		const { calls, launcher } = collectLaunches();
		const verdict = handleProtocolUrl(`dente-ct://launch/?path=${encodeURIComponent(studyDir + "/../../etc")}`, {
			launcher,
			allowedRoots: [root],
		});
		assert.equal(verdict.accepted, false);
		assert.equal(calls.length, 0);
	});

	await t.test("absolute studyPath outside the root is rejected", async () => {
		const { calls, launcher } = collectLaunches();
		const verdict = handleProtocolUrl("dente-ct://launch/?path=%2Fetc%2Fpasswd", {
			launcher,
			allowedRoots: [root],
		});
		assert.equal(verdict.accepted, false);
		assert.equal(calls.length, 0);
	});

	await t.test("URL-encoded traversal studyPath is rejected", async () => {
		const { calls, launcher } = collectLaunches();
		const verdict = handleProtocolUrl("dental-dicom://launch/?path=%2e%2e%2f%2e%2e%2fetc%2fpasswd", {
			launcher,
			allowedRoots: [root],
		});
		assert.equal(verdict.accepted, false);
		assert.equal(calls.length, 0);
	});

	await t.test("exePath substitution via URL is rejected even when studyPath is legit", async () => {
		const { calls, launcher } = collectLaunches();
		const verdict = handleProtocolUrl(
			`dente-ct://launch/?exe=${encodeURIComponent("C:\\Windows\\System32\\calc.exe")}&path=${encodeURIComponent(studyDir)}`,
			{ launcher, allowedRoots: [root] },
		);
		assert.equal(verdict.accepted, false);
		assert.equal(calls.length, 0);
	});

	await t.test("extra params beyond the whitelist are rejected", async () => {
		const { calls, launcher } = collectLaunches();
		const verdict = handleProtocolUrl(`dente-ct://launch/?path=${encodeURIComponent(studyDir)}&cmd=/c%20calc`, {
			launcher,
			allowedRoots: [root],
		});
		assert.equal(verdict.accepted, false);
		assert.equal(calls.length, 0);
	});

	await t.test("legit studyPath inside the root is accepted and launched without exePath (regression)", async () => {
		const { calls, launcher } = collectLaunches();
		const verdict = handleProtocolUrl(`dental-dicom://launch/?viewerId=picasso-ez3d2009&path=${encodeURIComponent(studyDir)}`, {
			launcher,
			allowedRoots: [root],
		});
		assert.equal(verdict.accepted, true, `legit path must be accepted, got ${verdict.reason || "ok"}`);
		assert.equal(calls.length, 1);
		assert.equal(path.resolve(calls[0].studyPath), path.resolve(studyDir));
		assert.equal("exePath" in calls[0] && calls[0].exePath !== undefined, false, "no exePath may come from the URL");
		assert.equal(calls[0].viewerId, "picasso-ez3d2009");
	});
});
