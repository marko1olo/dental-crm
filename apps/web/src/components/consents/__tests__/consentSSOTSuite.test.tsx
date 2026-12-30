/**
 * apps/web/src/components/consents/__tests__/consentSSOTSuite.test.tsx
 *
 * Канонический Red Team тестовый сьют информированных согласий и договоров DENTE CRM.
 * Проверка 15 бланков, пакетного подписания, Мандатов 8e (Zero Disabled Buttons),
 * 8x (человеческий язык), 8am (1 Primary CTA), Apple HIG mobile touch и сквозного монтирования (8aq).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	BARE_TEAL_BG_RE,
	findButtonTags,
	findDisabledButtonTags,
	getTagClassAttr,
	isPrimaryButtonClass,
} from "../../../tests/helpers/htmlButtonAssertions.js";

import {
	CANONICAL_CONSENT_CATALOG,
	getConsentDocumentById,
	generateConsentPrintHtml,
	computeConsentIntegrityHash,
	type ConsentDocumentId,
	type ConsentSignStatus,
} from "../consentCatalogData";
import { ConsentStudioModal } from "../index";
import { WorkspaceStudioOverlayHost } from "../../appLayout/WorkspaceStudioOverlayHost";
import { resolveClinicRoute } from "../../../router/routeResolver";

describe("Red Team Inquisition: Consents & Legal Documents SSOT", () => {
	it("1.1. Registers exactly 15 statutory healthcare consent templates of Russian dentistry", () => {
		assert.equal(CANONICAL_CONSENT_CATALOG.length, 15, "Catalog must contain exactly 15 statutory forms");

		const expectedIds: ConsentDocumentId[] = [
			"therapy",
			"endodontics",
			"orthopedics",
			"surgery",
			"implant",
			"orthodontics",
			"anesthesia",
			"pediatric",
			"hygiene",
			"radiology",
			"personal_data",
			"periodontics",
			"sedation",
			"paid_contract",
			"refusal",
		];

		const actualIds = CANONICAL_CONSENT_CATALOG.map((doc) => doc.id);
		assert.deepEqual(actualIds, expectedIds);

		// Проверка ключевых клинических согласий
		const therapy = getConsentDocumentById("therapy");
		assert.ok(therapy.title.includes("терапевтическое лечение"));
		assert.ok(therapy.risks.length >= 1);

		const endo = getConsentDocumentById("endodontics");
		assert.ok(endo.title.includes("эндодонтическое лечение"));

		const surgery = getConsentDocumentById("surgery");
		assert.ok(surgery.title.includes("хирургическое лечение"));

		const implant = getConsentDocumentById("implant");
		assert.ok(implant.title.includes("имплантацию"));

		const personalData = getConsentDocumentById("personal_data");
		assert.ok(personalData.title.includes("персональных данных"));

		const contract = getConsentDocumentById("paid_contract");
		assert.ok(contract.title.includes("платных медицинских услуг"));
	});

	it("1.2. Supports all 3 canonical signature statuses: signed_digital, signed_paper, pending", () => {
		const doc = getConsentDocumentById("therapy");

		// Статус pending
		const pendingHtml = generateConsentPrintHtml(doc, undefined, { status: "pending" });
		assert.ok(pendingHtml.includes("empty-stamp"));
		assert.ok(pendingHtml.includes("Подпись пациента:"));

		// Статус signed_paper
		const paperHtml = generateConsentPrintHtml(doc, undefined, {
			status: "signed_paper",
			signedAt: "31.10.2026",
		});
		assert.ok(paperHtml.includes("paper"));
		assert.ok(paperHtml.includes("ПОДПИСАНО НА БУМАЖНОМ НОСИТЕЛЕ"));

		// Статус signed_digital
		const digitalHtml = generateConsentPrintHtml(doc, undefined, {
			status: "signed_digital",
			signedAt: "31.10.2026 15:30",
			signatureSvg: '<svg class="sig"></svg>',
		});
		assert.ok(digitalHtml.includes("digital"));
		assert.ok(digitalHtml.includes("ПОДПИСАНО ПРОСТОЙ ЭЛЕКТРОННОЙ ПОДПИСЬЮ"));
		assert.ok(digitalHtml.includes('class="sig"'));
	});

	it("1.3. Print HTML generator contains valid A4 print styles and party metadata", () => {
		const doc = getConsentDocumentById("paid_contract");
		const html = generateConsentPrintHtml(
			doc,
			{
				patientName: "Алексеев Петр Сергеевич",
				birthDate: "12.08.1990",
				passport: "серия 4511 № 987654",
				clinicName: "Клиника «DENTE Элит»",
				doctorName: "Кузнецов И.В.",
			},
			{ status: "pending" },
		);

		assert.ok(html.includes("@page { size: A4 portrait; margin: 15mm; }"));
		assert.ok(html.includes("Алексеев Петр Сергеевич"));
		assert.ok(html.includes("12.08.1990"));
		assert.ok(html.includes("Клиника «DENTE Элит»"));
	});

	it("1.4. Computes deterministic cryptographic integrity hash for consent signature", () => {
		const hash1 = computeConsentIntegrityHash("therapy", "Иванов И.И.", "31.10.2026 15:00", "SVG-SIG-DATA");
		const hash2 = computeConsentIntegrityHash("therapy", "Иванов И.И.", "31.10.2026 15:00", "SVG-SIG-DATA");
		const hash3 = computeConsentIntegrityHash("therapy", "Петров П.П.", "31.10.2026 15:00", "SVG-SIG-DATA");

		assert.ok(hash1.startsWith("DENTE-SSOT-"), "Hash must have canonical prefix");
		assert.equal(hash1, hash2, "Identical inputs must yield identical hash");
		assert.notEqual(hash1, hash3, "Different patients must yield different hashes");
	});

	it("2.1. Mandate 8e: Doctor Autonomy — ZERO disabled or aria-disabled controls in ConsentStudioModal", () => {
		const html = renderToStaticMarkup(
			<ConsentStudioModal
				isOpen={true}
				onClose={() => {}}
				patientContext={{ patientName: "Иванов И.И." }}
			/>,
		);

		const nonButtonControlTags =
			html.match(/<(?:input|select|textarea)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) ?? [];
		const htmlDisabledControls = [
			...findDisabledButtonTags(html),
			...nonButtonControlTags.filter((tag) =>
				/\sdisabled(?:\s|>|\/|$)/i.test(tag.replace(/=\s*(?:"[^"]*"|'[^']*')/g, "")),
			),
		];
		const ariaDisabledControls = [
			...html.matchAll(/<(?:button|input|select|textarea)\b[^>]*\saria-disabled=["']true["']/gi),
		].map((m) => m[0]);

		assert.deepEqual(
			htmlDisabledControls,
			[],
			[
				`СЛОМАНО (Мандат 8e): найдены заблокированные HTML-контролы (${htmlDisabledControls.length} шт.): ${htmlDisabledControls.join(" | ")}.`,
				"КЛИНИКА: врач у кресла не может подписать или распечатать согласие, если Primary CTA или чекбоксы заблокированы атрибутом disabled.",
				"ЗАПРЕЩЕНО: возвращать наивный html.includes('disabled') (ложно срабатывает на Tailwind disabled:opacity-50) или добавлять .skip.",
				"КУДА СМОТРЕТЬ: apps/web/src/components/documents/DocumentsStudioModal.tsx — сними disabled с кнопок действий (оставь мягкую подсказку вместо блокировки).",
			].join(" "),
		);
		assert.deepEqual(
			ariaDisabledControls,
			[],
			[
				`СЛОМАНО (Мандат 8e / a11y): найдены aria-disabled="true" контролы (${ariaDisabledControls.length} шт.): ${ariaDisabledControls.join(" | ")}.`,
				"КЛИНИКА: скринридер и клавиатурная навигация объявляют кнопку подписания/печати недоступной.",
				"КУДА СМОТРЕТЬ: apps/web/src/components/documents/DocumentsStudioModal.tsx — убери aria-disabled='true' у интерактивных кнопок студии согласий.",
			].join(" "),
		);
		assert.ok(
			html.includes("Подписать пакет согласий"),
			"СЛОМАНО: в ConsentStudioModal отсутствует главный CTA «Подписать пакет согласий». Врач не сможет подписать пакет бланков перед приёмом. Проверь DocumentsStudioModal.tsx.",
		);
		assert.ok(
			html.includes("Печать чистого бланка А4") || html.includes("Печать бланка А4"),
			"СЛОМАНО: в ConsentStudioModal отсутствует кнопка «Печать чистого бланка А4». В клинике без планшета врач обязан напечатать бумажный бланк. Проверь DocumentsStudioModal.tsx.",
		);
	});

	it("2.2. Mandate 8am: Exactly ONE Primary CTA button (#0d9488 / --primary) on the screen", () => {
		const html = renderToStaticMarkup(
			<ConsentStudioModal
				isOpen={true}
				onClose={() => {}}
			/>,
		);

		const batchBtnTag = html.match(/<button[^>]*data-testid="btn-batch-sign-consents"[^>]*>/)?.[0] ?? "";
		assert.ok(batchBtnTag.includes("bg-[var(--primary)]"), "Batch sign button must use canonical bg-[var(--primary)] CTA");
		assert.ok(html.includes("Подписать пакет согласий"));
		const primaryCtaCount = findButtonTags(html).filter((tag) =>
			isPrimaryButtonClass(getTagClassAttr(tag)),
		).length;
		assert.equal(primaryCtaCount, 1, "Must render strictly ONE filled Primary CTA button on the modal");
		const printBlankTag = html.match(/<button[^>]*data-testid="btn-print-blank-consent"[^>]*>/)?.[0] ?? "";
		const printBlankCls = getTagClassAttr(printBlankTag);
		assert.equal(printBlankCls.includes("bg-[var(--primary)]"), false, "Print blank button must be Secondary, not Primary");
		assert.equal(BARE_TEAL_BG_RE.test(printBlankCls), false, "Print blank button must not use bare teal background");
	});

	it("2.3. Mandate 8x & 8ap: Zero raw bureaucratic circular numbers in user buttons and labels", () => {
		const html = renderToStaticMarkup(
			<ConsentStudioModal
				isOpen={true}
				onClose={() => {}}
			/>,
		);

		assert.equal(html.includes("Форма 1051н"), false, "Must not contain raw 'Форма 1051н'");
		assert.equal(html.includes("Приказ 804н"), false, "Must not contain raw 'Приказ 804н'");
		assert.equal(html.includes("Закон 152-ФЗ"), false, "Must not contain raw 'Закон 152-ФЗ'");
	});

	it("2.4. Apple HIG Mobile Touch Ergonomics: Drag Handle 36x5px, min-h 44px, and Bottom Sheet", () => {
		const html = renderToStaticMarkup(
			<ConsentStudioModal
				isOpen={true}
				onClose={() => {}}
			/>,
		);

		assert.ok(html.includes("w-9 h-1.5"), "Mobile drag handle 36x5px must be present");
		assert.ok(html.includes("rounded-t-[24px]"), "Bottom Sheet drawer rounded-t-[24px] must be present");
		assert.ok(html.includes("min-h-[44px]"), "Touch targets must be >= 44px");
		assert.ok(html.includes("overflow-x-clip"), "Zero horizontal drift via overflow-x-clip");
	});

	it("3.1. WorkspaceStudioOverlayHost mounts cleanly and routes consents deep-links", () => {
		const html = renderToStaticMarkup(<WorkspaceStudioOverlayHost />);
		assert.ok(html !== undefined && !html.includes("undefined"));
		assert.equal(resolveClinicRoute("?consents=1", "#consents").studio?.kind, "consents");
	});

	it("3.2. XSS safety & blank underscores in consent HTML/text generators and zero '804н' in questionnaire", async () => {
		const { generateInformedConsentTemplate } = await import("../consentCatalogData.js");
		const { CONSENT_HEALTH_QUESTIONNAIRE, CONSENT_ORTHODONTICS } = await import("../consentTemplates.js");

		assert.ok(!CONSENT_HEALTH_QUESTIONNAIRE.statutoryBasis.includes("804н"), "UI template must not display 804н");
		const orthoRetentionText = CONSENT_ORTHODONTICS.sections.map((s) => s.content).join(" ");
		assert.ok(orthoRetentionText.includes("несъёмных"), "Orthodontics consent must use proper Russian 'несъёмных'");
		assert.equal(/несъемн/i.test(orthoRetentionText), false, "Orthodontics consent must not contain 'несъемн'");

		const blankText = generateInformedConsentTemplate(
			{
				clinic: { name: "", inn: "", ogrn: "", address: "", license: "", phone: "" },
				patient: { fullName: "", birthDate: "", passport: "", address: "", phone: "" },
				doctor: { fullName: "", specialty: "" },
				documentNumber: "БЛ-1",
				documentDate: "01.05.2026",
				services: [],
				totalAmountKopecks: 0,
			},
			"therapy",
		);
		assert.ok(blankText.includes("________________"), "Empty patient/doctor fields must render underscore blanks");

		const doc = getConsentDocumentById("therapy");
		assert.ok(doc, "Therapy consent template must exist");
		const maliciousHtml = generateConsentPrintHtml(
			doc,
			{
				patientName: '<script>alert("xss")</script>',
				diagnosisText: '<img src=x onerror="alert(2)">',
			},
			{
				status: "signed_digital",
				signedAt: "2026-05-01",
				signatureSvg: '<svg viewBox="0 0 100 50" onload="alert(3)"><script>steal()</script><path d="M0 0 L10 10" onclick="hack()"/></svg>',
			},
		);
		assert.ok(!maliciousHtml.includes('<script>alert("xss")</script>'));
		assert.ok(!maliciousHtml.includes("<script>steal()</script>"));
		assert.ok(!maliciousHtml.includes('onload="alert(3)"'));
		assert.ok(!maliciousHtml.includes('onclick="hack()"'));
		assert.ok(!maliciousHtml.includes('onerror="alert(2)"'));
		assert.ok(maliciousHtml.includes("<path d=\"M0 0 L10 10\""));
	});

	it("4.1. Verifies testids for automation: consent-studio-modal, consent-signature-pad, print buttons", () => {
		const html = renderToStaticMarkup(
			<ConsentStudioModal
				isOpen={true}
				onClose={() => {}}
				patientContext={{ patientName: "Тестовый Пациент" }}
			/>,
		);

		assert.ok(html.includes('data-testid="consent-studio-modal"'), "Must have data-testid='consent-studio-modal'");
		assert.ok(html.includes('data-testid="consent-signature-pad"'), "Must have data-testid='consent-signature-pad'");
		assert.ok(html.includes('data-testid="btn-batch-sign-consents"'), "Must have data-testid='btn-batch-sign-consents'");
		assert.ok(html.includes('data-testid="btn-print-blank-consent"'), "Must have data-testid='btn-print-blank-consent'");
		assert.ok(html.includes('data-testid="btn-confirm-paper-signed"'), "Must have data-testid='btn-confirm-paper-signed'");
	});
});
