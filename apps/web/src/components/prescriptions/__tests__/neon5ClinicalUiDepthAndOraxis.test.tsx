/**
 * neon5ClinicalUiDepthAndOraxis.test.tsx — Real unit/render regression suite
 * covering all 5 clinical UI modules fixed against round_101..103 critic verdicts:
 * 1. Oraxis CBCT parity (showScaleBar, anatomical axes R/L/A/P/S/I/B/L, 0px when !volume)
 * 2. PrescriptionStudioModal (zero hardcoded clinic/patient/doctor, DD.MM.YYYY, h-9 desktop CTA, clinicTimezone)
 * 3. ScheduleView (Primary CTA h-9 rightmost, ScheduleMobileWeekStrip primary highlight)
 * 4. VisitView & Odontogram (0px allergy noise for norm, clean Классификатор, Segmented steps)
 * 5. CopilotStudioModal (full h-dvh desktop drawer, single Primary send CTA, signed Ready status, compact mobile chrome)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";

import {
	getViewportOrientationLabels,
	type CbctVoxelVolume,
} from "../../radiology/cbctOverlayDecorationMath";
import { drawAxialMprOverlay } from "../../radiology/mpr/cbctAxialOverlayRenderer";
import { drawCoronalMprOverlay } from "../../radiology/mpr/cbctCoronalOverlayRenderer";
import { drawSagittalMprOverlay } from "../../radiology/mpr/cbctSagittalOverlayRenderer";
import { drawPanoramicScreenPass } from "../../radiology/mpr/curvedOverlay/panoramicScreenPass";
import { drawCrossSectionScreenPass } from "../../radiology/mpr/curvedOverlay/crossSectionScreenPass";
import { CbctMprGridWorkspaceRenderer } from "../../radiology/mpr/viewportsGrid/CbctMprGridWorkspaceRenderer";
import { CbctEmptyVolumeDropzone } from "../../radiology/mpr/CbctEmptyVolumeDropzone";
import type { MprOverlayParams } from "../../radiology/mpr/cbctOverlayTypes";

import { PrescriptionModal as PrescriptionStudioModal } from "../PrescriptionModal";
import { formatPrescriptionDateRu } from "../PrescriptionPrintSheet";
import { formatPatientPrescriptionMemo } from "../prescriptionMemoFormatter";

import { ScheduleUnifiedToolbar } from "../../schedule/ScheduleUnifiedToolbar";
import { ScheduleMobileWeekStrip } from "../../schedule/mobile/ScheduleMobileWeekStrip";

import { PatientAvatarAndInfoSection } from "../../visit/view/visitHeaderModules/PatientAvatarAndInfoSection";
import { AllergyStatusPicker } from "../../visit/anamnesisTab/AllergyStatusPicker";
import { ChairsideStepNav } from "../../visit/mobileChairside/ChairsideStepNav";
import { OdontogramStampPalette } from "../../odontogram/OdontogramStampPalette";
import { WheelerToothArch } from "../../odontogram/WheelerToothArch";

import { DentaAssistantDrawer } from "../../copilot/DentaAssistantDrawer";
import { CopilotVisitClinicalDigest } from "../../copilot/CopilotVisitClinicalDigest";

function createCanvasMock(width = 320, height = 320) {
	const drawnTexts: string[] = [];
	const mock = Object.create(null);
	Object.assign(mock, {
		canvas: { width, height },
		save() {},
		restore() {},
		translate() {},
		scale() {},
		rotate() {},
		beginPath() {},
		closePath() {},
		moveTo() {},
		lineTo() {},
		arc() {},
		ellipse() {},
		rect() {},
		roundRect() {},
		fillRect() {},
		strokeRect() {},
		clearRect() {},
		stroke() {},
		fill() {},
		setLineDash() {},
		fillText(text: string) {
			drawnTexts.push(String(text));
		},
		strokeText() {},
		measureText(text: string) {
			return { width: String(text).length * 7 };
		},
		font: "",
		fillStyle: "",
		strokeStyle: "",
		lineWidth: 1,
		lineCap: "butt",
		lineJoin: "miter",
		textAlign: "left",
		textBaseline: "alphabetic",
		globalAlpha: 1,
		shadowColor: "",
		shadowBlur: 0,
	});
	const ctx: CanvasRenderingContext2D = mock;
	return {
		ctx,
		drawnTexts,
	};
}

function createSampleVolume(overrides: Partial<CbctVoxelVolume> = {}): CbctVoxelVolume {
	const width = 200;
	const height = 200;
	const depth = 200;
	return {
		id: "vol-oraxis-1",
		patientName: "Тест КЛКТ",
		studyDate: "2026-04-20",
		modality: "CBCT",
		data: new Int16Array(width * height * depth),
		dimensions: { width, height, depth },
		spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		originMm: { x: -25, y: -25, z: -25 },
		physicalSizeMm: { x: 50, y: 50, z: 50 },
		minHU: -1000,
		maxHU: 3000,
		defaultWindowWidth: 2500,
		defaultWindowLevel: 500,
		isDisposed: false,
		...overrides,
	};
}

function buildMprOverlayParams(volume: CbctVoxelVolume): MprOverlayParams {
	return {
		volume,
		crosshairMm: { x: 0, y: 0, z: 0 },
		transform: { panX: 0, panY: 0, zoom: 1.0 },
		invertColors: false,
		slabMode: "single",
		slabThicknessMm: 1.0,
		rulers: [],
		activeRuler: null,
		angles: [],
		activeAngle: null,
		probeMarkers: [],
		activeProbe: null,
		selectedMeasurement: null,
		hoveredMeasurementHandle: null,
		draggingMeasurementHandle: null,
		activeTool: "crosshair",
		studioMode: "diagnostic",
		implant3DWorld: null,
		implants3DWorld: [],
		nerveAuditResult: {
			isDangerous: false,
			isWarning: false,
			netClearanceToCanalWallMm: 6.5,
			clinicalMessageRu: "Безопасно",
		},
		interpolatedNerve3D: [],
		nervePoints: [],
		nerveTotalLengthMm: 0,
		selectedNerveNodeIdx: null,
		obliqueAngles: { axialAngleDeg: 0, coronalTiltDeg: 0, sagittalTiltDeg: 0 },
		activeRotationHandle: null,
		hoveredHandle: null,
		showDentalArch: false,
		showEdgeRulers: false,
		isHovered: false,
		archCurve: {
			jawType: "mandible",
			anchors: [],
			splinePointsMm: [],
			totalArcLengthMm: 90,
			centerZMm: 0,
		},
		activeCrossSection: null,
	};
}

describe("Neon-5 Clinical UI Depth, No Fake Data & Oraxis CBCT Parity", () => {
	describe("1. Oraxis CBCT 0.4.9 Parity (Scale Bar & Anatomical Axes)", () => {
		it("draws calibrated 5/10 mm scale bar on Axial, Coronal, Sagittal, Panoramic, and Cross-Section when volume is valid and draws 0 scale bar when disposed", () => {
			const volume = createSampleVolume();
			const params = buildMprOverlayParams(volume);

			for (const [name, fn] of [
				["axial", drawAxialMprOverlay],
				["coronal", drawCoronalMprOverlay],
				["sagittal", drawSagittalMprOverlay],
			] as const) {
				const mock = createCanvasMock(200, 200);
				fn(mock.ctx, params);
				assert.ok(
					mock.drawnTexts.some((t) => /^(1|2|5|10|20|50) мм$/.test(t)),
					`${name} overlay must draw calibrated scale bar (got: ${mock.drawnTexts.join(", ")})`,
				);

				const disposedMock = createCanvasMock(200, 200);
				fn(disposedMock.ctx, buildMprOverlayParams(createSampleVolume({ isDisposed: true })));
				assert.strictEqual(
					disposedMock.drawnTexts.some((t) => /мм$/.test(t)),
					false,
					`${name} overlay must draw 0 scale bar when volume is disposed`,
				);
			}

			// Panoramic screen pass
			const panoMock = createCanvasMock(400, 200);
			drawPanoramicScreenPass(
				panoMock.ctx,
				{
					activePano: {
						widthPx: 400,
						heightPx: 200,
						heightMm: 74,
						pixels: new Int16Array(1),
						archLengthMm: 100,
					},
					volume,
					crosshairMm: { x: 0, y: 0, z: 0 },
					transform: { panX: 0, panY: 0, zoom: 1.0 },
					slabMode: "single",
					slabThicknessMm: 1.0,
					interpolatedNerve3D: [],
					archCurve: {
						jawType: "mandible",
						anchors: [],
						splinePointsMm: [],
						totalArcLengthMm: 100,
						centerZMm: 0,
					},
					nervePoints: [],
					studioMode: "panoramic",
					activeCrossSection: null,
					implant3DWorld: null,
					nerveAuditResult: {
						isDangerous: false,
						isWarning: false,
						netClearanceToCanalWallMm: 5.0,
						clinicalMessageRu: "OK",
					},
					crossSections: [],
					hoveredToothMarkerFdi: null,
					invertColors: false,
				},
				{ panoImplantX: null, panoImplantYEntry: null, panoImplantStatusColor: "#10b981" },
			);
			assert.ok(
				panoMock.drawnTexts.some((t) => /^(1|2|5|10|20|50) мм$/.test(t)),
				"Panoramic screen pass must render calibrated scale bar",
			);

			// Cross-section screen pass
			const crossMock = createCanvasMock(200, 200);
			drawCrossSectionScreenPass(
				crossMock.ctx,
				{
					activeCrossSection: {
						index: 0,
						arcPositionMm: 10,
						centerPointMm: { x: 0, y: 0 },
						normalVector2D: { x: 1, y: 0 },
						tangentVector2D: { x: 0, y: 1 },
						widthMm: 30,
						heightMm: 40,
						widthPx: 200,
						heightPx: 200,
						pixels: new Int16Array(1),
					},
					transform: { panX: 0, panY: 0, zoom: 1.0 },
					studioMode: "implant",
					currentCanal: null,
					currentImplantPose: {
						entryXOffsetMm: 0,
						entryDepthMm: 2,
						angulationDeg: 0,
						targetToothFdi: 46,
					},
					currentImplantSpec: {
						brand: "Straumann",
						diameterMm: 4.1,
						lengthMm: 10,
					},
					nerveAuditResult: {
						isDangerous: false,
						isWarning: false,
						netClearanceToCanalWallMm: 5.0,
						clinicalMessageRu: "OK",
					},
					selectedMeasurement: null,
					hoveredImplantPart: null,
					dragImplantPart: null,
					invertColors: false,
				},
				{ crossSectionClearanceMidPoint: null, crossSectionStatusStroke: "#10b981" },
			);
			assert.ok(
				crossMock.drawnTexts.some((t) => /^(1|2|5|10|20|50) мм$/.test(t)),
				"Cross-section screen pass must render calibrated scale bar",
			);
		});

		it("mounts anatomical orientation axes A/P/R/L, S/I/R/L, S/I/A/P (B/L on cross_section) when volume != null and renders 0px when volume === null", () => {
			const crossLabels = getViewportOrientationLabels("cross_section");
			assert.strictEqual(crossLabels.left, "B");
			assert.strictEqual(crossLabels.right, "L");
			assert.strictEqual(crossLabels.top, "S");
			assert.strictEqual(crossLabels.bottom, "I");

			const dummyRef = { current: null };
			const baseProps = {
				studioMode: "diagnostic" as const,
				archCurve: { jawType: "mandible" as const, anchors: [], splinePointsMm: [], totalArcLengthMm: 90, centerZMm: 0 },
				maximizedViewport: null,
				mobileActiveTab: "axial" as const,
				patientDisplayName: "Тест",
				activeCrossSection: null,
				activeCrossSectionIdx: 0,
				crossSections: [],
				onChangeCrossSectionIdx: () => {},
				selectedBrand: "Straumann",
				onSelectBrand: () => {},
				selectedDiameterMm: 4.1,
				onSelectDiameterMm: () => {},
				selectedLengthMm: 10,
				onSelectLengthMm: () => {},
				windowWidth: 2500,
				windowLevel: 500,
				activeViewport: "axial" as const,
				setActiveViewport: () => {},
				handleToggleMaximize: () => {},
				axialBaseCanvasRef: dummyRef,
				axialOverlayCanvasRef: dummyRef,
				coronalBaseCanvasRef: dummyRef,
				coronalOverlayCanvasRef: dummyRef,
				sagittalBaseCanvasRef: dummyRef,
				sagittalOverlayCanvasRef: dummyRef,
				panoBaseCanvasRef: dummyRef,
				panoOverlayCanvasRef: dummyRef,
				crossSectionBaseCanvasRef: dummyRef,
				crossSectionOverlayCanvasRef: dummyRef,
				handleCanvasDoubleClick: () => {},
				handleCanvasMouseDown: () => {},
				handleCanvasMouseMove: () => {},
				handleCanvasMouseUp: () => {},
				handleCanvasWheel: () => {},
				getCanvasCursor: () => "crosshair",
				handlePanoMouseDown: () => {},
				handlePanoMouseMove: () => {},
				handlePanoMouseUp: () => {},
				handleCrossSectionMouseDown: () => {},
				handleCrossSectionMouseMove: () => {},
				handleCrossSectionMouseUp: () => {},
				renderViewportOverlays: () => null,
				crosshairMm: { x: 0, y: 0, z: 0 },
				onChangeCrosshairMm: () => {},
				currentVoxel: { x: 0, y: 0, z: 0 },
				slabMode: "single" as const,
				slabThicknessMm: 1,
				obliqueAngles: { axialAngleDeg: 0, coronalTiltDeg: 0, sagittalTiltDeg: 0 },
				setObliqueAngles: () => {},
				handleFullResetViewport: () => {},
				activeRotationHandle: null,
				isShiftRotating: false,
				hoveredHandle: null,
				transforms: {
					axial: { panX: 0, panY: 0, zoom: 1 },
					coronal: { panX: 0, panY: 0, zoom: 1 },
					sagittal: { panX: 0, panY: 0, zoom: 1 },
					panoramic: { panX: 0, panY: 0, zoom: 1 },
					cross_section: { panX: 0, panY: 0, zoom: 1 },
				},
				dragImplantPart: null,
				hoveredImplantPart: null,
				activeTool: "crosshair" as const,
				onSelectTool: () => {},
				rulers: [],
				onClearRulers: () => {},
				angles: [],
				onClearAngles: () => {},
				jawType: "mandible" as const,
				onSwitchJaw: () => {},
				isUnsharpActive: false,
				onToggleUnsharp: () => {},
				displayBoneClass: "—",
				displayMeanHU: null,
				displayTorque: "—",
				displayNerveClearanceMm: null,
				displayDrillingProtocol: "—",
				nerveSafetyStatus: "unmeasured" as const,
				nervePoints: [],
				interpolatedNerve3D: [],
				implant3DWorld: null,
				nerveAuditResult: { isDangerous: false, isWarning: false, netClearanceToCanalWallMm: 0, clinicalMessageRu: "" },
				handleExportToEmr: () => {},
				handleExportToPlan: () => {},
				isSidebarOpen: false,
				onToggleSidebar: () => {},
				onSelectMobileTab: () => {},
				dicomLoadingStatus: "idle" as const,
				dicomProgress: 0,
				dicomLoadError: null,
				onAbortDicomLoad: () => {},
				onRetryDicomLoad: () => {},
				folderInputRef: { current: null },
				zipInputRef: { current: null },
				handleDicomFilesChange: () => {},
				onLoadDemoVolume: async () => {},
				onSelectStudioMode: () => {},
			};

			const withVolHtml = renderToString(
				<CbctMprGridWorkspaceRenderer {...baseProps} volume={createSampleVolume()} />,
			);
			assert.ok(withVolHtml.includes('data-testid="cbct-viewport-orientation-axial"'));
			assert.ok(withVolHtml.includes('data-testid="cbct-viewport-orientation-coronal"'));
			assert.ok(withVolHtml.includes('data-testid="cbct-viewport-orientation-sagittal"'));
			assert.ok(withVolHtml.includes("pointer-events-none"));

			const nullVolHtml = renderToString(
				<CbctMprGridWorkspaceRenderer {...baseProps} volume={null} />,
			);
			assert.strictEqual(
				nullVolHtml.includes("cbct-viewport-orientation-"),
				false,
				"Must render 0 orientation labels when volume === null",
			);

			// Single high-contrast Darkroom error card using theme tokens (no hardcoded light text on light bg)
			const ref = { current: null };
			const errHtml = renderToString(
				<CbctEmptyVolumeDropzone
					folderInputRef={ref}
					zipInputRef={ref}
					dicomLoadError="Недостаточно срезов в выбранной папке."
					onRetryDicomLoad={() => {}}
				/>,
			);
			assert.ok(errHtml.includes('data-testid="cbct-empty-load-error-banner"'));
			assert.ok(errHtml.includes('data-testid="cbct-empty-load-retry-btn"'));
			assert.ok(errHtml.includes('data-testid="cbct-btn-select-folder-empty"'));
			assert.equal(errHtml.includes('data-testid="cbct-empty-load-pick-folder-btn"'), false);
			assert.equal(errHtml.includes("text-[#f8fafc]"), false);
			assert.equal(errHtml.includes("text-[#e2e8f0]"), false);
			assert.ok(errHtml.includes("text-[var(--ink)]"));
			assert.ok(errHtml.includes("bg-[var(--paper)]"));
			assert.ok(errHtml.includes("border-[var(--line)]"));
			assert.ok(errHtml.includes("border-l-[var(--bad-line)]"));
			assert.equal(errHtml.includes("bg-[var(--bad-bg)]"), false, "Calm Darkroom error banner must not use loud pink bad-bg fill");
		});
	});

	describe("2. PrescriptionStudioModal (Zero Hardcode, DD.MM.YYYY, h-9 Desktop CTA, clinicTimezone)", () => {
		it("omits all hardcoded clinic/patient/doctor mock strings when props are absent and formats ISO birthDate to DD.MM.YYYY", () => {
			const bareHtml = renderToString(
				<PrescriptionStudioModal isOpen={true} onClose={() => {}} disablePortal={true} />,
			);
			for (const forbidden of [
				"Большая Полянка",
				"1157746123456",
				"К-4821",
				"1988-04-12",
				"Д-р Соколов",
				"Иванова Мария",
				"Электронный  рецепт",
			]) {
				assert.strictEqual(
					bareHtml.includes(forbidden),
					false,
					`PrescriptionStudioModal must NOT contain hardcoded string: ${forbidden}`,
				);
			}

			// Real patient ISO birth date must format to DD.MM.YYYY
			const realHtml = renderToString(
				<PrescriptionStudioModal
					isOpen={true}
					onClose={() => {}}
					disablePortal={true}
					patient={{ fullName: "Петров Олег Сергеевич", birthDate: "1988-04-12", cardNumber: "М-7701" }}
					doctorName="Д-р Орлова Н. В."
					clinicName="Клиника Улыбка"
				/>,
			);
			assert.ok(realHtml.includes("12.04.1988"), "ISO birthDate must render as 12.04.1988");
			assert.strictEqual(realHtml.includes("1988-04-12"), false, "Raw ISO birthDate must not leak to A5 sheet");
			assert.ok(realHtml.includes("М-7701"));
			assert.ok(realHtml.includes("Д-р Орлова Н. В."));
			assert.ok(realHtml.includes('data-testid="prescription-cancel-btn"'), "Footer must include Отмена left of Primary CTA");
			assert.ok(realHtml.indexOf('data-testid="prescription-cancel-btn"') < realHtml.indexOf('data-testid="med-rx-issue-btn"'));
			assert.ok(realHtml.includes("h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px]"), "Desktop Primary CTA must use canonical h-9");
			assert.ok(realHtml.includes("Выписать рецепт"), "Mobile concise Primary CTA label must render");
			assert.ok(realHtml.includes("line-clamp-2"), "Quick-set card titles must wrap cleanly up to 2 lines");

			// Placeholder "Лечащий врач" must be stripped completely
			const placeholderDocHtml = renderToString(
				<PrescriptionStudioModal
					isOpen={true}
					onClose={() => {}}
					disablePortal={true}
					doctorName="Лечащий врач"
				/>,
			);
			assert.strictEqual(placeholderDocHtml.includes("Лечащий врач"), false, "Must strip placeholder 'Лечащий врач'");
			assert.strictEqual(formatPrescriptionDateRu("1991-09-05"), "05.09.1991");
			assert.strictEqual(formatPrescriptionDateRu(""), "");

			// clinicTimezone formatting in prescriptionMemoFormatter
			const memo = formatPatientPrescriptionMemo({
				clinicName: "Клиника Восток",
				clinicPhone: "",
				patientName: "Петров О. С.",
				doctorName: "Д-р Орлова Н. В.",
				clinicTimezone: "Asia/Vladivostok",
				medications: [{ id: "m1", tradeNameRu: "Нимесил 100 мг", signaRu: "S. По 1 пакетику 2 раза в день" }],
			});
			assert.match(memo, /Дата: \d{2}\.\d{2}\.\d{4}/);
		});
	});

	describe("3. ScheduleView (Primary CTA h-9 rightmost & Mobile Week Strip)", () => {
		it("renders ScheduleUnifiedToolbar with canonical h-9 primary CTA as rightmost accent", () => {
			const html = renderToString(
				<ScheduleUnifiedToolbar
					todayIso="2026-04-20"
					scheduleDateFilter="2026-04-20"
					onQuickBooking={() => {}}
					onOpenDoctorFreeSlots={() => {}}
					onOpenWaitlist={() => {}}
					onOpenTimeReservation={() => {}}
				/>,
			);
			assert.ok(html.includes('data-testid="schedule-toolbar-primary-quick-booking-btn"'));
			assert.ok(html.includes("h-9 min-h-[36px]"));
			assert.ok(html.includes("bg-[var(--primary)]"));
			assert.ok(html.includes("text-[var(--primary-fg)]"));

			// Active day in ScheduleMobileWeekStrip uses primary fill + white text
			const stripHtml = renderToString(
				<ScheduleMobileWeekStrip
					weekDays={[
						{ dateIso: "2026-04-20", dayLabel: "Пн", dayNumber: 20, isToday: true, isSelected: true, hasAppointments: true, appointmentCount: 3 },
						{ dateIso: "2026-04-21", dayLabel: "Вт", dayNumber: 21, isToday: false, isSelected: false, hasAppointments: false, appointmentCount: 0 },
					]}
					onDateChange={() => {}}
				/>,
			);
			assert.ok(stripHtml.includes("is-selected") && stripHtml.includes("bg-[var(--primary)] text-[var(--primary-fg)]"));
			assert.equal(stripHtml.includes("bg-[var(--primary)] text-white"), false);
		});
	});

	describe("4. VisitView & Odontogram (0px Allergy Noise, Clean Classifier, Segmented Steps)", () => {
		it("renders 0px allergy noise when patient has no allergies and shows calm alert when real allergy exists", () => {
			const cleanHeaderHtml = renderToString(
				<PatientAvatarAndInfoSection
					activePatient={{ id: "p-1", fullName: "Иванов Иван" }}
					patientAge="34 г."
					activePeers={[]}
					summaryText={null}
					activePatientCriticalBadges={[]}
					consolidatedAllergyChip={null}
				/>,
			);
			assert.strictEqual(cleanHeaderHtml.includes('data-testid="visit-focus-allergy-alert"'), false);
			assert.ok(
				/<span class="sr-only" data-testid="visit-focus-allergy-clean"/.test(cleanHeaderHtml),
				"Clean allergy status must stay strictly sr-only (0px visual noise)",
			);
			const visibleCleanHeaderHtml = cleanHeaderHtml.replace(
				/<span class="sr-only" data-testid="visit-focus-allergy-clean"[\s\S]*?<\/span><\/span><\/span>/,
				"",
			);
			assert.strictEqual(visibleCleanHeaderHtml.includes("Аллергии не выявлены"), false);
			assert.strictEqual(visibleCleanHeaderHtml.includes("Аллергий нет"), false);

			const allergyHeaderHtml = renderToString(
				<PatientAvatarAndInfoSection
					activePatient={{ id: "p-1", fullName: "Иванов Иван" }}
					patientAge="34 г."
					activePeers={[]}
					summaryText={null}
					activePatientCriticalBadges={[]}
					consolidatedAllergyChip="Аллергия: лидокаин"
				/>,
			);
			assert.ok(allergyHeaderHtml.includes('data-testid="visit-focus-allergy-alert"'));
			assert.ok(allergyHeaderHtml.includes("лидокаин"));

			const cleanPickerHtml = renderToString(
				<AllergyStatusPicker
					selectedAllergies={{}}
					selectedAllergyCount={0}
					toggleAllergen={() => {}}
					setAllergyReaction={() => {}}
				/>,
			);
			assert.strictEqual(cleanPickerHtml.includes("Аллергии не выявлены"), false);

			const paletteHtml = renderToString(
				<OdontogramStampPalette
					activeStampTool={null}
					setActiveStampTool={() => {}}
					handleQuickTriggerState={() => {}}
				/>,
			);
			assert.ok(paletteHtml.includes("Диагнозы и услуги"));
			assert.strictEqual(paletteHtml.includes("Классификатор (91)"), false);
			const stampButtons = [...paletteHtml.matchAll(/<button[^>]*odontogram-stamp-tool-btn[\s\S]*?<\/button>/g)];
			assert.ok(stampButtons.length >= 7, "Stamp palette must render clinical stamp buttons");
			for (const [btnHtml] of stampButtons) {
				const btnOpenTag = btnHtml.match(/^<button[^>]*>/)?.[0] ?? "";
				assert.strictEqual(
					/background-color:\s*#/i.test(btnOpenTag),
					false,
					"Inactive stamp button container must stay neutral without rainbow inline hex background",
				);
			}
			const dotMatches = [...paletteHtml.matchAll(/<span[^>]*class="[^"]*w-2 h-2 rounded-full[^"]*"[^>]*>/g)];
			assert.ok(dotMatches.length >= 7, "Each stamp button renders its 8px semantic indicator dot");

			const archHtml = renderToString(
				<WheelerToothArch teethData={[{ toothNumber: 36, state: "Planned_Implant" }]} renderMode="raster3d" />,
			);
			const tooth16Svg = archHtml.split('data-testid="raster3d-tooth-svg-16"')[1]?.split("</svg>")[0] ?? "";
			assert.ok(tooth16Svg.includes('data-testid="raster3d-sprite-image-16"'), "3D tooth 16 crown sprite must render");
			assert.strictEqual(
				/<g mask="url\(#[^"]*r3d-16-sil\)"[^>]*>\s*<image[^>]*raster3d-sprite-image-16/.test(tooth16Svg),
				false,
				"Base 3D tooth WebP sprite must render outside redundant self-alpha <mask> so crowns never vanish in Chromium",
			);

			const stepNavHtml = renderToString(
				<ChairsideStepNav
					currentStep="complaints"
					onStepSelect={() => {}}
					visitNoteForm={{}}
					billingItemsCount={0}
				/>,
			);
			assert.ok(stepNavHtml.includes('role="tablist"'));
			assert.ok(stepNavHtml.includes('role="tab"'));
		});
	});

	describe("5. CopilotStudioModal (Full h-dvh Drawer, Single Primary Send CTA, Signed Status)", () => {
		it("renders full-height desktop drawer, single primary send CTA, signed Ready status, and balanced empty copy", () => {
			const html = renderToString(
				<DentaAssistantDrawer
					isOpen={true}
					onClose={() => {}}
					patientId="p-42"
					patientName="Соколова Ольга"
					activeTooth={36}
					initialMessages={[]}
				/>,
			);
			assert.ok(html.includes("md:h-dvh"), "Desktop drawer must fill full viewport height (h-dvh)");
			assert.strictEqual(html.includes("h-[88vh]"), false, "Must not clip desktop drawer at 88vh (~810px)");
			assert.ok(html.includes('data-testid="assistant-send-btn"'), "Must render primary send button");
			assert.ok(html.includes("dente-btn-primary") && html.includes("Отправить"), "Send CTA must be labeled primary teal");
			assert.ok(html.includes(">Диалог<") && html.includes(">Действия<") && html.includes(">Заметки<"), "Tabs must use concise labels on desktop and mobile");
			assert.ok(html.includes("Соколова О."), "Mobile header must format patient name cleanly without clipping");
			assert.ok(html.includes('data-testid="copilot-status-badge"') && html.includes("Готов"), "Green status dot must carry label Готов");
			assert.ok(html.includes("hidden md:flex"), "Telemetry bar must hide on mobile while context stays in subtitle");

			const emptyDigestHtml = renderToString(
				<CopilotVisitClinicalDigest onSendMessage={() => {}} showEmptyStateIfNoFindings={true} />,
			);
			assert.strictEqual(emptyDigestHtml.includes("либо выберите сценарий:"), false, "Must not have orphan hanging 'сценарий:'");
			assert.ok(emptyDigestHtml.includes("text-balance"));
		});
	});
});
