import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import postcss from "postcss";
import { createTestAppointment, createTestChair, createTestDashboard, createTestPatient, createTestStaffMember } from "../components/schedule/__tests__/scheduleTestFixtures";
import { ScheduleTimeAxisAndIndicator } from "../components/schedule/grid/scheduleAppointmentTrackModules/AppointmentTrackGridLines";
import { ScheduleChairHeader } from "../components/schedule/grid/ScheduleChairHeader";
import { getCurrentTimeInfo } from "../components/schedule/grid/ScheduleCurrentTimeIndicator";
import { PatientCardModal } from "../components/patients/PatientCardModal";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { PatientIdentitySection } from "../components/patients/tabs/generalInfo/PatientIdentitySection";
import { PatientInsuranceSection } from "../components/patients/tabs/generalInfo/PatientInsuranceSection";
import { PatientTagsMarketingSection } from "../components/patients/tabs/generalInfo/PatientTagsMarketingSection";
import { PatientTopHeaderIdentity } from "../components/patients/header/PatientTopHeaderIdentity";
import { WhatsappStatusHeader } from "../components/patients/whatsapp/WhatsappStatusHeader";
import { WhatsappTemplatePicker } from "../components/patients/whatsapp/WhatsappTemplatePicker";
import { InsurancePolicySection } from "../components/patients/familyWidget/InsurancePolicySection";
import { DEMO_PATIENT_CATALOG } from "../components/patients/patientCatalogData";
import { DEFAULT_SOMATIC_HEALTHY_NORM } from "../components/patients/safetyMath";
import { PatientDemographicsBasicCard } from "../components/patients/tabs/generalInfo/PatientDemographicsBasicCard";
import { ResponsiveModalSurface } from "../components/ui/ResponsiveModalSurface";

const WEB_SRC = path.resolve(process.cwd(), "apps/web/src");

function parseHexRgb(hex: string): readonly [number, number, number] {
	const clean = hex.trim().replace("#", "");
	return [
		Number.parseInt(clean.slice(0, 2), 16),
		Number.parseInt(clean.slice(2, 4), 16),
		Number.parseInt(clean.slice(4, 6), 16),
	];
}

function parseRgbaTuple(val: string): readonly [number, number, number, number] | null {
	const m = val.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
	if (!m) return null;
	return [
		Number(m[1]),
		Number(m[2]),
		Number(m[3]),
		m[4] !== undefined ? Number(m[4]) : 1,
	];
}

function mixRgb(
	a: readonly [number, number, number],
	b: readonly [number, number, number],
	weightA: number,
): readonly [number, number, number] {
	return [
		Math.round(a[0] * weightA + b[0] * (1 - weightA)),
		Math.round(a[1] * weightA + b[1] * (1 - weightA)),
		Math.round(a[2] * weightA + b[2] * (1 - weightA)),
	];
}

