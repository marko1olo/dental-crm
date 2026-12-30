/**
 * batch299ImplantQrAndLabPhantom6G.test.tsx — 6G тесты для:
 * 1. ImplantPassportCard QR: приоритет публичного /#/portal/implant-passport/<token>,
 *    извлечение из qrPublicPath, честный fallback на warranty только при непустом passportId,
 *    полное скрытие QR/ссылки при пустых обоих (без фантомного "PASSPORT").
 * 2. DentalLabStudioModal buildFallbackDentalLabPassport + OrthopedicPassportA4Modal:
 *    cementationProtocol === null (без фантомного адгезивного протокола двойного отверждения),
 *    сохранение явного протокола фиксации, сохранение warrantyYears: 2.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { generateQrCodeSvg, generateWarrantyPassportRecord } from "@dental/shared";
import {
	ImplantPassportCard,
	resolveImplantPassportVerificationTarget,
} from "../components/implants/ImplantPassportCard";
import { buildFallbackDentalLabPassport } from "../components/lab/DentalLabStudioModal";
import { OrthopedicPassportA4Modal } from "../components/orthopedics/OrthopedicPassportA4Modal";
import { normalizeToOrthopedicPassportData } from "../components/orthopedics/passport/orthopedicPassportTypes";
import {
	buildPublicImplantPassportUrl,
	buildWarrantyPortalUrl,
} from "../lib/publicPortalRoute";

const VALID_TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
const ALT_VALID_TOKEN = "ZyXwVuTsRqPoNmLkJiHgFeDcBa987654";

function setMockOrigin(origin: string | undefined): void {
	if (origin === undefined) {
		delete (globalThis as { window?: unknown }).window;
		return;
	}
	Object.defineProperty(globalThis, "window", {
		value: { location: { origin } },
		configurable: true,
		writable: true,
	});
}

function extractRenderedQrSvg(html: string): string | null {
	const qrSectionMatch = html.match(
		/data-testid="passport-qr-verification"[\s\S]*?(<svg[\s\S]*?<\/svg>)/,
	);
	return qrSectionMatch?.[1] ?? null;
}

function normalizeSvgForCompare(svg: string): string {
	return svg.replace(/\s+/g, " ").trim();
}

describe("Batch299 — ImplantPassportCard QR target & DentalLabStudioModal cementationProtocol (6G)", () => {
	const originalWindow = globalThis.window;

	afterEach(() => {
		if (originalWindow === undefined) {
			delete (globalThis as { window?: unknown }).window;
		} else {
			Object.defineProperty(globalThis, "window", {
				value: originalWindow,
				configurable: true,
				writable: true,
			});
		}
	});

	it("1. ImplantPassportCard encodes public implant passport URL when qrToken is provided (link + exact QR SVG)", () => {
		setMockOrigin("https://clinic.example");
		const data = {
			...generateWarrantyPassportRecord({ toothFdi: 46, brand: "Osstem", patientName: "Иванов И. И." }),
			passportId: "",
		};
		const expectedUrl = buildPublicImplantPassportUrl(VALID_TOKEN, "https://clinic.example");
		assert.equal(expectedUrl, `https://clinic.example/#/portal/implant-passport/${VALID_TOKEN}`);

		const html = renderToStaticMarkup(
			React.createElement(ImplantPassportCard, { data, qrToken: VALID_TOKEN }),
		);
		assert.ok(html.includes('data-testid="passport-qr-verification"'));
		assert.ok(
			html.includes(`href="${expectedUrl}"`),
			`Expected public implant passport href ${expectedUrl}`,
		);
		assert.ok(html.includes(">Цифровой паспорт<"));
		assert.equal(html.includes("PASSPORT"), false);
		assert.equal(html.includes("/portal/warranty"), false);

		const renderedSvg = extractRenderedQrSvg(html);
		assert.ok(renderedSvg, "QR SVG must render for valid qrToken");
		const expectedSvg = generateQrCodeSvg(expectedUrl, {
			size: 38,
			margin: 1,
			title: "QR-код паспорта имплантата",
		});
		assert.equal(
			normalizeSvgForCompare(renderedSvg),
			normalizeSvgForCompare(expectedSvg),
			"Rendered QR SVG must encode the public implant passport URL verbatim",
		);

		// Relative path without origin / with "null" origin
		setMockOrigin("null");
		const nullOriginHtml = renderToStaticMarkup(
			React.createElement(ImplantPassportCard, { data, qrToken: `  ${VALID_TOKEN}  ` }),
		);
		assert.ok(
			nullOriginHtml.includes(`href="/#/portal/implant-passport/${VALID_TOKEN}"`),
			"Must strip literal 'null' origin and trim token",
		);
	});

	it("2. ImplantPassportCard extracts token from qrPublicPath, prioritizes valid path token, and rejects unsafe/short tokens", () => {
		setMockOrigin("https://clinic.example");
		const data = {
			...generateWarrantyPassportRecord({ toothFdi: 36, brand: "Dentium", patientName: "Петров П. П." }),
			passportId: "IMP-2026-0091",
		};

		const fromApiPath = renderToStaticMarkup(
			React.createElement(ImplantPassportCard, {
				data,
				qrPublicPath: `/api/public/implant-passport/${VALID_TOKEN}`,
			}),
		);
		assert.ok(
			fromApiPath.includes(`href="https://clinic.example/#/portal/implant-passport/${VALID_TOKEN}"`),
		);
		assert.equal(fromApiPath.includes("/api/public/implant-passport/"), false);
		assert.ok(fromApiPath.includes(">IMP-2026-0091<"));

		// Short/unsafe qrPublicPath falls back to valid direct qrToken
		const shortPathWithDirect = resolveImplantPassportVerificationTarget({
			qrPublicPath: "/api/public/implant-passport/short",
			qrToken: ALT_VALID_TOKEN,
			passportId: "IMP-2026-0091",
			origin: "https://clinic.example",
		});
		assert.equal(shortPathWithDirect.isPublicPassport, true);
		assert.equal(shortPathWithDirect.publicToken, ALT_VALID_TOKEN);
		assert.equal(
			shortPathWithDirect.url,
			`https://clinic.example/#/portal/implant-passport/${ALT_VALID_TOKEN}`,
		);

		// Unsafe tokens without safe passportId must yield empty target (never "PASSPORT")
		for (const badInput of [
			{ qrPublicPath: "javascript:alert(1)", qrToken: "", passportId: "" },
			{ qrPublicPath: "/api/public/implant-passport/../admin", qrToken: "short", passportId: "" },
			{ qrPublicPath: null, qrToken: "<script>alert(1)</script>", passportId: "IMP-SSOT-null-1" },
		]) {
			const res = resolveImplantPassportVerificationTarget({
				...badInput,
				origin: "https://clinic.example",
			});
			assert.equal(res.url, "");
			assert.equal(res.isPublicPassport, false);
			assert.equal(res.publicToken, null);
		}
	});

	it("3. ImplantPassportCard hides QR block completely when both qrToken/qrPublicPath and passportId are empty or synthetic null", () => {
		setMockOrigin("https://clinic.example");
		for (const passportId of ["", "   ", "IMP-SSOT-null-763802", "undefined", "null"]) {
			const data = {
				...generateWarrantyPassportRecord({ toothFdi: 46, brand: "Osstem", patientName: "Сидоров С. С." }),
				passportId,
			};
			const html = renderToStaticMarkup(
				React.createElement(ImplantPassportCard, { data, qrToken: null, qrPublicPath: null }),
			);
			assert.equal(
				html.includes("passport-qr-verification"),
				false,
				`Must hide QR block for passportId=${JSON.stringify(passportId)}`,
			);
			assert.equal(html.includes("passport-qr-link"), false);
			assert.equal(html.includes("QR проверен"), false);
			assert.equal(html.includes("PASSPORT"), false);
			assert.equal(html.includes("/portal/warranty"), false);
		}
	});

	it("4. ImplantPassportCard keeps warranty portal fallback when safePassportId is non-empty and no public token exists", () => {
		setMockOrigin("https://clinic.example");
		const data = {
			...generateWarrantyPassportRecord({ toothFdi: 21, brand: "Nobel Biocare", patientName: "Орлов О. О." }),
			passportId: "IMP-REAL-2026-42",
		};
		const expectedWarrantyUrl = buildWarrantyPortalUrl("IMP-REAL-2026-42", "https://clinic.example");
		const html = renderToStaticMarkup(React.createElement(ImplantPassportCard, { data }));
		assert.ok(html.includes('data-testid="passport-qr-verification"'));
		assert.ok(html.includes(`href="${expectedWarrantyUrl}"`));
		assert.equal(html.includes("PASSPORT"), false);

		const renderedSvg = extractRenderedQrSvg(html);
		assert.ok(renderedSvg);
		const expectedSvg = generateQrCodeSvg(expectedWarrantyUrl, {
			size: 38,
			margin: 1,
			title: "QR-код паспорта IMP-REAL-2026-42",
		});
		assert.equal(
			normalizeSvgForCompare(renderedSvg),
			normalizeSvgForCompare(expectedSvg),
			"Warranty fallback QR SVG must encode exact warranty URL with real passportId",
		);
	});

	it("5. buildFallbackDentalLabPassport sets cementationProtocol to null (no fabricated adhesive protocol) and renders 'Не указан'", () => {
		const fallbackPassport = buildFallbackDentalLabPassport({
			orderId: "01945000-0000-7000-8000-000000000299",
			orderNumber: "ЗТЛ-299",
			fixationDateKey: "2026-12-30",
			patientFullName: "Соколова Мария Ивановна",
			doctorFullName: "Петров И. В.",
			clinicName: "Наименование клиники не указано",
			technicianLabName: null,
			toothFdi: "16",
			materialTitle: "Коронка из диоксида циркония",
			shade: "A2",
		});

		assert.equal(fallbackPassport.cementationProtocol, null);
		assert.equal(fallbackPassport.clinicName, "Наименование клиники не указано");
		assert.equal(fallbackPassport.warrantyYears, 5, "Zirconia must follow SSOT calculateWarrantyTerms (5 years)");
		assert.equal(fallbackPassport.warrantyMonths, 60, "Zirconia must follow SSOT calculateWarrantyTerms (60 months)");
		assert.equal(fallbackPassport.expirationDate, "2031-12-30", "Must use addCalendarMonthsYmd instead of +730 days");

		const normalized = normalizeToOrthopedicPassportData(fallbackPassport);
		assert.equal(normalized.fixationTypeLabel, undefined);

		const nullHtml = renderToStaticMarkup(
			React.createElement(OrthopedicPassportA4Modal, {
				isOpen: true,
				embedded: true,
				onClose: () => {},
				passport: fallbackPassport,
			}),
		);
		assert.equal(nullHtml.includes("Адгезивный протокол двойного отверждения"), false);
		assert.equal(nullHtml.includes("композитный цемент"), false);
		assert.ok(nullHtml.includes("Вид фиксации:"));
		assert.ok(nullHtml.includes("Не указан"));

		// Explicit cementation protocol is preserved verbatim
		const explicitPassport = {
			...fallbackPassport,
			cementationProtocol: "Стеклоиономерный цемент двойного отверждения",
		};
		const explicitNorm = normalizeToOrthopedicPassportData(explicitPassport);
		assert.equal(
			explicitNorm.fixationTypeLabel,
			"Стеклоиономерный цемент двойного отверждения",
		);
		const explicitHtml = renderToStaticMarkup(
			React.createElement(OrthopedicPassportA4Modal, {
				isOpen: true,
				embedded: true,
				onClose: () => {},
				passport: explicitPassport,
			}),
		);
		assert.ok(explicitHtml.includes("Стеклоиономерный цемент двойного отверждения"));
	});
});
