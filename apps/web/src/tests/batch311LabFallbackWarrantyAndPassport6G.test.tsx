/**
 * batch311LabFallbackWarrantyAndPassport6G.test.tsx — 6G tests for:
 * 1. buildFallbackDentalLabPassport uses SSOT calculateWarrantyTerms + addCalendarMonthsYmd
 *    (ZrO2=5y/60m, e.max=3y/36m, PMMA=1y/6m, default=2y/24m, leap-year 2026-12-30 + 24m = 2028-12-30).
 * 2. OrthopedicPassportA4Modal + OrthopedicPassportHeader + orthopedicPassportTypes:
 *    - empty/whitespace clinicName never fabricates "Стоматологическая клиника" or empty icon row
 *    - explicit clinicName is trimmed and rendered verbatim
 *    - PMMA canonical passport with warrantyMonths=6 renders "6 мес." (not "1 год").
 * 3. pricelistApi schemas and fetchServiceBomApi parse exact costKopecks, totalMaterialsCostKopecks,
 *    and isSafeExactRub (including unsafe bigint > Number.MAX_SAFE_INTEGER) while remaining compatible
 *    with legacy payloads omitting these optional fields.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildFallbackDentalLabPassport } from "../components/lab/DentalLabStudioModal";
import { OrthopedicPassportA4Modal } from "../components/orthopedics/OrthopedicPassportA4Modal";
import { normalizeToOrthopedicPassportData } from "../components/orthopedics/passport/orthopedicPassportTypes";
import {
	fetchServiceBomApi,
	serviceBomDetailsSchema,
	serviceBomItemSchema,
} from "../services/pricelistApi";

describe("Batch311 — Fallback lab warranty terms, empty clinicName, and pricelistApi BigInt BOM fields (6G)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. buildFallbackDentalLabPassport computes exact SSOT warranty terms and leap-year expiration dates", () => {
		const baseInput = {
			orderId: "01945000-0000-7000-8000-000000000311",
			orderNumber: "ЗТЛ-311",
			fixationDateKey: "2026-12-30",
			patientFullName: "Соколова Мария Ивановна",
			doctorFullName: "Петров И. В.",
			clinicName: "Клиника Тест",
			technicianLabName: null,
			toothFdi: "16",
			shade: "A2",
		};

		const zro2 = buildFallbackDentalLabPassport({
			...baseInput,
			materialTitle: "Циркониевая коронка Multi-layer (многослойный диоксид циркония)",
		});
		assert.equal(zro2.warrantyYears, 5);
		assert.equal(zro2.warrantyMonths, 60);
		assert.equal(zro2.expirationDate, "2031-12-30");
		assert.equal(zro2.cementationProtocol, null);

		const emax = buildFallbackDentalLabPassport({
			...baseInput,
			materialTitle: "Пресс-керамика (дисиликат лития — вкладка / винир / коронка)",
		});
		assert.equal(emax.warrantyYears, 3);
		assert.equal(emax.warrantyMonths, 36);
		assert.equal(emax.expirationDate, "2029-12-30");
		assert.equal(emax.cementationProtocol, null);

		const pmma = buildFallbackDentalLabPassport({
			...baseInput,
			materialTitle: "Временная CAD/CAM коронка PMMA",
		});
		assert.equal(pmma.warrantyYears, 1);
		assert.equal(pmma.warrantyMonths, 6);
		assert.equal(pmma.expirationDate, "2027-06-30");
		assert.equal(pmma.cementationProtocol, null);

		const defaultMat = buildFallbackDentalLabPassport({
			...baseInput,
			materialTitle: null,
		});
		assert.equal(defaultMat.restorationType, "Материал не выбран");
		assert.equal(defaultMat.warrantyYears, 2);
		assert.equal(defaultMat.warrantyMonths, 24);
		assert.equal(defaultMat.expirationDate, "2028-12-30");
	});

	it("2. OrthopedicPassportA4Modal omits phantom clinicName on empty/whitespace input and shows '6 мес.' for PMMA", () => {
		const pmmaCanonical = buildFallbackDentalLabPassport({
			orderId: "01945000-0000-7000-8000-000000000312",
			orderNumber: "ЗТЛ-312",
			fixationDateKey: "2026-12-30",
			patientFullName: "Соколова Мария Ивановна",
			doctorFullName: "Петров И. В.",
			clinicName: "   ",
			technicianLabName: null,
			toothFdi: "11",
			materialTitle: "Временная CAD/CAM коронка PMMA",
			shade: "A1",
		});

		const normalized = normalizeToOrthopedicPassportData(pmmaCanonical);
		assert.equal(normalized.clinicName, "");
		assert.equal(normalized.warrantyMonths, 6);
		assert.equal(normalized.warrantyLabelRu, "6 мес.");

		const canonicalHtml = renderToStaticMarkup(
			React.createElement(OrthopedicPassportA4Modal, {
				isOpen: true,
				embedded: true,
				onClose: () => {},
				passport: pmmaCanonical,
			}),
		);
		assert.equal(canonicalHtml.includes("Стоматологическая клиника"), false);
		assert.equal(canonicalHtml.includes("lucide-building-2"), false);
		assert.ok(canonicalHtml.includes("6 мес."));
		assert.equal(canonicalHtml.includes("1 год"), false);

		const directEmptyHtml = renderToStaticMarkup(
			React.createElement(OrthopedicPassportA4Modal, {
				isOpen: true,
				embedded: true,
				onClose: () => {},
				passport: {
					orderNumber: "ЗТЛ-313",
					clinicName: "   ",
					toothFdi: "26",
					constructionName: "Коронка",
					material: "Диоксид циркония",
					colorVita: "A2",
				},
			}),
		);
		assert.equal(directEmptyHtml.includes("Стоматологическая клиника"), false);
		assert.equal(directEmptyHtml.includes("lucide-building-2"), false);

		const explicitHtml = renderToStaticMarkup(
			React.createElement(OrthopedicPassportA4Modal, {
				isOpen: true,
				embedded: true,
				onClose: () => {},
				passport: {
					...pmmaCanonical,
					clinicName: "  Клиника «Рассвет»  ",
				},
			}),
		);
		assert.ok(explicitHtml.includes("Клиника «Рассвет»"));
		assert.ok(explicitHtml.includes("lucide-building-2"));
	});

	it("3. pricelistApi parses exact BigInt costKopecks, totalMaterialsCostKopecks, and isSafeExactRub", async () => {
		const unsafeKopecks = "9007199254740993";

		const parsedItem = serviceBomItemSchema.parse({
			id: "item-1",
			inventoryItemId: "inv-1",
			materialName: "Циркониевый диск",
			quantity: 1,
			costRub: 90071992547409.92,
			costKopecks: unsafeKopecks,
			isSafeExactRub: false,
		});
		assert.equal(parsedItem.costKopecks, unsafeKopecks);
		assert.equal(parsedItem.isSafeExactRub, false);

		const parsedLegacy = serviceBomDetailsSchema.parse({
			serviceId: "svc-legacy",
			title: "Техкарта",
			status: "active",
			items: [{ inventoryItemId: "inv-1", quantity: 2 }],
			totalMaterialsCostRub: 500,
		});
		assert.equal(parsedLegacy.totalMaterialsCostKopecks, undefined);
		assert.equal(parsedLegacy.isSafeExactRub, undefined);

		const invalidType = serviceBomDetailsSchema.safeParse({
			serviceId: "svc-bad",
			title: "Техкарта",
			status: "active",
			items: [],
			totalMaterialsCostRub: 0,
			totalMaterialsCostKopecks: 12345,
			isSafeExactRub: "yes",
		});
		assert.equal(invalidType.success, false);

		let capturedAuth: string | undefined;
		let hasAdminSecret = false;
		globalThis.fetch = (async (_input: URL | RequestInfo, init?: RequestInit) => {
			const hdrs = init?.headers;
			if (hdrs && !(hdrs instanceof Headers) && !Array.isArray(hdrs)) {
				capturedAuth = hdrs.Authorization ?? hdrs.authorization;
				hasAdminSecret = Object.keys(hdrs).some(
					(k) => k.toLowerCase() === "x-dente-admin-secret",
				);
			}
			return new Response(
				JSON.stringify({
					success: true,
					bom: {
						serviceId: "svc-bigint",
						title: "Техкарта точного расчёта",
						status: "active",
						items: [
							{
								id: "row-1",
								inventoryItemId: "inv-1",
								quantity: 1,
								costRub: 90071992547409.92,
								costKopecks: unsafeKopecks,
								isSafeExactRub: false,
							},
						],
						totalMaterialsCostRub: 90071992547409.92,
						totalMaterialsCostKopecks: unsafeKopecks,
						isSafeExactRub: false,
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const bom = await fetchServiceBomApi("svc-bigint", {
			headers: {
				Authorization: "Bearer synthetic-staff-tok",
				"X-Dente-Admin-Secret": "must-strip",
			},
		});
		assert.equal(capturedAuth, "Bearer synthetic-staff-tok");
		assert.equal(hasAdminSecret, false);
		assert.equal(bom.totalMaterialsCostKopecks, unsafeKopecks);
		assert.equal(bom.isSafeExactRub, false);
		assert.equal(bom.items[0]?.costKopecks, unsafeKopecks);
		assert.equal(bom.items[0]?.isSafeExactRub, false);
	});
});
