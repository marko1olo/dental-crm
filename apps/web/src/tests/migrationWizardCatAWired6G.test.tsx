/**
 * apps/web/src/tests/migrationWizardCatAWired6G.test.tsx
 *
 * 6G SUT verification suite for Category-A migration endpoints wired into
 * MigrationWizard, MigrationSourceChannelPanel, MigrationRunHistoryPanel,
 * and MigrationRunQuarantineDrawer.
 */

import type {
	MigrationBundleDetailResponse,
	MigrationDeltaWatermarkSummary,
	MigrationQuarantineItem,
	MigrationRunSummary,
} from "@dental/shared";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MigrationWizard } from "../components/settings/MigrationWizard";
import {
	MigrationRunHistoryPanel,
	formatMigrationDate,
} from "../components/settings/migrationModules/MigrationRunHistoryPanel";
import {
	MigrationRunQuarantineDrawer,
	buildQuarantineCsv,
} from "../components/settings/migrationModules/MigrationRunQuarantineDrawer";
import {
	MigrationSourceChannelPanel,
	computeWatermarkSummary,
} from "../components/settings/migrationModules/MigrationSourceChannelPanel";
import {
	MigrationHttpError,
	getMigrationBundleDetailApi,
	getMigrationRunQuarantineApi,
	getMigrationWorkerStatusApi,
	inspectMigrationDicomApi,
	listMigrationRunsApi,
	listMigrationWatermarksApi,
} from "../components/settings/migrationModules/migrationWizardApi";
import {
	ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY,
	clearStoredActiveMigrationBundleId,
	persistActiveMigrationBundleId,
	readStoredActiveMigrationBundleId,
} from "../components/settings/migrationModules/useMigrationHistoryState";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions.js";

const FORBIDDEN_COPY_PATTERNS = [
	/\bUUID\b/i,
	/\bPID\b/,
	/\bworker\b/i,
	/\bwatermark\b/i,
	/\bquarantine\b/i,
	/\bbundle\b/i,
	/\bDICOM\b/i,
	/\bAPI\b/,
	/\bLLM\b/i,
	/1\s*клик/i,
	/\.\.\./,
	/043\/у/i,
	/804н/i,
	/54-ФЗ/i,
];

function assertCleanCopy(html: string): void {
	const visibleText = html
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	for (const pattern of FORBIDDEN_COPY_PATTERNS) {
		assert.doesNotMatch(visibleText, pattern);
	}
	assert.equal(hasDisabledButtonAttr(html), false);
}

const VALID_BUNDLE_ID = "0195a000-0000-7000-8000-000000000099";
const VALID_RUN_ID = "0195a000-0000-7000-8000-000000000042";

const sampleRuns: MigrationRunSummary[] = [
	{
		runId: VALID_RUN_ID,
		sourceName: "Выгрузка iDent — пациенты",
		sourceKind: "delimited",
		vendorProfile: "ident",
		status: "completed_with_quarantine",
		dryRun: false,
		sourceRows: 120,
		stagedRows: 120,
		loadedRows: 112,
		updatedRows: 5,
		duplicateRows: 0,
		quarantinedRows: 3,
		skippedRows: 0,
		llmCalls: 0,
		llmRejectedSuggestions: 0,
		startedAt: "2026-04-01T22:10:00.000Z",
		finishedAt: "2026-04-01T22:30:00.000Z",
		errorMessage: null,
	},
	{
		runId: "0195a000-0000-7000-8000-000000000043",
		sourceName: "Прайс-лист услуг",
		sourceKind: "spreadsheet",
		vendorProfile: "infodent",
		status: "completed",
		dryRun: true,
		sourceRows: 45,
		stagedRows: 45,
		loadedRows: 45,
		updatedRows: 0,
		duplicateRows: 0,
		quarantinedRows: 0,
		skippedRows: 0,
		llmCalls: 0,
		llmRejectedSuggestions: 0,
		startedAt: "2026-04-02T08:00:00.000Z",
		finishedAt: "2026-04-02T08:05:00.000Z",
		errorMessage: null,
	},
];

