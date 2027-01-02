import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EgiszAuditLogDrawer } from "../components/integrations/egiszModules/EgiszAuditLogDrawer.js";
import { LeadsFunnelAnalyticsModal } from "../components/leads/LeadsFunnelAnalyticsModal.js";
import { FUNNEL_MODAL_OVERLAY_CLASS } from "../components/leads/leadsFunnelAnalyticsModules/types.js";
import { ToothRadialMenu } from "../components/odontogram/ToothRadialMenu.js";
import { VoiceDictationOverlay } from "../components/odontogram/VoiceDictationOverlay.js";
import { PhotoSlotCard } from "../components/photography/PhotoSlotCard.js";
import { CLINICAL_PROTOCOLS_REGISTRY } from "../components/photography/photoGridPresets.js";
import { PresentationBlendViewport } from "../components/photography/presentation/PresentationBlendViewport.js";
import { PresentationSplitViewport } from "../components/photography/presentation/PresentationSplitViewport.js";
import type { PatientPresentationState } from "../components/photography/presentation/types.js";
import { IntraoralScan3DViewerModal } from "../components/radiology/IntraoralScan3DViewerModal.js";
import { RadiologyClinicalHud } from "../components/radiology/RadiologyClinicalHud.js";
import { RadiologyConsultationSplit } from "../components/radiology/RadiologyConsultationSplit.js";
import { SensorStudyMobileBar } from "../components/radiology/SensorStudyMobileBar.js";
import {
	ClinicLocaleProvider,
	ClinicLocaleSwitcherPanel,
	createI18nStore,
	loadLocaleDictionary,
} from "../i18n/index.js";

const PRESENTATION_STATE: PatientPresentationState = {
	beforeImageUrl: "/photos/before.jpg",
	afterImageUrl: "/photos/after.jpg",
	beforeLabel: "До лечения",
	afterLabel: "После лечения",
	beforeShade: "A3",
	afterShade: "BL2",
	patientName: "Тестовый Пациент",
	isDark: true,
	mode: "split",
	splitDirection: "vertical",
	splitPercent: 50,
	blendOpacity: 0.6,
	colors: {
		bg: "#0b1110",
		headerBg: "#0f1716",
		cardBg: "#111a18",
		text: "#f3f6f5",
		muted: "#94a3b8",
		border: "rgba(255,255,255,0.12)",
		frameBorder: "rgba(255,255,255,0.16)",
	},
};

function assertNoInlineBackdropFilter(html: string, label: string): void {
	assert.equal(
		/backdrop-filter\s*:/i.test(html),
		false,
		`${label} must not emit inline backdrop-filter`,
	);
	assert.equal(
		/-webkit-backdrop-filter\s*:/i.test(html),
		false,
		`${label} must not emit inline -webkit-backdrop-filter`,
	);
}

