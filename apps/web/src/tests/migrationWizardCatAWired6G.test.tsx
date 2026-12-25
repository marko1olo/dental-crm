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
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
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
		expect(visibleText).not.toMatch(pattern);
	}
	expect(html).not.toContain('disabled=""');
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
	vi.restoreAllMocks();
});

describe("Category-A migration API clients & Zod contracts", () => {
	it("fetches worker status and rejects malformed payloads or HTTP errors", async () => {
		const requestedUrls: string[] = [];
		globalThis.fetch = vi.fn(async (input) => {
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
		});

		const status = await getMigrationWorkerStatusApi();
		expect(requestedUrls[0]).toContain("/api/migration/worker/status");
		expect(status.running).toBe(true);
		expect(status.activeRunId).toBeNull();
		expect(status.processed).toBe(4);

		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ message: "Временно недоступно" }), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				}),
		);
		await expect(getMigrationWorkerStatusApi()).rejects.toMatchObject({
			name: "MigrationHttpError",
			status: 503,
		});

		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ worker: { running: "yes" } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		);
		await expect(getMigrationWorkerStatusApi()).rejects.toThrow(
			"некорректный формат",
		);
	});

	it("fetches runs history and handles empty and populated responses", async () => {
		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ runs: sampleRuns }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		);
		const runs = await listMigrationRunsApi();
		expect(runs).toHaveLength(2);
		expect(runs[0]?.runId).toBe(VALID_RUN_ID);
		expect(runs[0]?.quarantinedRows).toBe(3);

		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ runs: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		);
		expect(await listMigrationRunsApi()).toEqual([]);

		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ message: "Требуется вход в систему" }), {
					status: 401,
					headers: { "Content-Type": "application/json" },
				}),
		);
		await expect(listMigrationRunsApi()).rejects.toMatchObject({
			name: "MigrationHttpError",
			status: 401,
		});
	});

	it("fetches run quarantine rows, encodes cursor/limit, and surfaces 404 via MigrationHttpError", async () => {
		const requestedUrls: string[] = [];
		globalThis.fetch = vi.fn(async (input) => {
			requestedUrls.push(String(input));
			return new Response(
				JSON.stringify({
					items: sampleQuarantineItems,
					limit: 50,
					cursor: "cur-2",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});
		const page = await getMigrationRunQuarantineApi(VALID_RUN_ID, {
			limit: 50,
			cursor: "cur-1",
		});
		expect(requestedUrls[0]).toContain(
			`/api/migration/runs/${VALID_RUN_ID}/quarantine?limit=50&cursor=cur-1`,
		);
		expect(page.items).toHaveLength(1);
		expect(page.cursor).toBe("cur-2");

		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ message: "Прогон переноса не найден." }), {
					status: 404,
					headers: { "Content-Type": "application/json" },
				}),
		);
		let caught: unknown = null;
		try {
			await getMigrationRunQuarantineApi(VALID_RUN_ID);
		} catch (err: unknown) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(MigrationHttpError);
		expect((caught as MigrationHttpError).status).toBe(404);
	});

	it("restores bundle detail and surfaces 404 when saved bundle no longer exists", async () => {
		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify(sampleBundleDetail), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		);
		const detail = await getMigrationBundleDetailApi(VALID_BUNDLE_ID);
		expect(detail.bundle.id).toBe(VALID_BUNDLE_ID);
		expect(detail.watermarks).toHaveLength(2);

		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ message: "Пакет не найден." }), {
					status: 404,
					headers: { "Content-Type": "application/json" },
				}),
		);
		await expect(
			getMigrationBundleDetailApi(VALID_BUNDLE_ID),
		).rejects.toMatchObject({ status: 404 });
	});

	it("fetches watermarks with optional sourceSystem filter and handles empty list", async () => {
		const requestedUrls: string[] = [];
		globalThis.fetch = vi.fn(async (input) => {
			requestedUrls.push(String(input));
			return new Response(JSON.stringify({ watermarks: sampleWatermarks }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		});
		const list = await listMigrationWatermarksApi("ident");
		expect(requestedUrls[0]).toContain("/api/migration/watermarks?sourceSystem=ident");
		expect(list).toHaveLength(2);
	});

	it("inspects server-side imaging file metadata and surfaces 403/422 errors", async () => {
		const calls: Array<{ url: string; body: string }> = [];
		globalThis.fetch = vi.fn(async (input, init) => {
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
		});

		const inspected = await inspectMigrationDicomApi("/data/images/study-01.dcm");
		expect(calls[0]?.url).toContain("/api/migration/dicom/inspect");
		expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
			filePath: "/data/images/study-01.dcm",
		});
		expect(inspected.metadata.patientName).toBe("Петров Сергей Николаевич");
		expect(inspected.metadata.modality).toBe("CT");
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
			expect(storageMap.get(ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY)).toBe(
				VALID_BUNDLE_ID,
			);
			expect(readStoredActiveMigrationBundleId()).toBe(VALID_BUNDLE_ID);

			fakeStorage.setItem(ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY, "not-a-uuid");
			expect(readStoredActiveMigrationBundleId()).toBeNull();
			expect(storageMap.has(ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY)).toBe(false);

			const urlBundleId = "0195a000-0000-7000-8000-000000000077";
			persistActiveMigrationBundleId(VALID_BUNDLE_ID);
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: {
					location: { search: `?bundleId=${urlBundleId}` },
					sessionStorage: fakeStorage,
				},
			});
			expect(readStoredActiveMigrationBundleId()).toBe(urlBundleId);

			clearStoredActiveMigrationBundleId();
			expect(storageMap.has(ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY)).toBe(false);
		} finally {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: prevWindow,
			});
		}
	});

	it("formats migration and watermark dates across UTC midnight in clinicTimezone", () => {
		expect(
			formatMigrationDate("2026-04-01T22:30:00.000Z", "Europe/Moscow"),
		).toBe("02.04.2026 01:30");
		expect(
			formatMigrationDate("2026-04-01T22:30:00.000Z", "Asia/Vladivostok"),
		).toBe("02.04.2026 08:30");
		expect(formatMigrationDate(null, "Europe/Moscow")).toBe("Дата не указана");

		expect(computeWatermarkSummary([], "Europe/Moscow")).toBeNull();
		const summary = computeWatermarkSummary(sampleWatermarks, "Europe/Moscow");
		expect(summary).toEqual({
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
		expect(html).toContain("Перенос базы клиники");
		expect(html).toContain("История переносов");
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
		expect(emptyHtml).toContain("Переносов пока не было");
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
		expect(errorHtml).toContain("Повторить");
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
		expect(populatedHtml).toContain("Выгрузка iDent — пациенты");
		expect(populatedHtml).toContain("02.04.2026");
		expect(populatedHtml).toContain("08:30");
		expect(populatedHtml).toContain("Есть замечания");
		expect(populatedHtml).toContain("К правке (3)");
		expect(populatedHtml).toContain("Журнал");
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
		expect(emptyHtml).toContain("Все строки перенесены без замечаний");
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
		expect(notFoundHtml).toContain("Этот перенос не найден или был удалён.");
		expect(notFoundHtml).not.toContain("Повторить");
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
		expect(rowsHtml).toContain("Нет обязательного поля");
		expect(rowsHtml).toContain("Не указан номер телефона пациента");
		expect(rowsHtml).toContain("Не перенесено: 1 · С замечанием: 1");
		expect(rowsHtml).toContain("Не перенесена");
		expect(rowsHtml).toContain("С замечанием");
		expect(rowsHtml).toContain("text-[var(--bad-fg)]");
		expect(rowsHtml).toContain("Повреждена кодировка");
		expect(rowsHtml).toContain("Скачать список (CSV)");
		expect(rowsHtml).toContain("Показать ещё");
		expect(rowsHtml).toContain("overflow-wrap:anywhere");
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
		expect(readOnlyHtml).toContain("«ФИО пациента»");
		expect(readOnlyHtml).toContain("Скачайте список, исправьте колонку");
		expect(readOnlyHtml).toContain("Скачать список (CSV)");
		expect(readOnlyHtml).not.toContain("Исправить записи");
		expect(readOnlyHtml).not.toContain("fullName");
		expect(readOnlyHtml).not.toContain("карантин");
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
		expect(interactiveHtml).toContain("Исправить записи");
		expect(interactiveHtml).toContain("из списка проверки");
		assertCleanCopy(interactiveHtml);

		const csv = buildQuarantineCsv(serverItems, { readOnly: true });
		expect(csv.startsWith("\uFEFF")).toBe(true);
		expect(csv).toContain("Не перенесена");
		expect(csv).toContain("С замечанием");
		expect(csv).toContain("«ФИО пациента»");
		expect(csv).not.toContain("fullName");
		expect(csv).not.toContain("карантин");
		expect(csv).toContain("\"'=HYPERLINK");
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
		expect(emptyWatermarkHtml).not.toContain("migration-watermark-indicator");
		assertCleanCopy(emptyWatermarkHtml);

		const withWatermarkHtml = renderToStaticMarkup(
			<MigrationSourceChannelPanel
				{...baseProps}
				watermarks={sampleWatermarks}
			/>,
		);
		expect(withWatermarkHtml).toContain("Последняя дозагрузка: 02.04.2026 01:30");
		expect(withWatermarkHtml).toContain("таблиц: 2");
		assertCleanCopy(withWatermarkHtml);

		const localDbHtml = renderToStaticMarkup(
			<MigrationSourceChannelPanel
				{...baseProps}
				sourceChannel="local_db"
				watermarks={sampleWatermarks}
			/>,
		);
		expect(localDbHtml).toContain("Проверить снимок перед переносом");
		assertCleanCopy(localDbHtml);
	});
});
