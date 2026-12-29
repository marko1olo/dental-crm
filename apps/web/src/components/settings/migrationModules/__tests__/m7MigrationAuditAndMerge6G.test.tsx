/**
 * apps/web/src/components/settings/migrationModules/__tests__/m7MigrationAuditAndMerge6G.test.tsx
 *
 * 6G verification suite for Omni-Migrator 2.0 M7 UI:
 * - migrationM7Api Zod schemas, 404/error handling, PDF download, dual-source merge, media backfill
 * - TrojanRevenueAuditPanel rendering *Kopecks strictly via DenteMoney (0 float / 100) + buttons in headerActions
 * - DualSourceMergePanel counts + SharedPhone quarantine handoff button via DenteStatusBanner
 * - MediaBackfillProgressCard hot/cold progress bars & Pause/Resume action states
 * - AutopilotTrustScreen & ReconciliationActView mounting M7 modules cleanly with 1 Primary CTA and 0 dev-jargon
 */

import "../../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type {
	BundleProbeResponse,
	BundleReconciliationResponse,
	MigrationBundleDetailResponse,
	MigrationBundleSummary,
	MigrationSourceMergeSummary,
	TrojanRevenueAuditReport,
} from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	downloadTrojanRevenueAuditPdfApi,
	generateTrojanRevenueAuditApi,
	getTrojanRevenueAuditApi,
	listMigrationBundlesApi,
	mergeSecondaryBundleApi,
	startMediaBackfillJobApi,
	updateMediaBackfillActionApi,
} from "../migrationM7Api.js";
import { TrojanRevenueAuditPanel } from "../TrojanRevenueAuditPanel.js";
import { DualSourceMergePanel } from "../DualSourceMergePanel.js";
import { MediaBackfillProgressCard } from "../MediaBackfillProgressCard.js";
import { AutopilotTrustScreen } from "../AutopilotTrustScreen.js";
import { ReconciliationActView } from "../ReconciliationActView.js";

const FORBIDDEN_DEV_JARGON = [
	/\bLLM\b/i,
	/\bBiDi\b/i,
	/\bReAct\b/i,
	/\bUUID\b/i,
	/\bindexeddb\b/i,
	/\bE\.164\b/i,
	/\bTrojan\b/i,
	/\bBackfill\b/i,
	/1\s*клик/i,
	/<\s*50\s*мс/i,
	/<\s*300\s*мс/i,
];

const BUNDLE_1_ID = "0195a000-0000-7000-8000-000000000001";
const BUNDLE_2_ID = "0195a000-0000-7000-8000-000000000002";
const ORG_ID = "0195a000-0000-7000-8000-000000000099";
const REPORT_ID = "0195a000-0000-7000-8000-000000000011";
const MERGE_ID = "0195a000-0000-7000-8000-000000000022";
const JOB_ID = "0195a000-0000-7000-8000-000000000033";

const SAMPLE_BUNDLE_SUMMARY: MigrationBundleSummary = {
	id: BUNDLE_1_ID,
	title: "Выгрузка iDent 2026",
	detectedVendorCode: "ident",
	connectorKind: "file_bundle",
	syncMode: "initial",
	parentBundleId: null,
	confidenceRoute: "autopilot",
	overallConfidence: 0.96,
	status: "ready_for_commit",
	fkGraph: {
		edges: [],
		topologicalOrder: ["patients.csv", "visits.csv", "payments.csv"],
		unresolvedCycles: [],
	},
	createdAt: "2026-12-07T10:00:00.000Z",
	updatedAt: "2026-12-07T10:05:00.000Z",
};

const SAMPLE_AUDIT_REPORT: TrojanRevenueAuditReport = {
	reportId: REPORT_ID,
	bundleId: BUNDLE_1_ID,
	orphanCompletedWorkKopecks: 15000000,
	uncollectedPlansKopecks: 4500000,
	unclosedAdvancesKopecks: 1200000,
	unbilledConsumablesDeltaKopecks: 800000,
	phantomAppointmentsDeltaKopecks: 500000,
	totalFrozenRevenueKopecks: 22000000,
	topCases: [
		{
			patientIdMasked: "К-4821",
			category: "orphan_completed_work",
			amountKopecks: 4500000,
			occurredAt: "2026-11-18T12:00:00.000Z",
			summary: "Закрыт наряд на ортопедию без проведения счёта",
		},
	],
	dataCompletenessWarnings: [],
	anonymizedExportOnly: true,
	generatedAt: "2026-12-07T10:05:00.000Z",
};

