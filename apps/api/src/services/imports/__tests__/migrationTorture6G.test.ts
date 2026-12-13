import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify from "fastify";
import { extractText, getDocumentProxy } from "unpdf";
import { eq, sql } from "drizzle-orm";
import { dbRaw } from "../../../db/client.js";
import { organizations, patients } from "../../../db/schema.js";
import { registerImportRoutes } from "../../../routes/imports.js";
import { authTokenSecret } from "../../../security/authSecret.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import {
	type DirtyMisRawPatient,
	type DirtyMisRawPriceItem,
	type DirtyMisRawTreatmentPlan,
	type DirtyMisRawVisit,
	buildDryRunReconciliationFromSanitized,
	buildDryRunReconciliationPdfBuffer,
	buildDryRunReconciliationReport,
	buildTrojanAuditPdfBuffer,
	buildTrojanRevenueAuditFromSanitized,
	parseDirtyMoneyToKopecks,
	sanitizeDateValue,
	sanitizeDirtyMisExport,
	sanitizePhoneValue,
	sanitizeToothCode,
} from "../index.js";

function encodeWindows1251(text: string): Buffer {
	const decoder = new TextDecoder("windows-1251");
	const reverseMap = new Map<number, number>();
	for (let b = 0x80; b <= 0xff; b += 1) {
		const ch = decoder.decode(Uint8Array.of(b));
		const cp = ch.codePointAt(0);
		if (cp !== undefined && !reverseMap.has(cp)) reverseMap.set(cp, b);
	}
	const bytes: number[] = [];
	for (const ch of text) {
		const cp = ch.codePointAt(0) ?? 0x3f;
		bytes.push(cp <= 0x7f ? cp : (reverseMap.get(cp) ?? 0x3f));
	}
	return Buffer.from(bytes);
}