describe("Batch601: Inline backdropFilter -> CSS .low-spec-mode + Locale CTA guard (6G)", () => {
	it("1. All 11 glass components emit .dente-glass-surface classes with zero inline backdrop-filter", () => {
		const emittedClasses = new Set<string>();
		const collectGlassClasses = (html: string) => {
			for (const match of html.matchAll(/dente-glass-[a-z0-9-]+/g)) {
				emittedClasses.add(match[0]);
			}
		};

		const egiszHtml = renderToStaticMarkup(
			React.createElement(EgiszAuditLogDrawer, { isOpen: true, onClose: () => {} }),
		);
		assertNoInlineBackdropFilter(egiszHtml, "EgiszAuditLogDrawer");
		assert.ok(egiszHtml.includes("dente-glass-overlay-egisz"));
		collectGlassClasses(egiszHtml);

		const funnelHtml = renderToStaticMarkup(
			React.createElement(LeadsFunnelAnalyticsModal, {
				isOpen: true,
				onClose: () => {},
				leads: [],
			}),
		);
		assertNoInlineBackdropFilter(funnelHtml, "LeadsFunnelAnalyticsModal");
		assert.ok(FUNNEL_MODAL_OVERLAY_CLASS.includes("dente-glass-surface"));
		assert.ok(FUNNEL_MODAL_OVERLAY_CLASS.includes("dente-glass-overlay-funnel"));
		collectGlassClasses(FUNNEL_MODAL_OVERLAY_CLASS);

		const radialHtml = renderToStaticMarkup(
			React.createElement(ToothRadialMenu, {
				toothNumber: 16,
				anchorRect: { x: 200, y: 200, width: 48, height: 80 } as DOMRect,
				onSelectState: () => {},
				onClose: () => {},
			}),
		);
		assertNoInlineBackdropFilter(radialHtml, "ToothRadialMenu");
		assert.ok(radialHtml.includes("dente-glass-overlay-radial"));
		collectGlassClasses(radialHtml);

		const voiceHtml = renderToStaticMarkup(
			React.createElement(VoiceDictationOverlay, {
				isOpen: true,
				onClose: () => {},
				onDictationSubmit: () => {},
			}),
		);
		assertNoInlineBackdropFilter(voiceHtml, "VoiceDictationOverlay");
		assert.ok(voiceHtml.includes("dente-glass-overlay-voice"));
		assert.ok(voiceHtml.includes("end-4"), "Close button must use logical end-4 for RTL");
		assert.equal(voiceHtml.includes("right-4"), false);
		assert.equal(voiceHtml.includes("text-white"), false);
		assert.equal(voiceHtml.includes("..."), false);
		collectGlassClasses(voiceHtml);

		const slotDef = CLINICAL_PROTOCOLS_REGISTRY[0]?.slots[0];
		assert.ok(slotDef);
		const photoHtml = renderToStaticMarkup(
			React.createElement(PhotoSlotCard, {
				slotDef,
				record: {
					slotId: slotDef.id,
					previewUrl: "/photos/sample.jpg",
					isUploading: true,
				},
				isDragActive: false,
				onUploadClick: () => {},
				onEditClick: () => {},
				onDeleteClick: () => {},
				onDragOver: () => {},
				onDragLeave: () => {},
				onDrop: () => {},
			}),
		);
		assertNoInlineBackdropFilter(photoHtml, "PhotoSlotCard");
		assert.ok(photoHtml.includes("dente-glass-photo-uploading"));
		assert.ok(photoHtml.includes("Загружаем снимок"));
		assert.equal(photoHtml.includes("Загрузка..."), false);
		collectGlassClasses(photoHtml);

		const blendHtml = renderToStaticMarkup(
			React.createElement(PresentationBlendViewport, { state: PRESENTATION_STATE }),
		);
		assertNoInlineBackdropFilter(blendHtml, "PresentationBlendViewport");
		assert.ok(blendHtml.includes("dente-glass-presentation-pill"));
		collectGlassClasses(blendHtml);

		const splitHtml = renderToStaticMarkup(
			React.createElement(PresentationSplitViewport, {
				state: PRESENTATION_STATE,
				sliderContainerRef: { current: null },
				onPointerDown: () => {},
				onPointerMove: () => {},
				onPointerUp: () => {},
			}),
		);
		assertNoInlineBackdropFilter(splitHtml, "PresentationSplitViewport");
		assert.ok(splitHtml.includes("dente-glass-presentation-pill"));
		assert.ok(splitHtml.includes("dente-glass-presentation-pill-primary"));
		collectGlassClasses(splitHtml);

		const scan3dHtml = renderToStaticMarkup(
			React.createElement(IntraoralScan3DViewerModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assertNoInlineBackdropFilter(scan3dHtml, "IntraoralScan3DViewerModal");
		assert.ok(scan3dHtml.includes("dente-glass-overlay-scan3d"));
		collectGlassClasses(scan3dHtml);

		const hudHtml = renderToStaticMarkup(
			React.createElement(RadiologyClinicalHud, {
				patientName: "Тестов П.С.",
				toothFdi: "16",
			}),
		);
		assertNoInlineBackdropFilter(hudHtml, "RadiologyClinicalHud");
		assert.ok(hudHtml.includes("dente-glass-radiology-hud"));
		collectGlassClasses(hudHtml);

		const sensorBarHtml = renderToStaticMarkup(
			React.createElement(SensorStudyMobileBar, {
				activeTool: "pan",
				onSelectTool: () => {},
				invert: false,
				onToggleInvert: () => {},
				onOpenWl: () => {},
				isWlOpen: false,
				hasActiveFilters: false,
				onOpenStudies: () => {},
				isStudiesOpen: false,
				studiesCount: 2,
				measurementsCount: 0,
			}),
		);
		assertNoInlineBackdropFilter(sensorBarHtml, "SensorStudyMobileBar");
		assert.ok(sensorBarHtml.includes("dente-glass-sensor-mobile-bar"));
		collectGlassClasses(sensorBarHtml);

		const consultationInlineHtml = renderToStaticMarkup(
			React.createElement(RadiologyConsultationSplit, {
				isOpen: true,
				asModal: false,
				onClose: () => {},
			}),
		);
		assertNoInlineBackdropFilter(consultationInlineHtml, "RadiologyConsultationSplit inline");
		assert.equal(
			emittedClasses.size,
			11,
			`Expected 11 glass classes (surface + 10 SSR overlays/pills), got: ${[...emittedClasses].join(", ")}`,
		);
		assert.ok(emittedClasses.has("dente-glass-surface"));
		assert.ok(emittedClasses.has("dente-glass-overlay-egisz"));
		assert.ok(emittedClasses.has("dente-glass-overlay-funnel"));
		assert.ok(emittedClasses.has("dente-glass-overlay-radial"));
		assert.ok(emittedClasses.has("dente-glass-overlay-voice"));
		assert.ok(emittedClasses.has("dente-glass-photo-uploading"));
		assert.ok(emittedClasses.has("dente-glass-presentation-pill"));
		assert.ok(emittedClasses.has("dente-glass-presentation-pill-primary"));
		assert.ok(emittedClasses.has("dente-glass-overlay-scan3d"));
		assert.ok(emittedClasses.has("dente-glass-radiology-hud"));
		assert.ok(emittedClasses.has("dente-glass-sensor-mobile-bar"));
	});

	it("2. ClinicLocaleSwitcherPanel hides dead Primary CTA when onApplyPreset is omitted and renders it when provided", async () => {
		const ruDict = await loadLocaleDictionary("ru-RU");
		const store = createI18nStore({
			staffUiLocale: "ru-RU",
			patientPreferredLocale: "ru-RU",
			initialDictionaries: { "ru-RU": ruDict },
		});

		const renderPanel = (props: React.ComponentProps<typeof ClinicLocaleSwitcherPanel>) =>
			renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store, syncDocumentDir: false },
					React.createElement(ClinicLocaleSwitcherPanel, props),
				),
			);

		const withoutCallbackHtml = renderPanel({ showPrimaryCta: true });
		assert.equal(
			withoutCallbackHtml.includes('data-testid="i18n-apply-settings-cta"'),
			false,
			"Primary CTA must stay hidden when onApplyPreset is undefined",
		);

		const withCallbackHtml = renderPanel({
			showPrimaryCta: true,
			onApplyPreset: () => {},
		});
		assert.ok(
			withCallbackHtml.includes('data-testid="i18n-apply-settings-cta"'),
			"Primary CTA must render when showPrimaryCta && onApplyPreset are provided",
		);

		const explicitlyHiddenHtml = renderPanel({
			showPrimaryCta: false,
			onApplyPreset: () => {},
		});
		assert.equal(
			explicitlyHiddenHtml.includes('data-testid="i18n-apply-settings-cta"'),
			false,
			"Primary CTA must stay hidden when showPrimaryCta=false even if callback is provided",
		);
	});
});
