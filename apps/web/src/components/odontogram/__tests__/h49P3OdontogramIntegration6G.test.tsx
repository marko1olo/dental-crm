/**
 * apps/web/src/components/odontogram/__tests__/h49P3OdontogramIntegration6G.test.tsx
 *
 * H-49 Phase 3 Integration 6G Suite:
 * 1. Portal PatientPlanDentalFormula uses canonical <WheelerToothArch mode="patient_portal" renderMode="raster3d" />
 *    with 0 duplicate SVG IDs, Doctor<->Patient perspective via FDI array reordering (0 scaleX(-1)).
 * 2. PatientToothDetailBox renders 152-FZ history, scans, warranties & external work notice with 0 emojis/disabled btns.
 * 3. PatientDetailsPanel mounts PatientFirstScreenOdontogramCard with compact <WheelerToothArch /> & 0 SVG ID collisions.
 * 4. StudioTiersAndStagesTab embeds <WheelerToothArch /> filter and filters stages/items by highlightedTooth.
 * 5. LabTrackingDrawer renders restoration preview <WheelerToothArch /> for bridge/crown orders.
 * 6. portalApi fetchPortalOdontogramApi & fetchPortalOdontogramToothApi enforce Bearer + Zod + HttpResponseError.
 * 7. ToothConnectionsSummaryCards triggerImagingToothDeepLink sets useImagingStore.imagingToothFilter.
 */

import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import type { Patient } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { AppLogicProvider, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import {
	fetchPortalOdontogramApi,
	fetchPortalOdontogramToothApi,
} from "../../../services/portalApi";
import { useImagingStore } from "../../../store/imagingStore";
import { usePatientStore } from "../../../store/patientStore";
import { LabTrackingDrawer } from "../../lab/LabTrackingDrawer";
import type { DentalLabOrderData } from "../../lab/labMath";
import { PatientDetailsPanel } from "../../patients/PatientDetailsPanel";
import { PatientPlanDentalFormula } from "../../portal/patientCabinet/PatientPlanDentalFormula";
import { PatientToothDetailBox } from "../../portal/patientCabinet/PatientToothDetailBox";
import {
	calculateDentalHealthIndex,
	createDefaultHealthyAdultTeeth,
	DEFAULT_PATIENT_TEETH,
} from "../../portal/patientCabinet/patientDentalFormulaEngine";
import { PatientHealthIndexCard } from "../../portal/patientOdontogram/PatientHealthIndexCard";
import {
	buildClinicHashUrl,
	resolveClinicRoute,
} from "../../../router/routeResolver";
import { resolveModalSurfaceFromLocation } from "../../../store/modalOrchestratorStore";
import { PatientFirstScreenOdontogramCard } from "../../patients/details/PatientFirstScreenOdontogramCard";
import { OdontogramModule } from "../OdontogramModule";
import { WheelerToothArch } from "../WheelerToothArch";
import { buildCanonical3TierPlans, CANONICAL_CLINICAL_STAGES } from "../../treatment-plans/treatmentPlanCatalogData";
import { StudioTiersAndStagesTab } from "../../treatment-plans/studioTabs/StudioTiersAndStagesTab";
import {
	ToothConnectionsSummaryCards,
	triggerImagingToothDeepLink,
} from "../toothHistoryConnectionsCards";
import type { ToothConnectionsResponse } from "../../../services/odontogramApiClient";

function collectAllSvgIds(html: string): string[] {
	const ids: string[] = [];
	const re = /\bid="([^"]+)"/g;
	let match = re.exec(html);
	while (match) {
		if (match[1]) ids.push(match[1]);
		match = re.exec(html);
	}
	return ids;
}

function assertZeroDuplicateSvgIds(html: string, label: string): void {
	const ids = collectAllSvgIds(html);
	const seen = new Set<string>();
	const dups: string[] = [];
	for (const id of ids) {
		if (seen.has(id)) dups.push(id);
		seen.add(id);
	}
	assert.equal(dups.length, 0, `${label}: duplicate SVG IDs found: ${dups.join(", ")}`);
}

