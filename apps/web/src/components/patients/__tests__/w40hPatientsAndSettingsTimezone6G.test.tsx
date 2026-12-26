import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import type { ToastEventDetail } from "../../GlobalToast";
import { formatPatientBirthAndAge } from "../headerModules/patientHeaderTypes";
import { formatPatientBirthAndAge as formatMobilePatientBirthAndAge } from "../mobileProfile/types";
import { calculateAge, formatAgeRu } from "../mobile/patientFormatters";
import {
	buildTaxCertificateHtml,
	FamilyWalletTaxSection,
	getAvailableTaxYearsInClinicTz,
} from "../family/familyWalletModal/FamilyWalletTaxSection";
import { copyLabOrderPortalLink } from "../labOrders/labOrderActions";
import { normalizeAuditRow } from "../../settings/auditModules/AuditLogFilterBar";
import { parseInsuranceContractsPayload } from "../../settings/insuranceContractsPanelData";
import { parseInviteCreationPayload } from "../../settings/settingsInviteRoles";
import { parseProfilePayload } from "../../settings/settingsProfileLoad";
import { buildSettingsProps } from "../../settings/settingsPropsBuilder";

describe("Wave W40-H: Patients clinicTimezone, TaxYears, Clipboard & Settings record-cast Guards", () => {
	const originalNavigator = Object.getOwnPropertyDescriptor(
		globalThis,
		"navigator",
	);
	const originalDocument = Object.getOwnPropertyDescriptor(
		globalThis,
		"document",
	);
	const originalClipboard = Object.getOwnPropertyDescriptor(
		globalThis.navigator ?? {},
		"clipboard",
	);
	const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

	beforeEach(() => {
		if (typeof globalThis.navigator === "undefined") {
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: {},
			});
		}
		if (typeof globalThis.document === "undefined") {
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				value: {
					body: { appendChild: () => {}, removeChild: () => {} },
					createElement: () => ({
						value: "",
						style: {},
						setAttribute: () => {},
						focus: () => {},
						select: () => {},
					}),
					execCommand: () => false,
				},
			});
		}
		if (typeof globalThis.window === "undefined") {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: { location: { origin: "https://clinic.local" } },
			});
		} else if (!globalThis.window.location) {
			Object.defineProperty(globalThis.window, "location", {
				configurable: true,
				value: { origin: "https://clinic.local" },
			});
		}
	});

	afterEach(() => {
		if (typeof globalThis.navigator !== "undefined") {
			if (originalClipboard) {
				Object.defineProperty(
					globalThis.navigator,
					"clipboard",
					originalClipboard,
				);
			} else {
				Reflect.deleteProperty(globalThis.navigator, "clipboard");
			}
		}
		if (originalNavigator) {
			Object.defineProperty(globalThis, "navigator", originalNavigator);
		}
		if (originalDocument) {
			Object.defineProperty(globalThis, "document", originalDocument);
		} else {
			Reflect.deleteProperty(globalThis, "document");
		}
		if (originalWindow) {
			Object.defineProperty(globalThis, "window", originalWindow);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("computes patient age across 2026-12-31T21:30:00Z boundary in UTC, Europe/Moscow (+3), and Asia/Vladivostok (+10)", () => {
		const nyEveLateUtc = new Date("2026-12-31T21:30:00.000Z");
		// Patient born on 2000-01-01 turns 27 on 2027-01-01 in MSK/Vladivostok, still 26 in UTC
		assert.equal(calculateAge("2000-01-01", "UTC", nyEveLateUtc), 26);
		assert.equal(calculateAge("2000-01-01", "Europe/Moscow", nyEveLateUtc), 27);
		assert.equal(calculateAge("2000-01-01", "Asia/Vladivostok", nyEveLateUtc), 27);
		assert.equal(formatAgeRu(27), "27 лет");

		const utcFormatted = formatPatientBirthAndAge("2000-01-01", "UTC", nyEveLateUtc);
		const mskFormatted = formatPatientBirthAndAge("2000-01-01", "Europe/Moscow", nyEveLateUtc);
		const vvoFormatted = formatMobilePatientBirthAndAge("2000-01-01", "Asia/Vladivostok", nyEveLateUtc);
		assert.equal(utcFormatted, "01.01.2000 (26 лет)");
		assert.equal(mskFormatted, "01.01.2000 (27 лет)");
		assert.equal(vvoFormatted, "01.01.2000 (27 лет)");

		// Edge cases: leap day Feb 29, birthday today vs tomorrow, future date, invalid/empty input
		assert.equal(calculateAge("2000-02-29", "Europe/Moscow", new Date("2025-02-28T12:00:00Z")), 24);
		assert.equal(calculateAge("2000-02-29", "Europe/Moscow", new Date("2025-03-01T12:00:00Z")), 25);
		assert.equal(calculateAge("2000-05-10", "Europe/Moscow", new Date("2026-05-09T12:00:00Z")), 25);
		assert.equal(calculateAge("2000-05-10", "Europe/Moscow", new Date("2026-05-10T12:00:00Z")), 26);
		assert.equal(calculateAge("2099-01-01", "Europe/Moscow", nyEveLateUtc), null);
		assert.equal(calculateAge("", "Europe/Moscow", nyEveLateUtc), null);
		assert.equal(calculateAge("not-a-date", "Europe/Moscow", nyEveLateUtc), null);
		assert.equal(calculateAge("2023-02-29", "Europe/Moscow", nyEveLateUtc), null);
	});

	it("computes FamilyWalletTaxSection tax years dynamically in clinicTimezone", () => {
		const nyEveLateUtc = new Date("2026-12-31T21:30:00.000Z");
		assert.deepEqual(getAvailableTaxYearsInClinicTz("UTC", nyEveLateUtc), [2026, 2025, 2024]);
		assert.deepEqual(getAvailableTaxYearsInClinicTz("Europe/Moscow", nyEveLateUtc), [2027, 2026, 2025]);
		assert.deepEqual(getAvailableTaxYearsInClinicTz("Asia/Vladivostok", nyEveLateUtc), [2027, 2026, 2025]);

		const html = renderToStaticMarkup(
			React.createElement(FamilyWalletTaxSection, {
				familyData: null,
				patientId: "pat-1",
			}),
		);
		assert.ok(html.includes('data-testid="family-wallet-tax-section"'));
		assert.ok(html.includes('data-testid="tax-year-btn-'));
	});

	it("escapes XSS payloads in FamilyWalletTaxSection printable certificate HTML", () => {
		const payload = '<img src=x onerror=alert(1)> " onclick="x javascript:alert(1)';
		const html = buildTaxCertificateHtml(
			{
				certificateNumber: `КНД-${payload}`,
				taxYear: "2026",
				payerPatientId: "p-1",
				payerFullName: `Петров ${payload}`,
				payerInn: `7701${payload}`,
				patientId: "p-2",
				patientFullName: `Петрова ${payload}`,
				kinshipCode: "1",
				kinshipNameRu: `супруга ${payload}`,
				code01AmountRub: 12000,
				code02AmountRub: 0,
				grandTotalRub: 12000,
				estimated13PercentRefundRub: 1560,
				xmlPayload: "<xml/>",
				xmlFileName: "cert.xml",
				signatoryName: `Смирнов ${payload}`,
			},
			{ timezone: "Europe/Moscow" },
		);
		assert.equal(html.includes("<img src=x"), false);
		assert.equal(html.includes("<script"), false);
		assert.equal(html.includes('" onclick="x'), false);
		assert.equal(/href\s*=\s*["']?javascript:/i.test(html), false);
		assert.equal(/src\s*=\s*["']?javascript:/i.test(html), false);
		assert.equal(/<title>[^<]*<img/i.test(html), false);
		assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
		assert.ok(html.includes("&quot; onclick=&quot;x"));
		assert.ok(html.includes("javascript:alert(1)"));
		assert.ok(html.includes("Петров "));
	});

	it("emits warning toast instead of fake success when lab portal clipboard fails", async () => {
		const toasts: ToastEventDetail[] = [];
		const off = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});

		try {
			Object.defineProperty(globalThis.navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: async () => {
						throw new Error("Blocked");
					},
				},
			});
			if (typeof globalThis.document !== "undefined") {
				Object.defineProperty(globalThis.document, "execCommand", {
					configurable: true,
					value: () => false,
				});
			}

			const failed = await copyLabOrderPortalLink("tok-123");
			assert.equal(failed, false);
			assert.equal(toasts.length, 1);
			assert.equal(toasts[0]?.type, "warning");
			assert.match(toasts[0]?.text ?? "", /Не удалось скопировать/);

			Object.defineProperty(globalThis.navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: async () => {},
				},
			});
			const succeeded = await copyLabOrderPortalLink("tok-123");
			assert.equal(succeeded, true);
			assert.equal(toasts.length, 2);
			assert.equal(toasts[1]?.type, "success");
		} finally {
			off();
		}
	});

	it("handles null, array, and string payloads safely in settings isPlainRecord refactors", () => {
		const rowWithArrayDetails = normalizeAuditRow({
			id: "a1",
			actionType: "price_edit",
			details: ["unexpected-array"],
			meta: { reason: "Коррекция тарифа", oldState: ["bad"], newState: { price: 100 } },
		});
		assert.equal(rowWithArrayDetails.reason, "Коррекция тарифа");
		assert.equal(rowWithArrayDetails.oldState, null);
		assert.deepEqual(rowWithArrayDetails.newState, { price: 100 });

		assert.deepEqual(parseInsuranceContractsPayload(200, "null"), {
			ok: false,
			status: 200,
		});
		assert.deepEqual(parseInsuranceContractsPayload(200, "[]"), {
			ok: true,
			contracts: [],
		});
		assert.deepEqual(parseInsuranceContractsPayload(200, '"string"'), {
			ok: false,
			status: 200,
		});

		assert.deepEqual(parseInviteCreationPayload(200, "[]"), {
			ok: false,
			status: 200,
			message: null,
		});
		assert.deepEqual(parseProfilePayload(200, '{"user":["bad"]}'), {
			ok: false,
			status: 200,
		});

		const builtFromJunk = buildSettingsProps(
			["bad-array"],
			null,
			"bad-string",
			undefined,
			123,
		);
		assert.equal(builtFromJunk.adminSecretReady, false);
		assert.deepEqual(builtFromJunk.staffOptions, []);
	});
});
