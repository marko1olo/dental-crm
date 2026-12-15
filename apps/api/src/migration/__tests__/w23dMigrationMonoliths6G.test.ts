import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { describe, test } from "node:test";
import type {
	MigrationColumnMapping,
	MigrationEntityKind,
	MigrationReconciliationReport,
	MigrationTargetField,
} from "@dental/shared";
import {
	parseJsonSource,
	parseXmlSource,
	streamJsonSourceBatches,
	streamXmlSourceBatches,
} from "../parsers/structured.js";
import type { StructuredStreamBatch } from "../parsers/structured.js";
import {
	buildBundleReconciliationHtml,
	reconciliationReportCsv,
} from "../reconcile.js";
import {
	aggregateBundleReconciliations,
	parseBigIntText,
	parseNormalizedPaymentKopecks,
} from "../reconcileModules/reconcileBundleAgg.pure.js";
import {
	buildRunReconciliationChecks,
	summarizeEntityBreakdown,
} from "../reconcileModules/reconcileChecks.pure.js";
import { formatBigIntKopecksRu } from "../reconcileModules/reconcileFormatters.pure.js";
import type {
	EntityTallyMap,
	MoneyAndBalancesTotals,
	ReconcileInput,
} from "../reconcileModules/reconcileTypes.js";
import { latestCalendarDateOnEarth, transformRow } from "../rowTransform.js";
import { isRequiredField, requiredFieldsFor } from "../rowTransformModules/rowDomainRules.pure.js";

function mapCol(
	sourceColumn: string,
	targetField: MigrationTargetField,
): MigrationColumnMapping {
	return {
		sourceColumn,
		targetField,
		confidence: 1,
		decidedBy: "deterministic",
		rationale: "",
		sampleValues: [],
	};
}

function chunkedReadable(text: string, chunkSize: number): Readable {
	const buf = Buffer.from(text, "utf8");
	return Readable.from(
		(async function* () {
			for (let i = 0; i < buf.byteLength; i += chunkSize) {
				yield buf.subarray(i, i + chunkSize);
			}
		})(),
	);
}

