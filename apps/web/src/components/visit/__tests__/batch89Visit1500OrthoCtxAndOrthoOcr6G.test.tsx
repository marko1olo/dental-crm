import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CLINICAL_ORTHOPEDICS_PROCEDURES,
	findClinicalProcedureByCode,
} from "@dental/shared";
import { useVisitStore } from "../../../store/visitStore";
import { resolveClinicalServiceBundlesAgainstCatalog } from "../clinicalServiceBundles";
import { QuickServiceBundlesSection } from "../completedServices/QuickServiceBundlesSection";
import {
	useVisitServiceItemActions,
	type UseVisitServiceItemActionsParams,
} from "../billing/useVisitServiceItemActions";
import type { VisitBillingServiceItem } from "../visitBillingTypes";
import {
	INTACT_PREVENTION_STAGES_OPTIMUM,
	INTACT_PREVENTION_STAGES_PREMIUM,
} from "../../treatment-plans/catalogPresets/presetCanonicalTiers";
import { renderClinicalSurface } from "../../../app/orchestratorModules/renderClinicalSurface";
import { OdontogramViewModals } from "../../odontogram/OdontogramViewModals";
import { buildModalsProps } from "../../odontogram/buildModalsProps";
import { areOdontogramViewContainerPropsEqual } from "../../odontogram/OdontogramViewTypes";