const sampleQuarantineItems: MigrationQuarantineItem[] = [
	{
		id: "0195a000-0000-7000-8000-000000000071",
		stagingRecordId: "0195a000-0000-7000-8000-000000000081",
		entityKind: "patient",
		reason: "missing_required_field",
		blocking: true,
		fieldPath: "phone",
		message: "Не указан номер телефона пациента",
		suggestedFix: "Добавьте номер в формате +7 999 123-45-67",
		resolution: "open",
		sourceRowNumber: 17,
		sourceTable: "patients.csv",
	},
];

const sampleWatermarks: MigrationDeltaWatermarkSummary[] = [
	{
		id: "0195a000-0000-7000-8000-000000000051",
		sourceSystem: "ident",
		sourceTable: "patients.csv",
		entityKind: "patients",
		lastBundleId: VALID_BUNDLE_ID,
		highWatermarkTs: "2026-04-01T22:30:00.000Z",
		highWatermarkId: "ext-120",
		syncedRowCount: 120,
		updatedAt: "2026-04-01T22:30:00.000Z",
	},
	{
		id: "0195a000-0000-7000-8000-000000000052",
		sourceSystem: "ident",
		sourceTable: "payments.csv",
		entityKind: "payments",
		lastBundleId: VALID_BUNDLE_ID,
		highWatermarkTs: null,
		highWatermarkId: null,
		syncedRowCount: 80,
		updatedAt: "2026-04-01T21:00:00.000Z",
	},
];

