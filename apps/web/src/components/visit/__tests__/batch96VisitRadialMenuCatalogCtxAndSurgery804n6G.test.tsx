import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CLINICAL_SURGERY_PROCEDURES, findClinicalProcedureByCode } from "@dental/shared";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { useVisitStore } from "../../../store/visitStore";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "../../../tests/helpers/cssTokenContrast";
import { OdontogramRadialMenuSlot } from "../../odontogram/OdontogramRadialMenuSlot";
import { ToothRadialFooterActions } from "../../odontogram/radialMenu/ToothRadialFooterActions";
import { ToothRadialHeader } from "../../odontogram/radialMenu/ToothRadialHeader";
import { ToothRadialLayersPanel } from "../../odontogram/radialMenu/ToothRadialLayersPanel";
import { ToothRadialPrimaryGrid } from "../../odontogram/radialMenu/ToothRadialPrimaryGrid";
import { ToothRadialResorptionBar } from "../../odontogram/radialMenu/ToothRadialResorptionBar";
import { ToothRadialSecondaryAccordion } from "../../odontogram/radialMenu/ToothRadialSecondaryAccordion";
import { ToothRadialSurfaceBar } from "../../odontogram/radialMenu/ToothRadialSurfaceBar";
import {
	buildPrimaryRadialItems,
	buildSecondaryRadialItems,
} from "../../odontogram/radialMenu/radialMenuPresets";
import { VoiceDictationOverlay } from "../../odontogram/VoiceDictationOverlay";
import { infer804nServiceFromStamp } from "../clinicalProcedureCatalogService";
import { ChairsideToothFdiGrid } from "../ChairsideToothFdiGrid";
import { QuickServiceCatalogSearchBar } from "../completedServices/QuickServiceCatalogSearchBar";
import { DiagnosticsCephSection } from "../diagnosticsTab/DiagnosticsCephSection";
import { EmkPerioSummary } from "../emk/EmkPerioSummary";
import { EmkServicesSection } from "../emk/EmkServicesSection";
import { EmkVisitHandoffModal } from "../emkControlBoard/EmkVisitHandoffModal";
import {
	resolveVisitOrthoContext,
	VisitEmkServicesBilling,
} from "../emkTab/VisitEmkServicesBilling";
import {
	resolveActiveDoctorName,
	VisitEmkInteractiveStage,
} from "../emkTab/canvasModules/VisitEmkInteractiveStage";
import { VisitEmkOdontogramBar } from "../emkTab/VisitEmkOdontogramBar";
import {
	createDefaultHealthyIntakeSomaticState,
	IntakeSomaticCheckboxesGrid,
} from "../intakeCockpitModules/IntakeSomaticCheckboxesGrid";
import { ChairsideTeethQuickSelector } from "../mobileChairside/ChairsideTeethQuickSelector";
import { ToothQuickStatusSheet } from "../mobileChairside/ToothQuickStatusSheet";
import { PatientMemoPrintModal } from "../PatientMemoPrintModal";
import { ClinicalSpecialtyCardItem } from "../presets/ClinicalSpecialtyCardItem";
import { ClinicalTopScenariosSubbar } from "../presets/ClinicalTopScenariosSubbar";
import { CLINICAL_SOAP_PRESETS } from "../clinicalSoapPresets";
import { ExtractionComplexitySelector } from "../surgery/barModules/ExtractionComplexitySelector";
import { VisitSurgeryNormsGrid } from "../surgery/modules/VisitSurgeryNormsGrid";
import { SURGICAL_OPERATION_NORMS } from "../../surgery/surgeryCatalogData";
import { TherapyDetailsAccordion } from "../therapy/modules/TherapyDetailsAccordion";
import { TherapyPresetSelector } from "../therapy/modules/TherapyPresetSelector";
import { VisitHeaderMoreActionsBillingItems } from "../view/visitHeaderModules/VisitHeaderMoreActionsBillingItems";
import { VisitHeaderMoreActionsDocItems } from "../view/visitHeaderModules/VisitHeaderMoreActionsDocItems";
import { VisitHeaderMoreActionsNavItems } from "../view/visitHeaderModules/VisitHeaderMoreActionsNavItems";
import { VisitHeaderMoreActionsPrintFinanceItems } from "../view/visitHeaderModules/VisitHeaderMoreActionsPrintFinanceItems";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);
const ODONTOGRAM_CSS_PATH = path.join(WEB_SRC, "components/odontogram/odontogram.css");

