import assert from "node:assert/strict";
import { describe, it } from "node:test";
import vm from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	dispatchBookingCompletedMessage,
	observeEmbedFrameHeight,
	resolveEmbedParentOrigin,
} from "../components/booking/engine/bookingEmbedDispatchUtils";
import { resolveActiveBookingSlug } from "../components/settings/PublicBookingLinkPanel";
import {
	BookingLinkShareCard,
	buildBookingEmbedSnippet,
	buildEmbedResizeListenerScript,
	EMBED_RESIZE_MAX_HEIGHT_PX,
	EMBED_RESIZE_MIN_HEIGHT_PX,
	formatBookingLinkPreview,
	resolveEmbedBookingUrl,
	resolveShareableBookingUrl,
} from "../components/settings/booking/BookingLinkShareCard";
import { useConsentContextBuilder } from "../components/visit/consents/hooks/useConsentContextBuilder";
import {
	BRANDING_API_MAX_URL_LENGTH,
	ClinicBrandingUploadCard,
	validateBrandingAssetUrl,
	validateBrandingImageFile,
} from "../features/settings-onboarding/sections/clinic/ClinicBrandingUploadCard";

function ConsentContextProbe(props: {
	readonly dashboard?: Parameters<typeof useConsentContextBuilder>[0]["dashboard"];
}) {
	const { substitutionContext } = useConsentContextBuilder({
		dashboard: props.dashboard,
		consentRecords: {},
		isVisitClosed: false,
	});
	return React.createElement(
		"pre",
		{ "data-testid": "consent-probe" },
		JSON.stringify({
			clinicName: substitutionContext.clinicName,
			licenseNumber: substitutionContext.licenseNumber,
			date: substitutionContext.date,
		}),
	);
}