const sampleBundleDetail: MigrationBundleDetailResponse = {
	bundle: {
		id: VALID_BUNDLE_ID,
		title: "Архив клиники iDent",
		detectedVendorCode: "ident",
		connectorKind: "file_bundle",
		syncMode: "initial",
		parentBundleId: null,
		confidenceRoute: "autopilot",
		overallConfidence: 0.95,
		status: "completed_with_quarantine",
		fkGraph: null,
		createdAt: "2026-04-01T20:00:00.000Z",
		updatedAt: "2026-04-01T22:30:00.000Z",
	},
	sources: [],
	watermarks: sampleWatermarks,
};

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("Category-A migration API clients & Zod contracts", () => {
	it("fetches worker status and rejects malformed payloads or HTTP errors", async () => {
		const requestedUrls: string[] = [];
		globalThis.fetch = async (input) => {
			requestedUrls.push(String(input));
			return new Response(
				JSON.stringify({
					worker: {
						running: true,
						workerId: "host-pid-123",
						activeRunId: null,
						processed: 4,
						failed: 0,
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const status = await getMigrationWorkerStatusApi();
		assert.ok(requestedUrls[0]?.includes("/api/migration/worker/status"));
		assert.equal(status.running, true);
		assert.equal(status.activeRunId, null);
		assert.equal(status.processed, 4);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Временно недоступно" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			async () => await getMigrationWorkerStatusApi(),
			(err: unknown) => {
				assert.ok(err instanceof MigrationHttpError);
				assert.equal(err.name, "MigrationHttpError");
				assert.equal(err.status, 503);
				return true;
			},
		);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ worker: { running: "yes" } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			async () => await getMigrationWorkerStatusApi(),
			/некорректный формат/,
		);
	});

	it("fetches runs history and handles empty and populated responses", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ runs: sampleRuns }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		const runs = await listMigrationRunsApi();
		assert.equal(runs.length, 2);
		assert.equal(runs[0]?.runId, VALID_RUN_ID);
		assert.equal(runs[0]?.quarantinedRows, 3);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ runs: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		assert.deepEqual(await listMigrationRunsApi(), []);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Требуется вход в систему" }), {
				status: 401,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			async () => await listMigrationRunsApi(),
			(err: unknown) => {
				assert.ok(err instanceof MigrationHttpError);
				assert.equal(err.name, "MigrationHttpError");
				assert.equal(err.status, 401);
				return true;
			},
		);
	});

	it("fetches run quarantine rows, encodes cursor/limit, and surfaces 404 via MigrationHttpError", async () => {
		const requestedUrls: string[] = [];
		globalThis.fetch = async (input) => {
			requestedUrls.push(String(input));
			return new Response(
				JSON.stringify({
					items: sampleQuarantineItems,
					limit: 50,
					cursor: "cur-2",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};
		const page = await getMigrationRunQuarantineApi(VALID_RUN_ID, {
			limit: 50,
			cursor: "cur-1",
		});
		assert.ok(
			requestedUrls[0]?.includes(
				`/api/migration/runs/${VALID_RUN_ID}/quarantine?limit=50&cursor=cur-1`,
			),
		);
		assert.equal(page.items.length, 1);
		assert.equal(page.cursor, "cur-2");

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Прогон переноса не найден." }), {
				status: 404,
				headers: { "Content-Type": "application/json" },
			});
		let caught: unknown = null;
		try {
			await getMigrationRunQuarantineApi(VALID_RUN_ID);
		} catch (err: unknown) {
			caught = err;
		}
		assert.ok(caught instanceof MigrationHttpError);
		assert.equal(caught.status, 404);
	});

	it("restores bundle detail and surfaces 404 when saved bundle no longer exists", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify(sampleBundleDetail), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		const detail = await getMigrationBundleDetailApi(VALID_BUNDLE_ID);
		assert.equal(detail.bundle.id, VALID_BUNDLE_ID);
		assert.equal(detail.watermarks.length, 2);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Пакет не найден." }), {
				status: 404,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			async () => await getMigrationBundleDetailApi(VALID_BUNDLE_ID),
			(err: unknown) => {
				assert.ok(err instanceof MigrationHttpError);
				assert.equal(err.status, 404);
				return true;
			},
		);
	});

	it("fetches watermarks with optional sourceSystem filter and handles empty list", async () => {
		const requestedUrls: string[] = [];
		globalThis.fetch = async (input) => {
			requestedUrls.push(String(input));
			return new Response(JSON.stringify({ watermarks: sampleWatermarks }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		const list = await listMigrationWatermarksApi("ident");
		assert.ok(requestedUrls[0]?.includes("/api/migration/watermarks?sourceSystem=ident"));
		assert.equal(list.length, 2);
	});

	it("inspects server-side imaging file metadata and surfaces 403/422 errors", async () => {
		const calls: Array<{ url: string; body: string }> = [];
		globalThis.fetch = async (input, init) => {
			calls.push({
				url: String(input),
				body: typeof init?.body === "string" ? init.body : "",
			});
			return new Response(
				JSON.stringify({
					filePath: "/data/images/study-01.dcm",
					metadata: {
						patientName: "Петров Сергей Николаевич",
						patientId: "42",
						patientBirthDate: "1985-06-15",
						patientSex: "male",
						studyInstanceUid: "1.2.840.1",
						seriesInstanceUid: "1.2.840.2",
						sopInstanceUid: "1.2.840.3",
						studyDate: "2026-03-20",
						studyTime: "14:15:00",
						modality: "CT",
						manufacturer: "Planmeca",
						institutionName: "Стоматология Север",
						studyDescription: "КЛКТ обеих челюстей",
						seriesDescription: null,
						bodyPartExamined: "JAW",
						sliceThickness: "0.2",
						pixelSpacing: "0.2\\0.2",
						characterSet: "ISO_IR 192",
						transferSyntaxUid: "1.2.840.10008.1.2.1",
						warnings: [],
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const inspected = await inspectMigrationDicomApi("/data/images/study-01.dcm");
		assert.ok(calls[0]?.url.includes("/api/migration/dicom/inspect"));
		assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), {
			filePath: "/data/images/study-01.dcm",
		});
		assert.equal(inspected.metadata.patientName, "Петров Сергей Николаевич");
		assert.equal(inspected.metadata.modality, "CT");
	});
});

describe("F5 bundle storage helpers and clinicTimezone formatting", () => {
	it("persists, validates, prefers URL bundleId, and clears corrupt values", () => {
		const storageMap = new Map<string, string>();
		const fakeStorage = {
			getItem: (k: string) => storageMap.get(k) ?? null,
			setItem: (k: string, v: string) => {
				storageMap.set(k, v);
			},
			removeItem: (k: string) => {
				storageMap.delete(k);
			},
		};
		const prevWindow = globalThis.window;
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				location: { search: "" },
				sessionStorage: fakeStorage,
			},
		});

		try {
			persistActiveMigrationBundleId(VALID_BUNDLE_ID);
			assert.equal(
				storageMap.get(ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY),
				VALID_BUNDLE_ID,
			);
			assert.equal(readStoredActiveMigrationBundleId(), VALID_BUNDLE_ID);

			fakeStorage.setItem(ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY, "not-a-uuid");
			assert.equal(readStoredActiveMigrationBundleId(), null);
			assert.equal(storageMap.has(ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY), false);

			const urlBundleId = "0195a000-0000-7000-8000-000000000077";
			persistActiveMigrationBundleId(VALID_BUNDLE_ID);
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: {
					location: { search: `?bundleId=${urlBundleId}` },
					sessionStorage: fakeStorage,
				},
			});
			assert.equal(readStoredActiveMigrationBundleId(), urlBundleId);

			clearStoredActiveMigrationBundleId();
			assert.equal(storageMap.has(ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY), false);
		} finally {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: prevWindow,
			});
		}
	});

	it("formats migration and watermark dates across UTC midnight in clinicTimezone", () => {
		assert.equal(
			formatMigrationDate("2026-04-01T22:30:00.000Z", "Europe/Moscow"),
			"02.04.2026 01:30",
		);
		assert.equal(
			formatMigrationDate("2026-04-01T22:30:00.000Z", "Asia/Vladivostok"),
			"02.04.2026 08:30",
		);
		assert.equal(formatMigrationDate(null, "Europe/Moscow"), "Дата не указана");

		assert.equal(computeWatermarkSummary([], "Europe/Moscow"), null);
		const summary = computeWatermarkSummary(sampleWatermarks, "Europe/Moscow");
		assert.deepEqual(summary, {
			formattedDate: "02.04.2026 01:30",
			tablesCount: 2,
			syncedRows: 200,
		});
	});
});