describe("Batch89: Visit Day-1 addService, Ortho Context Props, Ortho OCR & Tier 804n", () => {
	beforeEach(() => {
		useVisitStore.getState().resetDraft();
	});

	it("1. useVisitServiceItemActions.handleAddService adds unpriced item (0 RUB + requiresManualPricing: true) instead of phantom 1500 RUB", () => {
		let services: VisitBillingServiceItem[] = [];
		const setServices: React.Dispatch<React.SetStateAction<VisitBillingServiceItem[]>> = (updater) => {
			services = typeof updater === "function" ? updater(services) : updater;
		};
		const updateServices = (next: VisitBillingServiceItem[]) => {
			services = next;
		};
		let actions: ReturnType<typeof useVisitServiceItemActions> | null = null;
		const Harness: React.FC<UseVisitServiceItemActionsParams> = (params) => {
			actions = useVisitServiceItemActions(params);
			return null;
		};

		renderToStaticMarkup(
			React.createElement(Harness, {
				services,
				updateServices,
				setServices,
				readOnly: false,
				visitId: "visit-b89",
				patientId: "pat-b89",
			}),
		);
		assert.ok(actions, "Harness must initialize useVisitServiceItemActions");
		(actions as ReturnType<typeof useVisitServiceItemActions>).handleAddService();
		assert.equal(services.length, 1);
		assert.equal(services[0]?.unitPriceRub, 0, "Day-1 manual add must not invent 1500 RUB");
		assert.equal(services[0]?.requiresManualPricing, true, "Day-1 manual add must flag requiresManualPricing");
		assert.equal(services[0]?.code804n, "");
		assert.equal(services[0]?.isWarranty, false);

		// Negative: readOnly prevents adding items
		let roServices: VisitBillingServiceItem[] = [];
		let roActions: ReturnType<typeof useVisitServiceItemActions> | null = null;
		const RoHarness: React.FC<UseVisitServiceItemActionsParams> = (params) => {
			roActions = useVisitServiceItemActions(params);
			return null;
		};
		renderToStaticMarkup(
			React.createElement(RoHarness, {
				services: roServices,
				updateServices: (next) => {
					roServices = next;
				},
				setServices: () => {},
				readOnly: true,
			}),
		);
		assert.ok(roActions);
		(roActions as ReturnType<typeof useVisitServiceItemActions>).handleAddService();
		assert.equal(roServices.length, 0);
	});

	it("2. INTACT_PREVENTION_STAGES optimum/premium align with federal Order 804n A16.07.051 & A11.07.012", () => {
		const optItems = INTACT_PREVENTION_STAGES_OPTIMUM[0]?.items ?? [];
		const premItems = INTACT_PREVENTION_STAGES_PREMIUM[0]?.items ?? [];
		assert.equal(optItems[0]?.code804n, "A16.07.051");
		assert.equal(optItems[1]?.code804n, "A11.07.012");
		assert.equal(premItems[0]?.code804n, "A16.07.051");
		assert.equal(premItems[1]?.code804n, "A11.07.012");

		for (const item of [...optItems, ...premItems]) {
			assert.equal(/A16\.07\.051\.00[12]|A11\.07\.024\.001/.test(item.code804n ?? ""), false);
		}
	});

	it("3. renderClinicalSurface passes organizationId & visitId to OrthopedicsChairsidePanel", () => {
		const node = renderClinicalSurface({
			effectiveSurface: { kind: "orthopedics", toothFdi: 16 },
			remountKey: "ortho-b89",
			resolvedPatientId: "pat-b89",
			resolvedPatient: undefined,
			resolvedPatientName: "Иванов И.",
			doctorName: "Д-р Тестов",
			clinicName: "Тест",
			activeToothNumber: 16,
			resolvedToothNum: 16,
			reactiveToothData: null,
			exportStudy: undefined,
			dashboard: {
				clinicSettings: { profile: { organizationId: "org-b89-uuid" } },
				activeVisit: { id: "visit-b89-uuid" },
			} as never,
			backStackCount: 0,
			loyaltyPayload: null,
			bridgedStaffUserId: null,
			bridgedStaffRole: "doctor",
			bridgedClinicMode: "solo_doctor",
			bridgedStaffFullName: "Д-р Тестов",
			handleClose: () => {},
			openSurface: () => {},
		});
		assert.ok(React.isValidElement(node));
		const child = (node.props as { children?: React.ReactElement<{ organizationId?: string; visitId?: string; patientId?: string; activeToothFdi?: number }> }).children;
		assert.ok(React.isValidElement(child));
		assert.equal(child.props.organizationId, "org-b89-uuid");
		assert.equal(child.props.visitId, "visit-b89-uuid");
		assert.equal(child.props.patientId, "pat-b89");
		assert.equal(child.props.activeToothFdi, 16);
	});

	it("4. buildModalsProps, OdontogramViewModals and memo comparator forward organizationId & visitId", () => {
		const dummyState = {
			isPlanWizardOpen: false,
			setIsPlanWizardOpen: () => {},
			radialMenuData: null,
			setRadialMenuData: () => {},
			handleRadialSelectState: () => {},
			setIsLiveInvoiceOpen: () => {},
			setContextDrawerTooth: () => {},
			contextDrawerTooth: null,
			endoDrawerTooth: null,
			setEndoDrawerTooth: () => {},
			isOrthoCephOpen: false,
			setIsOrthoCephOpen: () => {},
			isSmartOpgOpen: false,
			setIsSmartOpgOpen: () => {},
			handleApplyOpgOdontogram: () => {},
			activeJawModalTarget: null,
			setActiveJawModalTarget: () => {},
			orthoDrawerTooth: 26,
			setOrthoDrawerTooth: () => {},
		} as never;
		const baseProps = {
			teethData: [],
			patientId: "pat-odo",
			organizationId: "org-odo",
			visitId: "visit-odo",
		};
		const modalProps = buildModalsProps(baseProps, dummyState);
		assert.equal(modalProps.organizationId, "org-odo");
		assert.equal(modalProps.visitId, "visit-odo");
		assert.equal(
			areOdontogramViewContainerPropsEqual(baseProps, { ...baseProps, organizationId: "org-other" }),
			false,
		);
		assert.equal(
			areOdontogramViewContainerPropsEqual(baseProps, { ...baseProps, visitId: "visit-other" }),
			false,
		);
		assert.equal(areOdontogramViewContainerPropsEqual(baseProps, { ...baseProps }), true);

		const html = renderToStaticMarkup(React.createElement(OdontogramViewModals, modalProps));
		assert.ok(html.includes('data-testid="ortho-chairside-modal"'));
		assert.ok(html.includes("Зуб 26"));
	});

	it("5. QuickServiceBundlesSection enables multiline DenteButton without max-md fixed height clipping or fake Day-1 prices", () => {
		const resolvedBundles = resolveClinicalServiceBundlesAgainstCatalog([], { isDemoMode: false });
		const html = renderToStaticMarkup(
			React.createElement(QuickServiceBundlesSection, {
				resolvedBundles,
				bundlesExpanded: true,
				onToggleBundlesExpanded: () => {},
				onAddBundle: () => {},
				selectedTooth: "16",
			}),
		);
		assert.ok(html.includes("max-md:h-auto"), "multiline DenteButton must render max-md:h-auto instead of squashing multi-line bundle card to h-11");
		const bundleCardButtons = html.match(/<button\b[^>]*min-h-\[48px\][^>]*>/g) ?? [];
		assert.ok(bundleCardButtons.length > 0, "Expected rendered bundle card buttons");
		for (const btnTag of bundleCardButtons) {
			assert.equal(btnTag.includes("max-md:h-11"), false, `Bundle card button must not have fixed max-md:h-11: ${btnTag}`);
			assert.equal(btnTag.includes("whitespace-nowrap"), false, `Bundle card button must allow wrapping: ${btnTag}`);
			assert.ok(btnTag.includes("max-md:h-auto"), `Bundle card button must include max-md:h-auto: ${btnTag}`);
		}
		assert.equal(html.includes("7 500"), false, "Day-1 prod must not leak fake bundle price");
		assert.equal(html.includes("7\u00a0500"), false);
		assert.ok(html.includes('aria-label="Цена не задана"'));
	});

	it("6. CLINICAL_ORTHOPEDICS_PROCEDURES normalized to Latin 804n codes with clean titles", () => {
		assert.equal(findClinicalProcedureByCode("2026ЮЛ-14-032"), undefined);
		assert.equal(findClinicalProcedureByCode(581)?.code, "A16.07.004.001");
		assert.equal(findClinicalProcedureByCode(656)?.name, "Приём (осмотр, консультация) врача-стоматолога-ортопеда первичный");
		for (const proc of CLINICAL_ORTHOPEDICS_PROCEDURES) {
			assert.equal(/[А-Яа-яЁё]/.test(proc.code), false, `Cyrillic code leak in #${proc.id}: ${proc.code}`);
			assert.equal(/\s|\.$/.test(proc.code), false, `Space/trailing-dot code leak in #${proc.id}: ${proc.code}`);
		}
	});
});
