import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import {
	finalizeKktPrintAndBuffer,
	generateFnQrCodeString,
} from "../../routes/fiscal/receiptRoutes/receiptKktSender.js";
import { dbRaw } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { clinics, fiscalReceiptQueue, payments } from "../../db/schema.js";
import type { CreateFiscalReceiptPayloadOutput } from "@dental/shared";

function makeSampleReceiptPayload(): CreateFiscalReceiptPayloadOutput {
	return {
		patientId: "11111111-1111-4111-8111-111111111111",
		operationType: "income",
		taxationSystem: "usn_income",
		customerContact: "+79991112233",
		cashierFullName: "Иванова М. С.",
		totalKopecks: 150000,
		cashKopecks: 150000,
		electronicCardKopecks: 0,
		sbpKopecks: 0,
		prepaidKopecks: 0,
		isCorrection: false,
		addendumConfirmed: false,
		items: [
			{
				name: "Консультация",
				priceKopecks: 150000,
				quantity: 1,
				amountKopecks: 150000,
				subject: "service",
				method: "full_payment",
				vatRate: "vat_none",
				measure: "piece",
				isUpsell: false,
				requiresAddendum: false,
				addendumConfirmed: false,
			},
		],
	};
}

function mockDbForFinalize(
	t: TestContext,
	params: {
		readonly clinicTz: string | null;
		readonly capturedQueueUpdates: Array<Record<string, unknown>>;
	},
): { getClinicQueries: () => number } {
	let clinicQueries = 0;
	const selectMock = () => {
		let table: unknown = null;
		const node: Record<string, unknown> = {};
		node.from = (source: unknown) => {
			table = source;
			if (table === clinics) clinicQueries += 1;
			return node;
		};
		node.where = () => node;
		node.orderBy = () => node;
		node.for = () => node;
		node.limit = () => node;
		node.then = (
			onfulfilled?: ((value: unknown) => unknown) | null,
			onrejected?: ((reason: unknown) => unknown) | null,
		) => {
			const rows =
				table === clinics
					? params.clinicTz !== null
						? [{ timezone: params.clinicTz }]
						: []
					: table === payments
						? [{ id: "22222222-2222-4222-8222-222222222222" }]
						: [];
			return Promise.resolve(rows).then(onfulfilled, onrejected);
		};
		return node;
	};
	const updateMock = (table: unknown) => ({
		set: (values: Record<string, unknown>) => ({
			where: () => ({
				returning: async () => {
					if (table === fiscalReceiptQueue) {
						params.capturedQueueUpdates.push(values);
						return [{ id: "33333333-3333-4333-8333-333333333333", status: "printed" }];
					}
					return [];
				},
			}),
		}),
	});
	const insertMock = () => ({
		values: () => ({
			onConflictDoNothing: () => ({
				returning: async () => [],
			}),
			returning: async () => [],
		}),
	});

	t.mock.method(
		dbRaw,
		"transaction",
		async (callback: (tx: unknown) => Promise<unknown>) =>
			callback({
				execute: async () => ({ rows: [] }),
				select: selectMock,
				update: updateMock,
				insert: insertMock,
			}),
	);

	return {
		getClinicQueries: () => clinicQueries,
	};
}

