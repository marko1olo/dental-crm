import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	getClinicTodayYmd,
	getClinicWallClockParts,
	getClinicDayBoundsUtc,
} from "@dental/shared/time/clinicTime";
import { resolveDemoUser } from "../routes/auth/loginModules/pin/staffPinVerification.js";
import { seedDemoLabOrdersIfEmpty } from "../routes/lab/ordersCrudModules/labOrderSeedDb.js";
import { resolvePeriod } from "../routes/reports/reportsShared.js";
import { ZipArchiveBuilder } from "../services/bots/BotSourceExporter.js";
import {
	buildAllDenteTelegramOutboxItems,
} from "../routes/telegram/canonicalStore/telegramOutboxMessages.js";
import {
	denteTelegramBotSettings,
	inMemoryDomainState,
	type DomainState,
} from "../routes/telegram/canonicalStore/telegramRuntimeDefaults.js";
import { validateCdaParams } from "../services/cda/validator.js";
import { buildEgiszRemdSubmissionPackage } from "../services/cda/signature.js";
import { EdoDocumentError } from "../services/edo/edoModules/edoTypes.js";
import { generateUpd503Xml } from "../services/edo/edoModules/upd503Xml.pure.js";
import { OiisGatewayClient } from "../services/egisz/OiisGatewayClient.js";
import { EnterpriseData1cError } from "../services/finance/enterpriseData1cModules/enterpriseData1cTypes.js";
import { exportEnterpriseData1cInTx } from "../services/finance/enterpriseData1cModules/enterpriseData1cPgRepo.js";
import { printKktFiscalReceipt } from "../services/hardware/kktModules/kktReceiptPrinter.js";
import { dispatchCloudOrMiddlewareReceipt } from "../services/kkt/cloudFiscalProviders.js";
import { FiscalReceiptFactory } from "../services/kkt/FiscalReceiptFactory.js";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "../db/schema.js";
import type { TenantDb } from "../db/rls.js";

const ORG_ID = "01945000-0000-7000-8000-000000000101";
const PATIENT_ID = "01945000-0000-7000-8000-000000000202";
const TASK_VALID_ID = "01945000-0000-7000-8000-000000000303";
const TASK_EMPTY_PATIENT_ID = "01945000-0000-7000-8000-000000000404";

