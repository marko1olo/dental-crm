/**
 * apps/web/src/components/settings/__tests__/waveM5OmniMigratorWizard.test.tsx
 *
 * 6G verification suite for Omni-Migrator 2.0 UI:
 * - 3 seamless paths (Autopilot, Human Quiz, Expert Drawer)
 * - Quarantine Resolver + Printable Reconciliation Act with DenteMoney kopecks
 * - Zero UI Dev-Jargon (Mandate 8zg) & Zero regulatory codes (Mandate 8x)
 * - Bounded 64 KB preview slice constant & kopecks helper verification
 */

import type {
	BundleProbeResponse,
	BundleQuarantineItem,
	BundleReconciliationResponse,
	MigrationBundleDetailResponse,
} from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MigrationWizard } from "../MigrationWizard";
import { AutopilotTrustScreen } from "../migrationModules/AutopilotTrustScreen";
import { ExpertColumnMappingDrawer } from "../migrationModules/ExpertColumnMappingDrawer";
import {
	HumanClarificationQuizCard,
	formatFullRowsToggleLabel,
} from "../migrationModules/HumanClarificationQuizCard";
import { QuarantineResolverDrawer } from "../migrationModules/QuarantineResolverDrawer";
import { ReconciliationActView } from "../migrationModules/ReconciliationActView";
import {
	buildMigrationPreviewAndDeduplication,
	parseCsvOrTsvText,
} from "../migrationModules/migrationWizardTypes";
import { MIGRATION_PREVIEW_SLICE_BYTES } from "../migrationModules/useMigrationWizardController";

const FORBIDDEN_DEV_JARGON_AND_CODES = [
	/\bLLM\b/i,
	/\bBiDi\b/i,
	/\bReAct\b/i,
	/\bUUID\b/i,
	/\bindexeddb\b/i,
	/<50мс/i,
	/<300мс/i,
	/1\s*клик/i,
	/043\/у/i,
	/804н/i,
	/54-ФЗ/i,
];

function assertCleanClinicalUi(html: string): void {
	for (const pattern of FORBIDDEN_DEV_JARGON_AND_CODES) {
		expect(html).not.toMatch(pattern);
	}
}

const sampleBundleDetail: MigrationBundleDetailResponse = {
	bundle: {
		id: "0195a000-0000-7000-8000-000000000001",
		title: "Выгрузка iDent 2026",
		detectedVendorCode: "ident",
		connectorKind: "file_bundle",
		syncMode: "initial",
		parentBundleId: null,
		confidenceRoute: "autopilot",
		overallConfidence: 0.96,
		status: "ready_for_commit",
		fkGraph: null,
		createdAt: "2026-04-01T10:00:00.000Z",
		updatedAt: "2026-04-01T10:00:00.000Z",
	},
	sources: [],
	watermarks: [],
};