function loadParsedStylesheet(filePath: string) {
	return postcss.parse(readFileSync(filePath, "utf8"), { from: path.basename(filePath) });
}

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

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
const LOW_CONTRAST_TINT_RE = /bg-\[var\(--primary\)\]\/(?:8|10|12|15|20)\b/;
const BARE_TEXT_ACCENT_RE = /text-\[var\(--(?:teal|primary)(?:,[^)]+)?\)\]/;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function getThemeRgba(token: string, theme: (typeof ALL_11_THEMES)[number]): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

function assertMultilineButtonsClean(html: string, testIds: readonly string[], label: string): void {
	for (const id of testIds) {
		const re = new RegExp(`<button\\b[^>]*data-testid="${id}"[^>]*>`);
		const match = re.exec(html);
		assert.ok(match, `${label}: button ${id} not found in SSR HTML`);
		const tag = match[0];
		assert.ok(tag.includes("max-md:h-auto"), `${label}: ${id} must render max-md:h-auto, got: ${tag}`);
		assert.equal(tag.includes("max-md:h-11"), false, `${label}: ${id} must not clamp mobile height to max-md:h-11`);
		assert.equal(tag.includes("whitespace-nowrap"), false, `${label}: ${id} must allow text wrap`);
	}
}

describe("Batch96: Surgery 804n, Ortho Context, Catalog Forwarding, Radial/Voice WCAG & Visit Multiline", () => {
	beforeEach(() => {
		useVisitStore.getState().resetDraft();
	});

	it("1. PostCSS AST & 11-theme WCAG 2.1 AA contrast for radialMenu, VoiceDictationOverlay & odontogram.css", () => {
		const tokenRoot = postcss.parse(TOKENS_RAW, { from: "01-tokens.css" });
		assert.ok(tokenRoot.nodes.length > 0);

		const odoRoot = loadParsedStylesheet(ODONTOGRAM_CSS_PATH);
		const cssViolations: string[] = [];
		odoRoot.walkDecls((decl) => {
			const prop = decl.prop.trim().toLowerCase();
			const val = decl.value.trim();
			if (/#0d9488\b/i.test(val)) cssViolations.push(`${prop}: ${val}`);
			if (prop === "color" && /^var\(\s*--(?:primary|teal)(?:\s*,[^)]+)?\)$/.test(val)) {
				cssViolations.push(`${prop}: ${val}`);
			}
		});
		assert.deepEqual(cssViolations, []);

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			const white: Rgba = [255, 255, 255, 1];
			const pri = getThemeRgba("--primary", theme);
			const orbRatio = contrastRatio(white, pri);
			if (orbRatio < 4.5) failures.push(`${theme}: white on --primary = ${orbRatio.toFixed(2)}:1`);

			for (const fgTok of ["--teal-text", "--primary-text", "--ink"] as const) {
				const fg = getThemeRgba(fgTok, theme);
				for (const bgTok of ["--paper", "--paper-soft", "--teal-soft", "--teal-surface"] as const) {
					const rawBg = getThemeRgba(bgTok, theme);
					if (rawBg[3] < 1) {
						for (const backdropTok of SOLID_BACKDROPS) {
							const bg = alphaOver(rawBg, getThemeRgba(backdropTok, theme));
							const ratio = contrastRatio(fg, bg);
							if (ratio < 4.5) {
								failures.push(`${theme}: ${fgTok} on ${bgTok} over ${backdropTok} = ${ratio.toFixed(2)}:1`);
							}
						}
					} else {
						const ratio = contrastRatio(fg, rawBg);
						if (ratio < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1`);
						}
					}
				}
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Negative proof: raw white text on light --teal in cyber_xray / ocean / emerald fails AA
		const oceanTeal = getThemeRgba("--teal", "ocean");
		assert.ok(contrastRatio([255, 255, 255, 1], oceanTeal) < 4.5);
	});

	it("2. CLINICAL_SURGERY_PROCEDURES keeps 55 rows with clean Latin 804n codes & plasmolifting A11.07.011", () => {
		assert.equal(CLINICAL_SURGERY_PROCEDURES.length, 55);
		assert.equal(findClinicalProcedureByCode(480)?.code, "A11.07.011");
		assert.equal(findClinicalProcedureByCode(480)?.code804n, "A11.07.011");
		assert.equal(findClinicalProcedureByCode(570)?.code, "A16.07.042");
		assert.equal(findClinicalProcedureByCode(571)?.code, "A16.07.043");
		assert.equal(findClinicalProcedureByCode(572)?.code, "A16.07.044");
		assert.equal(findClinicalProcedureByCode(535)?.name.startsWith("Приём"), true);
		assert.equal(findClinicalProcedureByCode(536)?.name.includes("первичный. Диагностика"), true);
		assert.equal(findClinicalProcedureByCode(543)?.name.includes("корней. Завершение"), true);
		assert.equal(findClinicalProcedureByCode(475)?.name.includes("(на визиографе)"), true);

		for (const proc of CLINICAL_SURGERY_PROCEDURES) {
			assert.match(proc.code, /^[AB]\d{2}\.\d{2,3}\.\d{3}/);
			assert.equal(/[А-Яа-яЁё]/.test(proc.code), false);
			assert.equal(/\s|\.$|\.000$/.test(proc.code), false);
			assert.equal(/^[а-яё]/.test(proc.name), false);
		}
	});

	it("3. resolveVisitOrthoContext forwards organizationId & visitId with clean fallbacks and zero phantom doctor", () => {
		assert.deepEqual(
			resolveVisitOrthoContext({
				openVisitId: "visit-explicit",
				dashboard: {
					clinicSettings: { profile: { organizationId: "org-profile" } },
					activeVisit: { id: "visit-active", organizationId: "org-visit" },
				},
				ctxOrgId: "org-ctx",
			}),
			{ organizationId: "org-profile", visitId: "visit-explicit" },
		);
		assert.deepEqual(
			resolveVisitOrthoContext({
				openVisitId: "",
				dashboard: { activeVisit: { id: "visit-active", organizationId: "org-visit" } },
				ctxOrgId: "org-ctx",
			}),
			{ organizationId: "org-visit", visitId: "visit-active" },
		);
		assert.deepEqual(
			resolveVisitOrthoContext({ openVisitId: "", dashboard: null, ctxOrgId: "org-ctx" }),
			{ organizationId: "org-ctx", visitId: undefined },
		);
		assert.deepEqual(
			resolveVisitOrthoContext({ openVisitId: "", dashboard: null, ctxOrgId: undefined }),
			{ organizationId: undefined, visitId: undefined },
		);

		const billingHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: {
							serviceCatalog: [],
							clinicSettings: { profile: { organizationId: "org-b96" } },
						},
						auth: { organizationId: "org-b96" },
					} as never,
				},
				React.createElement(
					React.Suspense,
					{ fallback: null },
					React.createElement(VisitEmkServicesBilling, {
						openVisitId: "visit-b96",
						visitNoteForm: {},
						updateVisitNoteField: () => {},
						isLocked: false,
						effectiveActiveTooth: 16,
						dashboard: { clinicSettings: { profile: { organizationId: "org-b96" } } } as never,
					}),
				),
			),
		);
		assert.ok(billingHtml.includes('data-testid="emk-treatment-section"'));

		const orthoStageHtml = renderToStaticMarkup(
			React.createElement(VisitEmkInteractiveStage, {
				activeEmkTab: "ortho",
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				isLocked: false,
				effectiveActiveTooth: 26,
				activePatient: { id: "pat-b96", fullName: "Тестов Пациент" },
				dashboard: {
					clinicSettings: { profile: { organizationId: "org-b96" } },
					activeVisit: { id: "visit-b96" },
				} as never,
				openVisitId: "visit-b96",
				setIsSoapTemplatesModalOpen: () => {},
				handleContinueEndoStage: () => {},
			}),
		);
		assert.equal(resolveActiveDoctorName(null), "");
		assert.equal(resolveActiveDoctorName({}), "");
		assert.equal(
			resolveActiveDoctorName({ activeDoctor: { fullName: "Иванова О.П." } }),
			"Иванова О.П.",
		);
		assert.ok(orthoStageHtml.includes('data-testid="orthopedics-chairside-panel"'));
		assert.equal(orthoStageHtml.includes("Лечащий врач"), false, "Must not leak phantom doctor label");

		const orthoNullDashHtml = renderToStaticMarkup(
			React.createElement(VisitEmkInteractiveStage, {
				activeEmkTab: "ortho",
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				isLocked: false,
				effectiveActiveTooth: 26,
				activePatient: { id: "pat-b96", fullName: "Тестов Пациент" },
				dashboard: null,
				openVisitId: "visit-b96",
				setIsSoapTemplatesModalOpen: () => {},
				handleContinueEndoStage: () => {},
			}),
		);
		assert.ok(orthoNullDashHtml.includes('data-testid="orthopedics-chairside-panel"'));
		assert.equal(orthoNullDashHtml.includes("Лечащий врач"), false, "Must not leak phantom doctor label when dashboard is null");
	});

	it("4. OdontogramRadialMenuSlot forwards live serviceCatalog to dispatchOdontogramSoapAndBundle & VisitEmkOdontogramBar accepts catalog", () => {
		const liveCatalog = [
			{ id: "cat-1", code: "B01.003.004.005", title: "Анестезия", basePriceRub: 1234, active: true },
			{ id: "cat-2", code: "A16.07.002", title: "Кариес", priceKopecks: 567800, active: true },
		];
		const emittedLive: Array<{ services: Array<Record<string, unknown>> }> = [];
		const unsubLive = onClinicEvent("billing:add-services-to-invoice", (payload) => {
			emittedLive.push(payload as { services: Array<Record<string, unknown>> });
		});
		try {
			const slotEl = OdontogramRadialMenuSlot({
				radialMenuData: { toothNumber: 36, currentState: "Healthy", anchorRect: { x: 10, y: 10, width: 48, height: 90 } },
				setRadialMenuData: () => {},
				teethData: [{ toothNumber: 36, state: "Healthy" }],
				selectedTeeth: [36],
				updateToothState: async () => {},
				patientId: "pat-b96",
				setActiveSurfaces: () => {},
				setEndoTooth: () => {},
				setContextDrawerTooth: () => {},
				setIsFastCheckoutOpen: () => {},
				catalog: liveCatalog,
			});
			assert.ok(React.isValidElement<{ onSelectState: (s: "Caries", surfs?: readonly string[]) => void }>(slotEl));
			slotEl.props.onSelectState("Caries", ["O"]);
			assert.equal(emittedLive.length, 1);
			const svcs = emittedLive[0]?.services ?? [];
			assert.ok(svcs.some((s) => s["priceRub"] === 1234 && !s["requiresManualPricing"]));
		} finally {
			unsubLive();
		}

		// Negative: empty catalog stays Day-1 unpriced
		const emittedEmpty: Array<{ services: Array<Record<string, unknown>> }> = [];
		const unsubEmpty = onClinicEvent("billing:add-services-to-invoice", (payload) => {
			emittedEmpty.push(payload as { services: Array<Record<string, unknown>> });
		});
		try {
			const emptySlotEl = OdontogramRadialMenuSlot({
				radialMenuData: { toothNumber: 36, currentState: "Healthy", anchorRect: { x: 10, y: 10, width: 48, height: 90 } },
				setRadialMenuData: () => {},
				teethData: [{ toothNumber: 36, state: "Healthy" }],
				selectedTeeth: [36],
				updateToothState: async () => {},
				patientId: "pat-day1",
				setActiveSurfaces: () => {},
				setEndoTooth: () => {},
				setContextDrawerTooth: () => {},
				setIsFastCheckoutOpen: () => {},
				catalog: [],
			});
			assert.ok(React.isValidElement<{ onSelectState: (s: "Caries", surfs?: readonly string[]) => void }>(emptySlotEl));
			emptySlotEl.props.onSelectState("Caries", ["O"]);
			assert.equal(emittedEmpty.length, 1);
			assert.ok((emittedEmpty[0]?.services ?? []).every((s) => s["requiresManualPricing"] === true && !("priceRub" in s)));
		} finally {
			unsubEmpty();
		}

		const inferredLive = infer804nServiceFromStamp("caries", 36, liveCatalog, { isDemoMode: false });
		assert.equal(inferredLive?.priceRub, 5678);
		assert.equal(inferredLive?.requiresManualPricing, false);

		const barHtml = renderToStaticMarkup(
			React.createElement(VisitEmkOdontogramBar, {
				activePatient: { id: "pat-b96", fullName: "Тестов И.И." },
				patientHistory: null,
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				effectiveActiveTooth: 16,
				catalog: liveCatalog,
			}),
		);
		assert.ok(barHtml.includes('data-testid="visit-emk-embedded-odontogram"'));
	});

	it("5. radialMenu/* & VoiceDictationOverlay SSR emit zero bare teal/primary text or low-contrast tints", () => {
		const primaryItems = buildPrimaryRadialItems(false);
		const secondaryItems = buildSecondaryRadialItems();
		const noop = () => {};

		const html = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(ToothRadialHeader, {
					toothNumber: 16,
					currentState: "Caries",
					selectedTeethCount: 3,
					onClose: noop,
				}),
				React.createElement(ToothRadialLayersPanel, {
					toothNumber: 53,
					layerMode: "stack",
					onLayerModeChange: noop,
					concurrentLayers: [{ id: "l1", axis: "prosthetic_implant", state: "Crown" }],
					onRemoveLayer: noop,
					onAddSupernumerary: noop,
					onToggleDualPair: noop,
				}),
				React.createElement(ToothRadialPrimaryGrid, {
					primaryItems,
					currentState: "Caries",
					selectedSurfaces: ["O"],
					onSelectWithHaptic: noop,
					isMobile: true,
					selectedTeethCount: 3,
				}),
				React.createElement(ToothRadialSecondaryAccordion, {
					secondaryItems,
					currentState: "Implant",
					selectedSurfaces: ["O"],
					onSelectWithHaptic: noop,
					isOpen: true,
					setIsOpen: noop,
					isMobile: true,
					selectedTeethCount: 3,
				}),
				React.createElement(ToothRadialSurfaceBar, {
					isPrimary: false,
					selectedSurfaces: ["O"],
					setSelectedSurfaces: noop,
				}),
				React.createElement(ToothRadialResorptionBar, {
					isPrimary: true,
					iropz: 0.8,
					currentState: "Caries",
					onSelectState: noop,
					onClose: noop,
				}),
				React.createElement(ToothRadialFooterActions, {
					toothNumber: 16,
					currentState: "Implant",
					toothScanThumbnail: { id: "s1", url: "/x.jpg", title: "RVG" },
					onOpenTherapy: noop,
					onAddToInvoice: noop,
					onClose: noop,
				}),
				React.createElement(VoiceDictationOverlay, {
					isOpen: true,
					onClose: noop,
					onDictationSubmit: noop,
				}),
			),
		);

		assert.equal(BARE_TEXT_ACCENT_RE.test(html), false, "Must not render bare text-[var(--teal|--primary)]");
		assert.equal(LOW_CONTRAST_TINT_RE.test(html), false, "Must not render bg-[var(--primary)]/8..20");
		assert.equal(html.includes("bg-teal-500/15"), false);
		assert.equal(html.includes("bg-teal-500/20"), false);
		assert.equal(html.includes("text-teal-500"), false);
		assert.equal(html.includes("#0d9488"), false);
		assert.equal(html.includes("color:var(--teal)"), false);
		assert.ok(html.includes("text-[var(--teal-text)]"));
		assert.ok(html.includes("text-[var(--primary-text)]"));
		assert.ok(html.includes("bg-[var(--teal-soft)]"));
		assertMultilineButtonsClean(
			html,
			["radial-btn-caries", "radial-btn-implant"],
			"radialMenu",
		);
	});

	it("6. Visit multiline DenteButtons render max-md:h-auto without max-md:h-11 or whitespace-nowrap clipping", () => {
		const noop = () => {};
		const firstPreset = CLINICAL_SOAP_PRESETS[0]!;
		const firstNorm = SURGICAL_OPERATION_NORMS[0]!;
		const html = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(ChairsideToothFdiGrid, {
					selectedTeethList: ["16"],
					toothStateByCode: { "16": "caries" },
					onToothClick: noop,
				}),
				React.createElement(PatientMemoPrintModal, {
					isOpen: true,
					onClose: noop,
				}),
				React.createElement(QuickServiceCatalogSearchBar, {
					catalogSearch: "пломба",
					onCatalogSearchChange: noop,
					filteredCatalog: [{ id: "svc-1", title: "Пломба световая композитная", code: "A16.07.002", priceRub: 4500 }],
					onAddCatalogService: noop,
					selectedTooth: "16",
				}),
				React.createElement(DiagnosticsCephSection, {
					isOpen: false,
					setIsOpen: noop,
					onOpenCephModal: noop,
				}),
				React.createElement(EmkPerioSummary, {
					visitNoteForm: {},
					updateVisitNoteField: noop,
					perioStatus: "healthy",
					setPerioStatus: noop,
					hygieneLevel: "good",
					setHygieneLevel: noop,
					setHasBop: noop,
					setMobilityLevel: noop,
				}),
				React.createElement(
					AppLogicProvider,
					{ value: { dashboard: { serviceCatalog: [] } } as never },
					React.createElement(EmkServicesSection, {
						visitNoteForm: {},
						isDemoMode: false,
					}),
				),
				React.createElement(EmkVisitHandoffModal, {
					isOpen: true,
					visit: {
						id: "v-1",
						patientFullName: "Тестов И.И.",
						doctorFullName: "Врач А.А.",
						detectedDefects: ["missing_treatment_protocol"],
						cmoRemarks: "",
					} as never,
					onClose: noop,
					onSubmit: async () => {},
					isSubmitting: false,
				}),
				React.createElement(IntakeSomaticCheckboxesGrid, {
					state: createDefaultHealthyIntakeSomaticState(),
					onToggleQuickChip: noop,
					onToggleAllergen: noop,
					onToggleStopFactor: noop,
					onApplyHealthyNorm: noop,
				}),
				React.createElement(ChairsideTeethQuickSelector, {
					activeQuadrant: 1,
					onQuadrantChange: noop,
					toothStateByCode: { "16": "Healthy" },
					setToothState: noop,
				}),
				React.createElement(ToothQuickStatusSheet, {
					isOpen: true,
					toothNumber: "36",
					currentStatus: "Caries",
					onClose: noop,
					onSelectStatus: noop,
				}),
				React.createElement(ClinicalSpecialtyCardItem, {
					item: { presetId: firstPreset.id, label: firstPreset.shortBadge, subtext: firstPreset.title },
					preset: firstPreset,
					isApplied: false,
					onSelectPreset: noop,
				}),
				React.createElement(ClinicalTopScenariosSubbar, {
					currentTooth: 16,
					onSelectPreset: noop,
				}),
				React.createElement(ExtractionComplexitySelector, {
					complexity: "simple",
					onComplexityChange: noop,
					onAddServicesToInvoice: noop,
				}),
				React.createElement(VisitSurgeryNormsGrid, {
					norms: [firstNorm],
					selectedNormId: firstNorm.id,
					onSelectNorm: noop,
				}),
				React.createElement(TherapyDetailsAccordion, {
					showDetailsAccordion: true,
					isAnterior: false,
					selectedComposite: "filtek_ultimate",
					onSelectComposite: noop,
					selectedAdhesive: "optibond_fl",
					onSelectAdhesive: noop,
					shadeDentin: "A2B",
					onChangeShadeDentin: noop,
					shadeEnamel: "A2E",
					onChangeShadeEnamel: noop,
				}),
				React.createElement(TherapyPresetSelector, {
					activePresetId: "caries_composite",
					onSelectPreset: noop,
				}),
				React.createElement(VisitHeaderMoreActionsBillingItems, {
					activePatient: { id: "pat-1" },
					onCloseMenu: noop,
					setIsDoctorShiftModalOpen: noop,
					setIsPriceValidatorModalOpen: noop,
					setIsStagePaymentModalOpen: noop,
					setIsPrescriptionModalOpen: noop,
				}),
				React.createElement(VisitHeaderMoreActionsDocItems, {
					onCloseMenu: noop,
					handlePrintForm043uFast: noop,
					handlePrintInformedConsentFast: noop,
					setIsVisitSummaryModalOpen: noop,
				}),
				React.createElement(VisitHeaderMoreActionsNavItems, {
					activePatient: { id: "pat-1" },
					onCloseMenu: noop,
					setIsQueueCockpitForced: noop,
					setIsEmergencyModalOpen: noop,
					handleOpenLabOrder: noop,
				}),
				React.createElement(VisitHeaderMoreActionsPrintFinanceItems, {
					onCloseMenu: noop,
					handlePrintCompletedActFast: noop,
					handlePrintEstimateFast: noop,
					setIsWarrantyModalOpen: noop,
				}),
			),
		);

		assertMultilineButtonsClean(
			html,
			[
				"btn-memo-tab-surgery_extraction",
				"toggle-advanced-diagnostics-btn",
				"emk-hygiene-good-btn",
				"emk-hygiene-fair-btn",
				"emk-hygiene-poor-btn",
				"clinical-bundle-btn-caries",
				"mobile-chairside-workspace-tooth-tile-16",
				"mobile-tooth-quick-status-sheet-item-Caries",
				`btn-nosology-preset-${firstPreset.id}`,
				"btn-extraction-complexity-simple",
				`btn-surgery-norm-${firstNorm.id}`,
				"therapy-preset-btn-caries_composite",
				"visit-more-action-treatment-presenter",
				"visit-more-action-prescription",
				"visit-more-action-visit-summary",
				"visit-more-action-print-medical-card",
				"visit-more-action-change-patient",
				"visit-more-action-emergency",
				"visit-more-action-lab-order",
				"visit-more-action-compare-visiograph",
				"visit-more-action-print-act",
				"visit-more-action-print-estimate",
				"visit-more-action-warranty-passport",
			],
			"visit multiline buttons",
		);
		assert.equal(html.includes("bg-[var(--primary)]/10"), false, "ToothQuickStatusSheet must not use low-contrast bg-[var(--primary)]/10");
		assert.equal(html.includes("bg-[var(--primary)]/20"), false, "ToothQuickStatusSheet must not use low-contrast bg-[var(--primary)]/20");
	});
});