function buildDirty500PatientsDataset(): {
	patients: DirtyMisRawPatient[];
	visits: DirtyMisRawVisit[];
	treatmentPlans: DirtyMisRawTreatmentPlan[];
	priceList: DirtyMisRawPriceItem[];
	expectedAdvancesKopecks: bigint;
	expectedDebtsKopecks: bigint;
} {
	const rawPatients: DirtyMisRawPatient[] = [];
	const visits: DirtyMisRawVisit[] = [];
	const treatmentPlans: DirtyMisRawTreatmentPlan[] = [];
	let expectedAdvancesKopecks = 0n;
	let expectedDebtsKopecks = 0n;

	const phoneFormats = [
		(n: number) => `8 (916) 100-${String(Math.floor(n / 100)).padStart(2, "0")}-${String(n % 100).padStart(2, "0")}`,
		(n: number) => `+7-916-200-${String(Math.floor(n / 100)).padStart(2, "0")}-${String(n % 100).padStart(2, "0")}`,
		(n: number) => `916300${String(n).padStart(4, "0")}`,
		(n: number) => `7916400${String(n).padStart(4, "0")}`,
		(n: number) => `+7 (916) 500-${String(Math.floor(n / 100)).padStart(2, "0")}-${String(n % 100).padStart(2, "0")} доб. ${100 + (n % 50)}`,
		(n: number) => `8916600${String(n).padStart(4, "0")}, +7 926 700-${String(Math.floor(n / 100)).padStart(2, "0")}-${String(n % 100).padStart(2, "0")}`,
	];

	const dateFormats = [
		"15.04.24",
		"2024/4/5",
		31152, // Excel serial 1985-04-15
		"1991-08-22",
		"31.02.1990", // битая дата
		"2099-05-01", // будущая дата рождения
	];

	// 470 уникальных пациентов + 30 намеренных дублей = 500 строк
	for (let i = 0; i < 470; i += 1) {
		const extId = `ID-PAT-${String(i + 1).padStart(4, "0")}`;
		const phoneFn = phoneFormats[i % phoneFormats.length]!;
		const phone = i % 25 === 0 ? "нет телефона" : phoneFn(i + 1);
		const birthDate = dateFormats[i % dateFormats.length]!;
		const email = i % 19 === 0 ? "broken@@mail,ru" : `patient${i + 1}@clinic-mail.ru`;
		const dirtyName =
			i % 15 === 0
				? `  ПАЦИЕНТ:  ИВАНОВ_${i + 1}   ПЁТР!! [VIP]  `
				: `Пациент${i + 1} Алексей Сергеевич`;

		let balance: string | undefined;
		let advance: string | undefined;
		let debt: string | undefined;
		let alreadyFiscalized: boolean | undefined;

		if (i % 4 === 0) {
			const kop = BigInt((i + 1) * 1000 + 37);
			expectedAdvancesKopecks += kop;
			const rubStr = `${Math.floor(Number(kop) / 100)},${String(Number(kop) % 100).padStart(2, "0")} ₽`;
			advance = rubStr;
			alreadyFiscalized = i % 8 === 0 ? false : true;
		} else if (i % 4 === 1) {
			const kop = BigInt((i + 1) * 500 + 19);
			expectedDebtsKopecks += kop;
			const rubStr = `(${Math.floor(Number(kop) / 100)},${String(Number(kop) % 100).padStart(2, "0")})`;
			balance = rubStr;
		} else {
			balance = "0,00";
		}

		rawPatients.push({
			externalId: extId,
			fullName: dirtyName,
			phone,
			birthDate,
			email,
			balance,
			advance,
			debt,
			alreadyFiscalized,
			notes:
				i === 1
					? `{\\rtf1\\ansi\\ansicpg1251 Жалоба на зуб 36.\\par ${"А".repeat(4200)}}`
					: "Плановый осмотр",
		});

		if (i < 120) {
			const isLost = i < 40;
			const visitDate = isLost ? (i < 20 ? "2024-01-10" : "2026-03-15") : "2026-11-01";
			visits.push({
				externalId: `VIS-${i + 1}`,
				patientRef: extId,
				doctorName: i % 10 === 0 ? "Удалённый врач 99" : "Д-р Соколова М.А.",
				date: visitDate,
				status: i % 12 === 0 ? "no_show" : "completed",
				tooth: i % 7 === 0 ? "JU" : i % 11 === 0 ? "99" : "36",
				amount: "4 500,00 ₽",
				paid: "4 500,00 ₽",
			});
		}

		if (i < 25) {
			treatmentPlans.push({
				externalId: `PLN-${i + 1}`,
				patientRef: extId,
				title: `Имплантация и коронка №${i + 1}`,
				status: i < 20 ? "active" : "completed",
				tooth: "46",
				planned: "45 000,00",
				paid: "15 000,00",
				createdAt: "2026-08-10",
			});
		}
	}

	// Добавляем 30 дублей с авансами и долгами — деньги НЕ должны теряться при слиянии!
	for (let d = 0; d < 30; d += 1) {
		const basePat = rawPatients[d]!;
		const extraAdvKop = 12345n;
		const extraDebtKop = 6789n;
		expectedAdvancesKopecks += extraAdvKop;
		expectedDebtsKopecks += extraDebtKop;
		rawPatients.push({
			externalId: `DUP-${d + 1}`,
			fullName: basePat.fullName,
			phone: basePat.phone,
			birthDate: basePat.birthDate,
			advance: "123,45 ₽",
			debt: "-67,89",
			alreadyFiscalized: true,
			notes: "Дубль карты из второго филиала",
		});
	}

	const priceList: DirtyMisRawPriceItem[] = [
		{ code: "SRV-1", title: "Профгигиена AirFlow", price: "5 500,00 ₽" },
		{ code: "SRV-1", title: "Профгигиена AirFlow", price: "5 500,00 ₽" }, // дубль
		{ code: "SRV-2", title: "Некорректная позиция", price: "-300,00" }, // минус
	];

	return {
		patients: rawPatients,
		visits,
		treatmentPlans,
		priceList,
		expectedAdvancesKopecks,
		expectedDebtsKopecks,
	};
}

