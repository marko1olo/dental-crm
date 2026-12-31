/**
 * batch368DemoGalleryGeneralInfoRefusalTests6G.test.tsx
 *
 * Live SSR, PostCSS AST, and 11-theme WCAG 2.1 AA regression tests for Batch 368:
 * 1. DemoCaseMediaGallery: zero var(--*, fallback) literals, readable contrast across all 11 themes
 *    (incl. CT density badge --teal-text on --teal-surface and resolution badge --muted on --paper-soft
 *    vs contrast theme --line 1.19:1 failure), clean empty state copy without "данного".
 * 2. PatientTagsMarketingSection: semantic --warn-bg/--warn-fg/--warn-border in icon tile and summary badge,
 *    zero raw amber- classes, crisp toggle accordion states.
 * 3. RegistryNotesCard: eliminates 2.15:1 white-on-amber-500 active chip bug, enforces h-auto! min-h-[44px]
 *    for mobile touch safety, sets aria-pressed, and propagates disabled cleanly.
 * 4. AppointmentRefusalBanner: replaces raw rose-/amber- with semantic --bad-* / --warn-* tokens,
 *    fixes cyber_xray 4.03:1 (--bad-fg on --warn-bg) by binding no_show label/pill to --warn-fg,
 *    keeps Tailwind v4 trailing ! hover overrides, preserves disabled guard and refusal reason copy.
 * 5. operationsCheckboxesAndSkeletons.css (.quick-chip--phi): PostCSS AST asserts border-color: var(--bad-line).
 *
 * NOTE: All readFileSync calls stay strictly at module scope (zero fs reads inside it()).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import postcss from "postcss";
import type { Appointment } from "@dental/shared";
import { DemoCaseMediaGallery } from "../components/demo/caseViewerModal/DemoCaseMediaGallery";
import { DEMO_CLINICAL_CASES } from "../components/demo/caseViewerModal/types";
import { PatientTagsMarketingSection } from "../components/patients/tabs/generalInfo/PatientTagsMarketingSection";
import { RegistryNotesCard } from "../components/patients/tabs/generalInfo/RegistryNotesCard";
import { REGISTRY_SERVICE_TAGS } from "../components/patients/tabs/generalInfo/constants";
import { AppointmentRefusalBanner } from "../components/schedule/appointmentPaymentBadges/AppointmentRefusalBanner";
import { createTestAppointment } from "../components/schedule/__tests__/scheduleTestFixtures";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);
const OPS_CSS_ROOT = postcss.parse(
	readFileSync(
		path.join(WEB_SRC, "styles/operationsStyles/operationsCheckboxesAndSkeletons.css"),
		"utf8",
	),
	{ from: "operationsCheckboxesAndSkeletons.css" },
);

const ALL_11_THEMES = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
] as const;

function readCssColor(token: string, theme: (typeof ALL_11_THEMES)[number]) {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Expected token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

describe("Batch368: DemoCaseMediaGallery, GeneralInfo warn tokens, RefusalBanner & .quick-chip--phi", () => {
	it("1. DemoCaseMediaGallery renders zero var() fallbacks, clean empty copy, and semantic CT/comparison tokens", () => {
		const emptyHtml = renderToStaticMarkup(<DemoCaseMediaGallery media={[]} />);
		assert.ok(emptyHtml.includes('data-testid="demo-media-gallery"'));
		assert.ok(emptyHtml.includes("Снимки и фото для этого кейса пока не добавлены."));
		assert.equal(emptyHtml.includes("данного"), false);
		assert.equal(/var\(--[^,)]+,/.test(emptyHtml), false, "Empty state must not emit var() fallbacks");

		const ctMedia = DEMO_CLINICAL_CASES.all_on_4?.media;
		assert.ok(ctMedia && ctMedia.length > 0);
		const filledHtml = renderToStaticMarkup(<DemoCaseMediaGallery media={ctMedia} />);

		assert.equal(/var\(--[^,)]+,/.test(filledHtml), false, "Gallery HTML must not emit var() fallbacks");
		assert.equal(filledHtml.includes("#64748b"), false);
		assert.equal(filledHtml.includes("#e2e8f0"), false);
		assert.equal(filledHtml.includes("#f8fafc"), false);
		assert.equal(filledHtml.includes("#f1f5f9"), false);
		assert.equal(filledHtml.includes("#0d9488"), false);
		assert.equal(filledHtml.includes("#94a3b8"), false);
		assert.equal(filledHtml.includes("#fca5a5"), false);
		assert.ok(filledHtml.includes("background:var(--teal-surface);color:var(--teal-text)"));
		assert.ok(filledHtml.includes("background:var(--paper-soft);color:var(--muted)"));
		assert.ok(filledHtml.includes("background:var(--bad-bg);border:1px solid var(--bad-line);color:var(--bad-fg)"));
		assert.ok(filledHtml.includes("background:var(--paper-strong);border:1px solid var(--line)"));
		assert.ok(filledHtml.includes("text-[var(--primary-text)]"));
		assert.equal(filledHtml.includes("var(--line-subtle)"), false);

		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--teal-text", "--teal-surface"],
					["--muted", "--paper-soft"],
					["--muted", "--paper"],
					["--bad-fg", "--bad-bg"],
					["--ok-fg", "--ok-bg"],
				],
				["--paper", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `DemoCaseMediaGallery WCAG AA failed in ${theme}: ${failures.join("; ")}`);
		}

		// Regression guard proving --muted on --line fails in contrast & ocean themes
		assert.ok(contrastRatio(readCssColor("--muted", "contrast"), readCssColor("--line", "contrast")) < 4.5);
		assert.ok(contrastRatio(readCssColor("--muted", "ocean"), readCssColor("--line", "ocean")) < 4.5);
	});

	it("2. PatientTagsMarketingSection uses semantic --warn-* tokens with zero raw amber classes", () => {
		const idleHtml = renderToStaticMarkup(
			<PatientTagsMarketingSection
				isOpen={false}
				onToggle={() => {}}
				summary="Заметок нет"
				onToggleServiceTag={() => {}}
				onAppendDoctorTag={() => {}}
			/>,
		);
		const activeHtml = renderToStaticMarkup(
			<PatientTagsMarketingSection
				isOpen={true}
				onToggle={() => {}}
				summary="VIP-пациент"
				onToggleServiceTag={() => {}}
				onAppendDoctorTag={() => {}}
			/>,
		);

		for (const [label, html] of [
			["idle", idleHtml],
			["active", activeHtml],
		] as const) {
			assert.equal(/amber-\d+/.test(html), false, `${label}: raw amber class leaked`);
			assert.ok(html.includes("bg-[var(--warn-bg)]"), `${label}: missing --warn-bg`);
			assert.ok(html.includes("text-[var(--warn-fg)]"), `${label}: missing --warn-fg`);
			assert.ok(html.includes("border-[var(--warn-border)]"), `${label}: missing --warn-border`);
			assert.ok(html.includes("text-current shrink-0"), `${label}: Tag icon must inherit currentColor`);
		}
		assert.ok(idleHtml.includes('aria-expanded="false"'));
		assert.ok(activeHtml.includes('aria-expanded="true"'));
		assert.ok(activeHtml.includes("VIP-пациент"));
		assert.ok(idleHtml.includes("bg-[var(--paper-soft)] border border-[var(--glass-border)] text-[var(--muted)]"));
	});

	it("3. RegistryNotesCard active chip eliminates 2.15:1 white-on-amber, enforces mobile min-h-[44px], and propagates disabled", () => {
		const activeTag = REGISTRY_SERVICE_TAGS[0];
		const inactiveTag = REGISTRY_SERVICE_TAGS[1];
		const html = renderToStaticMarkup(
			<RegistryNotesCard
				patient={{ serviceAlertTags: [activeTag], registryNotes: "Звонить заранее" }}
				onToggleServiceTag={() => {}}
			/>,
		);

		assert.equal(/amber-\d+/.test(html), false, "RegistryNotesCard must not contain raw amber classes");
		assert.equal(html.includes("bg-amber-500"), false);
		assert.equal(html.includes("text-white"), false);
		assert.ok(html.includes("text-[var(--warn-fg)] shrink-0"));
		assert.ok(html.includes("h-auto! min-h-[44px] md:h-7! md:min-h-[28px]"));
		assert.equal(html.includes("sm:min-h-[28px]"), false);
		assert.ok(html.includes("bg-[var(--warn-bg)]! hover:bg-[var(--warn-bg)]! text-[var(--warn-fg)]! border-[var(--warn-border)]!"));

		const activeChip = html.match(new RegExp(`<button[^>]*data-testid="chip-service-tag-${activeTag}"[^>]*>`));
		const inactiveChip = html.match(new RegExp(`<button[^>]*data-testid="chip-service-tag-${inactiveTag}"[^>]*>`));
		assert.ok(activeChip?.[0]?.includes('aria-pressed="true"'), "Active chip must declare aria-pressed=true");
		assert.ok(inactiveChip?.[0]?.includes('aria-pressed="false"'), "Inactive chip must declare aria-pressed=false");
		assert.ok(activeChip?.[0]?.includes("bg-[var(--warn-bg)]!"));
		assert.equal(inactiveChip?.[0]?.includes("bg-[var(--warn-bg)]!"), false);
		assert.ok(html.includes("Звонить заранее"));

		const disabledHtml = renderToStaticMarkup(
			<RegistryNotesCard
				patient={{ serviceAlertTags: [] }}
				disabled={true}
				onToggleServiceTag={() => {}}
			/>,
		);
		const disabledChip = disabledHtml.match(new RegExp(`<button[^>]*data-testid="chip-service-tag-${activeTag}"[^>]*>`));
		assert.ok(disabledChip?.[0]?.includes('disabled=""'), "disabled prop must propagate to tag chips");

		// Regression proof: legacy white on amber-500 fails WCAG AA, while --warn-fg on --warn-bg passes all 11 themes
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#f59e0b")) < 4.5);
		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--warn-fg", "--warn-bg"],
					["--warn-fg", "--paper"],
				],
				["--paper", "--paper-soft"],
			);
			assert.deepEqual(failures, [], `RegistryNotesCard WCAG AA failed in ${theme}: ${failures.join("; ")}`);
		}
	});

	it("4. AppointmentRefusalBanner renders semantic tokens for cancelled/no_show, avoids cyber_xray 4.03:1, and preserves disabled guard", () => {
		const planned = createTestAppointment({ id: "a-planned", status: "planned" });
		assert.equal(
			renderToStaticMarkup(
				<AppointmentRefusalBanner
					appointment={planned}
					isQuickStatusUpdating={false}
					appointmentHasOpenVisit={false}
					onQuickStatusChange={async () => {}}
				/>,
			),
			"",
		);

		const makeAppt = (status: Appointment["status"], comment = ""): Appointment =>
			createTestAppointment({ id: `a-${status}`, status, comment });

		const cancelledHtml = renderToStaticMarkup(
			<AppointmentRefusalBanner
				appointment={makeAppt("cancelled")}
				isQuickStatusUpdating={false}
				appointmentHasOpenVisit={false}
				onQuickStatusChange={async () => {}}
			/>,
		);
		const cancelledWithReasonHtml = renderToStaticMarkup(
			<AppointmentRefusalBanner
				appointment={makeAppt("cancelled", "[Отмена: Заболел]")}
				isQuickStatusUpdating={false}
				appointmentHasOpenVisit={false}
				onQuickStatusChange={async () => {}}
			/>,
		);
		const noShowHtml = renderToStaticMarkup(
			<AppointmentRefusalBanner
				appointment={makeAppt("no_show")}
				isQuickStatusUpdating={false}
				appointmentHasOpenVisit={false}
				onQuickStatusChange={async () => {}}
			/>,
		);
		const noShowWithReasonHtml = renderToStaticMarkup(
			<AppointmentRefusalBanner
				appointment={makeAppt("no_show", "[Отмена: Не вышел на связь]")}
				isQuickStatusUpdating={false}
				appointmentHasOpenVisit={false}
				onQuickStatusChange={async () => {}}
			/>,
		);
		const lockedHtml = renderToStaticMarkup(
			<AppointmentRefusalBanner
				appointment={makeAppt("cancelled")}
				isQuickStatusUpdating={false}
				appointmentHasOpenVisit={true}
				onQuickStatusChange={async () => {}}
			/>,
		);

		for (const [label, html] of [
			["cancelled", cancelledHtml],
			["cancelledReason", cancelledWithReasonHtml],
			["noShow", noShowHtml],
			["noShowReason", noShowWithReasonHtml],
		] as const) {
			assert.equal(/(?:rose|amber)-\d+/.test(html), false, `${label}: raw rose/amber class leaked`);
		}

		assert.ok(cancelledHtml.includes("border-[var(--bad-line)] bg-[var(--bad-bg)] text-[var(--ink)]"));
		assert.ok(cancelledHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(cancelledHtml.includes("hover:border-[var(--bad-line)]! hover:bg-[var(--bad-bg)]!"));
		assert.ok(cancelledHtml.includes("Запись отменена"));
		assert.ok(cancelledHtml.includes("Причина отказа:"));
		assert.ok(cancelledWithReasonHtml.includes("text-[var(--bad-fg)] border-[var(--bad-line)]"));
		assert.ok(cancelledWithReasonHtml.includes("bg-[var(--paper)]"));
		assert.ok(cancelledWithReasonHtml.includes("Заболел"));
		assert.equal(cancelledWithReasonHtml.includes('data-testid="appointment-card-refusal-chips"'), false);

		assert.ok(noShowHtml.includes("border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--ink)]"));
		assert.ok(noShowHtml.includes("text-[var(--warn-fg)]"));
		assert.equal(noShowHtml.includes("text-[var(--danger-ink)]"), false, "no_show must not paint --bad-fg on --warn-bg (cyber_xray 4.03:1)");
		assert.ok(noShowHtml.includes("hover:border-[var(--warn-border)]! hover:bg-[var(--warn-bg)]!"));
		assert.ok(noShowHtml.includes("Пациент не явился"));
		assert.ok(noShowWithReasonHtml.includes("text-[var(--warn-fg)] border-[var(--warn-border)]"));
		assert.ok(noShowWithReasonHtml.includes("Не вышел на связь"));

		const chipButtons = lockedHtml.match(/<button\b[^>]*data-testid="appointment-card-refusal-chip-[^"]+"[^>]*>/g) ?? [];
		assert.equal(chipButtons.length, 4);
		for (const btn of chipButtons) {
			assert.ok(btn.includes('disabled=""'), "Refusal chips must remain disabled when appointmentHasOpenVisit=true");
		}

		// Contrast proof across all 11 themes including cyber_xray regression guard
		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--bad-fg", "--bad-bg"],
					["--bad-fg", "--paper"],
					["--warn-fg", "--warn-bg"],
					["--warn-fg", "--paper"],
					["--ink", "--bad-bg"],
					["--ink", "--warn-bg"],
				],
				["--paper"],
			);
			assert.deepEqual(failures, [], `AppointmentRefusalBanner AA failed in ${theme}: ${failures.join("; ")}`);
		}
		assert.ok(
			collectWcagFailures(PARSED_TOKENS, "cyber_xray", [["--bad-fg", "--warn-bg"]], ["--paper"]).length > 0,
			"Expected --bad-fg on --warn-bg to fail AA in cyber_xray",
		);
	});

	it("5. operationsCheckboxesAndSkeletons.css .quick-chip--phi uses --bad-line border instead of --bad-bg", () => {
		const decls = new Map<string, string>();
		let matchedRules = 0;
		OPS_CSS_ROOT.walkRules(".quick-chip--phi", (rule) => {
			matchedRules += 1;
			rule.walkDecls((decl) => {
				decls.set(decl.prop.trim().toLowerCase(), decl.value.trim());
			});
		});
		assert.equal(matchedRules, 1, "Expected exactly one .quick-chip--phi rule");
		assert.equal(decls.get("border-color"), "var(--bad-line)");
		assert.equal(decls.get("color"), "var(--bad-fg)");
	});
});
