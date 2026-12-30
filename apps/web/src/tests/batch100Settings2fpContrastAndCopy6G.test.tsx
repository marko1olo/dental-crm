/**
 * batch100Settings2fpContrastAndCopy6G.test.tsx
 *
 * 6G behavioral, PostCSS AST, WCAG 2.1 AA (11 themes), copy-slop, and 2FP regression suite for Batch 100:
 * 1. Verifies `DicomHotFolderPanel` / `DEFAULT_HOT_FOLDER_CONFIG` / `DicomHotFolderConfig` are decoupled
 *    from `dicomCapability` barrel/constants/types while `DEFAULT_DICOM_PORTS` & `DICOM_DEVICE_PRESETS` remain intact.
 * 2. Verifies `pickChairMarkerInk` picks dark ink on light chair swatches and light ink on dark swatches
 *    with >= 4.5:1 WCAG AA contrast across every swatch in `CHAIR_PALETTE`, plus invalid/empty fallback.
 * 3. Verifies `ClinicChairEditFormFields`, `ClinicChairCard`, and `ClinicChairCardHeader` SSR output
 *    uses semantic tokens (zero legacy `text-teal-600`/`text-white`/`ring-teal-500`) and computed marker ink.
 * 4. Verifies `DoctorCbctThicknessSliders` and `DoctorCbctWindowSliders` render immutable `--palette-*`
 *    tokens passing WCAG 2.1 AA (>= 4.5:1) across ALL 11 themes in `01-tokens.css` (and zero `text-slate-500`).
 * 5. Parses `apps/web/src/styles/layers/01-tokens.css` via PostCSS AST and verifies immutable `--palette-*`
 *    definitions are present and un-overridden across all 11 theme blocks.
 * 6. Verifies copy-slop fixes via live SSR rendering (`RollbackSafetyNotice`, `PricesImportActionToolbar`,
 *    `StaffMemberCredentialsForm`) — zero `"успешно"` and zero vague `"ОК"`.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DoctorCbctThicknessSliders } from "../components/settings/cbct/DoctorCbctThicknessSliders";
import { DoctorCbctWindowSliders } from "../components/settings/cbct/DoctorCbctWindowSliders";
import { RollbackSafetyNotice } from "../components/settings/backup/RollbackSafetyNotice";
import { ClinicChairCard } from "../components/settings/clinic/chairsModules/ClinicChairCard";
import { ClinicChairCardHeader } from "../components/settings/clinic/chairsModules/ClinicChairCardHeader";
import {
	CHAIR_PALETTE,
	ClinicChairEditFormFields,
	pickChairMarkerInk,
} from "../components/settings/clinic/chairsModules/ClinicChairEditFormFields";
import { PricesImportActionToolbar } from "../components/settings/pricesAiImport/PricesImportActionToolbar";
import * as dicomCapability from "../components/settings/sources/dicomCapability";
import { StaffMemberCredentialsForm } from "../components/settings/staff/StaffMemberCredentialsForm";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS_RAW = readFileSync(
	path.join(WEB_SRC, "styles/layers/01-tokens.css"),
	"utf8",
);
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS_RAW);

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

const NOOP = () => undefined;

describe("Batch 100: Settings 2FP, chair marker contrast, CBCT darkroom sliders & copy fixes (6G)", () => {
	it("1. dicomCapability barrel drops DicomHotFolderPanel/DEFAULT_HOT_FOLDER_CONFIG while keeping DICOM server constants", () => {
		const exportedKeys = Object.keys(dicomCapability);
		assert.equal(exportedKeys.includes("DicomHotFolderPanel"), false);
		assert.equal(exportedKeys.includes("DEFAULT_HOT_FOLDER_CONFIG"), false);
		assert.ok(dicomCapability.DEFAULT_DICOM_PORTS);
		assert.equal(dicomCapability.DEFAULT_DICOM_PORTS.STANDARD_DICOM, 104);
		assert.equal(dicomCapability.DEFAULT_DICOM_PORTS.ORTHANC_DICOM, 4242);
		assert.ok(Array.isArray(dicomCapability.DICOM_DEVICE_PRESETS));
		assert.ok(dicomCapability.DICOM_DEVICE_PRESETS.length >= 6);
		assert.equal(typeof dicomCapability.DicomServerConfigPanel, "function");
	});

	it("2. pickChairMarkerInk guarantees WCAG AA contrast on every CHAIR_PALETTE swatch plus light/dark/invalid edges", () => {
		assert.equal(pickChairMarkerInk("#FCD581"), "#0b1110");
		assert.equal(pickChairMarkerInk("#FFB5A7"), "#0b1110");
		assert.equal(pickChairMarkerInk("#7EC8BA"), "#0b1110");
		assert.equal(pickChairMarkerInk("#91B9E9"), "#0b1110");
		assert.equal(pickChairMarkerInk("#AEA7D3"), "#0b1110");
		assert.equal(pickChairMarkerInk("#0d9488"), "#0b1110");
		assert.equal(pickChairMarkerInk("#0f172a"), "#ffffff");
		assert.equal(pickChairMarkerInk("#1e3a8a"), "#ffffff");
		assert.equal(pickChairMarkerInk("not-a-hex"), "#0b1110");
		assert.equal(pickChairMarkerInk(null), "#0b1110");
		assert.equal(pickChairMarkerInk(undefined), "#0b1110");

		for (const swatch of CHAIR_PALETTE) {
			const ink = pickChairMarkerInk(swatch.value);
			const ratio = contrastRatio(parseColor(ink), parseColor(swatch.value));
			assert.ok(
				ratio >= 4.5,
				`Chair swatch ${swatch.name} (${swatch.value}) with ${ink} failed AA: ${ratio.toFixed(2)}:1`,
			);
		}
		// Negative proof: white icon on light sand swatch #FCD581 fails AA severely
		const whiteOnSand = contrastRatio(parseColor("#ffffff"), parseColor("#FCD581"));
		assert.ok(whiteOnSand < 2.0, `Expected white on #FCD581 to fail AA, got ${whiteOnSand.toFixed(2)}:1`);
	});

	it("3. Chair edit form, card, and header SSR emit computed marker ink and semantic tokens without raw tailwind colors", () => {
		const formHtml = renderToStaticMarkup(
			React.createElement(ClinicChairEditFormFields, {
				name: "Кабинет 1",
				setName: NOOP,
				room: "101",
				setRoom: NOOP,
				color: "#FCD581",
				setColor: NOOP,
				specialization: "",
				setSpecialization: NOOP,
				isActive: true,
				setIsActive: NOOP,
				specialtyLabels: { therapy: "Терапия" },
			}),
		);
		assert.ok(formHtml.includes("color:#0b1110"), "Selected #FCD581 swatch must render dark check icon ink");
		assert.equal(formHtml.includes("text-white"), false, "Chair marker check icon must not force text-white");
		assert.equal(formHtml.includes("ring-teal-500"), false);
		assert.ok(formHtml.includes("ring-[var(--primary)]"));

		const cardHtml = renderToStaticMarkup(
			React.createElement(ClinicChairCard, {
				chair: {
					id: "c-100",
					name: "Кресло 1",
					color: "#FCD581",
					active: true,
					hasXraySensor: true,
					hasMicroscope: true,
					hasSurgeryKit: true,
				},
				rawScheduleDraft: { start: "09:00", end: "18:00", workingDays: [1, 2, 3], perDay: {} },
				scheduleSaveState: "saved",
				scheduleSaving: false,
				scheduleSaveLabel: "Сохранено",
				specialtyLabels: {},
				typedWeekdayOptions: [{ value: 1, label: "Пн" }, { value: 2, label: "Вт" }],
				updateChairScheduleDraft: NOOP,
				toggleChairWorkingDay: NOOP,
				updateChairScheduleDay: NOOP,
				setChairPresetDays: NOOP,
				applyChairHoursToAll: NOOP,
				saveChairSchedule: async () => undefined,
				deleteChair: async () => undefined,
				showToast: NOOP,
				onEditChair: NOOP,
			}),
		);
		assert.ok(cardHtml.includes("text-[var(--primary-text)]"));
		assert.equal(cardHtml.includes("text-teal-600"), false);
		assert.equal(cardHtml.includes("text-rose-600"), false);
		assert.equal(cardHtml.includes("text-amber-600"), false);

		const errorCardHtml = renderToStaticMarkup(
			React.createElement(ClinicChairCard, {
				chair: { id: "c-err", name: "Кресло 2", active: true },
				rawScheduleDraft: { start: "09:00", end: "18:00", workingDays: [1], perDay: {} },
				scheduleSaveState: "error",
				scheduleSaving: false,
				scheduleSaveLabel: "Ошибка",
				specialtyLabels: {},
				typedWeekdayOptions: [{ value: 1, label: "Пн" }],
				updateChairScheduleDraft: NOOP,
				toggleChairWorkingDay: NOOP,
				updateChairScheduleDay: NOOP,
				setChairPresetDays: NOOP,
				applyChairHoursToAll: NOOP,
				saveChairSchedule: async () => undefined,
				deleteChair: async () => undefined,
				showToast: NOOP,
			}),
		);
		assert.ok(errorCardHtml.includes("text-[var(--bad-fg)]"));

		const headerHtml = renderToStaticMarkup(
			React.createElement(ClinicChairCardHeader, {
				chair: {
					id: "c-hdr",
					name: "Кресло 3",
					color: "#FCD581",
					active: true,
					hasXraySensor: true,
					hasMicroscope: true,
					hasSurgeryKit: true,
				},
				specialtyLabels: {},
				onEditChair: NOOP,
				onToggleActive: NOOP,
			}),
		);
		assert.ok(headerHtml.includes("bg-[var(--teal-surface)] text-[var(--teal-text)]"));
		assert.ok(headerHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)]"));
		assert.ok(headerHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.equal(headerHtml.includes("text-teal-700"), false);
		assert.equal(headerHtml.includes("text-indigo-700"), false);
		assert.equal(headerHtml.includes("text-amber-700"), false);
		assert.equal(headerHtml.includes("border-white/50"), false);
	});

	it("4. PostCSS AST & 11-theme WCAG AA verify DoctorCbctThicknessSliders and DoctorCbctWindowSliders palette tokens", () => {
		const root = postcss.parse(TOKENS_CSS_RAW, { from: "styles/layers/01-tokens.css" });
		const immutablePalette = new Set([
			"--palette-graphite-900",
			"--palette-graphite-100",
			"--palette-graphite-200",
			"--palette-teal-200",
			"--palette-teal-300",
		]);
		const foundInRoot = new Set<string>();
		const themeOverrides: string[] = [];

		root.walkRules((rule) => {
			const sel = rule.selector.trim();
			rule.walkDecls((decl) => {
				if (!immutablePalette.has(decl.prop)) return;
				if (sel === ":root") {
					foundInRoot.add(decl.prop);
				} else if (sel.includes("data-theme")) {
					themeOverrides.push(`${sel} overrides ${decl.prop}`);
				}
			});
		});

		assert.equal(foundInRoot.size, immutablePalette.size, "All darkroom --palette-* tokens must exist in :root");
		assert.deepEqual(themeOverrides, [], "Immutable --palette-* tokens must not be overridden per theme");

		const thicknessHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctThicknessSliders, {
				airCutoffHU: -500,
				onAirCutoffChange: NOOP,
				mprThicknessMm: 0.5,
				onMprThicknessChange: NOOP,
				panoThicknessMm: 12.0,
				onPanoThicknessChange: NOOP,
			}),
		);
		const windowHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctWindowSliders, {
				windowWidth: 2600,
				onWindowWidthChange: NOOP,
				windowLevel: 720,
				onWindowLevelChange: NOOP,
				gamma: 1.05,
				onGammaChange: NOOP,
			}),
		);

		for (const [label, html] of [
			["DoctorCbctThicknessSliders", thicknessHtml],
			["DoctorCbctWindowSliders", windowHtml],
		] as const) {
			assert.equal(html.includes("text-teal-300"), false, `${label} must not emit raw text-teal-300`);
			assert.equal(html.includes("text-teal-400"), false, `${label} must not emit raw text-teal-400`);
			assert.equal(html.includes("text-slate-500"), false, `${label} must not emit low-contrast text-slate-500`);
			assert.equal(html.includes("bg-slate-900"), false, `${label} must not emit host-inverted bg-slate-900`);
			assert.ok(html.includes("bg-[var(--palette-graphite-900)]"), `${label} must use fixed darkroom surface`);
			assert.ok(html.includes("text-[var(--palette-teal-200)]"), `${label} must use high-contrast darkroom accent`);
		}
		assert.ok(windowHtml.includes("text-[var(--palette-teal-300)]"));
		assert.ok(windowHtml.includes("text-[var(--palette-graphite-200)]"));

		// Verify >= 4.5:1 AA across ALL 11 themes (resolving actual token values per theme)
		for (const theme of ALL_11_THEMES) {
			const bgEntry = resolveToken(PARSED_TOKENS, "--palette-graphite-900", theme);
			assert.ok(bgEntry, `Missing --palette-graphite-900 in ${theme}`);
			const bg = parseColor(bgEntry.value);
			for (const fgTok of [
				"--palette-graphite-100",
				"--palette-graphite-200",
				"--palette-teal-200",
				"--palette-teal-300",
			] as const) {
				const fgEntry = resolveToken(PARSED_TOKENS, fgTok, theme);
				assert.ok(fgEntry, `Missing ${fgTok} in ${theme}`);
				const ratio = contrastRatio(parseColor(fgEntry.value), bg);
				assert.ok(
					ratio >= 4.5,
					`${theme}: ${fgTok} (${fgEntry.value}) on ${bgEntry.value} = ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}
		}

		// Negative proof: legacy slate-500 (#64748b) on graphite-900 (#111918) fails AA
		const legacyMutedRatio = contrastRatio(parseColor("#64748b"), parseColor("#111918"));
		assert.ok(legacyMutedRatio < 4.5, `Expected legacy #64748b on #111918 to fail AA, got ${legacyMutedRatio.toFixed(2)}:1`);
	});

	it("5. Copy-slop fixes in RollbackSafetyNotice, PricesImportActionToolbar & StaffMemberCredentialsForm render clean Russian CTA/status copy", () => {
		const noticeHtml = renderToStaticMarkup(
			React.createElement(RollbackSafetyNotice, {
				importPassphrase: "",
				showImportPassphrase: false,
				setShowImportPassphrase: NOOP,
				handlePassphraseChangeForDryRun: NOOP,
				executeDryRun: NOOP,
				importRawText: "",
				isExecutingDryRun: false,
				handleRestore: NOOP,
				isImporting: false,
				canRestore: true,
				restoreError: null,
				lastRestoreResult: {
					success: true,
					restoredCount: {
						mutations: 1,
						drafts: 2,
						schedules: 3,
						patients: 4,
						odontograms: 5,
						clinicalCache: 6,
					},
					snapshotId: "snap-1",
					warnings: [],
				} as Parameters<typeof RollbackSafetyNotice>[0]["lastRestoreResult"],
			}),
		);
		assert.ok(noticeHtml.includes("создаёт моментальный слепок"));
		assert.ok(noticeHtml.includes("Данные восстановлены и проверены"));
		assert.equal(/успешно/i.test(noticeHtml), false);

		const importHtml = renderToStaticMarkup(
			React.createElement(PricesImportActionToolbar, {
				importResult: { count: 12 },
				isImporting: false,
				validRowsCount: 12,
				onOpenDiffModal: NOOP,
				onSubmitBatchImport: NOOP,
			}),
		);
		assert.ok(importHtml.includes("Импортировано: 12 услуг. Прейскурант обновлён."));
		assert.equal(/успешно/i.test(importHtml), false);
		assert.equal(importHtml.includes("База обновлена"), false);

		const phoneForm = renderToStaticMarkup(
			React.createElement(StaffMemberCredentialsForm, {
				mode: "phone",
				draftValue: "+7 999 000-00-00",
				onChangeDraft: NOOP,
				onSubmit: NOOP,
				onCancel: NOOP,
				loading: false,
				fullName: "Тестов Врач",
			}),
		);
		assert.ok(phoneForm.includes("Сохранить номер"));
		assert.equal(phoneForm.includes(">ОК<"), false);

		const pinForm = renderToStaticMarkup(
			React.createElement(StaffMemberCredentialsForm, {
				mode: "pin",
				draftValue: "1234",
				onChangeDraft: NOOP,
				onSubmit: NOOP,
				onCancel: NOOP,
				loading: false,
			}),
		);
		assert.ok(pinForm.includes("Сохранить PIN"));
		assert.equal(pinForm.includes(">ОК<"), false);

		const pwdForm = renderToStaticMarkup(
			React.createElement(StaffMemberCredentialsForm, {
				mode: "password",
				draftValue: "secret",
				onChangeDraft: NOOP,
				onSubmit: NOOP,
				onCancel: NOOP,
				loading: false,
			}),
		);
		assert.ok(pwdForm.includes("Сохранить пароль"));
		assert.equal(pwdForm.includes(">ОК<"), false);
	});
});
