import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, count, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { escapeCsvCell, generateUuidV7, shiftCalendarDay, todayDateKeyInTimeZone } from "@dental/shared";
import {
	appointments,
	cephAnalyses,
	clinics,
	dsdAestheticDesigns,
	gnathoTmjAssessments,
	labOrders,
	migrationReconciliations,
	migrationRuns,
	organizations,
	orthoActivationLogs,
	orthoTreatmentCourses,
	patientAlignerHomeCheckins,
	patientInvoices,
	patients,
	payments,
	periodontogramSites,
	periodontogramSnapshots,
	periodontogramTeeth,
	serviceCatalogItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visits,
} from "../db/schema.js";
import { decodeSourceBuffer, detectEncoding } from "../migration/encoding.js";
import { reconciliationReportCsv } from "../migration/reconcile.js";
import { registerAestheticOrthoPerioRoutes } from "../routes/aestheticOrthoPerioRoutes.js";
import { registerExpressImportRoutes } from "../routes/migrationRoutes/expressImportRoutes.js";
import { registerMigrationStatusRoutes } from "../routes/migrationRoutes/migrationStatusRoutes.js";
import { registerAlignerRoutes } from "../routes/orthodontics/alignerRoutes.js";
import { registerPatientPeriodontogramRoutes } from "../routes/periodontogram/routesPatient.js";
import { registerSiteMutationRoutes } from "../routes/periodontogram/routesMutationsSites.js";
import { registerToothMutationRoutes } from "../routes/periodontogram/routesMutationsTeeth.js";
import { authTokenSecret } from "../security/authSecret.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "z17z10Cp1251Niche6G";
const ORG_A = fixtureUuid(NS, 1);
const CLINIC_A = fixtureUuid(NS, 2);
const USER_A = fixtureUuid(NS, 3);
const PAT_A = fixtureUuid(NS, 10);
const PLAN_A = fixtureUuid(NS, 11);
const COURSE_A = fixtureUuid(NS, 12);
const RUN_A = fixtureUuid(NS, 13);
const PERIO_SNAP_A = fixtureUuid(NS, 14);
const PERIO_TOOTH_16_A = fixtureUuid(NS, 15);

const ORG_B = fixtureUuid(NS, 21);
const CLINIC_B = fixtureUuid(NS, 22);
const USER_B = fixtureUuid(NS, 23);
const PAT_B = fixtureUuid(NS, 30);
const PLAN_B = fixtureUuid(NS, 31);
const COURSE_B = fixtureUuid(NS, 32);
const RUN_B = fixtureUuid(NS, 33);
const DSD_B = fixtureUuid(NS, 34);
const CEPH_B = fixtureUuid(NS, 35);

function encodeSingleByte(text: string, encoding: "windows-1251" | "ibm866"): Buffer {
	const map = new Map<string, number>();
	const dec = new TextDecoder(encoding);
	for (let byte = 0x80; byte <= 0xff; byte += 1) {
		const ch = dec.decode(Uint8Array.of(byte));
		if (!map.has(ch)) map.set(ch, byte);
	}
	const out: number[] = [];
	for (const ch of text) {
		const code = ch.codePointAt(0) ?? 0x3f;
		if (code <= 0x7f) {
			out.push(code);
		} else {
			out.push(map.get(ch) ?? 0x3f);
		}
	}
	return Buffer.from(out);
}

