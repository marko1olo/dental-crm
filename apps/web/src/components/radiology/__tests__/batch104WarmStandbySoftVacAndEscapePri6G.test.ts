import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CBCT_PROBLEM_REPORT_ESCAPE_PRIORITY,
	CbctProblemReportModal,
} from "../../diagnostics/CbctProblemReportModal";
import {
	OVERLAY_PRIORITY,
	clearModalBackStack,
	initCapacitorHardwareBackStack,
	peekTopOverlayId,
	pushModalBackHandler,
} from "../../../native/mobile/modalBackStack";
import { CBCT_DRAW_ARCH_OVERLAY_ID, CBCT_STUDIO_OVERLAY_ID } from "../studioModal/useCbctStudioHotkeys";
import { createEmptyCbctVolume } from "../cbctMprMath";
import { DEFAULT_MANDIBULAR_ARCH_ANCHORS, buildDentalArchCurve } from "../dentalCurveEngine";
import {
	reconstructPanoramicView,
	resolvePanoramicSoftVacHU,
} from "../cbctPanoramicCpuEngine";

const require = createRequire(import.meta.url);
interface WarmStandbyModule {
	readonly BACKUP_MEDIA_DELTA_PATH: string;
	readonly buildMediaVaultDeltaUrl: (args: {
		readonly primaryUrl: string;
		readonly sinceSeq?: number;
		readonly rawEndpoint?: string | null;
		readonly overwriteSinceSeq?: boolean;
		readonly limit?: number | string | null;
	}) => string;
	readonly createWarmStandbySyncDaemon: (options: Record<string, unknown>) => {
		syncOnce: (overrides?: Record<string, unknown>) => Promise<{
			readonly ok: boolean;
			readonly mediaChunksSynced?: number;
			readonly lastSeqId?: number;
			readonly deltaPagesFetched?: number;
			readonly deltaHasMore?: boolean;
		}>;
		stop: () => void;
	};
}
const {
	BACKUP_MEDIA_DELTA_PATH,
	buildMediaVaultDeltaUrl,
	createWarmStandbySyncDaemon,
} = require("../../../../../../electron/src/warmStandbySyncDaemon.cjs") as WarmStandbyModule;

