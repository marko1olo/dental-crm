/**
 * clinicChairQuickCreateAndMobileAppGuard6G.test.tsx — 6Г тесты для ROT-048:
 * 1. ClinicChairQuickCreateBar: flex-wrap на equipment-picker, 0 variant="primary" на тогглах оснащения,
 *    aria-pressed, иконка + через leftIcon (без сжатия внутри truncate-span).
 * 2. canReadMobileAppSettingsRole: защита GET /api/settings/mobile-app от лишних 403 для ролей без settings.read.
 * 3. ResponsiveModalSurface / FamilyWalletModalView: max-h-[88dvh] вместо 92-96vh.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
	DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
	STARTER_15_ESSENTIAL_DENTAL_SERVICES,
} from "@dental/shared";
import { ClinicChairCard } from "../clinic/chairsModules/ClinicChairCard";
import { ClinicChairDaysBar } from "../clinic/chairsModules/ClinicChairDaysBar";
import { ClinicChairQuickCreateBar } from "../clinic/chairsModules/ClinicChairQuickCreateBar";
import { ClinicWorkingDaysBlock } from "../clinic/scheduleModules/ClinicWorkingDaysBlock";
import { ClinicSlotAndSanitaryBlock } from "../clinic/scheduleModules/ClinicSlotAndSanitaryBlock";
import { ClinicOperatingModeSelector } from "../clinic/scheduleModules/ClinicOperatingModeSelector";
import { SettingsClinicScheduleSection } from "../clinic/SettingsClinicScheduleSection";
import { ClinicChairCardHeader } from "../clinic/chairsModules/ClinicChairCardHeader";
import { ClinicEgiszAutonomousRow } from "../clinic/legalModules/ClinicEgiszAutonomousRow";
import { DoctorCbctCardHeader } from "../cbct/DoctorCbctCardHeader";
import { DoctorCbctHardwareBar } from "../cbct/DoctorCbctHardwareBar";
import { DoctorCbctInterpolationSelector } from "../cbct/DoctorCbctInterpolationSelector";
import { DoctorCbctMetricsGrid } from "../cbct/DoctorCbctMetricsGrid";
import { ClinicBrandingAndSaveBar } from "../clinic/legalModules/ClinicBrandingAndSaveBar";
import { SettingsClinicChairsSection } from "../clinic/SettingsClinicChairsSection";
import {
	ClinicMobileAppAndLicenseCard,
	canReadMobileAppSettingsRole,
	extractRoleFromStaffToken,
	resolveEffectiveMobileAppRole,
	resolveMobileAppBrandColors,
} from "../clinicTabModules/ClinicMobileAppAndLicenseCard";
import { ResponsiveModalSurface } from "../../ui/ResponsiveModalSurface";
import { clinicProfileDraftFromProfile } from "../../../utils/clinicProfileUtils";
import { AppLogicProvider, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import {
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../../lib/safeLocalStorage";
import { useAppStore } from "../../../store/appStore";

const WEEKDAY_OPTIONS = [
	{ value: 1, label: "Пн" },
	{ value: 2, label: "Вт" },
	{ value: 3, label: "Ср" },
	{ value: 4, label: "Чт" },
	{ value: 5, label: "Пт" },
];

const MINIMAL_APP_LOGIC_STUB: Partial<AppLogicContextType> = {};

function encodeFakeStaffToken(payload: Record<string, unknown>): string {
	const b64url = Buffer.from(JSON.stringify(payload), "utf8")
		.toString("base64")
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
	return `${b64url}.fakesig`;
}

describe("ROT-048 Settings Chair QuickCreate, MobileApp Read Guard & Modal Height (6G)", () => {
	const originalFetch = globalThis.fetch;
	const originalLocalStorage = globalThis.localStorage;
	const originalWindow = globalThis.window;

	afterEach(() => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		globalThis.fetch = originalFetch;
		useAppStore.getState().setSelectedWorkspaceRole("owner");
		if (originalLocalStorage === undefined) {
			delete (globalThis as { localStorage?: unknown }).localStorage;
		} else {
			Object.defineProperty(globalThis, "localStorage", {
				value: originalLocalStorage,
				configurable: true,
				writable: true,
			});
		}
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
	it("1. ClinicChairQuickCreateBar wraps equipment toggles and uses secondary pressed state without primary buttons", () => {
		const html = renderToStaticMarkup(
			React.createElement(ClinicChairQuickCreateBar, {
				newChairName: "",
				setNewChairName: () => {},
				handleAddChair: () => {},
				typedChairsCount: 2,
				newChairHasXraySensor: true,
				setNewChairHasXraySensor: () => {},
				newChairHasMicroscope: true,
				setNewChairHasMicroscope: () => {},
				newChairHasSurgeryKit: false,
				setNewChairHasSurgeryKit: () => {},
			}),
		);

		assert.ok(html.includes("equipment-picker flex flex-wrap items-center gap-2"));
		assert.ok(html.includes("RVG визиограф"));
		assert.ok(html.includes("Микроскоп"));
		assert.ok(html.includes("Хирургия"));
		assert.equal(html.includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)]"), false);
		assert.equal(html.includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white"), false);
		assert.ok(html.includes('aria-pressed="true"'));
		assert.ok(html.includes('aria-pressed="false"'));
		assert.ok(html.includes("dente-ui-btn--icon-only"));
		assert.equal(html.includes("icon-button"), false);
	});

	it("2. canReadMobileAppSettingsRole allows settings.read roles and solo_doctor while denying unprivileged roles", () => {
		for (const role of [
			"owner",
			"director",
			"admin",
			"head_doctor",
			"manager",
			"accountant",
			"senior_admin",
			"administrator",
			"registrar",
			"senior_nurse",
			"system_admin",
		]) {
			assert.equal(canReadMobileAppSettingsRole(role, "small_clinic"), true, `${role} should read mobile-app`);
		}
		for (const role of ["doctor", "assistant", "curator", "marketer", "lab_technician", "call_center_operator", "clinic", ""]) {
			assert.equal(canReadMobileAppSettingsRole(role, "small_clinic"), false, `${role} must not trigger 403 mobile-app`);
		}
		assert.equal(canReadMobileAppSettingsRole("doctor", "solo_doctor"), true);
		assert.equal(canReadMobileAppSettingsRole(undefined, "small_clinic"), false);
	});

	it("3. ResponsiveModalSurface caps studio modal height at max-h-[88dvh] and wraps headerActions on tablet 900x800 (max-lg:)", () => {
		const html = renderToStaticMarkup(
			React.createElement(ResponsiveModalSurface, {
				open: true,
				onClose: () => {},
				title: "Комплексный план лечения",
				size: "studio",
				mobilePresentation: "fullscreen-sheet",
				disablePortal: true,
				headerActions: React.createElement("div", null, "Действия"),
				children: React.createElement("div", null, "Контент"),
			}),
		);
		assert.ok(html.includes("max-h-[88dvh]"));
		assert.equal(html.includes("max-h-[95dvh]"), false);
		assert.equal(html.includes("max-h-[94dvh]"), false);
		assert.ok(html.includes("min-w-[200px]"), "Title container must guard against 1-letter vertical collapse");
		assert.ok(html.includes("max-lg:order-3 max-lg:basis-full"), "Header actions must drop to row 2 below 1024px");
	});

	it("4. ClinicChairShiftBar & ClinicChairPerDayHours render 24h DenteSelect time controls without native AM/PM type='time'", () => {
		const html = renderToStaticMarkup(
			React.createElement(ClinicChairCard, {
				chair: {
					id: "chair-1",
					name: "Кабинет 1",
					active: true,
					hasXraySensor: true,
					hasMicroscope: false,
					hasSurgeryKit: false,
					room: "101",
					specialization: "therapy",
				},
				rawScheduleDraft: { start: "09:00", end: "18:00", workingDays: [1, 2, 3, 4, 5], perDay: {} },
				scheduleSaveState: "saving",
				scheduleDirty: true,
				scheduleSaving: true,
				scheduleSaveLabel: "Сохранение",
				specialtyLabels: { therapy: "Терапия" },
				typedWeekdayOptions: WEEKDAY_OPTIONS,
				updateChairScheduleDraft: () => {},
				toggleChairWorkingDay: () => {},
				updateChairScheduleDay: () => {},
				setChairPresetDays: () => {},
				applyChairHoursToAll: () => {},
				saveChairSchedule: () => {},
				deleteChair: () => {},
				showToast: () => {},
			}),
		);
		assert.ok(html.includes("flex-wrap"), "Card footer must wrap on narrow mobile screens");
		assert.ok(html.includes("Сохранение"), "Saving label must be clean Russian");
		assert.equal(html.includes("Сохраняю"), false, "Must not render colloquial 'Сохраняю…'");
		assert.equal(html.includes("…"), false, "Buttons must not contain ellipsis");
		assert.equal(html.includes('type="time"'), false, "Native type='time' renders AM/PM in Chrome; use 24h DenteSelect");
		assert.ok(html.includes('data-testid="chair-shift-start-chair-1"'));
		assert.ok(html.includes('data-testid="chair-shift-end-chair-1"'));
		assert.ok(html.includes("09:00"));
		assert.ok(html.includes("18:00"));

		// Verify custom non-half-hour times (08:15 / 14:45) are preserved without silent reset to 08:00
		const customHtml = renderToStaticMarkup(
			React.createElement(ClinicChairCard, {
				chair: {
					id: "chair-custom",
					name: "Кабинет 2",
					active: true,
					hasXraySensor: false,
					hasMicroscope: false,
					hasSurgeryKit: false,
					room: "102",
					specialization: "therapy",
				},
				rawScheduleDraft: {
					start: "08:15",
					end: "14:45",
					workingDays: [1, 2, 3, 4, 5],
					perDay: { 1: { start: "07:45", end: "15:20" } },
				},
				scheduleSaveState: "saved",
				scheduleDirty: false,
				scheduleSaving: false,
				scheduleSaveLabel: "Сохранено",
				specialtyLabels: { therapy: "Терапия" },
				typedWeekdayOptions: WEEKDAY_OPTIONS,
				updateChairScheduleDraft: () => {},
				toggleChairWorkingDay: () => {},
				updateChairScheduleDay: () => {},
				setChairPresetDays: () => {},
				applyChairHoursToAll: () => {},
				saveChairSchedule: () => {},
				deleteChair: () => {},
				showToast: () => {},
			}),
		);
		assert.ok(customHtml.includes("08:15"), "Custom start time 08:15 must be preserved");
		assert.ok(customHtml.includes("14:45"), "Custom end time 14:45 must be preserved");
		assert.ok(customHtml.includes("07:45"), "Custom per-day start time 07:45 must be preserved");
		assert.ok(customHtml.includes("15:20"), "Custom per-day end time 15:20 must be preserved");
	});

	it("5. SettingsClinicChairsSection pluralizes chairs properly (1 кресло / 3 кресла / 5 кресел)", () => {
		const makeChairs = (count: number) =>
			Array.from({ length: count }, (_, idx) => ({
				id: `chair-${idx + 1}`,
				name: `Кресло ${idx + 1}`,
				active: true,
			}));

		for (const [count, expected] of [
			[1, "1 кресло"],
			[3, "3 кресла"],
			[5, "5 кресел"],
		] as const) {
			const html = renderToStaticMarkup(
				React.createElement(
					AppLogicProvider,
					{ value: MINIMAL_APP_LOGIC_STUB },
					React.createElement(SettingsClinicChairsSection, {
						typedChairs: makeChairs(count),
						newChairName: "",
						handleAddChair: () => {},
						newChairHasXraySensor: false,
						setNewChairHasXraySensor: () => {},
						newChairHasMicroscope: false,
						setNewChairHasMicroscope: () => {},
						newChairHasSurgeryKit: false,
						setNewChairHasSurgeryKit: () => {},
						chairScheduleDrafts: {},
						chairScheduleSaveStates: {},
						staffScheduleDraftFromWorkingHours: () => ({
							start: "09:00",
							end: "18:00",
							workingDays: [1, 2, 3, 4, 5],
							perDay: {},
						}),
						updateChairScheduleDraft: () => {},
						toggleChairWorkingDay: () => {},
						updateChairScheduleDay: () => {},
						saveChairSchedule: () => {},
						deleteChair: () => {},
						specialtyLabels: { therapy: "Терапия" },
						typedWeekdayOptions: WEEKDAY_OPTIONS,
						setChairPresetDays: () => {},
						applyChairHoursToAll: () => {},
						showToast: () => {},
					}),
				),
			);
			assert.ok(html.includes(expected), `Expected '${expected}' for count=${count}`);
			assert.equal(html.includes("3 кресел"), false, "Must never render ungrammatical '3 кресел'");
		}
	});

	it("6. ClinicMobileAppAndLicenseCard gates mobile-app block by real staffToken role (doctor token overrides owner workspaceRole)", () => {
		const doctorToken = encodeFakeStaffToken({
			userId: "01945000-0000-7000-8000-000000000777",
			role: "doctor",
		});
		assert.equal(extractRoleFromStaffToken(doctorToken), "doctor");
		assert.equal(
			resolveEffectiveMobileAppRole({
				staffToken: doctorToken,
				workspaceRole: "owner",
			}),
			"doctor",
		);
		assert.equal(
			resolveEffectiveMobileAppRole({
				staffToken: "demo-showcase-staff-token-owner",
				workspaceRole: "doctor",
			}),
			"owner",
		);

		const store = new Map<string, string>([[DENTE_STAFF_TOKEN_KEY, doctorToken]]);
		const ls = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => { store.set(k, v); },
			removeItem: (k: string) => { store.delete(k); },
			clear: () => { store.clear(); },
			key: (i: number) => Array.from(store.keys())[i] ?? null,
			get length() { return store.size; },
		};
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });
		Object.defineProperty(globalThis, "window", {
			value: { localStorage: ls, location: { origin: "http://127.0.0.1:5173", protocol: "http:", hostname: "127.0.0.1" } },
			configurable: true,
			writable: true,
		});
		useAppStore.getState().setSelectedWorkspaceRole("owner");

		const doctorHtml = renderToStaticMarkup(
			React.createElement(ClinicMobileAppAndLicenseCard, {
				clinicModeOverride: "small_clinic",
			}),
		);
		assert.ok(doctorHtml.includes("Лицензия клиники"), "Doctor must see only license heading");
		assert.equal(
			doctorHtml.includes('data-testid="clinic-mobile-app-save-btn"'),
			false,
			"Doctor token must hide mobile-app config even when selectedWorkspaceRole is owner",
		);

		const ownerHtml = renderToStaticMarkup(
			React.createElement(ClinicMobileAppAndLicenseCard, {
				roleOverride: "owner",
				clinicModeOverride: "small_clinic",
			}),
		);
		assert.ok(ownerHtml.includes("Мобильное приложение клиники и лицензия"));
		assert.ok(ownerHtml.includes('data-testid="clinic-mobile-app-save-btn"'));
		assert.ok(
			ownerHtml.includes('max-md:w-full') &&
				ownerHtml.includes('data-testid="clinic-mobile-app-table-tent-btn"'),
			"Mobile app action buttons must stack full-width on <768px",
		);
	});

	it("7. #settings/clinic controls avoid extra solid Primary CTAs and STARTER_15_ESSENTIAL_DENTAL_SERVICES has 15 unique codes", () => {
		const assertNoPrimaryOrSolidTeal = (label: string, html: string) => {
			assert.equal(
				html.includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)]"),
				false,
				`${label} must not emit Primary CTA solid button`,
			);
			assert.equal(
				html.includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white"),
				false,
				`${label} must not hardcode text-white on Primary CTA`,
			);
			assert.equal(html.includes("bg-teal-600"), false, `${label} must not hardcode bg-teal-600`);
		};

		const chairDaysHtml = renderToStaticMarkup(
			React.createElement(ClinicChairDaysBar, {
				chairId: "chair-1",
				chairName: "Кресло 1",
				workingDays: [1, 2, 3, 4, 5, 6],
				typedWeekdayOptions: WEEKDAY_OPTIONS,
				setChairPresetDays: () => {},
				applyChairHoursToAll: () => {},
				toggleChairWorkingDay: () => {},
			}),
		);
		assertNoPrimaryOrSolidTeal("ClinicChairDaysBar", chairDaysHtml);
		assert.ok(chairDaysHtml.includes("bg-[var(--primary-soft)]"));
		assert.ok(chairDaysHtml.includes('aria-pressed="true"'));

		const workingDaysHtml = renderToStaticMarkup(
			React.createElement(ClinicWorkingDaysBlock, {
				currentDays: [1, 2, 3, 4, 5],
				typedWeekdayOptions: WEEKDAY_OPTIONS,
				onToggleDay: () => {},
				onApplyPreset: () => {},
			}),
		);
		assertNoPrimaryOrSolidTeal("ClinicWorkingDaysBlock", workingDaysHtml);
		assert.ok(workingDaysHtml.includes("bg-[var(--primary-soft)]"));
		assert.ok(workingDaysHtml.includes('aria-pressed="true"'));

		const slotHtml = renderToStaticMarkup(
			React.createElement(ClinicSlotAndSanitaryBlock, {
				currentDuration: 45,
				currentBuffer: 10,
				onApplyDuration: () => {},
				onApplyBuffer: () => {},
			}),
		);
		assertNoPrimaryOrSolidTeal("ClinicSlotAndSanitaryBlock", slotHtml);
		assert.ok(slotHtml.includes("bg-[var(--primary-soft)]"));
		assert.ok(slotHtml.includes('aria-pressed="true"'));

		const cbctInterpHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctInterpolationSelector, {
				activeInterpolation: "catmull_rom",
				onSelect: () => {},
			}),
		);
		assertNoPrimaryOrSolidTeal("DoctorCbctInterpolationSelector", cbctInterpHtml);
		assert.equal(cbctInterpHtml.includes("text-teal-100"), false, "Selected chip subtitle must remain readable on soft surface");
		assert.ok(cbctInterpHtml.includes("bg-[var(--primary-soft)]"));
		assert.ok(cbctInterpHtml.includes('aria-checked="true"'));

		const cbctHeaderHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctCardHeader, {
				isCanonical: true,
				onReset: () => {},
				onOpenTuner: () => {},
			}),
		);
		assertNoPrimaryOrSolidTeal("DoctorCbctCardHeader", cbctHeaderHtml);

		const saveBarHtml = renderToStaticMarkup(
			React.createElement(ClinicBrandingAndSaveBar, {
				clinicProfileDraft: {},
				updateClinicProfileDraft: () => {},
				saveClinicProfileFromDraft: () => {},
			}),
		);
		assert.ok(
			saveBarHtml.includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)]"),
			"ClinicBrandingAndSaveBar must remain the single Primary CTA on #settings/clinic",
		);
		assert.equal(
			saveBarHtml.includes("text-white"),
			false,
			"ClinicBrandingAndSaveBar must not hardcode text-white",
		);

		const codes = STARTER_15_ESSENTIAL_DENTAL_SERVICES.map((svc) => svc.code);
		assert.equal(codes.length, 15);
		assert.equal(new Set(codes).size, codes.length, `Duplicate onboarding service codes: ${codes.join(", ")}`);
		assert.ok(codes.includes("A16.07.002"));
		assert.ok(codes.includes("A16.07.002.010"));
	});

	it("8. R2 polish: operating mode highlights selected card, quick-add avoids conflicting teal classes, editorial copy clean", () => {
		const modeHtml = renderToStaticMarkup(
			React.createElement(ClinicOperatingModeSelector, {
				mode: "small_clinic",
				onSelectMode: () => {},
			}),
		);
		assert.ok(modeHtml.includes("Выбран"));
		assert.ok(modeHtml.includes("bg-[var(--primary-soft)]"));
		assert.ok(modeHtml.includes('data-testid="clinic-operating-mode-small_clinic"'));
		assert.ok(modeHtml.includes('aria-pressed="true"'));
		assert.ok(modeHtml.includes('aria-pressed="false"'));
		assert.equal(modeHtml.includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)]"), false);
		assert.equal(modeHtml.includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white"), false);

		const oneChairHtml = renderToStaticMarkup(
			React.createElement(ClinicOperatingModeSelector, {
				mode: "one_chair",
				onSelectMode: () => {},
			}),
		);
		assert.ok(oneChairHtml.includes('data-testid="clinic-operating-mode-solo_doctor"'));
		assert.ok(oneChairHtml.includes("Выбран"));

		const egiszHtml = renderToStaticMarkup(
			React.createElement(ClinicEgiszAutonomousRow, {
				isAutonomousMode: true,
				updateClinicProfileDraft: () => {},
			}),
		);
		assert.equal(egiszHtml.includes("Соло-практика"), false);
		assert.ok(egiszHtml.includes("Локальный режим"));

		const slotHtml = renderToStaticMarkup(
			React.createElement(ClinicSlotAndSanitaryBlock, {
				currentDuration: 30,
				currentBuffer: 10,
				onApplyDuration: () => {},
				onApplyBuffer: () => {},
			}),
		);
		assert.ok(slotHtml.includes("Пауза между визитами — администратор всё равно сможет записать пациента вплотную."));
		assert.equal(slotHtml.includes("рекомендательный"), false);

		const cbctInterpHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctInterpolationSelector, {
				activeInterpolation: "catmull_rom",
				onSelect: () => {},
			}),
		);
		assert.ok(cbctInterpHtml.includes("подходит для большинства исследований"));
		assert.equal(cbctInterpHtml.includes("Рекомендовано: <strong class=\"text-[var(--ink)]\">Подходит"), false);
		assert.equal(cbctInterpHtml.includes("Золотой стандарт"), false);
		assert.ok(cbctInterpHtml.includes("flex flex-col gap-1"), "Recommended line must sit below heading on desktop");
		assert.ok(cbctInterpHtml.includes("text-[#115e59] dark:text-[var(--primary-text)]"), "Selected chip text must keep >=4.5:1 contrast in Light mode");

		const cbctMetricsHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctMetricsGrid, {
				settings: {
					windowWidth: 2600,
					windowLevel: 720,
					gamma: 1.0,
					airCutoffHU: -600,
					mprThicknessMm: 0.5,
					panoThicknessMm: 10,
					interpolationMethod: "catmull_rom",
				},
				interpolationLabel: "Catmull-Rom",
			}),
		);
		assert.ok(cbctMetricsHtml.includes("col-span-2 sm:col-span-3 lg:col-span-2"), "Interpolation tile must fill remaining columns on tablet and desktop");

		const cbctHardwareLowHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctHardwareBar, {
				hwProfile: {
					tier: "low",
					score: 40,
					gpuType: "integrated",
					gpuRenderer: "Software",
					isHybridGraphics: false,
					discreteGpuRenderer: null,
					isBatterySaving: true,
					ramGb: 4,
					cpuCores: 4,
					isLowSpec: true,
					isMobile: false,
					hasWebGL2: true,
					maxTextureSize: 4096,
					detectedAt: "2026-12-28T00:00:00.000Z",
				},
				hwAdaptive: {
					ctDownsampleFactor: 2,
					ctSliceBatchSize: 16,
					enableBlur: false,
					maxConcurrentUploads: 1,
					enableHeavyAnimations: false,
					useLightweightShadows: true,
					chartAnimationMs: 0,
					targetFps: 30,
				},
				overrideTier: null,
				isReevaluating: false,
				onReevaluate: () => {},
				onSelectTier: () => {},
			}),
		);
		assert.ok(cbctHardwareLowHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)]"), "Low tier badge must use theme-safe info tokens");
		assert.ok(cbctHardwareLowHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"), "Battery badge must use theme-safe warn tokens");
		assert.equal(cbctHardwareLowHtml.includes("bg-blue-500/15"), false, "Must avoid raw Tailwind blue badge class");
		assert.ok(cbctHardwareLowHtml.includes("lucide-chevron-right"), "Hardware details summary must use ChevronRight icon");
		assert.ok(cbctHardwareLowHtml.includes("list-none"), "Hardware details summary must hide native triangle marker");

		const chairHeaderHtml = renderToStaticMarkup(
			React.createElement(ClinicChairCardHeader, {
				chair: { id: "c-1", name: "Кресло 1", active: true },
				specialtyLabels: {},
				onToggleActive: () => {},
			}),
		);
		assert.ok(chairHeaderHtml.includes("Кабинет не указан"));
		assert.equal(chairHeaderHtml.includes("кабинет не указан"), false);

		const quickBarHtml = renderToStaticMarkup(
			React.createElement(ClinicChairQuickCreateBar, {
				newChairName: "",
				handleAddChair: () => {},
				typedChairsCount: 2,
				newChairHasXraySensor: false,
				setNewChairHasXraySensor: () => {},
				newChairHasMicroscope: false,
				setNewChairHasMicroscope: () => {},
				newChairHasSurgeryKit: false,
				setNewChairHasSurgeryKit: () => {},
			}),
		);
		assert.equal(quickBarHtml.includes("secondary-button"), false, "QuickCreate buttons must rely purely on DenteButton variant='secondary'");
		assert.equal(quickBarHtml.includes("bg-[var(--teal-surface)]"), false, "Unpressed quick-add button must match desktop neutral Secondary on mobile");

		const scheduleSectionHtml = renderToStaticMarkup(
			React.createElement(SettingsClinicScheduleSection, {
				clinicProfileDraft: { workdayStart: "09:00", workdayEnd: "18:00", workingDays: [1, 2, 3, 4, 5] },
				updateClinicProfileDraft: () => {},
				toggleClinicWorkingDay: () => {},
				typedWeekdayOptions: WEEKDAY_OPTIONS,
			}),
		);
		assert.ok(scheduleSectionHtml.includes('data-testid="clinic-operating-mode-solo_doctor"'));
		assert.ok(scheduleSectionHtml.includes('data-testid="clinic-operating-mode-small_clinic"'));
	});

	it("9. ClinicMobileAppAndLicenseCard guards optional daysRemaining/graceDaysRemaining and clinicProfileDraftFromProfile propagates mode", () => {
		const activeNoDaysHtml = renderToStaticMarkup(
			React.createElement(ClinicMobileAppAndLicenseCard, {
				roleOverride: "owner",
				clinicModeOverride: "small_clinic",
				initialLicense: {
					licenseId: "lic-1",
					planTier: "small_clinic",
					status: "active",
					signatureValid: true,
					daysRemaining: undefined,
					graceDaysRemaining: undefined,
				},
			}),
		);
		assert.ok(activeNoDaysHtml.includes("Тариф: Стандартная клиника"));
		assert.equal(activeNoDaysHtml.includes("Осталось"), false, "Must not render days badge when daysRemaining is undefined");
		assert.equal(activeNoDaysHtml.includes("undefined"), false);

		const graceNoDaysHtml = renderToStaticMarkup(
			React.createElement(ClinicMobileAppAndLicenseCard, {
				roleOverride: "owner",
				clinicModeOverride: "small_clinic",
				initialLicense: {
					licenseId: "lic-2",
					planTier: "small_clinic",
					status: "grace_period",
					signatureValid: true,
					graceDaysRemaining: undefined,
				},
			}),
		);
		assert.ok(graceNoDaysHtml.includes("Льготный период"));
		assert.equal(graceNoDaysHtml.includes("Льготный период: "), false, "Must not render numeric grace days badge when undefined");
		assert.equal(graceNoDaysHtml.includes("undefined"), false);

		const graceWithDaysHtml = renderToStaticMarkup(
			React.createElement(ClinicMobileAppAndLicenseCard, {
				roleOverride: "owner",
				clinicModeOverride: "small_clinic",
				initialLicense: {
					licenseId: "lic-3",
					planTier: "small_clinic",
					status: "grace_period",
					signatureValid: true,
					graceDaysRemaining: 5,
				},
			}),
		);
		assert.ok(graceWithDaysHtml.includes("Льготный период: 5 дн."));

		const draftSolo = clinicProfileDraftFromProfile({
			organizationId: "01945000-0000-7000-8000-000000000001",
			clinicName: "Кабинет",
			legalName: null,
			inn: null,
			address: null,
			phone: null,
			mode: "solo_doctor",
			timezone: "Europe/Moscow",
			defaultVisitMinutes: 45,
			scheduleDefaults: {
				workdayStart: "09:00",
				workdayEnd: "18:00",
				workingDays: [1, 2, 3, 4, 5],
				appointmentBufferMinutes: 10,
			},
			networkEnabled: false,
			egiszEnabled: false,
			updatedAt: "2026-12-28T10:00:00.000Z",
		});
		assert.equal(draftSolo.mode, "solo_doctor", "clinicProfileDraftFromProfile must preserve profile.mode");
	});

	it("10. resolveMobileAppBrandColors preserves valid custom clinic colors and falls back to shared SSOT defaults", () => {
		assert.deepEqual(resolveMobileAppBrandColors(null), {
			themeColor: DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
			backgroundColor: DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
		});
		assert.deepEqual(
			resolveMobileAppBrandColors({ themeColor: "#1D4ED8", backgroundColor: "#EFF6FF" }),
			{ themeColor: "#1D4ED8", backgroundColor: "#EFF6FF" },
		);
		assert.deepEqual(
			resolveMobileAppBrandColors({ themeColor: "bad-hex", backgroundColor: "" }),
			{
				themeColor: DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
				backgroundColor: DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
			},
		);
	});
});