describe("H-27 Migration Torture Engine (W54 + W56) — 6G Suite", () => {
	test("1. Field sanitizers handle 6+ phone formats, broken dates, Excel serials, FDI/jaw teeth, and BIGINT money", () => {
		const p1 = sanitizePhoneValue("8 (916) 123-45-67");
		const p2 = sanitizePhoneValue("+7-916-123-45-67");
		const p3 = sanitizePhoneValue("9161234567");
		const p4 = sanitizePhoneValue("79161234567");
		const p5 = sanitizePhoneValue("+7 (916) 123-45-67 доб. 204");
		const p6 = sanitizePhoneValue("89161234567; +7 (926) 555-66-77");
		const pBad = sanitizePhoneValue("нет телефона");

		assert.equal(p1.primaryPhone, "+79161234567");
		assert.equal(p2.primaryPhone, "+79161234567");
		assert.equal(p3.primaryPhone, "+79161234567");
		assert.equal(p4.primaryPhone, "+79161234567");
		assert.equal(p5.primaryPhone, "+79161234567");
		assert.equal(p5.extension, "204");
		assert.equal(p6.primaryPhone, "+79161234567");
		assert.equal(p6.secondaryPhone, "+79265556677");
		assert.equal(pBad.primaryPhone, null);
		assert.equal(pBad.hadInvalidPhone, true);

		assert.equal(sanitizeDateValue("15.04.24").dateIso, "2024-04-15");
		assert.equal(sanitizeDateValue("2024/4/5").dateIso, "2024-04-05");
		assert.equal(sanitizeDateValue(31152).dateIso, "1985-04-15");
		assert.equal(sanitizeDateValue("31.02.1990").dateIso, null);
		assert.equal(sanitizeDateValue("2099-01-01", { rejectFuture: true }).dateIso, null);

		assert.equal(sanitizeToothCode("36").toothCode, "36");
		assert.equal(sanitizeToothCode("JU").toothCode, "upper_jaw");
		assert.equal(sanitizeToothCode("99").invalid, true);

		assert.equal(parseDirtyMoneyToKopecks("12 345,67 ₽").kopecks, 1234567n);
		assert.equal(parseDirtyMoneyToKopecks("(1 500,50)").kopecks, -150050n);
		assert.equal(parseDirtyMoneyToKopecks("invalid_sum").ok, false);
	});

	test("2. Decodes cp1251 Buffer and AsyncIterable stream without readFileSync or mojibake", async () => {
		const csvText = [
			"Код;ФИО;Телефон;Дата рождения;Аванс;Фискализирован",
			"C-1;Смирнова Анна Петровна;8 (916) 777-88-99;15.04.24;1 500,50 руб.;да",
			"C-2;Козлов Иван;9167778800;1988/5/9;0,00;нет",
		].join("\r\n");
		const cp1251Buf = encodeWindows1251(csvText);

		const resBuf = await sanitizeDirtyMisExport({
			kind: "buffer",
			buffer: cp1251Buf,
			sourceName: "ident_cp1251.csv",
		});
		assert.equal(resBuf.report.detectedEncoding, "windows-1251");
		assert.equal(resBuf.patients.length, 2);
		assert.equal(resBuf.patients[0]?.fullName, "Смирнова Анна Петровна");
		assert.equal(resBuf.patients[0]?.birthDate, "2024-04-15");
		assert.equal(resBuf.patients[0]?.advanceKopecks, 150050n);
		assert.equal(resBuf.patients[0]?.migrated_advance_already_fiscalized, true);

		async function* chunkStream(): AsyncIterable<Buffer> {
			yield cp1251Buf.subarray(0, 40);
			yield cp1251Buf.subarray(40);
		}
		const resStream = await sanitizeDirtyMisExport({
			kind: "stream",
			stream: chunkStream(),
			sourceName: "stream_cp1251.csv",
		});
		assert.equal(resStream.patients.length, 2);
		assert.equal(resStream.report.sanitizedTotals.advancesKopecks, 150050n);
	});

	test("3. 500-patient Torture Dataset preserves 0n kopeck delta, merges duplicates, and blocks 1-kopeck mismatch", async () => {
		const raw = buildDirty500PatientsDataset();
		assert.equal(raw.patients.length, 500);

		const sanitized = await sanitizeDirtyMisExport({
			kind: "dataset",
			dataset: {
				sourceName: "IDENT_Torture_500",
				sourceSystem: "ident",
				clinicTimezone: "Europe/Moscow",
				knownDoctors: ["Д-р Соколова М.А."],
				patients: raw.patients,
				visits: raw.visits,
				treatmentPlans: raw.treatmentPlans,
				priceList: raw.priceList,
				imagingCount: 48,
			},
		});

		assert.equal(sanitized.report.totalInputPatients, 500);
		assert.equal(sanitized.report.duplicatesMergedCount, 30);
		assert.equal(sanitized.patients.length, 470);
		assert.ok(sanitized.report.countsByHazard.invalid_phone > 0);
		assert.ok(sanitized.report.countsByHazard.invalid_birth_date > 0);
		assert.ok(sanitized.report.countsByHazard.invalid_email > 0);
		assert.ok(sanitized.report.countsByHazard.dangling_doctor_ref > 0);
		assert.ok(sanitized.report.countsByHazard.negative_price > 0);
		assert.ok(sanitized.report.countsByHazard.duplicate_price_item > 0);
		assert.ok(sanitized.report.countsByHazard.invalid_tooth_number > 0);
		assert.ok(sanitized.report.countsByHazard.truncated_notes > 0);
		assert.ok(sanitized.report.sanitizedTotals.fiscalizedAdvancesKopecks > 0n);
		assert.ok(sanitized.report.sanitizedTotals.unfiscalizedAdvancesKopecks > 0n);

		const report = buildDryRunReconciliationFromSanitized({
			clinicName: "Стоматология Восход",
			sourceSystem: "IDENT",
			sanitized,
		});
		assert.equal(report.oldAdvancesKopecks, raw.expectedAdvancesKopecks);
		assert.equal(report.importedAdvancesKopecks, raw.expectedAdvancesKopecks);
		assert.equal(report.deltaAdvancesKopecks, 0n);
		assert.equal(report.oldDebtsKopecks, raw.expectedDebtsKopecks);
		assert.equal(report.importedDebtsKopecks, raw.expectedDebtsKopecks);
		assert.equal(report.deltaDebtsKopecks, 0n);
		assert.equal(report.canApproveCutover, true);

		// Негативный тест: потеряна ровно 1 копейка -> переключение заблокировано!
		const brokenReport = buildDryRunReconciliationReport({
			clinicName: "Стоматология Восход",
			sourceSystem: "IDENT",
			oldSnapshot: {
				advancesKopecks: raw.expectedAdvancesKopecks,
				debtsKopecks: raw.expectedDebtsKopecks,
				patientsCount: 500,
				visitsCount: 120,
				plansCount: 25,
				imagingCount: 48,
			},
			dryRunSnapshot: {
				advancesKopecks: raw.expectedAdvancesKopecks - 1n,
				debtsKopecks: raw.expectedDebtsKopecks,
				patientsCount: 470,
				visitsCount: 120,
				plansCount: 25,
				imagingCount: 48,
			},
		});
		assert.equal(brokenReport.deltaAdvancesKopecks, 1n);
		assert.equal(brokenReport.canApproveCutover, false);
		assert.ok(brokenReport.blockers.length >= 1);

		// Проверка генерации и реального парсинга кириллического PDF Акта Сверки
		const reconPdf = buildDryRunReconciliationPdfBuffer(report);
		assert.ok(reconPdf.subarray(0, 5).toString("ascii") === "%PDF-");
		assert.ok(reconPdf.toString("latin1").includes("%%EOF"));
		const reconDoc = await getDocumentProxy(new Uint8Array(reconPdf));
		assert.equal(reconDoc.numPages, 1);
		const reconExtracted = await extractText(reconDoc, { mergePages: true });
		assert.ok(reconExtracted.text.includes("АКТ СВЕРКИ ПЕРЕНОСА ДАННЫХ КЛИНИКИ"));
		assert.ok(reconExtracted.text.includes("ПЕРЕКЛЮЧЕНИЕ РАЗРЕШЕНО"));

		// Проверка 1-страничного Trojan Revenue Audit PDF + BIGINT расчёта
		const trojan = buildTrojanRevenueAuditFromSanitized({
			clinicName: "Стоматология Восход",
			sourceSystem: "IDENT",
			referenceDateIso: "2026-12-13",
			sanitized,
		});
		assert.equal(trojan.unclosedPlansCount, 20);
		assert.equal(trojan.unclosedPlansPotentialKopecks, 60_000_000n);
		assert.equal(trojan.frozenAdvancesKopecks, raw.expectedAdvancesKopecks);
		assert.equal(trojan.lostPatientsOver6MonthsCount, 40);
		assert.equal(trojan.lostPatientsOver12MonthsCount, 20);
		assert.equal(trojan.emptySlotsEstimate, 10);

		const trojanPdf = buildTrojanAuditPdfBuffer(trojan);
		assert.ok(trojanPdf.subarray(0, 5).toString("ascii") === "%PDF-");
		const trojanDoc = await getDocumentProxy(new Uint8Array(trojanPdf));
		assert.equal(trojanDoc.numPages, 1);
		const trojanExtracted = await extractText(trojanDoc, { mergePages: true });
		assert.ok(trojanExtracted.text.includes("АУДИТ СКРЫТОЙ ВЫРУЧКИ"));
		assert.ok(!trojanExtracted.text.includes("Пациент1 Алексей"));
		assert.ok(!/indexeddb|UUID|LLM/i.test(trojanExtracted.text));
	});

	describe("4. Live Fastify + PG18 FORCE RLS Torture Import Routes", () => {
		const ORG_A_ID = fixtureUuid("migrationTorture6G", 1);
		const ORG_B_ID = fixtureUuid("migrationTorture6G", 2);
		const OWNER_A_ID = fixtureUuid("migrationTorture6G", 3);
		let dbAvailable = true;

		before(async () => {
			try {
				await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
				for (const [id, name] of [
					[ORG_A_ID, "Клиника Torture А"],
					[ORG_B_ID, "Клиника Torture Б"],
				] as const) {
					await withFixtureTenant(id, async (tx) => {
						await tx
							.insert(organizations)
							.values({ id, name, clinicMode: "solo_doctor" })
							.onConflictDoNothing();
					});
				}
			} catch (err) {
				if (isDatabaseUnavailable(err)) {
					dbAvailable = false;
					return;
				}
				throw err;
			}
		});

		after(async () => {
			if (dbAvailable) {
				await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
			}
		});

		test("enforces 401 auth, 409 cutover block on 1-kopeck delta, PDF export, and PG18 tenant commit", async (t) => {
			if (!dbAvailable) return t.skip("Database not available");

			process.env.AUTH_TOKEN_SECRET =
				process.env.AUTH_TOKEN_SECRET || "test-only-synthetic-secret-32chars-min";
			const secret = authTokenSecret();
			const clinicToken = signToken({ organizationId: ORG_A_ID }, secret, 3600);
			const staffToken = signToken(
				{ organizationId: ORG_A_ID, userId: OWNER_A_ID, role: "owner" },
				secret,
				3600,
			);
			const headersA = {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": staffToken,
			};

			const app = Fastify();
			await registerImportRoutes(app);
			await app.ready();

			try {
				const unauth = await app.inject({
					method: "POST",
					url: "/api/imports/torture/dry-run",
					payload: { patients: [{ fullName: "Тест Тестов" }] },
				});
				assert.equal(unauth.statusCode, 401);

				const payload = {
					clinicName: "Клиника Восход",
					sourceName: "ident_live.json",
					sourceSystem: "ident" as const,
					patients: [
						{ externalId: "P-1", fullName: "Волков Олег Игоревич", phone: "8 (916) 111-22-33", birthDate: "15.04.24", advance: "2 500,00 ₽" },
						{ externalId: "P-2", fullName: "Волков Олег Игоревич", phone: "+79161112233", advance: "500,00 ₽" },
					],
					treatmentPlans: [
						{ externalId: "TP-1", patientRef: "P-1", title: "Коронка цирконий", status: "active", planned: "30000", paid: "10000" },
					],
				};

				const dryRes = await app.inject({
					method: "POST",
					url: "/api/imports/torture/dry-run",
					headers: headersA,
					payload,
				});
				assert.equal(dryRes.statusCode, 200, dryRes.body);
				const dryJson = dryRes.json();
				assert.equal(dryJson.reconciliation.deltaAdvancesKopecks, "0");
				assert.equal(dryJson.reconciliation.importedAdvancesKopecks, "300000");
				assert.equal(dryJson.reconciliation.canApproveCutover, true);

				const pdfReconRes = await app.inject({
					method: "POST",
					url: "/api/imports/torture/reconciliation.pdf",
					headers: headersA,
					payload,
				});
				assert.equal(pdfReconRes.statusCode, 200);
				assert.equal(pdfReconRes.headers["content-type"], "application/pdf");
				assert.ok(pdfReconRes.rawPayload.toString("ascii", 0, 5) === "%PDF-");

				const pdfAuditRes = await app.inject({
					method: "POST",
					url: "/api/imports/torture/revenue-audit.pdf",
					headers: headersA,
					payload,
				});
				assert.equal(pdfAuditRes.statusCode, 200);
				assert.equal(pdfAuditRes.headers["content-type"], "application/pdf");
				assert.ok(pdfAuditRes.rawPayload.toString("ascii", 0, 5) === "%PDF-");

				const blockedCommit = await app.inject({
					method: "POST",
					url: "/api/imports/torture/commit",
					headers: headersA,
					payload: { ...payload, expectedOldAdvancesKopecks: "300001" },
				});
				assert.equal(blockedCommit.statusCode, 409, blockedCommit.body);

				const okCommit = await app.inject({
					method: "POST",
					url: "/api/imports/torture/commit",
					headers: headersA,
					payload,
				});
				assert.equal(okCommit.statusCode, 200, okCommit.body);
				assert.equal(okCommit.json().importedCount, 1);

				await dbRaw.transaction(async (tx) => {
					await tx.execute(sql`SELECT set_config('app.current_tenant', ${ORG_B_ID}, true)`);
					await tx.execute(sql`SELECT set_config('app.superuser_bypass', 'off', true)`);
					await tx.execute(sql`SET LOCAL ROLE dente_rls_tester`);
					const leaked = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(eq(patients.organizationId, ORG_A_ID));
					assert.equal(leaked.length, 0);
				});
			} finally {
				await app.close();
			}
		});
	});
});