const SAMPLE_MERGE_SUMMARY: MigrationSourceMergeSummary = {
	mergeId: MERGE_ID,
	primaryBundleId: BUNDLE_1_ID,
	secondaryBundleId: BUNDLE_2_ID,
	secondarySourceType: "secondary_crm",
	matchedExactPhoneCount: 312,
	matchedFuzzyNameBirthdateCount: 28,
	familyCollisionGuardedCount: 7,
	sharedPhoneQuarantinedCount: 4,
	queuedForManualReviewCount: 3,
	newPatientsCreatedCount: 41,
	status: "completed_with_warnings",
};

const SAMPLE_MEDIA_JOB = {
	id: JOB_ID,
	organizationId: ORG_ID,
	bundleId: BUNDLE_1_ID,
	mode: "night_window" as const,
	status: "running_hot" as const,
	hotWindowDays: 14,
	nightWindowStartHour: 22,
	nightWindowEndHour: 7,
	maxThroughputKbps: 4096,
	hotTotalFiles: 100,
	hotCopiedFiles: 45,
	coldTotalFiles: 400,
	coldCopiedFiles: 12,
	totalBytesCopied: 52_428_800,
	lastCursor: "hot:45",
	lastError: null,
	startedAt: "2026-12-07T10:10:00.000Z",
	completedAt: null,
};

const SAMPLE_PROBE: BundleProbeResponse = {
	bundle: SAMPLE_BUNDLE_SUMMARY,
	detectedVendorName: "iDent",
	confidenceRoute: "autopilot",
	overallConfidence: 0.96,
	dryRunPreview: {
		estimatedPatients: 1420,
		estimatedDoctors: 12,
		estimatedServices: 340,
		estimatedVisits: 4850,
		estimatedInvoicesAndPayments: 3200,
		estimatedDocumentsAndImages: 190,
		sourceMoneyTotalKopecks: "12500050",
		sourceAdvancesKopecks: "350000",
		sourceDebtsKopecks: "120000",
	},
	clarificationSession: {
		policy: {
			autoApproveThreshold: 0.92,
			criticalFieldThreshold: 0.95,
			maxQuestionsPerSession: 7,
		},
		totalDetectedItems: 24,
		autoApprovedCount: 24,
		pendingQuestions: [],
		resolvedQuestions: [],
		deductionLog: [],
		legacyMetadataColumns: [],
	},
	sourcesPreview: [
		{
			sourceKey: "patients.csv",
			runId: "0195a000-0000-7000-8000-000000000010",
			detectedEntityKind: "patients",
			estimatedRows: 1420,
			columns: [],
			sampleRows: [],
		},
	],
	spec: {
		version: 2,
		vendorCode: "ident",
		sourceOrder: ["patients.csv"],
		notes: null,
		allowLlm: true,
		openingBalancesPolicy: "import_as_deposit_and_debt",
		tableOverrides: [],
	},
};

const SAMPLE_RECONCILIATION: BundleReconciliationResponse = {
	bundleId: BUNDLE_1_ID,
	balanced: true,
	sourceMoneyTotalKopecks: "450050",
	loadedMoneyTotalKopecks: "450050",
	quarantinedMoneyTotalKopecks: "0",
	sourceAdvancesKopecks: "100000",
	sourceDebtsKopecks: "25000",
	loadedAdvancesKopecks: "100000",
	loadedDebtsKopecks: "25000",
	runReports: [
		{
			runId: "0195a000-0000-7000-8000-000000000010",
			generatedAt: "2026-12-07T10:15:00.000Z",
			balanced: true,
			checks: [
				{
					code: "row_conservation",
					title: "Сохранность всех строк",
					expected: 100,
					actual: 100,
					passed: true,
					detail: "Все 100 строк учтены.",
				},
			],
			entityBreakdown: [
				{
					entityKind: "patient",
					sourceRows: 100,
					created: 98,
					updated: 2,
					duplicates: 0,
					quarantined: 0,
					skipped: 0,
				},
			],
			sourceMoneyTotalRub: 4500.5,
			loadedMoneyTotalRub: 4500.5,
			quarantinedMoneyTotalRub: 0,
		},
	],
};