describe("W23-D: parsers/structured (JSON / JSONL / XML)", () => {
	test("parseJsonSource extracts nested arrays, handles JSONL broken lines, and rejects truncated JSON", () => {
		const nested = parseJsonSource(
			JSON.stringify({
				meta: { page: 1 },
				data: {
					patients: [
						{ id: 1, fio: "Иванов И.", phones: ["89001112233", "89161112233"] },
						{ id: 2, fio: "Петрова М.", contacts: { email: "m@clinic.ru" } },
					],
				},
			}),
		);
		assert.equal(nested.recordPath, "data.patients");
		assert.equal(nested.rows.length, 2);
		assert.ok(nested.columns.includes("contacts.email"));
		assert.equal(
			nested.rows[0]?.[nested.columns.indexOf("phones")],
			"89001112233; 89161112233",
		);

		const jsonl = [
			'{"fio":"Первый","sum":"100"}',
			"{broken json}",
			'{"fio":"Второй","sum":"200"}',
		].join("\n");
		const jsonlParsed = parseJsonSource(jsonl);
		assert.equal(jsonlParsed.rows.length, 2);
		assert.ok(jsonlParsed.warnings.some((w) => w.includes("не разобраны")));

		assert.throws(() => parseJsonSource('{"a":[1,'), /JSON не разобран/);
		assert.ok(parseJsonSource("   ").warnings[0]?.includes("пуст"));
	});

	test("streamJsonSourceBatches streams nested JSON arrays and JSONL across small chunks with maxRows cap", async () => {
		const payload = JSON.stringify({
			response: {
				items: [
					{ id: "1", fio: "Абрамов А." },
					{ id: "2", fio: "Борисов Б." },
					{ id: "3", fio: "Волков В." },
					{ id: "4", fio: "Громов Г." },
				],
			},
		});
		const batches: StructuredStreamBatch[] = [];
		for await (const batch of streamJsonSourceBatches(chunkedReadable(payload, 11), {
			batchRows: 2,
			maxRows: 3,
		})) {
			batches.push(batch);
		}
		assert.equal(batches.reduce((acc, b) => acc + b.rows.length, 0), 3);
		assert.equal(batches[0]?.recordPath, "response.items");
		assert.equal(batches[0]?.firstRowNumber, 1);
		assert.equal(batches[1]?.firstRowNumber, 3);

		const jsonlStream = [
			'{"id":1,"name":"A"}',
			"{bad",
			'{"id":2,"name":"B"}',
			'{"id":3,"name":"C"}',
		].join("\n");
		const jsonlBatches: StructuredStreamBatch[] = [];
		for await (const batch of streamJsonSourceBatches(
			chunkedReadable(jsonlStream, 7),
			{ batchRows: 2 },
		)) {
			jsonlBatches.push(batch);
		}
		assert.equal(jsonlBatches.reduce((acc, b) => acc + b.rows.length, 0), 3);
		assert.ok(jsonlBatches.flatMap((b) => b.warnings).some((w) => w.includes("не разобраны")));
	});

	test("parseXmlSource and streamXmlSourceBatches neutralize DOCTYPE/ENTITY, guard codepoints, and preserve CDATA", async () => {
		const xml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<clinic><patients>
  <patient id="10"><fio>Соколов П.</fio><note><![CDATA[Боль <36> & кариес &#99999999;]]></note></patient>
  <patient id="11"><fio>Орлова Е.</fio><note>Осмотр</note></patient>
  <patient id="12"><fio>Тихонов Д.</fio><note>Снимок</note></patient>
</patients></clinic>`;
		const syncRes = parseXmlSource(xml);
		assert.equal(syncRes.rows.length, 3);
		assert.ok(syncRes.warnings.some((w) => w.includes("внешние сущности")));
		assert.ok(syncRes.rows[0]?.[syncRes.columns.indexOf("note")]?.includes("Боль <36>"));

		const streamBatches: StructuredStreamBatch[] = [];
		for await (const batch of streamXmlSourceBatches(chunkedReadable(xml, 19), {
			batchRows: 2,
			maxRows: 2,
		})) {
			streamBatches.push(batch);
		}
		assert.equal(streamBatches.reduce((acc, b) => acc + b.rows.length, 0), 2);
		assert.ok(streamBatches.flatMap((b) => b.warnings).some((w) => w.includes("внешние сущности")));
	});
});

describe("W23-D: reconcile & BigInt kopecks invariants", () => {
	test("parseBigIntText and parseNormalizedPaymentKopecks preserve exact BigInt precision without float * 100 drift", () => {
		assert.equal(parseBigIntText("9007199254740999"), 9007199254740999n);
		assert.equal(parseBigIntText("450050.00"), 450050n);
		assert.equal(parseBigIntText(null), 0n);

		assert.equal(parseNormalizedPaymentKopecks({ amountKopecks: "9007199254740999" }), 9007199254740999n);
		assert.equal(parseNormalizedPaymentKopecks({ amountRub: "12 500,50 ₽" }), 1250050n);
		assert.equal(parseNormalizedPaymentKopecks({ amountRub: "(3500.00)" }), -350000n);
		assert.equal(parseNormalizedPaymentKopecks({ amountRub: 19.99 }), 1999n);
		assert.equal(parseNormalizedPaymentKopecks({ amountRub: "garbage" }), 0n);
	});

	test("buildRunReconciliationChecks passes when balanced and catches 1-kopeck / 1-row discrepancies", () => {
		const byEntity: EntityTallyMap = new Map<MigrationEntityKind, {
			loaded: number; updated: number; duplicate: number; quarantined: number;
			skipped: number; ready: number; pending: number; other: number; total: number;
		}>([
			["patient", { loaded: 2, updated: 0, duplicate: 0, quarantined: 0, skipped: 0, ready: 0, pending: 0, other: 0, total: 2 }],
			["payment", { loaded: 2, updated: 0, duplicate: 0, quarantined: 1, skipped: 0, ready: 0, pending: 0, other: 0, total: 3 }],
		]);
		const { totals } = summarizeEntityBreakdown(byEntity);
		const money: MoneyAndBalancesTotals = {
			stagedKopecks: 500050n,
			loadedKopecks: 450050n,
			quarantinedKopecks: 50000n,
			loadedRefundsAbsKopecks: 50000n,
			loadedAdvancesKopecks: 100000n,
			loadedDebtsKopecks: 25000n,
			actualDbPaymentsSumKopecks: 450050n,
			actualDbRefundsAbsKopecks: 50000n,
			actualDbAdvancesKopecks: 100000n,
			actualDbDebtsKopecks: 25000n,
		};
		const input: ReconcileInput = {
			runId: "run-1",
			organizationId: "org-1",
			sourceRowsParsed: 5,
			sourceMoneyTotalKopecks: 500050,
			dryRun: false,
		};

		const cleanChecks = buildRunReconciliationChecks({
			input, byEntity, totals, orphanCount: 0, money, badIdentityCount: 0,
			imaging: { discoveredStudiesCount: 2, linkedStudiesCount: 1, unassignedStudiesCount: 1 },
			quarantineDistinct: 1,
		});
		assert.ok(cleanChecks.every((c) => c.passed));

		const brokenChecks = buildRunReconciliationChecks({
			input, byEntity, totals, orphanCount: 1,
			money: { ...money, actualDbPaymentsSumKopecks: 450049n },
			badIdentityCount: 1,
			imaging: { discoveredStudiesCount: 2, linkedStudiesCount: 1, unassignedStudiesCount: 0 },
			quarantineDistinct: 0,
		});
		const failedCodes = new Set(brokenChecks.filter((c) => !c.passed).map((c) => c.code));
		assert.ok(failedCodes.has("loaded_rows_have_target"));
		assert.ok(failedCodes.has("money_load_conservation_kopecks"));
		assert.ok(failedCodes.has("patient_identity_completeness"));
		assert.ok(failedCodes.has("imaging_integrity_check"));
		assert.ok(failedCodes.has("quarantine_has_reason"));
	});

	test("aggregateBundleReconciliations, HTML escaping, and CSV export handle BigInt and null totals", () => {
		const agg = aggregateBundleReconciliations({
			bundleId: "bundle-1",
			rows: [
				{
					runId: "run-1",
					generatedAt: new Date("2026-01-01T10:00:00Z"),
					balanced: false,
					checksJson: [],
					entityBreakdownJson: [],
					sourceMoneyTotalKopecks: 100n,
					loadedMoneyTotalKopecks: 50n,
					quarantinedMoneyTotalKopecks: 50n,
				},
				{
					runId: "run-1",
					generatedAt: new Date("2026-01-01T12:00:00Z"),
					balanced: true,
					checksJson: [{ code: "staging_completeness", title: "OK", expected: 1, actual: 1, passed: true, detail: "OK" }],
					entityBreakdownJson: [{ entityKind: "payment", sourceRows: 1, created: 1, updated: 0, duplicates: 0, quarantined: 0, skipped: 0 }],
					sourceMoneyTotalKopecks: 9007199254740999n,
					loadedMoneyTotalKopecks: 9007199254740999n,
					quarantinedMoneyTotalKopecks: 0n,
				},
			],
			runMoneyRows: [{ id: "run-1", sourceAdvancesKopecks: 100000n, sourceDebtsKopecks: 25000n }],
			stagedPaymentRows: [
				{ normalizedJson: { paymentKind: "opening_advance", amountKopecks: "100000" } },
				{ normalizedJson: { paymentKind: "opening_debt", amountRub: "250,00" } },
			],
		});

		assert.equal(agg.balanced, true);
		assert.equal(agg.sourceMoneyTotalKopecks, "9007199254740999");
		assert.equal(agg.loadedAdvancesKopecks, "100000");
		assert.equal(agg.loadedDebtsKopecks, "25000");
		assert.equal(formatBigIntKopecksRu("-1234505"), "-12 345,05 ₽");

		const html = buildBundleReconciliationHtml({
			bundleTitle: '<script>alert("xss")</script>',
			vendorName: "IDENT & Co",
			generatedAtIso: "2026-12-14T10:30:00Z",
			report: agg,
		});
		assert.equal(html.includes("<script>"), false);
		assert.ok(html.includes("&lt;script&gt;"));
		assert.ok(html.includes("IDENT &amp; Co"));

		const csvReport: MigrationReconciliationReport = {
			runId: "run-csv",
			generatedAt: "2026-12-14T10:30:00Z",
			balanced: false,
			checks: [{ code: "test", title: 'Check "A";1', expected: 10, actual: 9, passed: false, detail: "Mismatch" }],
			entityBreakdown: [],
			sourceMoneyTotalRub: null,
			loadedMoneyTotalRub: 150.5,
			quarantinedMoneyTotalRub: 0,
		};
		const csv = reconciliationReportCsv(csvReport);
		assert.ok(csv.includes('"Check ""A"";1"'));
		assert.ok(csv.includes("не определяется"));
		assert.ok(csv.includes("НЕ ПРОЙДЕНА"));
	});
});

describe("W23-D: rowTransform & domain rules", () => {
	test("transformRow handles name assembly, phone extension, concatenated notes, and legacyMetadata", () => {
		const res = transformRow({
			entityKind: "patient",
			columns: ["Фамилия", "Имя", "Отчество", "Телефон", "Прим1", "Прим2", "СНИЛС", "Тег"],
			row: ["Иванов", "Пётр", "Сергеевич", "+7 (495) 123-45-67 доб. 204", "Аллергия нет", "ДМС", "112-233-445 95", "VIP"],
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			mapping: [
				mapCol("Фамилия", "patient.lastName"),
				mapCol("Имя", "patient.firstName"),
				mapCol("Отчество", "patient.middleName"),
				mapCol("Телефон", "patient.phone"),
				mapCol("Прим1", "patient.notes"),
				mapCol("Прим2", "patient.notes"),
				mapCol("СНИЛС", "patient.snils"),
			],
		});

		assert.equal(res.issues.filter((i) => i.blocking).length, 0);
		assert.equal(res.values.fullName, "Иванов Пётр Сергеевич");
		assert.equal(res.values.phone, "+74951234567");
		assert.equal(res.values.snils, "11223344595");
		assert.ok(String(res.values.notes).includes("Добавочный номер: 204"));
		assert.ok(String(res.values.notes).includes("Прим2: ДМС"));
		assert.deepEqual(res.values.legacyMetadata, { Тег: "VIP" });
	});

	test("transformRow flags missing required fields, negative payment modes, clinical fields, and oversized rows", () => {
		assert.equal(isRequiredField("payment", "payment.amountRub"), true);
		assert.deepEqual(requiredFieldsFor("doctor"), ["doctor.fullName"]);

		const missingPatient = transformRow({
			entityKind: "patient",
			columns: ["Телефон"],
			row: ["89001112233"],
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			mapping: [mapCol("Телефон", "patient.phone")],
		});
		assert.equal(missingPatient.issues.some((i) => i.reason === "missing_required_field" && i.blocking), true);

		const debtPayment = transformRow({
			entityKind: "payment",
			columns: ["Пациент", "Сумма"],
			row: ["P-1", "-1500,25"],
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			negativeAmountSemantics: "debt",
			mapping: [mapCol("Пациент", "payment.patientRef"), mapCol("Сумма", "payment.amountKopecks")],
		});
		assert.equal(debtPayment.values.paymentKind, "debt");
		assert.equal(debtPayment.values.amountKopecks, 150025);

		const clinicalRow = transformRow({
			entityKind: "tooth_state",
			columns: ["Пациент", "Зуб", "Поверхности", "МКБ"],
			row: ["P-1", "36", "МОД", "K02.1"],
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			mapping: [
				mapCol("Пациент", "toothState.patientRef"),
				mapCol("Зуб", "toothState.toothCode"),
				mapCol("Поверхности", "toothState.surfaces"),
				mapCol("МКБ", "toothState.icd10Code"),
			],
		});
		assert.equal(clinicalRow.issues.filter((i) => i.blocking).length, 0);
		assert.equal(clinicalRow.values.toothCode, "36");
		assert.equal(clinicalRow.values.icd10Code, "K02.1");

		const oversized = transformRow({
			entityKind: "patient",
			columns: ["ФИО"],
			row: ["А".repeat(70_000)],
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			mapping: [],
		});
		assert.equal(oversized.issues[0]?.reason, "row_too_large");
		assert.equal(oversized.confidence, 0);
		assert.equal(latestCalendarDateOnEarth(new Date("2026-07-29T23:00:00.000Z")), "2026-07-30");
	});
});