describe("Batch241 — 54-FZ Tag 1196 QR Clinic TimeZone & No-Fake-OFD 6G", () => {
	it("formats Tag 1196 QR t= accurately across Europe/Moscow, Europe/Samara, Asia/Vladivostok including UTC midnight rollover", () => {
		const baseParams = {
			totalKopecks: 123456,
			fnSerial: "0000000000000001",
			fiscalDocumentNumber: 42,
			fiscalSign: "9876543210",
			operationType: 1,
		};

		// 2026-12-31T14:00:00Z -> Vladivostok (+10) already 2027-01-01 00:00, Samara (+4) 18:00, Moscow (+3) 17:00
		const rolloverVlad = new Date("2026-12-31T14:00:00.000Z");
		assert.equal(
			generateFnQrCodeString({ ...baseParams, issuedAt: rolloverVlad, timeZone: "Europe/Moscow" }),
			"t=20261231T1700&s=1234.56&fn=0000000000000001&i=42&fp=9876543210&n=1",
		);
		assert.equal(
			generateFnQrCodeString({ ...baseParams, issuedAt: rolloverVlad, timeZone: "Europe/Samara" }),
			"t=20261231T1800&s=1234.56&fn=0000000000000001&i=42&fp=9876543210&n=1",
		);
		assert.equal(
			generateFnQrCodeString({ ...baseParams, issuedAt: rolloverVlad, timeZone: "Asia/Vladivostok" }),
			"t=20270101T0000&s=1234.56&fn=0000000000000001&i=42&fp=9876543210&n=1",
		);

		// 2026-12-31T21:00:00Z -> Moscow (+3) 2027-01-01 00:00, Samara (+4) 01:00, Vladivostok (+10) 07:00
		const rolloverMsk = new Date("2026-12-31T21:00:00.000Z");
		assert.ok(
			generateFnQrCodeString({ ...baseParams, issuedAt: rolloverMsk, timeZone: "Europe/Moscow" }).startsWith(
				"t=20270101T0000&",
			),
		);
		assert.ok(
			generateFnQrCodeString({ ...baseParams, issuedAt: rolloverMsk, timeZone: "Europe/Samara" }).startsWith(
				"t=20270101T0100&",
			),
		);
		assert.ok(
			generateFnQrCodeString({ ...baseParams, issuedAt: rolloverMsk, timeZone: "Asia/Vladivostok" }).startsWith(
				"t=20270101T0700&",
			),
		);

		// 2026-12-31T20:00:00Z -> Samara (+4) 2027-01-01 00:00, Moscow (+3) still 2026-12-31 23:00
		const rolloverSam = new Date("2026-12-31T20:00:00.000Z");
		assert.ok(
			generateFnQrCodeString({ ...baseParams, issuedAt: rolloverSam, timeZone: "Europe/Moscow" }).startsWith(
				"t=20261231T2300&",
			),
		);
		assert.ok(
			generateFnQrCodeString({ ...baseParams, issuedAt: rolloverSam, timeZone: "Europe/Samara" }).startsWith(
				"t=20270101T0000&",
			),
		);
	});

	it("normalizes ICU midnight hour '24' to '00', falls back safely on invalid timeZone, and rejects invalid dates", (t) => {
		const uniqueZone = "Asia/Anadyr";
		const origFormatToParts = Intl.DateTimeFormat.prototype.formatToParts;
		// Force older-ICU "24" hour token for midnight on a fresh IANA zone
		t.mock.method(
			Intl.DateTimeFormat.prototype,
			"formatToParts",
			function mockFormatToParts(this: Intl.DateTimeFormat, date?: Date | number): Intl.DateTimeFormatPart[] {
				if (this.resolvedOptions().timeZone === uniqueZone) {
					return [
						{ type: "year", value: "2027" },
						{ type: "month", value: "01" },
						{ type: "day", value: "01" },
						{ type: "hour", value: "24" },
						{ type: "minute", value: "05" },
						{ type: "second", value: "00" },
						{ type: "weekday", value: "Fri" },
					];
				}
				return origFormatToParts.call(this, date);
			},
		);

		const midnight24Qr = generateFnQrCodeString({
			issuedAt: new Date("2026-12-31T12:05:00.000Z"),
			totalKopecks: 50000,
			fnSerial: "0000000000000001",
			fiscalDocumentNumber: 7,
			fiscalSign: "111222333",
			operationType: 2,
			timeZone: uniqueZone,
		});
		assert.equal(
			midnight24Qr,
			"t=20270101T0005&s=500.00&fn=0000000000000001&i=7&fp=111222333&n=2",
		);

		const invalidTzQr = generateFnQrCodeString({
			issuedAt: new Date("2026-12-31T14:00:00.000Z"),
			totalKopecks: 50000,
			fnSerial: "0000000000000001",
			fiscalDocumentNumber: 8,
			fiscalSign: "111222333",
			operationType: 1,
			timeZone: "+05:00",
		});
		assert.ok(invalidTzQr.startsWith("t=20261231T1700&"), `Expected Moscow fallback, got ${invalidTzQr}`);

		assert.throws(() =>
			generateFnQrCodeString({
				issuedAt: "not-a-date",
				totalKopecks: 50000,
				fnSerial: "0000000000000001",
				fiscalDocumentNumber: 8,
				fiscalSign: "111222333",
			}),
		);
	});

	it("finalizeKktPrintAndBuffer forwards clinic timeZone (both explicit option and DB lookup) when KKT omits qrString", async (t) => {
		const data = makeSampleReceiptPayload();
		const compiled = FiscalReceiptFactory.buildFfd12Receipt(data);
		const printResult = {
			status: "printed" as const,
			fnSerial: "0000000000000001",
			fiscalDocumentNumber: "1001",
			fiscalSign: "1234567890",
			ofdVerificationUrl: "https://ofd.ru/check?fn=0000000000000001&fd=1001&fpd=1234567890&s=1500.00&n=1",
			receiptIssuedAt: "2026-12-31T14:00:00.000Z",
		};

		// Explicit option avoids redundant DB query to clinics
		const updatesOpt: Array<Record<string, unknown>> = [];
		const fakeOpt = mockDbForFinalize(t, { clinicTz: "Europe/Moscow", capturedQueueUpdates: updatesOpt });
		const orgOpt = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
		const resOpt = await withTenantWriteCtx(orgOpt, (tx) =>
			finalizeKktPrintAndBuffer(
				tx,
				orgOpt,
				"33333333-3333-4333-8333-333333333333",
				data,
				compiled,
				printResult,
				{ timeZone: "Asia/Vladivostok" },
			),
		);
		assert.equal(fakeOpt.getClinicQueries(), 0);
		assert.equal(
			resOpt.qrString,
			"t=20270101T0000&s=1500.00&fn=0000000000000001&i=1001&fp=1234567890&n=1",
		);
		assert.equal(resOpt.ofdVerificationUrl, printResult.ofdVerificationUrl);

		// Missing option falls back to reading clinicTimeZone(orgId, tx) directly from DB
		const updatesDb: Array<Record<string, unknown>> = [];
		const fakeDb = mockDbForFinalize(t, { clinicTz: "Europe/Samara", capturedQueueUpdates: updatesDb });
		const orgDb = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
		const resDb = await withTenantWriteCtx(orgDb, (tx) =>
			finalizeKktPrintAndBuffer(
				tx,
				orgDb,
				"33333333-3333-4333-8333-333333333333",
				data,
				compiled,
				printResult,
			),
		);
		assert.equal(fakeDb.getClinicQueries(), 1);
		assert.equal(
			resDb.qrString,
			"t=20261231T1800&s=1500.00&fn=0000000000000001&i=1001&fp=1234567890&n=1",
		);
	});

	it("LanKktDriverService.printFiscalReceipt honors cfg.timeZone and never fabricates OFD URL without FN", async (t) => {
		const prevFn = process.env.KKT_FN_SERIAL;
		const fixedNow = new Date("2026-12-31T14:00:00.000Z");
		t.mock.timers.enable({ apis: ["Date"], now: fixedNow });
		try {
			const compiled = FiscalReceiptFactory.buildFfd12Receipt(makeSampleReceiptPayload());

			delete process.env.KKT_FN_SERIAL;
			const noFn = await LanKktDriverService.printFiscalReceipt(compiled, {
				model: "emulator",
				timeZone: "Asia/Vladivostok",
			});
			assert.equal(noFn.fnSerial, "");
			assert.equal(noFn.ofdVerificationUrl, "");
			assert.equal(noFn.qrString, undefined);

			process.env.KKT_FN_SERIAL = "0000000000000001";
			const vlad = await LanKktDriverService.printFiscalReceipt(compiled, {
				model: "emulator",
				timeZone: "Asia/Vladivostok",
			});
			assert.ok(vlad.qrString?.startsWith("t=20270101T0000&"), `Expected Vladivostok QR, got ${vlad.qrString}`);
			assert.ok(vlad.ofdVerificationUrl?.includes("fn=0000000000000001"));

			const sam = await LanKktDriverService.printFiscalReceipt(compiled, {
				model: "emulator",
				timeZone: "Europe/Samara",
			});
			assert.ok(sam.qrString?.startsWith("t=20261231T1800&"), `Expected Samara QR, got ${sam.qrString}`);
		} finally {
			if (prevFn === undefined) delete process.env.KKT_FN_SERIAL;
			else process.env.KKT_FN_SERIAL = prevFn;
		}
	});
});
