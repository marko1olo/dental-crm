/**
 * batch558DocsStudioTaxXml6G.test.tsx — 6G verification suite for Batch558 Docs Studio UI:
 *   1. parseContentDispositionFileName decodes RFC 5987 filename*=UTF-8'' and blocks path traversal.
 *   2. isWindows1251EncodingError detects 409 Win-1251 errors (non-Win1251 names like қ/ң/ä/ö/ü/ß).
 *   3. downloadIssuedDocumentTaxXmlApi sends ?encoding=utf-8 / windows-1251 and surfaces UTF-8 retry flag.
 *   4. ConsentSignersRow renders "Скачать в UTF-8" button when requiresUtf8Option is true.
 *   5. DocumentsPackageSelector exposes explicit 420-FZ clinical photo biometrics checkbox (default unchecked).
 *   6. executeDocumentIssueAndSign sends allowClinicalPhotoBiometrics from state (not hardcoded true) and real staffRole.
 */

import assert from "node:assert/strict";
import "../../testCssStub.mjs";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	downloadIssuedDocumentTaxXmlApi,
	isWindows1251EncodingError,
	parseContentDispositionFileName,
	readHttpErrorStatus,
} from "../services/documentsApi.js";
import { HttpResponseError } from "../lib/apiResponseHandler.js";
import { ConsentSignersRow } from "../components/documents/studio/ConsentSignersRow.js";
import { DocumentsPackageSelector } from "../components/documents/studio/DocumentsPackageSelector.js";
import { generateStandalonePdnConsentTemplate } from "../components/consents/consentCatalogData.js";
import {
	executeDocumentIssueAndSign,
	type UseDocumentStudioSignAndIssueOptions,
} from "../components/documents/hooks/useDocumentStudioSignAndIssue.js";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext.js";

const ORIGINAL_FETCH = globalThis.fetch;

function makeIssueOpts(
	overrides: Partial<UseDocumentStudioSignAndIssueOptions> = {},
): UseDocumentStudioSignAndIssueOptions {
	return {
		activePackage: "pdn_consent",
		activeConsentSubKind: "therapy",
		currentConsentKey: "pdn_consent",
		isSignPadOpen: false,
		effectivePatientId: "pat-b558-1",
		effectiveDoctorName: "Администратор Иванов",
		effectiveStaffRole: "senior_admin",
		patient: {
			fullName: "Қасымов Нұрлан",
			birthDate: "1990-05-12",
			passport: "1234 567890",
			address: "Алматы",
			phone: "+77011234567",
		},
		clinicRequisites: {
			name: "Клиника Тест",
			inn: "7701234567",
			license: "ЛО-77-01-000558",
			address: "Адрес",
			phone: "+74951234567",
		},
		currentDate: "02.01.2027",
		taxYear: 2026,
		totalAmountKopecks: 150000,
		taxTotalAmountKopecks: 150000,
		taxCode01Kopecks: 150000,
		taxCode02Kopecks: 0,
		taxReceiptItems: [],
		renderedDocumentText: "Текст",
		legalContext: {
			clinic: {
				name: "Клиника Тест",
				inn: "7701234567",
				license: "ЛО-77-01-000558",
				address: "Адрес",
				phone: "+74951234567",
			},
			patient: {
				fullName: "Қасымов Нұрлан",
				birthDate: "1990-05-12",
				passport: "1234 567890",
				address: "Алматы",
				phone: "+77011234567",
			},
			doctor: { fullName: "Администратор Иванов", specialty: "" },
			documentNumber: "СПР-2026/01",
			documentDate: "02.01.2027",
			taxYear: 2026,
			clinicTimezone: "Asia/Vladivostok",
			services: [],
			totalAmountKopecks: 150000,
		},
		getSignatureDataUrl: () => undefined,
		recordConsentLocally: () => {},
		setHasSigned: () => {},
		showToast: () => {},
		allowPdnMessengerNotifications: false,
		allowClinicalPhotoBiometrics: false,
		...overrides,
	};
}

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