describe("H-49 Phase 3: Cross-CRM WheelerToothArch & Portal 152-FZ Integration (6G)", () => {
	const origFetch = globalThis.fetch;

	before(() => {
		useImagingStore.getState().setImagingToothFilter("all");
	});

	after(() => {
		globalThis.fetch = origFetch;
		usePatientStore.setState({ selectedPatientId: null });
		useImagingStore.getState().setImagingToothFilter("all");
	});

	test("1. PatientPlanDentalFormula renders canonical WheelerToothArch (patient_portal + raster3d + patient perspective + 0 dup IDs)", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientPlanDentalFormula, {
				teeth: DEFAULT_PATIENT_TEETH,
				showHealthIndex: true,
			}),
		);

		assert.ok(html.includes('data-testid="patient-plan-dental-formula"'));
		assert.ok(html.includes('data-testid="pc-svg-arch-wrapper"'));
		assert.ok(html.includes('data-testid="wheeler-tooth-arch"'));
		assert.ok(html.includes('data-mode="patient_portal"'));
		assert.ok(html.includes('data-render-mode="raster3d"'));
		assert.ok(html.includes('data-perspective="patient"'));
		assert.ok(!html.includes("scaleX(-1)"), "Must NEVER mirror text with scaleX(-1)");
		assert.ok(html.includes("plan-tooth-11") && html.includes("plan-tooth-48"));
		assertZeroDuplicateSvgIds(html, "PatientPlanDentalFormula");
	});

	test("2. PatientToothDetailBox renders 152-FZ details, scans, warranties & external work notice cleanly", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientToothDetailBox, {
				selectedTooth: {
					fdiCode: "16",
					status: "healthy",
					canonicalState: "Crown",
					humanNameRu: "Шестерка сверху справа №16",
					clinicalStateRu: "Установлена коронка",
					procedureDescriptionRu: "Фиксация циркониевой коронки",
					warrantyActive: true,
				},
				scans: [
					{
						id: "sc-16",
						titleRu: "Прицельный снимок зуба 16",
						modality: "rvg",
						modalityRu: "Визиография",
						dateRu: "10.08.2026",
						toothFdi: "16",
						doseMicroSv: 2,
						conclusionRu: "Пломбировка каналов равномерная",
					},
				],
				onClose: () => {},
			}),
		);

		assert.ok(html.includes("selected-tooth-details-16"));
		assert.ok(html.includes("Фиксация циркониевой коронки"));
		assert.ok(html.includes("Прицельный снимок зуба 16"));
		assert.ok(html.includes("гарантийный сертификат"));
		assert.equal(/\p{Extended_Pictographic}/u.test(html), false, "0 raw emojis allowed");
		assert.equal(hasDisabledButtonAttr(html), false, "0 disabled buttons allowed");

		const externalHtml = renderToStaticMarkup(
			React.createElement(PatientToothDetailBox, {
				selectedTooth: {
					fdiCode: "36",
					status: "healthy",
					canonicalState: "Crown",
					humanNameRu: "Шестерка снизу слева №36",
					clinicalStateRu: "Установлена коронка",
					warrantyActive: true,
				},
				summaryMeta: {
					toothNumber: 36,
					status: "Crown",
					statusLabelRu: "Установлена коронка",
					surfacesRu: ["Жевательная"],
					hasActivePlanItem: false,
					plannedItemsCount: 0,
					hasActiveWarranty: false,
					warrantyExpiresAtIso: null,
					scansCount: 0,
					isExternalWork: true,
					updatedAtIso: null,
				},
				onClose: () => {},
			}),
		);
		assert.ok(externalHtml.includes("Работа выполнена вне клиники"));
		assert.ok(!externalHtml.includes("Действует официальный гарантийный сертификат"));
	});

	test("3. PatientDetailsPanel embeds compact WheelerToothArch on first screen with 0 duplicate SVG IDs", () => {
		const patient: Patient = {
			id: "11111111-1111-4111-8111-111111111111",
			organizationId: "org-1",
			status: "active",
			fullName: "Иванов Сергей Петрович",
			phone: "+7 (999) 222-33-44",
			email: null,
			notes: null,
			gender: "male",
			birthDate: "1990-05-20",
			balanceRub: 0,
			administrativeProfile: null,
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		};
		usePatientStore.setState({ selectedPatientId: patient.id });

		const ctx = {
			dashboard: { patients: [patient], staff: [], appointments: [] },
			selectedPatient: patient,
			auth: {
				currentUser: { name: "Врач" },
				denteClinicalReadHeaders: () => ({}),
				denteClinicalMutationHeaders: () => ({}),
			},
		} as unknown as AppLogicContextType;

		const origUseSyncExternalStore = React.useSyncExternalStore;
		React.useSyncExternalStore = (subscribe, getSnapshot) =>
			origUseSyncExternalStore(subscribe, getSnapshot, getSnapshot);
		let html = "";
		try {
			html = renderToStaticMarkup(
				React.createElement(
					AppLogicProvider,
					{ value: ctx },
					React.createElement(PatientDetailsPanel, {
						selectedPatient: patient,
						onBackToList: () => {},
						onOpenVisit: () => {},
						onOpenPatientCardModal: () => {},
						onOpenLoyaltyModal: () => {},
						patientCoreDraft: { fullName: patient.fullName, phone: patient.phone ?? "", birthDate: patient.birthDate ?? "", notes: "" } as never,
						patientCoreSaveState: "idle",
						patientCoreDirty: false,
						savePatientCore: () => {},
						patientAdministrativeProfileDraft: {} as never,
						updatePatientAdministrativeProfileDraft: () => {},
						patientAdministrativeProfileSaveState: "idle",
						patientAdministrativeProfileDirty: false,
						patientAdministrativeSaveGuidance: null,
						patientAdministrativeSaveGuidanceId: "guid-h49",
						patientAdministrativeProfileValidationMessage: null,
						savePatientAdministrativeProfile: () => {},
						weekdayOptions: [],
						normalizeOptionalWorkingDaysDraft: (d) => d,
						executePatientSomaticNorm: () => {},
						executeBookAppointment: () => {},
					}),
				),
			);
		} finally {
			React.useSyncExternalStore = origUseSyncExternalStore;
		}

		assert.ok(html.includes('data-testid="patient-first-screen-odontogram-card"'));
		assert.ok(html.includes('data-testid="wheeler-tooth-arch"'));
		assert.ok(html.includes('data-mode="compact_preview"'));
		assertZeroDuplicateSvgIds(html, "PatientDetailsPanel");
	});

	test("4. StudioTiersAndStagesTab embeds WheelerToothArch filter and scopes stages by highlightedTooth", () => {
		const tiers = buildCanonical3TierPlans(CANONICAL_CLINICAL_STAGES);
		const optTier = tiers.find((t) => t.tierId === "optimum") ?? tiers[0]!;
		const toothSpecificStage = optTier.stages.find((s) =>
			s.items.some((i) => typeof i.toothNumber === "number"),
		);
		const targetTooth = toothSpecificStage?.items.find((i) => typeof i.toothNumber === "number")?.toothNumber ?? 16;

		const htmlFiltered = renderToStaticMarkup(
			React.createElement(StudioTiersAndStagesTab, {
				computedTiers: tiers,
				activeTier: optTier,
				selectedTierId: optTier.tierId,
				onSelectTierId: () => {},
				expandedStageId: null,
				onToggleExpandStage: () => {},
				onSelectDiagnosisPreset: () => {},
				onResetToCanonical: () => {},
				highlightedTooth: targetTooth,
				onHighlightTooth: () => {},
			}),
		);

		assert.ok(htmlFiltered.includes('data-testid="studio-odontogram-tooth-filter"'));
		assert.ok(htmlFiltered.includes('data-testid="wheeler-tooth-arch"'));
		assert.ok(htmlFiltered.includes(`Зуб №${targetTooth}`));
		assert.ok(htmlFiltered.includes('data-testid="btn-studio-clear-tooth-filter"'));
		assertZeroDuplicateSvgIds(htmlFiltered, "StudioTiersAndStagesTab");

		const htmlNoMatch = renderToStaticMarkup(
			React.createElement(StudioTiersAndStagesTab, {
				computedTiers: tiers,
				activeTier: optTier,
				selectedTierId: optTier.tierId,
				onSelectTierId: () => {},
				expandedStageId: null,
				onToggleExpandStage: () => {},
				onSelectDiagnosisPreset: () => {},
				onResetToCanonical: () => {},
				highlightedTooth: 18,
				onHighlightTooth: () => {},
			}),
		);
		assert.ok(htmlNoMatch.includes('data-testid="studio-tooth-filter-empty"'));
		assert.ok(htmlNoMatch.includes("По зубу №18 процедур в текущем плане нет"));
	});

	test("5. LabTrackingDrawer renders compact WheelerToothArch preview for bridge/crown lab order", () => {
		const order: DentalLabOrderData = {
			id: "lab-h49-1",
			orderNumber: "ЗТЛ-49",
			patientId: "pt-h49",
			patientName: "Смирнова А.И.",
			doctorName: "Волков Д.О.",
			toothFdi: "14-16",
			constructionType: "Мостовидный протез на цирконии",
			material: "Диоксид циркония",
			colorVita: "A2",
			status: "in_progress",
			priceRub: 48000,
			secureToken: "ZTL-TOKEN-49",
		};

		const html = renderToStaticMarkup(
			React.createElement(LabTrackingDrawer, {
				isOpen: true,
				onClose: () => {},
				order,
				onStageUpdate: async () => {},
				onFittingDateUpdate: async () => {},
			}),
		);

		assert.ok(html.includes('data-testid="lab-tracking-odontogram-preview"'));
		assert.ok(html.includes('data-testid="wheeler-tooth-arch"'));
		assertZeroDuplicateSvgIds(html, "LabTrackingDrawer");
	});

	test("6. portalApi fetchPortalOdontogramApi & fetchPortalOdontogramToothApi validate Zod contracts & throw HttpResponseError on 401", async () => {
		let lastAuth = "";
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			const headers = init?.headers as Record<string, string> | undefined;
			lastAuth = headers?.Authorization ?? "";
			if (url.includes("/api/portal/odontogram/tooth/16")) {
				return new Response(
					JSON.stringify({
						success: true,
						toothNumber: 16,
						status: "Filled",
						statusLabelRu: "Пролечен (пломба)",
						surfacesRu: ["Жевательная"],
						isExternalWork: false,
						warrantyNoticeRu: null,
						updatedAtIso: null,
						performedWorks: [],
						plannedStages: [],
						warranties: [],
						scans: [],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					success: true,
					sanationSummary: {
						totalTeeth: 32,
						presentTeethCount: 32,
						healthyCount: 31,
						treatedCount: 1,
						needsTreatmentCount: 0,
						missingCount: 0,
						sanationPercent: 100,
						isSanated: true,
						statusLabelRu: "Полость рта санирована",
					},
					teeth: [],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const summary = await fetchPortalOdontogramApi("portal-jwt-1");
		assert.equal(lastAuth, "Bearer portal-jwt-1");
		assert.equal(summary.sanationSummary.sanationPercent, 100);

		const detail = await fetchPortalOdontogramToothApi(16, "portal-jwt-1");
		assert.equal(detail.toothNumber, 16);
		assert.equal(detail.statusLabelRu, "Пролечен (пломба)");

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Unauthorized" }), {
				status: 401,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => fetchPortalOdontogramApi("bad"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 401,
		);
	});

	test("7. ToothConnectionsSummaryCards renders imaging deep-link & triggerImagingToothDeepLink sets imagingToothFilter", () => {
		const data: ToothConnectionsResponse = {
			success: true,
			patientId: "11111111-1111-4111-8111-111111111111",
			toothNumber: 26,
			toothState: {
				state: "Healthy",
				stateRu: "здоров",
				surfaces: [],
				isExternalWork: false,
				updatedAtIso: null,
			},
			summary: {
				eventsCount: 0,
				visitsCount: 0,
				plansCount: 0,
				invoicesCount: 0,
				totalInvoicedKopecks: 0,
				totalPaidKopecks: 0,
				totalDebtKopecks: 0,
				labOrdersCount: 0,
				scansCount: 1,
				hasActiveWarranty: false,
				isExternalWork: false,
			},
			events: [],
			pagination: { total: 0, limit: 50, offset: 0, hasMore: false },
			connections: {
				diaries: [],
				plans: [],
				invoices: [],
				labOrders: [],
				scans: [
					{
						studyId: "st-26",
						source: "imaging_study",
						title: "Снимок 26",
						modality: "IO",
						modalityRu: "Визиограф",
						previewUrl: "/api/imaging/studies/st-26/file",
						capturedAtIso: "2026-08-01T10:00:00.000Z",
						visitId: null,
						aiSummary: null,
					},
				],
				warranty: {
					isExternalWork: false,
					hasActiveWarranty: false,
					status: "none",
					statusRu: "Сертификат не оформлен",
					certificateNumber: null,
					expiresAtIso: null,
					warrantyMonths: null,
					certificates: [],
				},
				periodontal: [],
			},
			links: {
				latestVisitId: null,
				latestPlanId: null,
				latestInvoiceId: null,
				latestLabOrderId: null,
				latestStudyId: "st-26",
				latestCertificateId: null,
			},
		};

		const html = renderToStaticMarkup(
			React.createElement(ToothConnectionsSummaryCards, {
				data,
				localVaultMediaCount: 0,
				onSelectFilter: () => {},
				onOpenLatestScan: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="conn-card-scans-imaging-btn"'));

		triggerImagingToothDeepLink(26, "st-26");
		assert.equal(useImagingStore.getState().imagingToothFilter, "26");
	});

	test("8. buildClinicHashUrl -> resolveClinicRoute -> F5 reload preserves patientId & tooth=16 and OdontogramModule selects tooth 16", () => {
		const url = buildClinicHashUrl({
			view: "visit",
			studio: "odontogram_fullscreen",
			entityId: "pat-deeplink-8br",
			toothFdi: 16,
		});
		assert.equal(url, "#odontogram-fullscreen?view=visit&patientId=pat-deeplink-8br&tooth=16");

		const resolved = resolveClinicRoute("", url);
		assert.equal(resolved.view, "visit");
		assert.equal(resolved.studio?.kind, "odontogram_fullscreen");
		if (resolved.studio?.kind === "odontogram_fullscreen") {
			assert.equal(resolved.studio.patientId, "pat-deeplink-8br");
			assert.equal(resolved.studio.toothFdi, 16);
		}

		// Simulated F5 reload restoring modal surface from window.location hash
		const f5Surface = resolveModalSurfaceFromLocation("", url);
		assert.equal(f5Surface?.kind, "odontogram_fullscreen");
		if (f5Surface?.kind === "odontogram_fullscreen") {
			assert.equal(f5Surface.patientId, "pat-deeplink-8br");
			assert.equal(f5Surface.toothFdi, 16);
		}

		const cardHtml = renderToStaticMarkup(
			React.createElement(PatientFirstScreenOdontogramCard, {
				patientId: "pat-deeplink-8br",
				patientBirthDate: "1990-05-10",
			}),
		);
		assert.ok(cardHtml.includes('data-testid="btn-patient-panel-open-odontogram"'));

		const moduleHtml = renderToStaticMarkup(
			React.createElement(OdontogramModule, {
				patientId: "pat-deeplink-8br",
				initialSelectedTooth: 16,
			}),
		);
		assert.ok(moduleHtml.includes('data-testid="batch-selected-count-badge"'));
		assert.ok(moduleHtml.includes("Выделены зубы: 16"));
		assert.ok(moduleHtml.includes("Выбрано: 1"));
	});

	test("9. Dual WheelerToothArch render produces 0 duplicate SVG IDs across 11-18/21-28/31-38/41-48", () => {
		const dualHtml = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(WheelerToothArch, {
					patientId: "pat-arch-1",
					renderMode: "vector25d",
					teethData: [
						{ toothNumber: 16, state: "Caries" },
						{ toothNumber: 26, state: "Filling" },
					],
				}),
				React.createElement(WheelerToothArch, {
					patientId: "pat-arch-2",
					renderMode: "vector25d",
					teethData: [
						{ toothNumber: 11, state: "Crown" },
						{ toothNumber: 21, state: "Implant" },
					],
				}),
			),
		);
		const ids = collectAllSvgIds(dualHtml);
		assert.ok(ids.length > 0, "Expected SVG IDs to be present in WheelerToothArch render");
		const uniqueIds = new Set(ids);
		assert.equal(uniqueIds.size, ids.length, `Duplicate SVG IDs detected: ${ids.join(",")}`);
	});

	test("10. PatientHealthIndexCard dynamically reflects real tooth states (no hardcoded 87%)", () => {
		const allHealthy = createDefaultHealthyAdultTeeth();
		const healthyIndex = calculateDentalHealthIndex(allHealthy);
		assert.equal(healthyIndex.sanitationPercent, 100);
		assert.equal(healthyIndex.badgeStatus, "excellent");
		const healthyHtml = renderToStaticMarkup(
			React.createElement(PatientHealthIndexCard, { healthIndex: healthyIndex }),
		);
		assert.ok(healthyHtml.includes("Здоровье зубов: 100%"));
		assert.equal(healthyHtml.includes("87%"), false);

		const halfNeedsTreatment = allHealthy.map((t, idx) =>
			idx < 16 ? { ...t, status: "needs_treatment" as const, canonicalState: "Caries" as const } : t,
		);
		const fiftyIndex = calculateDentalHealthIndex(halfNeedsTreatment);
		assert.equal(fiftyIndex.sanitationPercent, 50);
		assert.equal(fiftyIndex.badgeStatus, "needs_attention");
		const fiftyHtml = renderToStaticMarkup(
			React.createElement(PatientHealthIndexCard, { healthIndex: fiftyIndex }),
		);
		assert.ok(fiftyHtml.includes("Здоровье зубов: 50%"));
		assert.equal(fiftyHtml.includes("87%"), false);
	});
});