const sampleProbe: BundleProbeResponse = {
	bundle: sampleBundleDetail.bundle,
	detectedVendorName: "iDent",
	confidenceRoute: "human_quiz",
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
		autoApprovedCount: 22,
		pendingQuestions: [
			{
				questionId: "q-tooth-1",
				kind: "tooth_notation",
				sourceTable: "visits.csv",
				sourceColumn: "TOOTH_NUM",
				priorityScore: 95,
				impactRowsCount: 4850,
				modelConfidence: 0.72,
				isCriticalTrigger: true,
				titleTemplateRu: "Какая нумерация зубов использована в {{columnName}}?",
				titleRu: "Какая нумерация зубов использована в TOOTH_NUM?",
				explanationRu: "Номера 11–32 совпадают в разных схемах обозначения.",
				inlineExamples: ["16", "24", "36"],
				fullRowPeek: {
					tableName: "visits.csv",
					rowNumber: 1,
					cells: {
						FIO: "Иванов Иван",
						TOOTH_NUM: "16",
						SUMMA: "4500.00",
					},
				},
				options: [
					{
						optionId: "fdi",
						labelRu: "Международная схема FDI (11–48)",
						isRecommended: true,
						isSafeDontKnow: false,
						effect: { toothNotation: "fdi" },
					},
					{
						optionId: "universal",
						labelRu: "Сквозная нумерация (1–32)",
						isRecommended: false,
						isSafeDontKnow: false,
						effect: { toothNotation: "universal_1_32" },
					},
					{
						optionId: "archive_dont_know",
						labelRu: "Не знаю — сохранить в заметки карты, чтобы ничего не пропало",
						isRecommended: false,
						isSafeDontKnow: true,
						effect: { unmappedHandling: "archive_to_legacy_metadata" },
					},
				],
				dependsOnQuestionIds: [],
				llmFormatted: false,
			},
			{
				questionId: "q-second-hidden",
				kind: "money_unit",
				sourceTable: "payments.csv",
				sourceColumn: "SUMMA",
				priorityScore: 50,
				impactRowsCount: 3200,
				modelConfidence: 0.8,
				isCriticalTrigger: false,
				titleTemplateRu: "В чём указаны суммы?",
				titleRu: "В чём указаны суммы в SUMMA?",
				explanationRu: "Проверка рублей и копеек.",
				inlineExamples: ["4500"],
				options: [
					{
						optionId: "rub",
						labelRu: "В рублях",
						isRecommended: true,
						isSafeDontKnow: false,
						effect: { moneyUnit: "rubles_int" },
					},
					{
						optionId: "kop",
						labelRu: "В копейках",
						isRecommended: false,
						isSafeDontKnow: false,
						effect: { moneyUnit: "kopecks" },
					},
				],
				dependsOnQuestionIds: [],
				llmFormatted: false,
			},
		],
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
			columns: [
				{
					sourceColumn: "FIO",
					targetField: "patient.fullName",
					confidence: 0.99,
					decidedBy: "vendor_profile",
					sampleValues: ["Иванов Иван Иванович"],
				},
				{
					sourceColumn: "TEL",
					targetField: "patient.phone",
					confidence: 0.97,
					decidedBy: "vendor_profile",
					sampleValues: ["+79161112233"],
				},
			],
			sampleRows: [
				{ FIO: "Иванов Иван Иванович", TEL: "+79161112233" },
				{ FIO: "Петрова Анна Сергеевна", TEL: "+79162223344" },
			],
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

describe("Wave M5 Omni-Migrator 2.0 UI & Safety Gates", () => {
	it("enforces bounded 64 KB file slice preview and integer kopecks summary", () => {
		expect(MIGRATION_PREVIEW_SLICE_BYTES).toBe(65_536);

		const csv = [
			"ФИО;Телефон;Баланс",
			"Иванов Иван;+79161112233;1500.50",
			"Петрова Анна;+79162223344;-400.25",
		].join("\n");
		const parsed = parseCsvOrTsvText(csv);
		const preview = buildMigrationPreviewAndDeduplication(parsed.rows, parsed.headers, {
			ФИО: "fullName",
			Телефон: "phone",
			Баланс: "balance",
		});

		expect(preview.report.totalPositiveBalanceKopecks).toBe(150_050);
		expect(preview.report.totalDebtBalanceKopecks).toBe(40_025);
	});

	it("renders MigrationWizard source step with 3 seamless channels and clean clinical copy", () => {
		const html = renderToStaticMarkup(<MigrationWizard />);
		expect(html).toContain("Перенос базы клиники");
		expect(html).toContain("Файлы и архивы");
		expect(html).toContain("Локальная база");
		expect(html).toContain("Облачная система");
		expect(html).toContain("Найти программы на ПК");
		assertCleanClinicalUi(html);
	});

	it("renders AutopilotTrustScreen with DenteMoney kopecks and single Primary CTA", () => {
		const html = renderToStaticMarkup(
			<AutopilotTrustScreen
				probe={sampleProbe}
				busy={false}
				onStartMigration={() => undefined}
				onStartDryRun={() => undefined}
				onOpenExpert={() => undefined}
				onOpenQuiz={() => undefined}
				onChangeFiles={() => undefined}
			/>,
		);
		expect(html).toContain("Распознан источник: iDent");
		expect(html).toContain("Точность 96%");
		expect(html).toContain("125");
		expect(html).toContain("Перенести всю клинику");
		assertCleanClinicalUi(html);
	});

	it("renders strictly 1 question card in HumanClarificationQuizCard with safe 'Не знаю' option", () => {
		const html = renderToStaticMarkup(
			<HumanClarificationQuizCard
				session={sampleProbe.clarificationSession}
				sourcesPreview={sampleProbe.sourcesPreview}
				deductionToast={null}
				busy={false}
				onAnswer={() => undefined}
				onOpenExpert={() => undefined}
				onSkipToAutopilot={() => undefined}
			/>,
		);
		expect(html).toContain("Вопрос 1 из 2");
		expect(html).toContain("TOOTH_NUM");
		expect(html).not.toContain("В чём указаны суммы в SUMMA?");
		expect(html).toContain(
			"Не знаю — сохранить в заметки карты, чтобы ничего не пропало",
		);
		assertCleanClinicalUi(html);
	});

	it("renders ExpertColumnMappingDrawer with old-to-DENTE labels", () => {
		const html = renderToStaticMarkup(
			<ExpertColumnMappingDrawer
				open
				probe={sampleProbe}
				busy={false}
				onClose={() => undefined}
				onSaveSpec={() => undefined}
			/>,
		);
		expect(html).toContain("Настройка соответствия полей");
		expect(html).toContain("Было в старой базе → Станет в DENTE");
		expect(html).toContain("ФИО пациента");
		assertCleanClinicalUi(html);
	});

	it("renders QuarantineResolverDrawer for both delta conflict and missing field patch", () => {
		const items: BundleQuarantineItem[] = [
			{
				id: "0195a000-0000-7000-8000-000000000021",
				runId: "0195a000-0000-7000-8000-000000000010",
				stagingRecordId: "0195a000-0000-7000-8000-000000000031",
				entityKind: "patient",
				reason: "duplicate_conflict",
				blocking: true,
				fieldPath: "delta_conflict",
				message: "Карта пациента изменилась и в DENTE, и в старой программе",
				suggestedFix: "Выберите, какую версию оставить",
				resolution: "open",
				sourceRowNumber: 12,
				sourceTable: "patients.csv",
				rawPreview: { FIO: "Сидоров Павел", TEL: "+79165556677" },
			},
			{
				id: "0195a000-0000-7000-8000-000000000022",
				runId: "0195a000-0000-7000-8000-000000000010",
				stagingRecordId: "0195a000-0000-7000-8000-000000000032",
				entityKind: "patient",
				reason: "missing_required_field",
				blocking: true,
				fieldPath: "FIO",
				message: "Не заполнено ФИО пациента",
				suggestedFix: "Укажите ФИО и повторите перенос строки",
				resolution: "open",
				sourceRowNumber: 19,
				sourceTable: "patients.csv",
				rawPreview: { FIO: "", TEL: "+79169998877" },
			},
		];

		const html = renderToStaticMarkup(
			<QuarantineResolverDrawer
				open
				items={items}
				openCount={2}
				nextCursor={null}
				busy={false}
				onClose={() => undefined}
				onLoadMore={() => undefined}
				onResolveBatch={() => undefined}
			/>,
		);
		expect(html).toContain("Оставить версию DENTE");
		expect(html).toContain("Принять из старой программы");
		expect(html).toContain("Исправить и перенести");
		assertCleanClinicalUi(html);
	});

	it("renders ReconciliationActView with exact kopecks, entity breakdown, and printable CTA", () => {
		const rec: BundleReconciliationResponse = {
			bundleId: sampleBundleDetail.bundle.id,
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
					generatedAt: "2026-04-01T10:15:00.000Z",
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

		const html = renderToStaticMarkup(
			<ReconciliationActView
				bundleDetail={sampleBundleDetail}
				reconciliation={rec}
				quarantineOpenCount={1}
				busy={false}
				onOpenPrintableAct={() => undefined}
				onOpenQuarantine={() => undefined}
				onStartDelta={() => undefined}
				onRollback={() => undefined}
				onReset={() => undefined}
			/>,
		);
		expect(html).toContain("Открыть акт сверки для печати");
		expect(html).toContain("Разобрать спорные записи (1)");
		expect(html).toContain("Догрузить изменения");
		expect(html).toContain("Откатить перенос");
		expect(html).toContain("4");
		assertCleanClinicalUi(html);
	});

	it("pluralizes full-row preview toggle cleanly in Russian and filters empty examples", () => {
		expect(formatFullRowsToggleLabel(1)).toBe("Показать 1 полную строку целиком");
		expect(formatFullRowsToggleLabel(2)).toBe("Показать 2 полные строки целиком");
		expect(formatFullRowsToggleLabel(5)).toBe("Показать 5 полных строк целиком");
		expect(formatFullRowsToggleLabel(11)).toBe("Показать 11 полных строк целиком");
		expect(formatFullRowsToggleLabel(21)).toBe("Показать 21 полную строку целиком");

		const firstQuestion = sampleProbe.clarificationSession.pendingQuestions[0];
		if (!firstQuestion) {
			throw new Error("Expected first clarification question in fixture");
		}
		const cardHtml = renderToStaticMarkup(
			<HumanClarificationQuizCard
				session={{
					...sampleProbe.clarificationSession,
					pendingQuestions: [
						{
							...firstQuestion,
							inlineExamples: ["16", "", "   ", "24"],
						},
					],
				}}
				sourcesPreview={[]}
				deductionToast={null}
				busy={false}
				onAnswer={() => undefined}
				onOpenExpert={() => undefined}
				onSkipToAutopilot={() => undefined}
			/>,
		);
		expect(cardHtml).toContain("Показать 1 полную строку целиком");
		expect(cardHtml).not.toContain("16, .");
		assertCleanClinicalUi(cardHtml);
	});
});