describe("08X Зоны #17 и #10 — cp1251/BOM/cp866, Dry-Run, семейный телефон, CSV-инъекции и студии DSD/Gnatho/Ceph/Ortho/Perio (PG18 6G)", () => {
	let app: FastifyInstance;
	let headersA: Record<string, string>;
	let headersB: Record<string, string>;

	async function countCoreTables(orgId: string) {
		return withFixtureTenant(orgId, async (tx) => {
			const [pat] = await tx.select({ c: count() }).from(patients).where(eq(patients.organizationId, orgId));
			const [appt] = await tx.select({ c: count() }).from(appointments).where(eq(appointments.organizationId, orgId));
			const [inv] = await tx.select({ c: count() }).from(patientInvoices).where(eq(patientInvoices.organizationId, orgId));
			const [pay] = await tx.select({ c: count() }).from(payments).where(eq(payments.organizationId, orgId));
			const [svc] = await tx.select({ c: count() }).from(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, orgId));
			return {
				patients: Number(pat?.c ?? 0),
				appointments: Number(appt?.c ?? 0),
				invoices: Number(inv?.c ?? 0),
				payments: Number(pay?.c ?? 0),
				services: Number(svc?.c ?? 0),
			};
		});
	}

	async function cleanupOrg(orgId: string): Promise<void> {
		await withFixtureTenant(orgId, async (tx) => {
			const snapRows = await tx
				.select({ id: periodontogramSnapshots.id })
				.from(periodontogramSnapshots)
				.where(eq(periodontogramSnapshots.organizationId, orgId));
			const snapIds = snapRows.map((s) => s.id);
			if (snapIds.length > 0) {
				await tx.delete(periodontogramSites).where(inArray(periodontogramSites.snapshotId, snapIds));
				await tx.delete(periodontogramTeeth).where(inArray(periodontogramTeeth.snapshotId, snapIds));
			}
			await tx.delete(periodontogramSnapshots).where(eq(periodontogramSnapshots.organizationId, orgId));
			await tx.delete(patientAlignerHomeCheckins).where(eq(patientAlignerHomeCheckins.organizationId, orgId));
			await tx.delete(orthoActivationLogs).where(eq(orthoActivationLogs.organizationId, orgId));
			await tx.delete(orthoTreatmentCourses).where(eq(orthoTreatmentCourses.organizationId, orgId));
			await tx.delete(cephAnalyses).where(eq(cephAnalyses.organizationId, orgId));
			await tx.delete(gnathoTmjAssessments).where(eq(gnathoTmjAssessments.organizationId, orgId));
			await tx.delete(dsdAestheticDesigns).where(eq(dsdAestheticDesigns.organizationId, orgId));
			await tx.delete(treatmentPlanItemsNew).where(eq(treatmentPlanItemsNew.organizationId, orgId));
			await tx.delete(labOrders).where(eq(labOrders.organizationId, orgId));
			await tx.delete(treatmentPlans).where(eq(treatmentPlans.organizationId, orgId));
			await tx.delete(migrationReconciliations).where(eq(migrationReconciliations.organizationId, orgId));
			await tx.delete(migrationRuns).where(eq(migrationRuns.organizationId, orgId));
			await tx.delete(payments).where(eq(payments.organizationId, orgId));
			await tx.delete(patientInvoices).where(eq(patientInvoices.organizationId, orgId));
			await tx.delete(visits).where(eq(visits.organizationId, orgId));
			await tx.delete(appointments).where(eq(appointments.organizationId, orgId));
			await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, orgId));
			await tx.delete(patients).where(eq(patients.organizationId, orgId));
		});
	}

	before(async () => {
		app = createTenantTestApp();
		await registerExpressImportRoutes(app);
		await registerMigrationStatusRoutes(app);
		await registerAestheticOrthoPerioRoutes(app);
		await registerAlignerRoutes(app);
		await registerPatientPeriodontogramRoutes(app);
		registerToothMutationRoutes(app);
		registerSiteMutationRoutes(app);
		await app.ready();

		await cleanupOrg(ORG_A);
		await cleanupOrg(ORG_B);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Клиника А (Z17/Z10 6G)",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал Владивосток",
					timezone: "Asia/Vladivostok",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: USER_A,
					organizationId: ORG_A,
					fullName: "Владелец Клиники А",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Соколов Алексей",
				phone: "+79990001122",
				birthDate: "1990-01-15",
				status: "active",
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				doctorId: USER_A,
				title: "Протезирование А",
				name: "Протезирование А",
				status: "Draft",
				totalPrice: "1000.00",
				totalPriceKopecks: 100_000n,
			});
			await tx.insert(orthoTreatmentCourses).values({
				id: COURSE_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				doctorUserId: USER_A,
				courseType: "aligners",
				paymentModel: "lump_sum_advance",
				totalCoursePriceKopecks: 15_000_000n,
				totalPaidKopecks: 0n,
				recognizedRevenueKopecks: 0n,
				advanceBalanceKopecks: 0n,
				plannedStepsCount: 10,
				completedStepsCount: 0,
				status: "active",
			});
			await tx.insert(migrationRuns).values({
				id: RUN_A,
				organizationId: ORG_A,
				sourceName: "test_a.csv",
				sourceKind: "delimited",
				sourceFingerprint: "fp-a",
				sourceBytes: 100,
				detectedEncoding: "utf-8",
				encodingConfidence: 1,
				status: "completed",
				dryRun: false,
				sourceRows: 1,
				startedAt: new Date(),
			});
			await tx.insert(periodontogramSnapshots).values({
				id: PERIO_SNAP_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				recordedByUserId: USER_A,
				status: "draft",
				recordedAt: new Date(),
			});
			await tx.insert(periodontogramTeeth).values({
				id: PERIO_TOOTH_16_A,
				snapshotId: PERIO_SNAP_A,
				toothNumber: 16,
				isPresent: true,
				isImplant: false,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Клиника Б (Чужая, Z17/Z10 6G)",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Филиал Москва Б",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: USER_B,
					organizationId: ORG_B,
					fullName: "Владелец Клиники Б",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Чужой Пациент Б",
				phone: "+79998887766",
				birthDate: "1988-02-20",
				status: "active",
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_B,
				organizationId: ORG_B,
				patientId: PAT_B,
				doctorId: USER_B,
				title: "План Б",
				name: "План Б",
				status: "Draft",
				totalPrice: "5000.00",
				totalPriceKopecks: 500_000n,
			});
			await tx.insert(orthoTreatmentCourses).values({
				id: COURSE_B,
				organizationId: ORG_B,
				patientId: PAT_B,
				doctorUserId: USER_B,
				courseType: "aligners",
				paymentModel: "lump_sum_advance",
				totalCoursePriceKopecks: 20_000_000n,
				totalPaidKopecks: 0n,
				recognizedRevenueKopecks: 0n,
				advanceBalanceKopecks: 0n,
				plannedStepsCount: 12,
				completedStepsCount: 0,
				status: "active",
			});
			await tx.insert(migrationRuns).values({
				id: RUN_B,
				organizationId: ORG_B,
				sourceName: "secret_b.csv",
				sourceKind: "delimited",
				sourceFingerprint: "fp-b",
				sourceBytes: 200,
				detectedEncoding: "windows-1251",
				encodingConfidence: 0.9,
				status: "completed_with_quarantine",
				dryRun: false,
				sourceRows: 2,
				startedAt: new Date(),
			});
			await tx.insert(dsdAestheticDesigns).values({
				id: DSD_B,
				organizationId: ORG_B,
				patientId: PAT_B,
				createdBy: USER_B,
				sourcePhotoSlot: "smile_front",
				title: "Чужой DSD Б",
				calibrationScaleMmPerPx: "0.050000",
				interpupillaryAxisDeg: "0.000",
				toothProportionTemplate: "natural",
				targetVitaShade: "BL2",
				enamelTranslucency: "HT",
				innerLipShadowOpacity: "0.250",
				comparisonMode: "split",
				estimatedTotalKopecks: 100_000n,
				showcasePublished: false,
			});
			await tx.insert(cephAnalyses).values({
				id: CEPH_B,
				organizationId: ORG_B,
				patientId: PAT_B,
				createdBy: USER_B,
				method: "steiner",
				stage: "diagnostic",
				landmarksJson: {},
				measurementsJson: {},
			});
		});

		const clinicTokenA = signToken({ organizationId: ORG_A, clinicId: CLINIC_A }, authTokenSecret());
		const sessionA = await issueStaffSession({
			organizationId: ORG_A,
			user: {
				id: USER_A,
				fullName: "Владелец Клиники А",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		headersA = {
			"x-dente-clinic-token": clinicTokenA,
			"x-dente-staff-token": sessionA.staffToken,
			"content-type": "application/json",
		};

		const clinicTokenB = signToken({ organizationId: ORG_B, clinicId: CLINIC_B }, authTokenSecret());
		const sessionB = await issueStaffSession({
			organizationId: ORG_B,
			user: {
				id: USER_B,
				fullName: "Владелец Клиники Б",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		headersB = {
			"x-dente-clinic-token": clinicTokenB,
			"x-dente-staff-token": sessionB.staffToken,
			"content-type": "application/json",
		};
	});

	after(async () => {
		await cleanupOrg(ORG_A);
		await cleanupOrg(ORG_B);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		invalidateStaffSessionCache();
		await app.close();
	});

	test("Z17-A: декодирование Windows-1251, UTF-8 BOM и cp866 без кракозябр и отказ на U+FFFD", async () => {
		const sampleRu =
			"ФИО;Телефон;Диагноз;Сумма\n" +
			"Иванов Сергей Петрович;+7 (999) 123-45-67;Кариес дентина зуба 16;15 000,50 руб.\n" +
			"Петрова Анна Михайловна;89997654321;Пульпит хронический фиброзный;23 400,00 руб.";

		const cp1251Buf = encodeSingleByte(sampleRu, "windows-1251");
		const cp1251Det = detectEncoding(cp1251Buf);
		assert.equal(cp1251Det.encoding, "windows-1251");
		const cp1251Dec = decodeSourceBuffer(cp1251Buf);
		assert.equal(cp1251Dec.replacementCharCount, 0);
		assert.ok(cp1251Dec.text.includes("Иванов Сергей Петрович"));
		assert.ok(cp1251Dec.text.includes("Кариес дентина зуба 16"));

		const cp866Buf = encodeSingleByte(sampleRu, "ibm866");
		const cp866Det = detectEncoding(cp866Buf);
		assert.equal(cp866Det.encoding, "ibm866");
		const cp866Dec = decodeSourceBuffer(cp866Buf);
		assert.equal(cp866Dec.replacementCharCount, 0);
		assert.ok(cp866Dec.text.includes("Петрова Анна Михайловна"));

		const utf8BomBuf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(sampleRu, "utf8")]);
		const utf8Dec = decodeSourceBuffer(utf8BomBuf);
		assert.equal(utf8Dec.explicit, true);
		assert.equal(utf8Dec.text.startsWith("ФИО;"), true);

		// Повреждённый текст с U+FFFD должен отвергаться роутом экспресс-импорта с 422
		const damagedRes = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: headersA,
			payload: {
				phase: "preview",
				entityKind: "patients",
				rawText: "ФИО;Телефон\nИван\uFFFDв Сергей;+79991112233",
			},
		});
		assert.equal(damagedRes.statusCode, 422);

		// Повреждённый текст с U+FFFD в body.rows (минуя rawText) также должен возвращать 422
		const damagedRowsRes = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: headersA,
			payload: {
				phase: "preview",
				entityKind: "patients",
				rows: [{ ФИО: "Иван\uFFFDв Сергей", Телефон: "+79991112233" }],
			},
		});
		assert.equal(damagedRowsRes.statusCode, 422);
	});

	test("Z17-B: честный Dry-Run (0 записей), BOM-снятие, точные копейки '15\\u00A0000,50 ₽' vs 'abc', дедуп по телефону и сохранение семьи", async () => {
		const before = await countCoreTables(ORG_A);

		// UTF-8 BOM + кавычки + неразрывный пробел + знак рубля + битая сумма + мама и ребёнок на 1 телефоне
		const csvWithBom =
			"\uFEFFФИО;Телефон;Дата рождения;Баланс\n" +
			`"Иванова Анна Сергеевна";+7 (916) 555-01-01;1985-04-12;"15\u00A0000,50 ₽"\n` +
			`"Иванов Максим";89165550101;2018-09-01;0\n` +
			`"Ошибочный Пациент";+79165550199;1992-01-01;abc\n` +
			`;+79165550188;1995-03-03;1000\n`;

		// 1. Dry-run даже при phase:"commit" + confirm:true + dryRun:true обязан оставить COUNT(*) неизменным
		const dryRes = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: headersA,
			payload: {
				phase: "commit",
				confirm: true,
				dryRun: true,
				entityKind: "patients",
				rawText: csvWithBom,
			},
		});
		assert.equal(dryRes.statusCode, 200);
		const dryBody = dryRes.json();
		assert.equal(dryBody.phase, "preview");
		// Первая колонка очищена от BOM
		assert.equal(dryBody.detectedColumns[0].key, "ФИО");
		// Мама и ребёнок с разными ФИО/ДР на одном телефоне НЕ считаются дубликатами
		assert.equal(dryBody.duplicatesCount, 0);

		const afterDry = await countCoreTables(ORG_A);
		assert.deepEqual(afterDry, before);

		// 2. Реальный commit
		const commitCsv =
			"\uFEFFФИО;Телефон;Дата рождения;Баланс\n" +
			`"Иванова Анна Сергеевна";+7 (916) 555-01-01;1985-04-12;"15\u00A0000,50 ₽"\n` +
			`"Иванов Максим";89165550101;2018-09-01;0\n` +
			`"Ошибочный Пациент";+79165550199;1992-01-01;abc\n` +
			`;+79165550188;1995-03-03;1000\n`;

		const commitRes = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				phase: "commit",
				confirm: true,
				entityKind: "patients",
				rawText: commitCsv,
			},
		});
		assert.equal(commitRes.statusCode, 200);
		const commitBody = commitRes.json();
		assert.equal(commitBody.importedRows, 2, "Должны импортироваться и мама, и ребёнок (но не 'abc' и не пустое ФИО)");
		assert.equal(commitBody.warnings.length, 2);

		const importedRows = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ fullName: patients.fullName, phone: patients.phone, notes: patients.notes })
				.from(patients)
				.where(eq(patients.organizationId, ORG_A)),
		);
		const mom = importedRows.find((r) => r.fullName === "Иванова Анна Сергеевна");
		const child = importedRows.find((r) => r.fullName === "Иванов Максим");
		assert.ok(mom, "Мама должна быть в PG18");
		assert.ok(child, "Ребёнок на общем семейном телефоне не должен схлопнуться");
		assert.equal(mom.phone, "+79165550101");
		assert.ok(mom.notes?.includes("15\u00A0000,50"), `Ожидались точные копейки в notes, получено: ${mom.notes}`);

		// 3. Повторный импорт той же мамы с другим форматом телефона (8916... и 916...) — 0 дублей!
		const reimportRes = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				phase: "commit",
				confirm: true,
				entityKind: "patients",
				rawText: "ФИО;Телефон;Дата рождения\nИванова Анна Сергеевна;8 (916) 555-01-01;1985-04-12\nИванова Анна Сергеевна;9165550101;1985-04-12\n",
			},
		});
		assert.equal(reimportRes.statusCode, 200);
		assert.equal(reimportRes.json().importedRows, 0);
		assert.equal(reimportRes.json().skippedDuplicatesCount, 2);

		// 4. Прайс-лист: точные копейки "15 000,50 ₽" -> 1500050n, "abc" и "-100" в warnings
		const priceRes = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				phase: "commit",
				confirm: true,
				entityKind: "price_list",
				rawText:
					"Код;Услуга;Цена\n" +
					`S-101;Коронка диоксид циркония;"15\u00A0000,50 ₽"\n` +
					"S-102;Плохая цена;abc\n" +
					"S-103;Отрицательная цена;-500\n",
			},
		});
		assert.equal(priceRes.statusCode, 200);
		const priceBody = priceRes.json();
		assert.equal(priceBody.importedRows, 1);
		assert.equal(priceBody.warnings.length, 2);

		const [crown] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ priceKopecks: serviceCatalogItems.priceKopecks })
				.from(serviceCatalogItems)
				.where(and(eq(serviceCatalogItems.organizationId, ORG_A), eq(serviceCatalogItems.code, "S-101"))),
		);
		assert.equal(crown?.priceKopecks, 1_500_050n);
	});

	test("Z17-C: CSV Formula Injection нейтрализация и BOLA 404 на чужой runId карантина", async () => {
		const csv = reconciliationReportCsv({
			runId: RUN_A,
			generatedAt: "2026-12-25T10:00:00.000Z",
			balanced: false,
			checks: [
				{
					id: "chk-1",
					title: "=CMD|' /C calc'!A0",
					expected: "-150.00",
					actual: "@SUM(1+1)",
					passed: false,
					detail: "+1+1",
				},
			],
			entityBreakdown: [],
			sourceMoneyTotalRub: null,
			loadedMoneyTotalRub: null,
			quarantinedMoneyTotalRub: null,
		});
		assert.ok(csv.includes("'=CMD|"), "Формула '=' обязана быть экранирована");
		assert.ok(csv.includes("'@SUM(1+1)"), "Формула '@' обязана быть экранирована");
		assert.ok(csv.includes("'+1+1"), "Формула '+' обязана быть экранирована");
		assert.ok(csv.includes("-150.00"), "Отрицательные деньги должны сохраняться");
		assert.equal(escapeCsvCell("-150.00", { delimiter: ";" }), "-150.00");

		// BOLA: организация А запрашивает карантин чужого runId (RUN_B из ORG_B) -> строго 404!
		const foreignQuarRes = await app.inject({
			method: "GET",
			url: `/api/migration/runs/${RUN_B}/quarantine`,
			headers: headersA,
		});
		assert.equal(foreignQuarRes.statusCode, 404);

		// Свой runId -> 200
		const ownQuarRes = await app.inject({
			method: "GET",
			url: `/api/migration/runs/${RUN_A}/quarantine`,
			headers: headersA,
		});
		assert.equal(ownQuarRes.statusCode, 200);
	});

	test("Z10-A: DSD и Ceph — запрет тихого INSERT при чужом id (404) и точные BIGINT копейки при экспорте DSD", async () => {
		// DSD: попытка обновить чужой DSD_B через ORG_A/PAT_A -> строго 404 (0 новых строк!)
		const dsdForeignRes = await app.inject({
			method: "POST",
			url: `/api/aesthetic/dsd/patients/${PAT_A}/designs`,
			headers: headersA,
			payload: {
				id: DSD_B,
				calibrationScaleMmPerPx: 0.05,
				title: "Попытка подмены",
			},
		});
		assert.equal(dsdForeignRes.statusCode, 404);

		// DSD: реальный create + export в labOrder и treatmentPlan с точными копейками (6 * 35000.33 = 210001.98)
		const dsdCreateRes = await app.inject({
			method: "POST",
			url: `/api/aesthetic/dsd/patients/${PAT_A}/designs`,
			headers: headersA,
			payload: {
				calibrationScaleMmPerPx: 0.05,
				title: "Керамические виниры 13-23",
			},
		});
		assert.equal(dsdCreateRes.statusCode, 201);
		const dsdId = dsdCreateRes.json().data.id as string;

		const dsdExportRes = await app.inject({
			method: "POST",
			url: `/api/aesthetic/dsd/patients/${PAT_A}/export-lab-plan`,
			headers: headersA,
			payload: {
				designId: dsdId,
				unitCount: 6,
				unitPriceKopecks: 3_500_033,
				teethRange: "13-23",
			},
		});
		assert.equal(dsdExportRes.statusCode, 201);
		const exported = dsdExportRes.json().data;
		assert.equal(exported.treatmentPlan.totalPrice, "210001.98");
		assert.equal(BigInt(exported.labOrder.priceKopecks), 21_000_198n);
		assert.match(exported.labOrder.orderNumber, /^DSD-[0-9A-F]{8}$/);

		// Ceph: попытка обновить чужой CEPH_B через ORG_A/PAT_A -> строго 404!
		const cephForeignRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/ceph-analyses`,
			headers: headersA,
			payload: {
				id: CEPH_B,
				method: "steiner",
				stage: "diagnostic",
			},
		});
		assert.equal(cephForeignRes.statusCode, 404);

		// Валидный Ceph save
		const cephOkRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/ceph-analyses`,
			headers: headersA,
			payload: {
				method: "steiner",
				stage: "diagnostic",
				rulerMmPerPx: 0.12,
			},
		});
		assert.equal(cephOkRes.statusCode, 201);
		assert.ok(cephOkRes.json().data.analysis.id);
	});

	test("Z10-B: Gnathology BOLA до вставки labOrder (404, 0 сирот!), точные копейки и Ortho courseId BOLA", async () => {
		const labCountBefore = await withFixtureTenant(ORG_A, async (tx) => {
			const [r] = await tx.select({ c: count() }).from(labOrders).where(eq(labOrders.organizationId, ORG_A));
			return Number(r?.c ?? 0);
		});

		// Попытка прикрепить сплинт-заказ к чужому плану PLAN_B -> строго 404 и 0 созданных labOrders!
		const gnathoBolaRes = await app.inject({
			method: "POST",
			url: `/api/gnathology/patients/${PAT_A}/assessments`,
			headers: headersA,
			payload: {
				vasPainScore: 4,
				maxOpeningMm: 38,
				splintType: "michigan",
				splintFeeKopecks: 2_500_050,
				createSplintLabOrder: true,
				attachToProstheticPlanId: PLAN_B,
			},
		});
		assert.equal(gnathoBolaRes.statusCode, 404);

		const labCountAfterBola = await withFixtureTenant(ORG_A, async (tx) => {
			const [r] = await tx.select({ c: count() }).from(labOrders).where(eq(labOrders.organizationId, ORG_A));
			return Number(r?.c ?? 0);
		});
		assert.equal(labCountAfterBola, labCountBefore, "При чужом плане лечения labOrder НЕ должен создаваться!");

		// Валидное прикрепление сплинта к своему плану PLAN_A (1000.00 + 25000.50 = 26000.50)
		const gnathoOkRes = await app.inject({
			method: "POST",
			url: `/api/gnathology/patients/${PAT_A}/assessments`,
			headers: headersA,
			payload: {
				vasPainScore: 3,
				maxOpeningMm: 42.5,
				splintType: "michigan",
				splintFeeKopecks: 2_500_050,
				createSplintLabOrder: true,
				attachToProstheticPlanId: PLAN_A,
			},
		});
		assert.equal(gnathoOkRes.statusCode, 201);
		const [updatedPlan] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ totalPrice: treatmentPlans.totalPrice, totalPriceKopecks: treatmentPlans.totalPriceKopecks })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_A)),
		);
		assert.equal(Number(updatedPlan?.totalPrice), 26000.5);
		assert.equal(updatedPlan?.totalPriceKopecks, 2_600_050n);

		// Ortho activation: чужой COURSE_B -> строго 404!
		const orthoForeignRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/activations`,
			headers: headersA,
			payload: {
				courseId: COURSE_B,
				arch: "both",
			},
		});
		assert.equal(orthoForeignRes.statusCode, 404);

		// Ortho activation: свой COURSE_A -> 201
		const orthoOkRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/activations`,
			headers: headersA,
			payload: {
				courseId: COURSE_A,
				arch: "upper",
				upperWireSpec: "0.014 NiTi",
				milestoneFeeKopecks: 400_050,
			},
		});
		assert.equal(orthoOkRes.statusCode, 201);
		assert.equal(BigInt(orthoOkRes.json().data.activation.milestoneFeeKopecks), 400_050n);

		// Aligner issue-set: использует реальный часовой пояс клиники (Asia/Vladivostok)
		const alignerRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/aligners/issue-set`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				alignerCount: 2,
				wearDaysPerAligner: 14,
				totalAligners: 20,
			},
		});
		assert.equal(alignerRes.statusCode, 200);
		const expectedNext = shiftCalendarDay(todayDateKeyInTimeZone("Asia/Vladivostok"), 28);
		assert.equal(alignerRes.json().nextVisitRecommendedDate, expectedNext);
	});

	test("Z10-C: Periodontogram строгая валидация FDI номера зуба (отказ '36abc' / 99 / 19) и валидный сайт", async () => {
		for (const badTooth of ["36abc", "99", "19", "0", "-5"]) {
			const badSiteRes = await app.inject({
				method: "PATCH",
				url: `/api/periodontogram/snapshots/${PERIO_SNAP_A}/teeth/${badTooth}/sites/MV`,
				headers: headersA,
				payload: { probingDepthMm: 3, bleedingOnProbing: false },
			});
			assert.equal(badSiteRes.statusCode, 400, `Ожидался 400 для невалидного зуба "${badTooth}"`);

			const badToothRes = await app.inject({
				method: "PATCH",
				url: `/api/periodontogram/snapshots/${PERIO_SNAP_A}/teeth/${badTooth}`,
				headers: headersA,
				payload: { mobility: 1 },
			});
			assert.equal(badToothRes.statusCode, 400, `Ожидался 400 для зуба "${badTooth}"`);
		}

		// Валидный зуб 16 -> 200 и запись в PG18
		const okSiteRes = await app.inject({
			method: "PATCH",
			url: `/api/periodontogram/snapshots/${PERIO_SNAP_A}/teeth/16/sites/MV`,
			headers: headersA,
			payload: { probingDepthMm: 4, bleedingOnProbing: true },
		});
		assert.equal(okSiteRes.statusCode, 200);
		assert.equal(okSiteRes.json().data.probingDepthMm, 4);
		assert.equal(okSiteRes.json().data.bleedingOnProbing, true);

		// BOLA: чужая клиника Б не может менять снапшот клиники А -> 404
		const foreignPerioRes = await app.inject({
			method: "PATCH",
			url: `/api/periodontogram/snapshots/${PERIO_SNAP_A}/teeth/16/sites/MV`,
			headers: headersB,
			payload: { probingDepthMm: 9 },
		});
		assert.equal(foreignPerioRes.statusCode, 404);
	});
});