function relLum([r, g, b]: readonly [number, number, number]): number {
	const lin = (c: number) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(
	a: readonly [number, number, number],
	b: readonly [number, number, number],
): number {
	const la = relLum(a);
	const lb = relLum(b);
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe("Batch556 waveA_r4 -> waveA_r5 Visual & Contrast Fixes (6G Live SUT)", () => {
	it("1. MobileTabBar active pill maintains >= 5.0:1 contrast across all 11 themes without overriding dark mode rules", () => {
		const tokensCss = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
		const tabBarCss = readFileSync(path.join(WEB_SRC, "components/layout/MobileTabBar.css"), "utf8");
		const tokensRoot = postcss.parse(tokensCss);
		const tabRoot = postcss.parse(tabBarCss);

		const themeTokens = new Map<string, Map<string, string>>();
		tokensRoot.walkRules((rule) => {
			const keys: string[] = [];
			if (rule.selector.trim() === ":root") {
				keys.push("default");
			}
			for (const match of rule.selector.matchAll(/data-theme="([^"]+)"/g)) {
				if (match[1]) keys.push(match[1]);
			}
			for (const key of keys) {
				let map = themeTokens.get(key);
				if (!map) {
					map = new Map();
					themeTokens.set(key, map);
				}
				rule.walkDecls((decl) => {
					if (decl.prop.startsWith("--")) {
						map.set(decl.prop, decl.value.trim());
					}
				});
			}
		});

		const lightThemes = ["light", "calm_teal", "sakura", "warm_sand", "contrast"] as const;
		const darkThemes = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;

		for (const theme of lightThemes) {
			const map = themeTokens.get(theme);
			assert.ok(map, `Missing tokens for ${theme}`);
			const paper = parseHexRgb(map.get("--paper-strong") ?? "#ffffff");
			const ink = parseHexRgb(map.get("--ink") ?? "#0f1e1b");
			const primaryText = parseHexRgb(map.get("--primary-text") ?? "#0f766e");
			const tealSurface = parseRgbaTuple(map.get("--teal-surface") ?? "");
			const pillBg = tealSurface
				? mixRgb([tealSurface[0], tealSurface[1], tealSurface[2]], paper, tealSurface[3])
				: paper;
			const fgMixed = mixRgb(primaryText, ink, 0.6);
			const ratio = contrastRatio(fgMixed, pillBg);
			assert.ok(ratio >= 5.0, `${theme}: MobileTabBar mixed fg contrast ${ratio.toFixed(2)} < 5.0:1`);
		}

		let foundLightMixRule = false;
		let foundDarkTealRule = false;
		tabRoot.walkRules((rule) => {
			if (rule.selector.includes('data-theme="light"') && rule.selector.includes(".mobile-tab-item.active .mobile-tab-label")) {
				rule.walkDecls("color", (d) => {
					if (d.value.includes("color-mix(in srgb, var(--primary-text) 60%, var(--ink) 40%)")) {
						foundLightMixRule = true;
					}
				});
			}
			if (rule.selector.includes('data-theme="dark"') && rule.selector.includes(".mobile-tab-item.active .mobile-tab-label")) {
				rule.walkDecls("color", (d) => {
					if (d.value.trim() === "var(--teal-text)") {
						foundDarkTealRule = true;
					}
				});
			}
		});
		assert.equal(foundLightMixRule, true, "Light themes must apply color-mix(60% --primary-text, 40% --ink)");
		assert.equal(foundDarkTealRule, true, "Dark themes must keep var(--teal-text) untouched");

		for (const theme of darkThemes) {
			const map = themeTokens.get(theme);
			assert.ok(map, `Missing tokens for ${theme}`);
			const paper = parseHexRgb(map.get("--paper-strong") ?? "#15211f");
			const tealText = parseHexRgb(map.get("--teal-text") ?? "#2dd4bf");
			const tealSoft = parseRgbaTuple(map.get("--teal-soft") ?? "");
			const pillBg = tealSoft
				? mixRgb([tealSoft[0], tealSoft[1], tealSoft[2]], paper, tealSoft[3])
				: paper;
			const ratio = contrastRatio(tealText, pillBg);
			assert.ok(ratio >= 4.5, `${theme}: dark MobileTabBar contrast ${ratio.toFixed(2)} < 4.5:1`);
		}
	});

	it("2. Schedule mobile containers eliminate -12px bleed & desktop time axis aligns closing boundary cleanly", () => {
		const viewControlsCss = readFileSync(path.join(WEB_SRC, "styles/scheduleStyles/scheduleViewControls.css"), "utf8");
		const monthNavCss = readFileSync(path.join(WEB_SRC, "components/schedule/mobile/agendaStyles/agendaMonthNav.css"), "utf8");
		const dayStripCss = readFileSync(path.join(WEB_SRC, "components/schedule/mobile/agendaStyles/agendaDayStrip.css"), "utf8");
		const timelineCss = readFileSync(path.join(WEB_SRC, "components/schedule/mobile/agendaStyles/agendaTimelineRows.css"), "utf8");
		assert.equal(viewControlsCss.includes("margin: 0 -12px"), false, "schedule-mobile-panel must not bleed -12px past work-grid");
		assert.equal(viewControlsCss.includes("calc(100% + 24px)"), false, "schedule-mobile-panel must not exceed 100% container width");
		assert.equal(monthNavCss.includes("max-width: 768px"), false, "agendaMonthNav must avoid 768px 1px trap");
		assert.ok(monthNavCss.includes("width: 100%"));
		assert.ok(dayStripCss.includes("width: 100%"));
		assert.ok(timelineCss.includes("padding: 10px 0 32px 0"));

		const timeAxisHtml = renderToStaticMarkup(
			<ScheduleTimeAxisAndIndicator
				timeSlots={["14:00", "14:30", "15:00", "19:30"]}
				gridStep={30}
				dateKey="2027-01-01"
				timezone="UTC"
				baseSlotHeightPx={42}
				leftOffset="84px"
				showClosingEndLabel={true}
			/>,
		);
		assert.ok(timeAxisHtml.includes(">19:30<"), "19:30 row keeps its label aligned at row top");
		assert.ok(timeAxisHtml.includes(">20:00<"), "Closing boundary 20:00 renders cleanly at bottom of 19:30 row without empty orphan tick");
		assert.equal(timeAxisHtml.includes("items-end pb-1"), false, "Last slot must not push 19:30 down to bottom leaving blank gap");

		// Ensure getCurrentTimeInfo honors DEFAULT_CLINIC_TIMEZONE fallback
		const timeInfo = getCurrentTimeInfo("2027-01-01", undefined, new Date("2027-01-01T00:30:00.000Z"));
		assert.equal(DEFAULT_CLINIC_TIMEZONE, "Europe/Moscow");
		assert.equal(timeInfo.timeFormatted, "03:30");
	});

	it("3. ScheduleChairHeader enforces >=32px desktop icon targets, inline single-shift layout, and clear load label", () => {
		const dash = createTestDashboard({
			patients: [createTestPatient({ id: "p-1", fullName: "Тестовый Пациент" })],
			appointments: [createTestAppointment({ id: "a-1", patientId: "p-1", chairId: "c-1", doctorUserId: "d-1" })],
			clinicSettings: {
				chairs: [createTestChair({ id: "c-1", name: "Кабинет 1" })],
				staff: [createTestStaffMember({ id: "d-1", fullName: "Орлов Алексей Викторович", role: "doctor" })],
				profile: { mode: "small_clinic", timezone: "UTC" },
			},
		});
		const html = renderToStaticMarkup(
			<ScheduleChairHeader
				chair={{ id: "c-1", name: "Кабинет 1", color: "#0d9488" }}
				chairIndex={0}
				dailyTally={{ chairs: [{ chairId: "c-1", appointmentsCount: 1, occupancyPercent: 11 }] }}
				effectiveChairAssignments={{
					"c-1": {
						chairId: "c-1",
						doctorId: "d-1",
						doctorName: "Орлов Алексей Викторович",
						shiftPreset: "full",
						shiftHours: "08:00–20:00",
					},
				}}
				doctors={[{ id: "d-1", fullName: "Орлов Алексей Викторович", role: "doctor" }]}
				suggestedDoctor={null}
				isSoloDoctor={false}
				dateKey="2027-01-01"
				dashboard={dash}
				isToday={true}
				currentHour={10}
				activeHeaderDoctorPopoverChairId={null}
				setActiveHeaderDoctorPopoverChairId={() => {}}
				onEditChair={() => {}}
				openAssignModal={() => {}}
				handleConfirmAssignDoctor={() => {}}
				handleUnassignDoctor={() => {}}
				handleAssignDoctorWeek={() => {}}
				handleAssignDoctorMonth={() => {}}
				handleQuickSubstituteDoctor={() => {}}
				handleBindDoctorToChair={() => {}}
			/>,
		);
		assert.ok(html.includes("md:h-8 md:w-8 md:min-h-[32px] md:min-w-[32px]"), "Chair header icon buttons must be >= 32x32px on desktop");
		assert.ok(html.includes("1 запись · загрузка 11%"), "Load badge must explain percent clearly");
		assert.ok(html.includes("@[560px]:flex-row"), "Single-shift wide chair collapses into 1 compact row");
	});

	it("4. PatientsView panels tighten height, sharpen active light channel tab, hide redundant phone eye, and fix copy", () => {
		const headerHtml = renderToStaticMarkup(
			<WhatsappStatusHeader
				phoneHint="+79164421890"
				nameHint="Смирнова Е. В."
				error={null}
				lastOk={null}
				channel="whatsapp"
				onChannelChange={() => {}}
			/>,
		);
		assert.ok(headerHtml.includes("border-[var(--line-strong)] text-[var(--ink)] font-semibold shadow-sm"), "Active channel tab must have crisp contrast border and shadow");
		assert.ok(headerHtml.includes("rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"));

		const pickerHtml = renderToStaticMarkup(
			<WhatsappTemplatePicker hasUpcomingAppointment={true} onApplyTemplate={() => {}} />,
		);
		assert.equal(pickerHtml.includes("h-8 min-h-[32px]"), true, "Template chips must stay 1 compact row on desktop");
		assert.equal(pickerHtml.includes("flex-col items-start justify-center"), false);

		const policyHtml = renderToStaticMarkup(<InsurancePolicySection />);
		assert.ok(policyHtml.includes("Работа по гарантийным письмам страховых компаний"));

		const unmaskedHtml = renderToStaticMarkup(
			<PatientTopHeaderIdentity
				patientId="pat-open"
				fullName="Смирнова Екатерина"
				initials="СЕ"
				birthDateStr="14.05.1989"
				phone="+7 (916) 442-18-90"
				cardNumber="№ 1"
			/>,
		);
		assert.equal(unmaskedHtml.includes('data-testid="btn-reveal-patient-phone"'), false, "Unmasked phone must not show redundant reveal eye icon");

		const maskedHtml = renderToStaticMarkup(
			<PatientTopHeaderIdentity
				patientId="pat-masked"
				fullName="Смирнова Екатерина"
				initials="СЕ"
				birthDateStr="14.05.1989"
				phone="+7 (916) ***-**-90"
				cardNumber="№ 1"
			/>,
		);
		assert.ok(maskedHtml.includes('data-testid="btn-reveal-patient-phone"'), "Masked phone must retain reveal eye icon");
	});

	it("5. PatientCardModal removes nested border soup, ellipsis on Ещё, confetti icons, mono birthdate, and mobile duplicate heading", () => {
		const basicHtml = renderToStaticMarkup(
			<PatientDemographicsBasicCard
				patient={{ fullName: "Смирнова Екатерина Васильевна", birthDate: "1989-05-14" }}
				currentProfile={DEFAULT_SOMATIC_HEALTHY_NORM}
				onToggleAllergy={() => {}}
			/>,
		);
		assert.equal(basicHtml.includes("border-[var(--glass-border)]"), false, "Basic card wrapper and rep block must avoid extra nested borders");
		assert.ok(basicHtml.includes("max-md:hidden flex items-center justify-between pb-2"), "Heading hides on mobile beneath same-named select");
		assert.ok(basicHtml.includes("font-sans tabular-nums"), "Birth date input must use font-sans tabular-nums");
		assert.equal(basicHtml.includes("font-mono tabular-nums"), false, "Birth date input must not use monospace font");

		const idHtml = renderToStaticMarkup(
			<PatientIdentitySection isOpen={false} onToggle={() => {}} summary="Не заполнено" addressesMatchState={true} setAddressesMatchState={() => {}} />,
		);
		const insHtml = renderToStaticMarkup(
			<PatientInsuranceSection isOpen={false} onToggle={() => {}} summary="Не заполнено" />,
		);
		const notesHtml = renderToStaticMarkup(
			<PatientTagsMarketingSection isOpen={false} onToggle={() => {}} summary="Заметок нет" onToggleServiceTag={() => {}} onAppendDoctorTag={() => {}} />,
		);
		for (const html of [idHtml, insHtml, notesHtml]) {
			assert.ok(html.includes("bg-[var(--paper-soft)] text-[var(--ink-muted)] flex items-center justify-center shrink-0"), "Accordion icon badges must stay monochrome");
			assert.equal(html.includes("sm:border sm:border-[var(--glass-border)]"), false, "Empty status pills must not carry nested borders");
		}

		const modalHtml = renderToStaticMarkup(
			<PatientCardModal isOpen={true} onClose={() => {}} mode="view" initialTab="general" patient={DEMO_PATIENT_CATALOG[0]} />,
		);
		assert.ok(modalHtml.includes("max-sm:pl-2"), "PatientCardModal header actions add mobile gap locally without touching global ResponsiveModalSurface");
		assert.ok(modalHtml.includes("lucide-chevron-down"), "Desktop Ещё trigger uses ChevronDown instead of ellipsis icon");
		assert.equal(modalHtml.includes("... Ещё"), false);
		assert.equal(modalHtml.includes("… Ещё"), false);

		const globalSurfaceHtml = renderToStaticMarkup(
			<ResponsiveModalSurface
				open={true}
				onClose={() => {}}
				title="Тестовый заголовок"
				inlineMobileHeaderActions={true}
				disablePortal={true}
			>
				<div>Контент</div>
			</ResponsiveModalSurface>,
		);
		assert.ok(
			globalSurfaceHtml.includes("max-md:gap-x-1.5 max-md:px-4"),
			"Global ResponsiveModalSurface mobile header gap must stay untouched",
		);
		assert.equal(
			globalSurfaceHtml.includes("max-sm:pr-1"),
			false,
			"Global ResponsiveModalSurface must not shrink inline header width",
		);
	});
});