const tempDirs: string[] = [];
const activeServers: http.Server[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

describe("Batch 104: WarmStandby delta URL SSOT, CBCT softVacHU floor & Escape priority (6G)", () => {
	afterEach(async () => {
		clearModalBackStack();
		while (activeServers.length > 0) {
			const srv = activeServers.pop();
			if (srv) {
				await new Promise<void>((resolve) => srv.close(() => resolve()));
			}
		}
		while (tempDirs.length > 0) {
			const dir = tempDirs.pop();
			if (dir && fs.existsSync(dir)) {
				fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
			}
		}
	});

	it("1. buildMediaVaultDeltaUrl enforces single SSOT, safe sinceSeq/limit bounds, pagination preservation & origin guard", () => {
		const primary = "https://primary.local:4443";
		assert.equal(BACKUP_MEDIA_DELTA_PATH, "/api/backup/media-vault/delta");

		assert.equal(
			buildMediaVaultDeltaUrl({ primaryUrl: primary, sinceSeq: 42 }),
			`${primary}/api/backup/media-vault/delta?sinceSeq=42`,
		);
		assert.equal(
			buildMediaVaultDeltaUrl({ primaryUrl: primary, sinceSeq: 42, limit: 25 }),
			`${primary}/api/backup/media-vault/delta?sinceSeq=42&limit=25`,
		);
		// Invalid sinceSeq clamps to 0; out-of-range limit is omitted (avoids server .strict() 400)
		assert.equal(
			buildMediaVaultDeltaUrl({ primaryUrl: primary, sinceSeq: -7, limit: 5000 }),
			`${primary}/api/backup/media-vault/delta?sinceSeq=0`,
		);
		assert.equal(
			buildMediaVaultDeltaUrl({ primaryUrl: primary, sinceSeq: Number.NaN, limit: 0 }),
			`${primary}/api/backup/media-vault/delta?sinceSeq=0`,
		);
		// Initial override with explicit sinceSeq keeps caller's query params intact
		assert.equal(
			buildMediaVaultDeltaUrl({
				primaryUrl: primary,
				sinceSeq: 99,
				rawEndpoint: "/api/backup/media-vault/delta?sinceSeq=0&limit=1",
			}),
			`${primary}/api/backup/media-vault/delta?sinceSeq=0&limit=1`,
		);
		// Override missing sinceSeq receives sinceSeq + optional limit without dropping existing params
		assert.equal(
			buildMediaVaultDeltaUrl({
				primaryUrl: primary,
				sinceSeq: 12,
				rawEndpoint: "/api/backup/media-vault/delta?limit=10",
			}),
			`${primary}/api/backup/media-vault/delta?limit=10&sinceSeq=12`,
		);
		// Pagination overwrites sinceSeq, keeps limit, and strips URL hash fragment
		assert.equal(
			buildMediaVaultDeltaUrl({
				primaryUrl: primary,
				sinceSeq: 55,
				rawEndpoint: "/api/backup/media-vault/delta?sinceSeq=10&limit=1#ignored",
				overwriteSinceSeq: true,
			}),
			`${primary}/api/backup/media-vault/delta?sinceSeq=55&limit=1`,
		);
		// Fail closed on cross-origin, non-HTTP scheme, and embedded credentials
		assert.throws(() =>
			buildMediaVaultDeltaUrl({
				primaryUrl: primary,
				rawEndpoint: "https://evil.example/api/backup/media-vault/delta?sinceSeq=0",
			}),
		);
		assert.throws(() =>
			buildMediaVaultDeltaUrl({
				primaryUrl: primary,
				rawEndpoint: "file:///etc/passwd",
			}),
		);
		assert.throws(() =>
			buildMediaVaultDeltaUrl({
				primaryUrl: primary,
				rawEndpoint: "https://user:pass@primary.local:4443/api/backup/media-vault/delta",
			}),
		);
	});

	it("2. WarmStandbySyncDaemon sends deltaLimit on page 1 and preserves it on paginated page 2 via unified helper", async () => {
		const userDataDir = makeTempDir("dente-b104-standby-");
		const snapshotPayload = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(128)]);
		const snapshotSha = crypto.createHash("sha256").update(snapshotPayload).digest("hex");
		const chunkA = Buffer.from("DENTEMV1-b104-a");
		const chunkB = Buffer.from("DENTEMV1-b104-b");
		const shaA = crypto.createHash("sha256").update(chunkA).digest("hex");
		const shaB = crypto.createHash("sha256").update(chunkB).digest("hex");
		const seenQueries: Array<{ readonly sinceSeq: string | null; readonly limit: string | null }> = [];

		const srv = http.createServer((req, res) => {
			const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
			if (parsed.pathname === "/api/backup/snapshot") {
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-snapshot-sha256": snapshotSha,
					"x-dente-fencing-epoch": "1",
				});
				res.end(snapshotPayload);
				return;
			}
			if (parsed.pathname === "/api/backup/media-vault/delta") {
				const sinceSeq = parsed.searchParams.get("sinceSeq");
				const limit = parsed.searchParams.get("limit");
				seenQueries.push({ sinceSeq, limit });
				res.writeHead(200, { "Content-Type": "application/json" });
				if (sinceSeq === "0") {
					res.end(
						JSON.stringify({
							nextSeqId: 15,
							hasMore: true,
							items: [{ sha256: shaA, downloadUrl: `/api/backup/media-vault/chunks/${shaA}` }],
						}),
					);
					return;
				}
				res.end(
					JSON.stringify({
						nextSeqId: 30,
						hasMore: false,
						items: [{ sha256: shaB, downloadUrl: `/api/backup/media-vault/chunks/${shaB}` }],
					}),
				);
				return;
			}
			if (parsed.pathname.endsWith(shaA) || parsed.pathname.endsWith(shaB)) {
				const isA = parsed.pathname.endsWith(shaA);
				const sha = isA ? shaA : shaB;
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-media-sha256": sha,
					"x-dente-media-blob-sha256": sha,
				});
				res.end(isA ? chunkA : chunkB);
				return;
			}
			res.writeHead(404);
			res.end();
		});
		await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
		activeServers.push(srv);
		const addr = srv.address();
		assert.ok(addr && typeof addr === "object");

		const daemon = createWarmStandbySyncDaemon({
			userDataDir,
			primaryServerUrl: `http://127.0.0.1:${addr.port}`,
			maxDeltaPages: 5,
			deltaLimit: 1,
		});
		try {
			const res = await daemon.syncOnce();
			assert.equal(res.ok, true);
			assert.equal(res.mediaChunksSynced, 2);
			assert.equal(res.lastSeqId, 30);
			assert.equal(res.deltaPagesFetched, 2);
			assert.equal(res.deltaHasMore, false);
			assert.deepEqual(seenQueries, [
				{ sinceSeq: "0", limit: "1" },
				{ sinceSeq: "15", limit: "1" },
			]);
		} finally {
			daemon.stop();
		}
	});

	it("3. resolvePanoramicSoftVacHU & non-R4 slab loop keep -1000 HU vacuum strictly 0 with zero inverted smoothstep/NaN", () => {
		assert.equal(resolvePanoramicSoftVacHU(-500), -950);
		assert.equal(resolvePanoramicSoftVacHU(0), -950);
		assert.equal(resolvePanoramicSoftVacHU(-950), -1000);
		assert.equal(resolvePanoramicSoftVacHU(-1000), -1000);
		assert.equal(resolvePanoramicSoftVacHU(-1050), -1000);
		assert.equal(resolvePanoramicSoftVacHU(-1200), -1650);

		// Volume: vacuum (-1000 HU) everywhere except a central bone slab (+900 HU)
		const volume = createEmptyCbctVolume(80, 80, 60, 1.0, -1000);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -40, y: -60, z: -30 };
		if (volume.data) {
			for (let z = 20; z < 40; z++) {
				for (let y = 10; y < 70; y++) {
					for (let x = 25; x < 55; x++) {
						volume.data[z * 80 * 80 + y * 80 + x] = 900;
					}
				}
			}
		}
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 6.0, 0);

		for (const mode of ["ray_sum", "film_opg"] as const) {
			for (const airCutoffHU of [-1000, -1050] as const) {
				const result = reconstructPanoramicView(volume, arch, {
					projectionMode: mode,
					autoExposure: false,
					airCutoffHU,
					centerZMm: 0,
					heightMm: 56,
					widthPx: 64,
					heightPx: 56,
					opgExtendRetromolarMm: 0,
				});
				// Top and bottom rows lie strictly outside the central bone slab (pure -1000 HU vacuum)
				let topNonZero = 0;
				let centerMax = 0;
				let nonFinite = 0;
				for (let x = 0; x < result.widthPx; x++) {
					const topVal = result.pixelData[x * 4] ?? 0;
					if (!Number.isFinite(topVal)) nonFinite++;
					if (topVal > 0) topNonZero++;
				}
				const midRow = Math.floor(result.heightPx / 2) * result.widthPx * 4;
				for (let x = 0; x < result.widthPx; x++) {
					const v = result.pixelData[midRow + x * 4] ?? 0;
					if (v > centerMax) centerMax = v;
				}
				assert.equal(nonFinite, 0, `${mode} airCutoff=${airCutoffHU}: unexpected NaN pixels`);
				assert.equal(topNonZero, 0, `${mode} airCutoff=${airCutoffHU}: -1000 HU vacuum row must be pure black 0`);
				assert.ok(centerMax > 40, `${mode} airCutoff=${airCutoffHU}: bone slab must render brightly (got ${centerMax})`);
			}
		}

		// Soft-tissue slab (+100 HU) with film_opg + airCutoffHU=-1000/-1050 covers the anterior midpoint (y ~ -55mm):
		// - airCutoffHU=-1000 must blend Beer-Lambert (finalHU ~ -56 -> gray ~107), NOT invert hybridBlend to pure gPeakHU (+100 -> gray ~130+)
		// - airCutoffHU=-1050 must NOT hit division by zero in airW smoothstep(-1000, -1000, hu) -> NaN
		const softVol = createEmptyCbctVolume(80, 80, 60, 1.0, -1000);
		(softVol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -40, y: -60, z: -30 };
		if (softVol.data) {
			for (let z = 10; z < 50; z++) {
				for (let y = 0; y < 75; y++) {
					for (let x = 5; x < 75; x++) {
						softVol.data[z * 80 * 80 + y * 80 + x] = 100;
					}
				}
			}
		}
		for (const ac of [-1000, -1050] as const) {
			const softResult = reconstructPanoramicView(softVol, arch, {
				projectionMode: "film_opg",
				autoExposure: false,
				airCutoffHU: ac,
				windowWidth: 2000,
				windowLevel: 0,
				centerZMm: 0,
				heightMm: 56,
				widthPx: 64,
				heightPx: 56,
				opgExtendRetromolarMm: 0,
			});
			const softMidIdx = (Math.floor(softResult.heightPx / 2) * softResult.widthPx + Math.floor(softResult.widthPx / 2)) * 4;
			const softCenterGray = softResult.pixelData[softMidIdx] ?? 0;
			assert.ok(
				softCenterGray >= 95 && softCenterGray <= 118,
				`film_opg airCutoff=${ac} soft-tissue blend must sit near ~107 (not inverted pure gPeakHU or NaN); got ${softCenterGray}`,
			);
		}
	});

	it("4. CBCT_PROBLEM_REPORT_ESCAPE_PRIORITY beats draw-arch even when draw-arch activates later, and modal renders cleanly", () => {
		assert.ok(CBCT_PROBLEM_REPORT_ESCAPE_PRIORITY > OVERLAY_PRIORITY.MODAL + 1);
		assert.ok(CBCT_PROBLEM_REPORT_ESCAPE_PRIORITY < OVERLAY_PRIORITY.SUB_OVERLAY);
		assert.ok(CBCT_PROBLEM_REPORT_ESCAPE_PRIORITY < OVERLAY_PRIORITY.POPOVER);

		const targetWindow = new EventTarget();
		const prevWindow = (globalThis as { window?: unknown }).window;
		(globalThis as { window?: unknown }).window = targetWindow;
		let cleanupBack: (() => void) | null = null;
		try {
			cleanupBack = initCapacitorHardwareBackStack();
			const closed: string[] = [];

			pushModalBackHandler(CBCT_STUDIO_OVERLAY_ID, () => {
				closed.push("studio");
				return true;
			}, OVERLAY_PRIORITY.MODAL);
			// Open problem report FIRST, then activate draw-arch (MODAL + 1) AFTER it
			pushModalBackHandler("cbct-problem-report-modal", () => {
				closed.push("problem_report");
				return true;
			}, CBCT_PROBLEM_REPORT_ESCAPE_PRIORITY);
			pushModalBackHandler(CBCT_DRAW_ARCH_OVERLAY_ID, () => {
				closed.push("draw_arch");
				return true;
			}, OVERLAY_PRIORITY.MODAL + 1);

			assert.equal(peekTopOverlayId(), "cbct-problem-report-modal");
			const fireEsc = () => {
				targetWindow.dispatchEvent(
					Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), {
						key: "Escape",
						code: "Escape",
						isComposing: false,
					}),
				);
			};

			fireEsc();
			assert.deepEqual(closed, ["problem_report"]);
			assert.equal(peekTopOverlayId(), CBCT_DRAW_ARCH_OVERLAY_ID);

			fireEsc();
			assert.deepEqual(closed, ["problem_report", "draw_arch"]);
			assert.equal(peekTopOverlayId(), CBCT_STUDIO_OVERLAY_ID);

			const html = renderToStaticMarkup(
				React.createElement(CbctProblemReportModal, {
					open: true,
					onClose: () => {},
					clinicTimezone: "Asia/Vladivostok",
				}),
			);
			assert.ok(html.includes('data-testid="cbct-problem-report-modal"'));
			const primaryMatches = html.match(/<button[^>]*\bbg-\[var\(--primary\)\](?![/\d])/g) ?? [];
			assert.equal(primaryMatches.length, 1);
		} finally {
			cleanupBack?.();
			(globalThis as { window?: unknown }).window = prevWindow;
		}
	});
});