describe("Wave 4E: Nil-UUID & Fake-INN Purification Regression Suite", () => {
	it("1. dispatchCloudOrMiddlewareReceipt rejects missing organizationId and missing companyInn instead of falling back to nil UUID", async () => {
		const receipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: PATIENT_ID,
			customerContact: "patient@example.com",
			cashierFullName: "Кассир Смирнова А.В.",
			operationType: "income",
			taxationSystem: "usn_income",
			totalKopecks: 150000,
			cashKopecks: 0,
			electronicCardKopecks: 150000,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			items: [
				{
					name: "Консультация врача-стоматолога",
					priceKopecks: 150000,
					quantity: 1,
					amountKopecks: 150000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
					taxDeductionCode: "code_1_standard",
					medicalServiceCode804n: "B01.065.001",
					isUpsell: false,
					requiresAddendum: false,
					addendumConfirmed: false,
				},
			],
			isCorrection: false,
			addendumConfirmed: false,
			taxDeductionSummaryCode: "code_1_standard",
		});

		const noOrgRes = await dispatchCloudOrMiddlewareReceipt(receipt, {
			provider: "komtet_kassa",
			baseUrl: "http://127.0.0.1:65535",
			shopId: "shop-1",
			secretKey: "sec-1",
			companyInn: "7707083893",
			externalRequestId: "ext-no-org-1",
		});
		assert.equal(noOrgRes.success, false);
		assert.equal(noOrgRes.status, "hardware_offline");
		assert.equal(noOrgRes.errorCode, "CLOUD_KKT_MISSING_ORGANIZATION_ID");

		const noInnRes = await dispatchCloudOrMiddlewareReceipt(receipt, {
			provider: "komtet_kassa",
			baseUrl: "http://127.0.0.1:65535",
			organizationId: ORG_ID,
			shopId: "shop-1",
			secretKey: "sec-1",
			companyInn: "   ",
			externalRequestId: "ext-no-inn-2",
		});
		assert.equal(noInnRes.success, false);
		assert.equal(noInnRes.status, "hardware_offline");
		assert.equal(noInnRes.errorCode, "CLOUD_KKT_MISSING_COMPANY_INN");
	});

	it("2. OiisGatewayClient does not default guid to nil UUID, omits X-N3-Auth-Guid when empty, and rejects forced live EGISZ_REAL_HTTP without guid", async () => {
		const liveClient = new OiisGatewayClient({
			isSandbox: false,
			guid: "",
			baseUrl: "http://127.0.0.1:65535",
		});
		assert.equal(liveClient.getConfig().guid, "");

		const pkg = buildEgiszRemdSubmissionPackage({
			documentId: "a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d",
			documentVersion: 1,
			rawXml: '<?xml version="1.0" encoding="UTF-8"?><ClinicalDocument/>',
			doctorSignature: {
				signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQEx",
				certificateSerialNumber: "20267701001",
				certificateSubject: "Врач",
				signedAt: "2026-08-19T10:30:00.000Z",
				algorithmOid: "1.2.643.7.1.1.1.1",
			},
			clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
			patientSnils: "11223344595",
			docTypeNsiCode: "108",
		});

		const originalFetch = globalThis.fetch;
		const seenHeaders: Array<Record<string, string>> = [];
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			const h = new Headers(init?.headers);
			const obj: Record<string, string> = {};
			h.forEach((v, k) => {
				obj[k.toLowerCase()] = v;
			});
			seenHeaders.push(obj);
			return new Response(
				JSON.stringify({ transactionId: "tx-1", status: "Registered" }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const prevRealHttp = process.env.EGISZ_REAL_HTTP;
		try {
			delete process.env.EGISZ_REAL_HTTP;
			const sendNoGuidRes = await liveClient.sendRemdDocument(pkg);
			assert.equal(sendNoGuidRes.success, true);
			assert.equal(seenHeaders.length, 1);
			assert.equal(seenHeaders[0]?.["x-n3-auth-guid"], undefined);

			process.env.EGISZ_REAL_HTTP = "1";
			const sendForcedRes = await liveClient.sendRemdDocument(pkg);
			assert.equal(sendForcedRes.success, false);
			assert.equal(sendForcedRes.status, "Rejected");
			assert.equal(sendForcedRes.validationIssues?.[0]?.code, "MISSING_EGISZ_GUID");

			const statusForcedRes = await liveClient.getRemdDocumentStatus("REMD-TEST-1");
			assert.equal(statusForcedRes.status, "Error");
			assert.match(statusForcedRes.statusDescription ?? "", /EGISZ_N3_GUID/);
		} finally {
			globalThis.fetch = originalFetch;
			if (prevRealHttp !== undefined) process.env.EGISZ_REAL_HTTP = prevRealHttp;
			else delete process.env.EGISZ_REAL_HTTP;
		}

		const sandboxClient = new OiisGatewayClient({ isSandbox: true, guid: "" });
		const sandboxSendRes = await sandboxClient.sendRemdDocument(pkg);
		assert.equal(sandboxSendRes.success, true);
		assert.equal(sandboxSendRes.status, "Sent");
	});

	it("3. validateCdaParams rejects explicit empty documentId and validates clinical errors on flat preflight without nil UUID", () => {
		const res = validateCdaParams({
			docKind: "101",
			documentId: "",
			visitDate: "2026-12-14T10:00:00.000Z",
			patientId: PATIENT_ID,
			patientName: { first: "Иван", last: "Петров" },
			patientBirthDate: "1990-05-10",
			patientGender: "1",
			doctorName: { first: "Анна", last: "Соколова" },
			clinicName: "ООО Клиника",
			icd10Code: "K02.1",
			diagnosisText: "Кариес дентина",
		});
		assert.equal(res.valid, false);
		assert.ok(
			res.issues.some((issue) => issue.path === "documentId" || issue.field === "documentId"),
			`Expected validation issue for missing documentId, got: ${JSON.stringify(res.issues)}`,
		);

		const preflightClinicalRes = validateCdaParams({
			docKind: "101",
			visitDate: "2026-12-14T10:00:00.000Z",
			patientId: PATIENT_ID,
			patientName: { first: "Иван", last: "Петров" },
			patientSnils: "123-456-789 01",
			patientBirthDate: "1990-05-10",
			patientGender: "1",
			doctorName: { first: "Анна", last: "Соколова" },
			clinicName: "ООО Клиника",
			icd10Code: "K02.1",
			diagnosisText: "Кариес дентина",
		});
		assert.equal(preflightClinicalRes.valid, false);
		assert.equal(
			preflightClinicalRes.issues.some((issue) => issue.path === "documentId" || issue.field === "documentId"),
			false,
		);
		assert.ok(
			preflightClinicalRes.issues.some((issue) => issue.path === "patient.snils"),
			`Expected SNILS error after gender mapping, got: ${JSON.stringify(preflightClinicalRes.issues)}`,
		);

		// Strict gender mapping: Cyrillic/word/code accepted, garbage rejected by Zod
		for (const validGender of ["male", "female", "1", "2", "М", "Ж", "other", null] as const) {
			const gRes = validateCdaParams({
				docKind: "101",
				visitDate: "2026-12-14T10:00:00.000Z",
				patientId: PATIENT_ID,
				patientName: { first: "Иван", last: "Петров" },
				patientSnils: "123-456-789 01",
				patientBirthDate: "1990-05-10",
				patientGender: validGender,
				doctorName: { first: "Анна", last: "Соколова" },
				clinicName: "ООО Клиника",
				icd10Code: "K02.1",
				diagnosisText: "Кариес дентина",
			});
			assert.equal(gRes.valid, false);
			assert.equal(
				gRes.issues.some((i) => i.path === "patient.gender"),
				false,
				`Valid gender ${String(validGender)} must map cleanly without Zod error`,
			);
			assert.ok(
				gRes.issues.some((i) => i.path === "patient.snils"),
				`SNILS error must still surface for gender ${String(validGender)}`,
			);
		}
		for (const badGender of ["alien", 123] as unknown[]) {
			const bRes = validateCdaParams({
				docKind: "101",
				visitDate: "2026-12-14T10:00:00.000Z",
				patientId: PATIENT_ID,
				patientName: { first: "Иван", last: "Петров" },
				patientSnils: "112-233-445 95",
				patientBirthDate: "1990-05-10",
				patientGender: badGender,
				doctorName: { first: "Анна", last: "Соколова" },
				clinicName: "ООО Клиника",
				icd10Code: "K02.1",
				diagnosisText: "Кариес дентина",
			});
			assert.equal(bRes.valid, false);
			assert.ok(
				bRes.issues.some((i) => i.path === "patient.gender"),
				`Invalid gender ${String(badGender)} must be strictly rejected`,
			);
		}
	});

	it("4. buildAllDenteTelegramOutboxItems skips communication tasks lacking patientId instead of emitting nil UUID", () => {
		const customState: DomainState = {
			...inMemoryDomainState,
			communicationTasks: [
				{
					id: TASK_EMPTY_PATIENT_ID,
					organizationId: ORG_ID,
					patientId: "   ",
					appointmentId: null,
					visitId: null,
					documentId: null,
					assignedRole: "admin",
					channel: "telegram",
					intent: "appointment_confirmation",
					status: "needs_call",
					priority: "normal",
					dueAt: "2026-12-14T10:00:00.000Z",
					title: "Пустой пациент",
					body: "Задача без пациента не должна попадать в очередь отправки",
					lastEventAt: null,
					createdAt: "2026-12-14T09:00:00.000Z",
				},
				{
					id: TASK_VALID_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					appointmentId: null,
					visitId: null,
					documentId: null,
					assignedRole: "admin",
					channel: "telegram",
					intent: "appointment_confirmation",
					status: "needs_call",
					priority: "normal",
					dueAt: "2026-12-14T10:00:00.000Z",
					title: "Подтвердить визит",
					body: "Ждём вас завтра на осмотр",
					lastEventAt: null,
					createdAt: "2026-12-14T09:00:00.000Z",
				},
			],
		};

		const items = buildAllDenteTelegramOutboxItems(
			"2026-12-14T10:00:00.000Z",
			{
				settings: {
					...denteTelegramBotSettings,
					organizationId: ORG_ID,
				},
				botTokenConfigured: true,
			},
			customState,
		);

		const taskItems = items.filter((item) => item.source === "communication_task");
		assert.equal(taskItems.length, 1);
		assert.equal(taskItems[0]?.taskId, TASK_VALID_ID);
		assert.equal(taskItems[0]?.subjectId, PATIENT_ID);
		assert.equal(taskItems[0]?.patientId, PATIENT_ID);
	});

	it("5. generateUpd503Xml rejects missing buyer/seller INN instead of substituting 0000000000", () => {
		assert.throws(
			() =>
				generateUpd503Xml({
					documentFunction: "ДОП",
					documentNumber: "УПД-100",
					documentDateIso: "2026-12-14",
					seller: { kind: "legal", name: "ООО Поставщик" },
					buyer: { kind: "legal", name: "ООО Клиника", inn: "7707083893" },
					signatoryName: "Иванов И.И.",
					lines: [
						{
							name: "Пломбировочный материал",
							quantity: 1,
							unitPriceExclVatKopecks: 100000n,
							netExclVatKopecks: 100000n,
							vatRateLabel: "20%",
							vatAmountKopecks: 20000n,
							totalWithVatKopecks: 120000n,
						},
					],
				}),
			(err: unknown) =>
				err instanceof EdoDocumentError &&
				err.code === "MISSING_UPD_PARTY_INN" &&
				err.statusCode === 400,
		);

		const okXml = generateUpd503Xml({
			documentFunction: "ДОП",
			documentNumber: "УПД-101",
			documentDateIso: "2026-12-14",
			seller: { kind: "legal", name: "ООО Поставщик", inn: "7701000001" },
			buyer: { kind: "legal", name: "ООО Клиника", inn: "7707083893" },
			signatoryName: "Иванов И.И.",
			lines: [
				{
					name: "Пломбировочный материал",
					quantity: 1,
					unitPriceExclVatKopecks: 100000n,
					netExclVatKopecks: 100000n,
					vatRateLabel: "20%",
					vatAmountKopecks: 20000n,
					totalWithVatKopecks: 120000n,
				},
			],
		});
		assert.match(okXml.fileId, /^ON_NSCHFDOPPR_7707083893_7701000001_20261214_УПД-101$|^ON_NSCHFDOPPR_7707083893_7701000001_20261214_-101$/);
		assert.equal(okXml.xml.includes("0000000000"), false);
	});

	it("6. exportEnterpriseData1cInTx throws MISSING_ORGANIZATION_INN when organization has no INN", async () => {
		const fakePool = new pg.Pool({
			connectionString: "postgres://stub:stub@127.0.0.1:1/stub",
		});
		const tx: TenantDb = drizzle(fakePool, { schema });
		const executeMock = async () => ({
			rows: [{ name: "ООО Тест", inn: null, kpp: null }],
			rowCount: 1,
			command: "SELECT",
			oid: 0,
			fields: [],
		});
		Object.assign(fakePool, { query: executeMock });

		await assert.rejects(
			() =>
				exportEnterpriseData1cInTx(tx, ORG_ID, {
					startDateIso: "2026-12-14",
					endDateIso: "2026-12-14",
					anonymizePatients: true,
					includeCashOrders: false,
					includeAcquiring: false,
					includeRetailSales: false,
					includePayroll: false,
					includeReceipts: false,
				}),
			(err: unknown) =>
				err instanceof EnterpriseData1cError &&
				err.code === "MISSING_ORGANIZATION_INN" &&
				err.statusCode === 400,
		);
		await fakePool.end();
	});

	it("7. seedDemoLabOrdersIfEmpty and resolveDemoUser refuse non-demo orgs, and clinicTimezone period/zip builders avoid OS clock", async () => {
		let queryCount = 0;
		const fakePool = new pg.Pool({
			connectionString: "postgres://stub:stub@127.0.0.1:1/stub",
		});
		Object.assign(fakePool, {
			query: async () => {
				queryCount += 1;
				return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
			},
		});
		const tx: TenantDb = drizzle(fakePool, { schema });

		await seedDemoLabOrdersIfEmpty(tx, ORG_ID);
		assert.equal(queryCount, 0, "seedDemoLabOrdersIfEmpty must short-circuit before touching DB for real org");
		await fakePool.end();

		assert.equal(resolveDemoUser(ORG_ID), undefined);

		const dayPeriod = resolvePeriod({ period: "day" }, "Asia/Vladivostok");
		assert.equal(dayPeriod.ok, true);
		if (dayPeriod.ok) {
			assert.ok(dayPeriod.to.getTime() - dayPeriod.from.getTime() >= 86_399_000);
		}

		const zip = new ZipArchiveBuilder();
		zip.addFile("index.js", "console.log('ok');");
		const buf = zip.build("Asia/Vladivostok");
		assert.equal(buf.readUInt32LE(0), 0x04034b50);
	});

	it("8. Year-boundary 2026-12-31T21:30:00.000Z resolves to 2027-01-01 in Europe/Moscow & Asia/Vladivostok and kkm_server rejects missing companyInn", async () => {
		const midnightBorder = new Date("2026-12-31T21:30:00.000Z");
		assert.equal(getClinicTodayYmd("Europe/Moscow", midnightBorder), "2027-01-01");
		assert.equal(getClinicTodayYmd("Asia/Vladivostok", midnightBorder), "2027-01-01");
		assert.equal(getClinicTodayYmd("UTC", midnightBorder), "2026-12-31");

		const mskWall = getClinicWallClockParts(midnightBorder, "Europe/Moscow");
		assert.equal(mskWall.year, 2027);
		assert.equal(mskWall.month, 1);
		assert.equal(mskWall.day, 1);
		assert.equal(mskWall.hour, 0);

		const vvoWall = getClinicWallClockParts(midnightBorder, "Asia/Vladivostok");
		assert.equal(vvoWall.year, 2027);
		assert.equal(vvoWall.hour, 7);

		const bounds = getClinicDayBoundsUtc("2027-01-01", "Europe/Moscow");
		assert.equal(bounds.startUtc.toISOString(), "2026-12-31T21:00:00.000Z");
		assert.equal(bounds.endUtc.toISOString(), "2027-01-01T21:00:00.000Z");

		const receipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: PATIENT_ID,
			customerContact: "patient@example.com",
			cashierFullName: "Кассир Смирнова А.В.",
			operationType: "income",
			taxationSystem: "usn_income",
			totalKopecks: 150000,
			cashKopecks: 150000,
			electronicCardKopecks: 0,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			items: [
				{
					name: "Осмотр полости рта",
					priceKopecks: 150000,
					quantity: 1,
					amountKopecks: 150000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
					taxDeductionCode: "code_1_standard",
					medicalServiceCode804n: "B01.065.001",
					isUpsell: false,
					requiresAddendum: false,
					addendumConfirmed: false,
				},
			],
			isCorrection: false,
			addendumConfirmed: false,
			taxDeductionSummaryCode: "code_1_standard",
		});

		const kkmRes = await printKktFiscalReceipt(receipt, {
			model: "kkm_server",
			host: "127.0.0.1",
			port: 65535,
			externalRequestId: "kkm-no-inn-1",
		});
		assert.equal(kkmRes.success, false);
		assert.equal(kkmRes.status, "hardware_offline");
		assert.ok(
			kkmRes.errorCode === "CLOUD_KKT_MISSING_ORGANIZATION_ID" ||
				kkmRes.errorCode === "KKT_OFFLINE" ||
				kkmRes.errorCode === "CLOUD_KKT_MISSING_COMPANY_INN",
		);
	});
});