const SAMPLE_BUNDLE_DETAIL: MigrationBundleDetailResponse = {
	bundle: SAMPLE_BUNDLE_SUMMARY,
	sources: [],
	watermarks: [],
};

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("Omni-Migrator 2.0 M7 Revenue Audit, Merge & Media Backfill 6G Suite", () => {
	it("migrationM7Api parses bundle list, revenue audit 404/200, PDF download, dual-source merge, and media backfill contracts", async () => {
		const seenCalls: Array<{ url: string; method: string; idem: string | null }> = [];
		globalThis.fetch = async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const headers = new Headers(init?.headers);
			seenCalls.push({ url, method, idem: headers.get("Idempotency-Key") });

			if (url.endsWith("/api/migration/bundles?limit=50")) {
				return new Response(JSON.stringify({ ok: true, data: { bundles: [SAMPLE_BUNDLE_SUMMARY] } }), { status: 200 });
			}
			if (url.endsWith("/revenue-audit") && method === "GET") {
				return new Response(JSON.stringify({ ok: false, error: "REVENUE_AUDIT_NOT_FOUND" }), { status: 404 });
			}
			if (url.endsWith("/revenue-audit") && method === "POST") {
				return new Response(JSON.stringify({ ok: true, data: SAMPLE_AUDIT_REPORT }), { status: 201 });
			}
			if (url.endsWith("/revenue-audit.pdf")) {
				return new Response(new Blob(["%PDF-1.4\n%DenteAudit\n"], { type: "application/pdf" }), {
					status: 200,
					headers: { "Content-Type": "application/pdf" },
				});
			}
			if (url.endsWith("/merge-secondary") && method === "POST") {
				return new Response(JSON.stringify({ ok: true, data: SAMPLE_MERGE_SUMMARY }), { status: 200 });
			}
			if (url.endsWith("/media-backfill") && method === "POST") {
				return new Response(JSON.stringify({ ok: true, data: SAMPLE_MEDIA_JOB }), { status: 201 });
			}
			if (url.includes(`/api/migration/media-backfill/${JOB_ID}`) && method === "PATCH") {
				return new Response(
					JSON.stringify({ ok: true, data: { ...SAMPLE_MEDIA_JOB, status: "paused_manual" } }),
					{ status: 200 },
				);
			}
			return new Response("Not found", { status: 404 });
		};

		const bundles = await listMigrationBundlesApi();
		assert.equal(bundles.length, 1);
		assert.equal(bundles[0]?.id, BUNDLE_1_ID);

		const notYet = await getTrojanRevenueAuditApi(BUNDLE_1_ID);
		assert.equal(notYet, null);

		const generated = await generateTrojanRevenueAuditApi(BUNDLE_1_ID);
		assert.equal(generated.totalFrozenRevenueKopecks, 22000000);

		const pdfInfo = await downloadTrojanRevenueAuditPdfApi(BUNDLE_1_ID);
		assert.equal(pdfInfo.filename, "dente-revenue-audit-00000001.pdf");
		assert.equal(pdfInfo.filename.includes("0195a000"), false);
		assert.ok(pdfInfo.byteLength > 10);

		const pdfInfo2 = await downloadTrojanRevenueAuditPdfApi(BUNDLE_2_ID);
		assert.equal(pdfInfo2.filename, "dente-revenue-audit-00000002.pdf");
		assert.notEqual(pdfInfo.filename, pdfInfo2.filename);

		const merge = await mergeSecondaryBundleApi(BUNDLE_1_ID, {
			secondaryBundleId: BUNDLE_2_ID,
			secondarySourceType: "secondary_crm",
			autoLinkFamilyThresholdBirthYearDiff: 15,
		});
		assert.equal(merge.familyCollisionGuardedCount, 7);
		assert.equal(merge.sharedPhoneQuarantinedCount, 4);

		const startedJob = await startMediaBackfillJobApi(BUNDLE_1_ID, {
			mode: "night_window",
			hotWindowDays: 14,
			nightWindowStartHour: 22,
			nightWindowEndHour: 7,
			maxThroughputKbps: 4096,
		});
		assert.equal(startedJob.hotCopiedFiles, 45);

		const pausedJob = await updateMediaBackfillActionApi(JOB_ID, "pause");
		assert.equal(pausedJob.status, "paused_manual");

		const mutCalls = seenCalls.filter((c) => c.method === "POST" || c.method === "PATCH");
		assert.equal(mutCalls.length, 4);
		for (const call of mutCalls) {
			assert.ok(call.idem && call.idem.length > 10, `Missing Idempotency-Key on ${call.method} ${call.url}`);
		}
	});

	it("TrojanRevenueAuditPanel renders total & category amounts in kopecks via DenteMoney with PDF & recalculate header buttons", () => {
		const html = renderToStaticMarkup(
			React.createElement(TrojanRevenueAuditPanel, {
				report: SAMPLE_AUDIT_REPORT,
				loading: false,
				pdfLoading: false,
				error: null,
				onRunAudit: () => undefined,
				onDownloadPdf: () => undefined,
			}),
		);
		assert.match(html, /220[\s\u00a0\u202f]000/);
		assert.match(html, /150[\s\u00a0\u202f]000/);
		assert.match(html, /К-4821/);
		assert.match(html, /m7-run-revenue-audit-btn/);
		assert.match(html, /m7-download-revenue-audit-pdf-btn/);
		for (const forbidden of FORBIDDEN_DEV_JARGON) {
			assert.equal(forbidden.test(html), false, `Forbidden jargon matched ${forbidden.toString()}`);
		}
	});

	it("DualSourceMergePanel renders family protection counts & SharedPhone quarantine CTA", () => {
		const html = renderToStaticMarkup(
			React.createElement(DualSourceMergePanel, {
				secondaryBundles: [{ ...SAMPLE_BUNDLE_SUMMARY, id: BUNDLE_2_ID, title: "AmoCRM Клиники" }],
				summary: SAMPLE_MERGE_SUMMARY,
				loading: false,
				error: null,
				onRunMerge: () => undefined,
				onOpenQuarantine: () => undefined,
			}),
		);
		assert.match(html, /m7-merge-summary-grid/);
		assert.match(html, /312/);
		assert.match(html, /Разобрать общие номера/);
		for (const forbidden of FORBIDDEN_DEV_JARGON) {
			assert.equal(forbidden.test(html), false, `Forbidden jargon matched ${forbidden.toString()}`);
		}
	});

	it("MediaBackfillProgressCard renders hot/cold progress, byte volume, and Pause/Resume controls", () => {
		const htmlRunning = renderToStaticMarkup(
			React.createElement(MediaBackfillProgressCard, {
				job: SAMPLE_MEDIA_JOB,
				loading: false,
				error: null,
				onStartBackfill: () => undefined,
				onTogglePause: () => undefined,
				onRefresh: () => undefined,
			}),
		);
		assert.match(htmlRunning, /45 из 100 \(45%\)/);
		assert.match(htmlRunning, /12 из 400 \(3%\)/);
		assert.match(htmlRunning, /Поставить на паузу/);

		const htmlPaused = renderToStaticMarkup(
			React.createElement(MediaBackfillProgressCard, {
				job: { ...SAMPLE_MEDIA_JOB, status: "paused_manual" },
				loading: false,
				error: null,
				onStartBackfill: () => undefined,
				onTogglePause: () => undefined,
				onRefresh: () => undefined,
			}),
		);
		assert.match(htmlPaused, /Возобновить перенос/);
		for (const html of [htmlRunning, htmlPaused]) {
			for (const forbidden of FORBIDDEN_DEV_JARGON) {
				assert.equal(forbidden.test(html), false, `Forbidden jargon matched ${forbidden.toString()}`);
			}
		}
	});

	it("AutopilotTrustScreen & ReconciliationActView embed M7 panels while preserving strictly 1 Primary CTA", () => {
		const autopilotHtml = renderToStaticMarkup(
			React.createElement(AutopilotTrustScreen, {
				probe: SAMPLE_PROBE,
				busy: false,
				onStartMigration: () => undefined,
				onStartDryRun: () => undefined,
				onOpenExpert: () => undefined,
				onOpenQuiz: () => undefined,
				onChangeFiles: () => undefined,
			}),
		);
		assert.match(autopilotHtml, /m7-revenue-audit-panel/);
		assert.match(autopilotHtml, /m7-dual-source-merge-panel/);
		const autopilotPrimaryMatches =
			autopilotHtml.match(/<button[^>]*bg-\[var\(--primary\)\]/g) ?? [];
		assert.equal(autopilotPrimaryMatches.length, 1);

		const recHtml = renderToStaticMarkup(
			React.createElement(ReconciliationActView, {
				bundleDetail: SAMPLE_BUNDLE_DETAIL,
				reconciliation: SAMPLE_RECONCILIATION,
				quarantineOpenCount: 2,
				busy: false,
				onOpenPrintableAct: () => undefined,
				onOpenQuarantine: () => undefined,
				onStartDelta: () => undefined,
				onRollback: () => undefined,
				onReset: () => undefined,
			}),
		);
		assert.match(recHtml, /m7-reconciliation-modules/);
		assert.match(recHtml, /m7-media-archive-card/);
		const recPrimaryMatches =
			recHtml.match(/<button[^>]*bg-\[var\(--primary\)\]/g) ?? [];
		assert.equal(recPrimaryMatches.length, 1);
	});
});