describe("Batch558 — Docs Studio UI & Tax XML (6G)", () => {
	it("1. parseContentDispositionFileName decodes RFC 5987 filename*=UTF-8'' and strips traversal", () => {
		assert.equal(
			parseContentDispositionFileName(
				`attachment; filename="fallback.xml"; filename*=UTF-8''%D0%A1%D0%BF%D1%80%D0%B0%D0%B2%D0%BA%D0%B0_%D2%9A.xml`,
				"default.xml",
			),
			"Справка_Қ.xml",
		);
		assert.equal(
			parseContentDispositionFileName(
				`attachment; filename*=UTF-8''..%2F..%2Fsecret.xml`,
				"default.xml",
			),
			"secret.xml",
		);
		assert.equal(
			parseContentDispositionFileName(`attachment; filename="tax-2026.xml"`, "default.xml"),
			"tax-2026.xml",
		);
		assert.equal(parseContentDispositionFileName(null, "default.xml"), "default.xml");
	});

	it("2. detects 409 Windows-1251 conflicts and reads HTTP status without blind casts", async () => {
		assert.equal(
			isWindows1251EncodingError(409, "XML ФНС содержит символы, не представимые в Windows-1251: қ, ң"),
			true,
		);
		assert.equal(isWindows1251EncodingError(500, "Windows-1251"), false);
		assert.equal(isWindows1251EncodingError(409, "Документ аннулирован"), false);
		assert.equal(readHttpErrorStatus(new HttpResponseError("err", 409)), 409);
		assert.equal(readHttpErrorStatus({ status: 403 }), 403);
		assert.equal(readHttpErrorStatus({ status: Number.NaN }), null);
		assert.equal(readHttpErrorStatus("oops"), null);

		const seenUrls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			seenUrls.push(url);
			if (url.includes("encoding=windows-1251")) {
				return new Response(
					JSON.stringify({ message: "XML ФНС содержит символы, не представимые в Windows-1251: қ" }),
					{ status: 409, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response("<Файл/>", {
				status: 200,
				headers: {
					"Content-Type": "application/xml; charset=utf-8",
					"Content-Disposition": `attachment; filename="safe.xml"; filename*=UTF-8''%D0%92%D1%8B%D1%87%D0%B5%D1%82.xml`,
				},
			});
		}) as typeof fetch;

		const conflict = await downloadIssuedDocumentTaxXmlApi("doc-utf8-1", { encoding: "windows-1251" });
		assert.equal(conflict.ok, false);
		if (!conflict.ok) {
			assert.equal(conflict.isWindows1251Conflict, true);
			assert.match(conflict.message, /UTF-8/);
		}
		const utf8Ok = await downloadIssuedDocumentTaxXmlApi("doc-utf8-1", { encoding: "utf-8" });
		assert.equal(utf8Ok.ok, true);
		if (utf8Ok.ok) {
			assert.equal(utf8Ok.fileName, "Вычет.xml");
		}
		assert.deepEqual(seenUrls, [
			"/api/documents/doc-utf8-1/tax-xml?encoding=windows-1251",
			"/api/documents/doc-utf8-1/tax-xml?encoding=utf-8",
		]);
	});

	it("3. ConsentSignersRow renders 'Скачать в UTF-8' only when requiresUtf8Option is true", () => {
		const withUtf8 = renderToStaticMarkup(
			React.createElement(ConsentSignersRow, {
				isSignPadOpen: false,
				onToggleSignPad: () => {},
				hasSigned: true,
				onClearCanvas: () => {},
				canvasRef: { current: null },
				onStartDrawing: () => {},
				onDraw: () => {},
				onStopDrawing: () => {},
				clinicName: "Клиника Тест",
				clinicLicense: "ЛО-77-01-000558",
				doctorFullName: "Др. Тест",
				taxXmlNotice: {
					status: "unavailable",
					warning: "Символы вне Windows-1251",
					requiresUtf8Option: true,
				},
				onRetryTaxXml: () => {},
				onDownloadTaxXmlUtf8: () => {},
			}),
		);
		assert.ok(withUtf8.includes('data-testid="btn-retry-tax-xml"'));
		assert.ok(withUtf8.includes('data-testid="btn-download-tax-xml-utf8"'));
		assert.ok(withUtf8.includes("Скачать в UTF-8"));

		const withoutUtf8 = renderToStaticMarkup(
			React.createElement(ConsentSignersRow, {
				isSignPadOpen: false,
				onToggleSignPad: () => {},
				hasSigned: true,
				onClearCanvas: () => {},
				canvasRef: { current: null },
				onStartDrawing: () => {},
				onDraw: () => {},
				onStopDrawing: () => {},
				clinicName: "Клиника Тест",
				clinicLicense: "ЛО-77-01-000558",
				doctorFullName: "Др. Тест",
				taxXmlNotice: {
					status: "unavailable",
					warning: "Не указан код ИФНС",
				},
				onRetryTaxXml: () => {},
				onDownloadTaxXmlUtf8: () => {},
			}),
		);
		assert.equal(withoutUtf8.includes('data-testid="btn-download-tax-xml-utf8"'), false);
	});

	it("4. DocumentsPackageSelector and PDn template respect explicit allowClinicalPhotoBiometrics opt-in", async () => {
		const selectorHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				null,
				React.createElement(DocumentsPackageSelector, {
					activePackage: "pdn_consent",
					onSelectPackage: () => {},
					activeConsentSubKind: "therapy",
					onSelectConsentSubKind: () => {},
					allowPdnMessengerNotifications: false,
					allowClinicalPhotoBiometrics: false,
				}),
			),
		);
		assert.ok(selectorHtml.includes('data-testid="checkbox-pdn-photo-biometrics-optin"'));
		const opts = makeIssueOpts();
		const tplUnchecked = generateStandalonePdnConsentTemplate(opts.legalContext, {
			allowMessengerNotifications: false,
			allowClinicalPhotoBiometrics: false,
		});
		const tplChecked = generateStandalonePdnConsentTemplate(opts.legalContext, {
			allowMessengerNotifications: false,
			allowClinicalPhotoBiometrics: true,
		});
		assert.ok(tplUnchecked.includes("[ ] Согласен(-на) на клиническую фотосъёмку"));
		assert.ok(tplChecked.includes("[✓] Согласен(-на) на клиническую фотосъёмку"));

		const sentBodies: Array<Record<string, unknown>> = [];
		globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
			sentBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
			return new Response(JSON.stringify({ ok: true, data: { id: "doc-1" } }), {
				status: 201,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		await executeDocumentIssueAndSign(opts);
		assert.equal(sentBodies[0]?.allowClinicalPhotoBiometrics, false);

		await executeDocumentIssueAndSign(
			makeIssueOpts({
				activePackage: "tax_certificate",
				allowClinicalPhotoBiometrics: true,
			}),
		);
		const issuePayload = sentBodies[2]?.signatureAttestation as { staffRole?: string } | undefined;
		assert.equal(issuePayload?.staffRole, "senior_admin", "Must send real session staffRole instead of hardcoded 'врач'");
	});
});