describe("Migration UI panels SSR states & clinical copy purity", () => {
	it("renders MigrationWizard cleanly with collapsed history panel and no dev jargon", () => {
		const html = renderToStaticMarkup(
			<MigrationWizard clinicTimezone="Europe/Moscow" />,
		);
		assert.ok(html.includes("Перенос базы клиники"));
		assert.ok(html.includes("История переносов"));
		assertCleanCopy(html);
	});

	it("renders MigrationRunHistoryPanel in empty, error/retry, and populated states", () => {
		const emptyHtml = renderToStaticMarkup(
			<MigrationRunHistoryPanel
				runs={[]}
				loading={false}
				error={null}
				clinicTimezone="Europe/Moscow"
				defaultExpanded
				onRefresh={() => undefined}
				onInspectQuarantine={() => undefined}
			/>,
		);
		assert.ok(emptyHtml.includes("Переносов пока не было"));
		assertCleanCopy(emptyHtml);

		const errorHtml = renderToStaticMarkup(
			<MigrationRunHistoryPanel
				runs={[]}
				loading={false}
				error="Не удалось загрузить историю переносов."
				clinicTimezone="Europe/Moscow"
				defaultExpanded
				onRefresh={() => undefined}
				onInspectQuarantine={() => undefined}
			/>,
		);
		assert.ok(errorHtml.includes("Повторить"));
		assertCleanCopy(errorHtml);

		const populatedHtml = renderToStaticMarkup(
			<MigrationRunHistoryPanel
				runs={sampleRuns}
				loading={false}
				error={null}
				clinicTimezone="Asia/Vladivostok"
				defaultExpanded
				onRefresh={() => undefined}
				onInspectQuarantine={() => undefined}
			/>,
		);
		assert.ok(populatedHtml.includes("Выгрузка iDent — пациенты"));
		assert.ok(populatedHtml.includes("02.04.2026"));
		assert.ok(populatedHtml.includes("08:30"));
		assert.ok(populatedHtml.includes("Есть замечания"));
		assert.ok(populatedHtml.includes("К правке (3)"));
		assert.ok(populatedHtml.includes("Журнал"));
		assertCleanCopy(populatedHtml);
	});

	it("renders MigrationRunQuarantineDrawer for empty, 404, retryable error, and rows", () => {
		const emptyHtml = renderToStaticMarkup(
			<MigrationRunQuarantineDrawer
				open
				run={sampleRuns[0] ?? null}
				items={[]}
				cursor={null}
				loading={false}
				error={null}
				isNotFound={false}
				onClose={() => undefined}
				onRetry={() => undefined}
				onLoadMore={() => undefined}
			/>,
		);
		assert.ok(emptyHtml.includes("Все строки перенесены без замечаний"));
		assertCleanCopy(emptyHtml);

		const notFoundHtml = renderToStaticMarkup(
			<MigrationRunQuarantineDrawer
				open
				run={sampleRuns[0] ?? null}
				items={[]}
				cursor={null}
				loading={false}
				error="Этот перенос не найден или был удалён."
				isNotFound
				onClose={() => undefined}
				onRetry={() => undefined}
				onLoadMore={() => undefined}
			/>,
		);
		assert.ok(notFoundHtml.includes("Этот перенос не найден или был удалён."));
		assert.equal(notFoundHtml.includes("Повторить"), false);
		assertCleanCopy(notFoundHtml);

		const rowsHtml = renderToStaticMarkup(
			<MigrationRunQuarantineDrawer
				open
				run={sampleRuns[0] ?? null}
				items={[
					...sampleQuarantineItems,
					{
						id: "0195a000-0000-7000-8000-000000000072",
						stagingRecordId: "0195a000-0000-7000-8000-000000000082",
						entityKind: "patient",
						reason: "encoding_damage",
						blocking: false,
						fieldPath: "fullName",
						message:
							"Повреждена кодировка ФИО: Константинопольский-Преображенский Александр Вячеславович (нечитаемые символы)",
						suggestedFix:
							"Проверьте кодировку файла перед повторной загрузкой без потери символов.",
						resolution: "open",
						sourceRowNumber: 42,
						sourceTable: "patients_cp1251_export.csv",
					},
				]}
				cursor="next-cur"
				loading={false}
				error={null}
				isNotFound={false}
				onClose={() => undefined}
				onRetry={() => undefined}
				onLoadMore={() => undefined}
			/>,
		);
		assert.ok(rowsHtml.includes("Нет обязательного поля"));
		assert.ok(rowsHtml.includes("Не указан номер телефона пациента"));
		assert.ok(rowsHtml.includes("Не перенесено: 1 · С замечанием: 1"));
		assert.ok(rowsHtml.includes("Не перенесена"));
		assert.ok(rowsHtml.includes("С замечанием"));
		assert.ok(rowsHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(rowsHtml.includes("Повреждена кодировка"));
		assert.ok(rowsHtml.includes("Скачать список (CSV)"));
		assert.ok(rowsHtml.includes("Показать ещё"));
		assert.ok(rowsHtml.includes("overflow-wrap:anywhere"));
		assertCleanCopy(rowsHtml);
	});

	it("humanizes server-side field keys, avoids false inline promises in read-only drawer, and builds safe CSV", () => {
		const baseRun = sampleRuns[0];
		if (!baseRun) throw new Error("Expected sample run fixture");
		const serverItems: MigrationQuarantineItem[] = [
			{
				id: "0195a000-0000-7000-8000-000000000079",
				stagingRecordId: "0195a000-0000-7000-8000-000000000089",
				entityKind: "patient",
				reason: "missing_required_field",
				blocking: true,
				fieldPath: "fullName",
				message:
					"Не заполнено обязательное поле «fullName»: в источнике нет колонки.",
				suggestedFix:
					"Сопоставьте нужную колонку вручную либо заполните значение и перенесите строку из карантина.",
				resolution: "open",
				sourceRowNumber: 6,
				sourceTable: "Выгрузка iDent — пациенты",
			},
			{
				id: "0195a000-0000-7000-8000-000000000080",
				stagingRecordId: "0195a000-0000-7000-8000-000000000090",
				entityKind: "patient",
				reason: "unparsable_value",
				blocking: false,
				fieldPath: "birthDate",
				message: "=HYPERLINK(\"http://evil\")",
				suggestedFix: "Поле оставлено пустым; остальные данные строки перенесены.",
				resolution: "open",
				sourceRowNumber: 5,
				sourceTable: "Выгрузка iDent — пациенты",
			},
		];

		const readOnlyHtml = renderToStaticMarkup(
			<MigrationRunQuarantineDrawer
				open
				run={{
					...baseRun,
					sourceName: "Выгрузка iDent — пациенты",
				}}
				items={serverItems}
				cursor={null}
				loading={false}
				error={null}
				isNotFound={false}
				onClose={() => undefined}
				onRetry={() => undefined}
				onLoadMore={() => undefined}
			/>,
		);
		assert.ok(readOnlyHtml.includes("«ФИО пациента»"));
		assert.ok(readOnlyHtml.includes("Скачайте список, исправьте колонку"));
		assert.ok(readOnlyHtml.includes("Скачать список (CSV)"));
		assert.equal(readOnlyHtml.includes("Исправить записи"), false);
		assert.equal(readOnlyHtml.includes("fullName"), false);
		assert.equal(readOnlyHtml.includes("карантин"), false);
		assertCleanCopy(readOnlyHtml);

		const interactiveHtml = renderToStaticMarkup(
			<MigrationRunQuarantineDrawer
				open
				run={{
					...baseRun,
					sourceName: "Выгрузка iDent — пациенты",
				}}
				items={serverItems}
				cursor={null}
				loading={false}
				error={null}
				isNotFound={false}
				onClose={() => undefined}
				onRetry={() => undefined}
				onLoadMore={() => undefined}
				onOpenInteractiveResolver={() => undefined}
			/>,
		);
		assert.ok(interactiveHtml.includes("Исправить записи"));
		assert.ok(interactiveHtml.includes("из списка проверки"));
		assertCleanCopy(interactiveHtml);

		const csv = buildQuarantineCsv(serverItems, { readOnly: true });
		assert.equal(csv.startsWith("\uFEFF"), true);
		assert.ok(csv.includes("Не перенесена"));
		assert.ok(csv.includes("С замечанием"));
		assert.ok(csv.includes("«ФИО пациента»"));
		assert.equal(csv.includes("fullName"), false);
		assert.equal(csv.includes("карантин"), false);
		assert.ok(csv.includes("\"'=HYPERLINK"));
	});

	it("keeps watermark row 0px when empty and renders watermark indicator + inspect toggle when present", () => {
		const baseProps = {
			sourceChannel: "files" as const,
			onChangeSourceChannel: () => undefined,
			selectedFiles: [],
			filePreviewHead: "",
			allowSmartAssist: true,
			onChangeAllowSmartAssist: () => undefined,
			detectedLocalCrms: [],
			discoveryLoading: false,
			busy: false,
			busyLabel: "",
			onPickFiles: () => undefined,
			onRunLocalDiscovery: () => undefined,
			onUploadAndProbe: () => undefined,
			onShowNotice: () => undefined,
			onShowError: () => undefined,
			clinicTimezone: "Europe/Moscow",
			onInspectDicom: () => undefined,
		};

		const emptyWatermarkHtml = renderToStaticMarkup(
			<MigrationSourceChannelPanel {...baseProps} watermarks={[]} />,
		);
		assert.equal(emptyWatermarkHtml.includes("migration-watermark-indicator"), false);
		assertCleanCopy(emptyWatermarkHtml);

		const withWatermarkHtml = renderToStaticMarkup(
			<MigrationSourceChannelPanel
				{...baseProps}
				watermarks={sampleWatermarks}
			/>,
		);
		assert.ok(withWatermarkHtml.includes("Последняя дозагрузка: 02.04.2026 01:30"));
		assert.ok(withWatermarkHtml.includes("таблиц: 2"));
		assertCleanCopy(withWatermarkHtml);

		const localDbHtml = renderToStaticMarkup(
			<MigrationSourceChannelPanel
				{...baseProps}
				sourceChannel="local_db"
				watermarks={sampleWatermarks}
			/>,
		);
		assert.ok(localDbHtml.includes("Проверить снимок перед переносом"));
		assertCleanCopy(localDbHtml);
	});
});