describe("BL-1..BL-3 Web Quick Wins (Consents, Branding Upload, Booking Share, Embed Origin)", () => {
	it("1. useConsentContextBuilder never leaks DENTE or ЛО41- on empty profile and formats date in clinicTimezone", () => {
		const emptyHtml = renderToStaticMarkup(React.createElement(ConsentContextProbe));
		assert.equal(emptyHtml.includes("DENTE"), false);
		assert.equal(emptyHtml.includes("ЛО41-"), false);
		const emptyDecoded = emptyHtml.replace(/&quot;/g, '"');
		assert.match(emptyDecoded, /"clinicName":""/);
		assert.match(emptyDecoded, /"licenseNumber":""/);
		assert.match(emptyDecoded, /"date":"\d{2}\.\d{2}\.\d{4}"/);

		const filledHtml = renderToStaticMarkup(
			React.createElement(ConsentContextProbe, {
				dashboard: {
					clinicSettings: {
						profile: {
							brandName: "Улыбка+",
							medicalLicenseNumber: "Л041-01137-77/00999999",
							timezone: "Asia/Vladivostok",
						},
					},
				},
			}),
		);
		assert.ok(filledHtml.includes("Улыбка+"));
		assert.ok(filledHtml.includes("Л041-01137-77/00999999"));
	});

	it("2. ClinicBrandingUploadCard rejects SVG files/data URLs and >2000 char URLs, matching API", () => {
		const svgFileErr = validateBrandingImageFile({
			name: "logo.svg",
			type: "image/svg+xml",
		});
		assert.ok(svgFileErr && svgFileErr.includes("SVG"));
		assert.ok(validateBrandingImageFile({ name: "vector.SVG", type: "" }));
		assert.equal(validateBrandingImageFile({ name: "logo.png", type: "image/png" }), null);
		assert.equal(validateBrandingImageFile({ name: "logo.webp", type: "image/webp" }), null);
		assert.equal(validateBrandingImageFile({ name: "logo.jpg", type: "image/jpeg" }), null);
		assert.ok(validateBrandingImageFile({ name: "doc.pdf", type: "application/pdf" }));

		assert.ok(
			validateBrandingAssetUrl(
				"Логотип клиники",
				"data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
			),
		);
		assert.ok(validateBrandingAssetUrl("Логотип клиники", "blob:https://app.test/123"));
		assert.ok(validateBrandingAssetUrl("Логотип клиники", "javascript:alert(1)"));
		const overLimit = `https://cdn.example.ru/${"a".repeat(BRANDING_API_MAX_URL_LENGTH)}`;
		assert.ok(validateBrandingAssetUrl("Логотип клиники", overLimit));
		assert.equal(
			validateBrandingAssetUrl("Логотип клиники", "https://cdn.example.ru/logo.png"),
			null,
		);
		assert.equal(validateBrandingAssetUrl("Логотип клиники", ""), null);

		const html = renderToStaticMarkup(React.createElement(ClinicBrandingUploadCard));
		assert.equal(html.includes("image/svg+xml"), false);
		assert.ok(html.includes('accept="image/png,image/jpeg,image/webp"'));
		assert.equal(html.includes("https:// "), false, "Placeholder must not have a space after https://");
		assert.ok(html.includes("Подставляем в бланки медкарты, договоры, акты и счета."));
		assert.ok(html.includes("Изображение подписи для справок, договоров и актов"));
		assert.ok(html.includes('data-testid="btn-save-branding-assets"'));
		const saveBtnMatch = html.match(/<button[^>]*data-testid="btn-save-branding-assets"[^>]*>/);
		assert.ok(saveBtnMatch, "Save branding button must render");
		assert.equal(
			saveBtnMatch[0].includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)]"),
			false,
			"Save branding button must be Secondary so #settings/clinic keeps a single Primary CTA",
		);
		assert.equal(
			saveBtnMatch[0].includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white"),
			false,
			"Save branding button must not hardcode text-white on Primary fill",
		);
		assert.equal(html.includes("Сохранение..."), false);
	});

	it("3. BookingLinkShareCard never fakes an unregistered slug and replaces UUID only with a valid server slug", () => {
		const uuidUrl = "https://app.dentecrm.ru/#/portal/booking/01930000-0000-7000-8000-000000000001";
		assert.equal(resolveShareableBookingUrl(uuidUrl, undefined), uuidUrl);
		assert.equal(resolveShareableBookingUrl(uuidUrl, "evil/../../etc"), uuidUrl);
		assert.equal(
			resolveShareableBookingUrl(uuidUrl, "ulybka-clinic"),
			"https://app.dentecrm.ru/#/portal/booking/ulybka-clinic",
		);
		assert.equal(formatBookingLinkPreview(uuidUrl, "Стоматология Улыбка"), uuidUrl);

		const htmlWithSlug = renderToStaticMarkup(
			React.createElement(BookingLinkShareCard, {
				bookingUrl: uuidUrl,
				clinicName: "Стоматология Улыбка",
				publicSlug: "ulybka-clinic",
			}),
		);
		assert.equal(htmlWithSlug.includes("01930000"), false);
		assert.ok(htmlWithSlug.includes("ulybka-clinic"));
		assert.ok(htmlWithSlug.includes('data-testid="booking-share-url-display"'));
		assert.ok(htmlWithSlug.includes("break-all"));
		assert.equal(htmlWithSlug.includes("<input"), false, "Long booking URL must not clip inside single-line input");

		const htmlWithoutSlug = renderToStaticMarkup(
			React.createElement(BookingLinkShareCard, {
				bookingUrl: uuidUrl,
				clinicName: "Стоматология Улыбка",
			}),
		);
		const summaryMatch = htmlWithoutSlug.match(/data-testid="booking-share-url-display"[^>]*>([^<]+)</);
		assert.ok(summaryMatch && summaryMatch[1], "Summary display must render");
		assert.equal(
			summaryMatch[1].includes("01930000"),
			false,
			"Default visible booking-share-url-display must hide raw UUID",
		);
		assert.ok(htmlWithoutSlug.includes("Прямая ссылка готова"));
		assert.ok(
			htmlWithoutSlug.includes(
				"Короткий адрес появится, когда зададите имя клиники для витрины. Пока копируется прямая ссылка.",
			),
		);
		assert.ok(htmlWithoutSlug.includes("<details"), "Full URL must remain accessible in expandable details");
		assert.ok(htmlWithoutSlug.includes("Показать полный адрес"));
		assert.ok(htmlWithoutSlug.includes(`data-testid="booking-share-full-url"`));
		assert.ok(htmlWithoutSlug.includes(`href="${uuidUrl}"`), "Open link must retain exact working URL");
		assert.ok(htmlWithoutSlug.includes(`>${uuidUrl}</div>`), "Details panel must expose exact working URL");
	});

	it("4. bookingEmbedDispatchUtils never uses wildcard '*' targetOrigin and safely guards SSR ResizeObserver", () => {
		assert.equal(resolveEmbedParentOrigin("*", ""), null);
		assert.equal(resolveEmbedParentOrigin("null", ""), null);
		assert.equal(resolveEmbedParentOrigin("javascript:alert(1)", ""), null);
		assert.equal(resolveEmbedParentOrigin("http://evil.example/page", ""), null);
		assert.equal(
			resolveEmbedParentOrigin("https://myclinic.ru/booking", ""),
			"https://myclinic.ru",
		);
		assert.equal(
			resolveEmbedParentOrigin(undefined, "https://tilda.cc/page"),
			"https://tilda.cc",
		);
		assert.equal(
			resolveEmbedParentOrigin("http://127.0.0.1:5173/embed", ""),
			"http://127.0.0.1:5173",
		);

		const receipt = {
			bookingId: "b-1",
			referenceNumber: "REF-1",
			status: "CONFIRMED" as const,
			isNightMode: false,
			message: "Запись подтверждена",
			doctorName: "Орлов А.В.",
			date: "2026-12-28",
			time: "10:00",
			patientName: "Тестовый Пациент",
			patientPhone: "+79991112233",
			createdAt: "2026-12-27T10:00:00Z",
		};

		// In SSR without window, both functions are safe no-ops
		assert.equal(dispatchBookingCompletedMessage(receipt, { targetOrigin: "https://myclinic.ru" }), false);
		const disconnect = observeEmbedFrameHeight({ targetOrigin: "https://myclinic.ru" });
		assert.doesNotThrow(() => disconnect());

		// Simulate iframe postMessage and verify zero wildcard '*' usage, ?parentOrigin=, allowedOrigins, and ResizeObserver cleanup
		const posted: Array<{ message: unknown; origin: string }> = [];
		let disconnectedCount = 0;
		let observerCallback: (() => void) | null = null;
		const prevWindow = globalThis.window;
		const prevDocument = globalThis.document;
		const prevResizeObserver = Reflect.get(globalThis, "ResizeObserver");
		const fakeParent = {
			postMessage: (message: unknown, origin: string) => {
				posted.push({ message, origin });
			},
		};
		class FakeResizeObserver {
			constructor(cb: () => void) {
				observerCallback = cb;
			}
			observe() {}
			disconnect() {
				disconnectedCount += 1;
			}
		}
		try {
			assert.equal(resolveEmbedParentOrigin("https://*.evil.ru", ""), null);

			Reflect.set(globalThis, "window", {
				parent: fakeParent,
				location: { search: "", hash: "" },
			});
			Reflect.set(globalThis, "document", { referrer: "" });
			Reflect.set(globalThis, "ResizeObserver", FakeResizeObserver);

			assert.equal(dispatchBookingCompletedMessage(receipt), false);
			assert.equal(posted.length, 0);

			assert.equal(
				dispatchBookingCompletedMessage(receipt, { targetOrigin: "https://myclinic.ru/page" }),
				true,
			);
			assert.equal(posted.length, 1);
			assert.equal(posted[0]?.origin, "https://myclinic.ru");

			// Allowlist rejects unapproved origin and empty allowlist fails closed
			assert.equal(
				dispatchBookingCompletedMessage(receipt, {
					targetOrigin: "https://evil.example",
					allowedOrigins: ["https://myclinic.ru"],
				}),
				false,
			);
			assert.equal(
				dispatchBookingCompletedMessage(receipt, {
					targetOrigin: "https://myclinic.ru",
					allowedOrigins: [],
				}),
				false,
			);
			assert.equal(
				dispatchBookingCompletedMessage(receipt, {
					targetOrigin: "https://myclinic.ru",
					allowedOrigins: ["https://myclinic.ru"],
				}),
				true,
			);

			// Validated ?parentOrigin= works when document.referrer is empty
			Reflect.set(globalThis, "window", {
				parent: fakeParent,
				location: { search: "?parentOrigin=https%3A%2F%2Fsite.clinic.ru%2Fbook", hash: "" },
			});
			assert.equal(resolveEmbedParentOrigin(), "https://site.clinic.ru");

			// ResizeObserver emits height to verified origin and stops after disconnect()
			let fakeHeight = 420;
			const fakeEl = {
				get scrollHeight() {
					return fakeHeight;
				},
				getBoundingClientRect: () => ({ height: fakeHeight }),
			};
			posted.length = 0;
			const stopObserving = observeEmbedFrameHeight({ element: fakeEl });
			assert.equal(posted.length, 1);
			assert.deepEqual(posted[0], {
				message: { type: "DENTE_EMBED_RESIZE", height: 420 },
				origin: "https://site.clinic.ru",
			});
			fakeHeight = 560;
			observerCallback?.();
			assert.equal(posted.length, 2);
			assert.deepEqual(posted[1], {
				message: { type: "DENTE_EMBED_RESIZE", height: 560 },
				origin: "https://site.clinic.ru",
			});
			stopObserving();
			assert.equal(disconnectedCount, 1);
			fakeHeight = 700;
			observerCallback?.();
			assert.equal(posted.length, 2, "Must not emit postMessage after disconnect()");

			// Malicious ?parentOrigin=javascript:... is rejected
			Reflect.set(globalThis, "window", {
				parent: fakeParent,
				location: { search: "?parentOrigin=javascript%3Aalert(1)", hash: "" },
			});
			assert.equal(resolveEmbedParentOrigin(), null);
		} finally {
			if (prevWindow === undefined) Reflect.deleteProperty(globalThis, "window");
			else Reflect.set(globalThis, "window", prevWindow);
			if (prevDocument === undefined) Reflect.deleteProperty(globalThis, "document");
			else Reflect.set(globalThis, "document", prevDocument);
			if (prevResizeObserver === undefined) Reflect.deleteProperty(globalThis, "ResizeObserver");
			else Reflect.set(globalThis, "ResizeObserver", prevResizeObserver);
		}
	});

	it("5. resolveEmbedBookingUrl emits /embed/:slug/booking or /embed/booking/:orgId, and DENTE_EMBED_RESIZE enforces origin, source, type, and height clamp", () => {
		const orgUuid = "01930000-0000-7000-8000-000000000001";
		const hashBookingUrl = `https://app.dentecrm.ru/#/portal/booking/${orgUuid}`;

		assert.equal(
			resolveEmbedBookingUrl(hashBookingUrl, "ulybka-clinic"),
			"https://app.dentecrm.ru/embed/ulybka-clinic/booking",
		);
		assert.equal(
			resolveEmbedBookingUrl(hashBookingUrl, null),
			`https://app.dentecrm.ru/embed/booking/${orgUuid}`,
		);
		assert.equal(
			resolveEmbedBookingUrl(hashBookingUrl, "evil/../../etc"),
			`https://app.dentecrm.ru/embed/booking/${orgUuid}`,
		);
		assert.equal(
			resolveEmbedBookingUrl(hashBookingUrl, "bad</script><script>alert(1)"),
			`https://app.dentecrm.ru/embed/booking/${orgUuid}`,
		);
		assert.equal(
			resolveEmbedBookingUrl("https://clinic.dente.ru/public/booking/demo", null),
			"https://clinic.dente.ru/embed/demo/booking",
		);
		assert.equal(resolveEmbedBookingUrl("https://app.dentecrm.ru/#/portal/booking", null), "");
		assert.equal(resolveEmbedBookingUrl("https://app.dentecrm.ru/p/", null), "");
		assert.equal(resolveEmbedBookingUrl("javascript:alert(1)", "ulybka-clinic"), "");
		assert.equal(resolveEmbedBookingUrl("", "ulybka-clinic"), "");

		// Active slug gate: disabled mobile-app rows must NOT produce a 404 slug URL
		assert.equal(resolveActiveBookingSlug({ clinicSlug: "ulybka-clinic", isEnabled: true }), "ulybka-clinic");
		assert.equal(resolveActiveBookingSlug({ clinicSlug: "Ulybka-Clinic", isEnabled: true }), "ulybka-clinic");
		assert.equal(resolveActiveBookingSlug({ clinicSlug: "ulybka-clinic", isEnabled: false }), null);
		assert.equal(resolveActiveBookingSlug({ clinicSlug: "evil/../../etc", isEnabled: true }), null);
		assert.equal(resolveActiveBookingSlug(null), null);

		const defaultSnippet = buildBookingEmbedSnippet({
			bookingUrl: hashBookingUrl,
			publicSlug: "ulybka-clinic",
			includeAutoResize: false,
		});
		assert.equal(defaultSnippet.embedUrl, "https://app.dentecrm.ru/embed/ulybka-clinic/booking");
		assert.equal(defaultSnippet.frameId, "dente-booking-ulybka-clinic");
		assert.ok(defaultSnippet.html.includes('src="https://app.dentecrm.ru/embed/ulybka-clinic/booking"'));
		assert.equal(defaultSnippet.html.includes("/#/portal/booking/"), false);
		assert.ok(defaultSnippet.html.includes('referrerpolicy="strict-origin-when-cross-origin"'));
		assert.equal(defaultSnippet.html.includes("<script>"), false);

		const emptySnippet = buildBookingEmbedSnippet({
			bookingUrl: "",
			publicSlug: "ulybka-clinic",
			includeAutoResize: true,
		});
		assert.deepEqual(emptySnippet, { embedUrl: "", frameId: "", html: "" });

		// Optional DENTE_EMBED_RESIZE script: zero eval/XSS and real VM execution
		const resizeSnippet = buildBookingEmbedSnippet({
			bookingUrl: hashBookingUrl,
			publicSlug: "ulybka-clinic",
			includeAutoResize: true,
		});
		assert.equal(resizeSnippet.html.includes("eval("), false);
		assert.equal(resizeSnippet.html.includes("innerHTML"), false);
		assert.equal(resizeSnippet.html.includes("new Function"), false);

		const scriptMatch = resizeSnippet.html.match(/<script>([\s\S]*?)<\/script>/);
		assert.ok(scriptMatch && scriptMatch[1], "Auto-resize snippet must include executable <script> block");

		// Execute the exact emitted listener script in an isolated VM
		const listeners: Array<(event: unknown) => void> = [];
		const fakeFrameWindow = { id: "booking-frame-win" };
		const fakeOtherWindow = { id: "other-frame-win" };
		const fakeFrame = {
			contentWindow: fakeFrameWindow,
			style: { height: "700px" },
		};
		vm.runInNewContext(scriptMatch[1], {
			document: {
				getElementById: (id: string) => (id === resizeSnippet.frameId ? fakeFrame : null),
			},
			window: {
				addEventListener: (eventName: string, cb: (event: unknown) => void) => {
					if (eventName === "message") listeners.push(cb);
				},
			},
			Math,
			Number,
		});
		assert.equal(listeners.length, 1);
		const onMessage = listeners[0];
		assert.ok(onMessage);

		// Forged origin, forged source, wrong type, and non-numeric heights must all be ignored
		onMessage({ origin: "https://evil.example", source: fakeFrameWindow, data: { type: "DENTE_EMBED_RESIZE", height: 500 } });
		onMessage({ origin: "https://app.dentecrm.ru", source: fakeOtherWindow, data: { type: "DENTE_EMBED_RESIZE", height: 500 } });
		onMessage({ origin: "https://app.dentecrm.ru", source: fakeFrameWindow, data: { type: "OTHER", height: 500 } });
		onMessage({ origin: "https://app.dentecrm.ru", source: fakeFrameWindow, data: { type: "DENTE_EMBED_RESIZE", height: "500" } });
		onMessage({ origin: "https://app.dentecrm.ru", source: fakeFrameWindow, data: { type: "DENTE_EMBED_RESIZE", height: Number.NaN } });
		onMessage({ origin: "https://app.dentecrm.ru", source: fakeFrameWindow, data: { type: "DENTE_EMBED_RESIZE", height: Number.POSITIVE_INFINITY } });
		onMessage({ origin: "https://app.dentecrm.ru", source: fakeFrameWindow, data: { type: "DENTE_EMBED_RESIZE", height: null } });
		assert.equal(fakeFrame.style.height, "700px");

		// Valid messages clamp cleanly to [320..4000] and round fractional pixels
		onMessage({ origin: "https://app.dentecrm.ru", source: fakeFrameWindow, data: { type: "DENTE_EMBED_RESIZE", height: 120 } });
		assert.equal(fakeFrame.style.height, `${EMBED_RESIZE_MIN_HEIGHT_PX}px`);

		onMessage({ origin: "https://app.dentecrm.ru", source: fakeFrameWindow, data: { type: "DENTE_EMBED_RESIZE", height: 9999 } });
		assert.equal(fakeFrame.style.height, `${EMBED_RESIZE_MAX_HEIGHT_PX}px`);

		onMessage({ origin: "https://app.dentecrm.ru", source: fakeFrameWindow, data: { type: "DENTE_EMBED_RESIZE", height: 684.6 } });
		assert.equal(fakeFrame.style.height, "685px");

		// Malicious frameId/origin cannot break out of <script>
		const escapedScript = buildEmbedResizeListenerScript('x"</script><script>alert(1)', "https://app.dentecrm.ru");
		assert.equal(escapedScript.includes("</script><script>"), false);
		assert.ok(escapedScript.includes("\\u003c/script\\u003e"));
		assert.equal(buildEmbedResizeListenerScript("dente-booking-ok", "javascript:alert(1)"), "");
	});
});
