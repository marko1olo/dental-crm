/**
 * apps/web/src/app/__tests__/ModalOrchestrator.test.tsx
 *
 * Behavioral 6Г Test Suite for Wave F1-B:
 * - Max Modal Depth = 1 (in-place replacement + LIFO backStack)
 * - Draft reset nonce & boundPatientId isolation across patient switches & closes
 * - Typed clinicEventBus integration (studio:open, studio:close, ui:close-modals, toast:show)
 * - URL studio surface resolution & ModalOrchestrator honest SSR rendering
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../../testCssStub.mjs";
import { HonestStudioPatientPicker, ModalOrchestrator } from "../ModalOrchestrator";
import { WorkspaceStudioOverlayHost } from "../../components/appLayout/WorkspaceStudioOverlayHost";
import {
	emitClinicEvent,
	navigateToStudio,
	onClinicEvent,
} from "../../lib/clinicEventBus";
import { showToast, type ToastEventDetail } from "../../components/GlobalToast";
import {
	buildClinicHashUrl,
	resolveClinicRoute,
} from "../../router/routeResolver";
import {
	resolveModalSurfaceFromLocation,
	useModalOrchestratorStore,
} from "../../store/modalOrchestratorStore";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore";

describe("ModalOrchestrator & clinicEventBus Behavioral Suite (Wave F1-B)", () => {
	beforeEach(() => {
		useModalOrchestratorStore.getState().closeAll();
		useUiSurfaceStore.getState().closeAllSurfaces();
		usePatientStore.getState().resetPatientSession();
		useAppStore.getState().setActivePatientId(null);
	});

	afterEach(() => {
		useModalOrchestratorStore.getState().closeAll();
		useUiSurfaceStore.getState().closeAllSurfaces();
		usePatientStore.getState().resetPatientSession();
		useAppStore.getState().setActivePatientId(null);
	});

	it("1. Enforces Max Modal Depth = 1 and supports LIFO backStack navigation", () => {
		const store = useModalOrchestratorStore.getState();

		store.open({ kind: "cashbox" });
		assert.deepEqual(useModalOrchestratorStore.getState().active, { kind: "cashbox" });
		assert.equal(useModalOrchestratorStore.getState().backStack.length, 0);

		// Replacing without pushBack keeps backStack empty (Depth = 1)
		store.open({ kind: "loyalty", patientId: "pat-1" });
		assert.deepEqual(useModalOrchestratorStore.getState().active, {
			kind: "loyalty",
			patientId: "pat-1",
		});
		assert.equal(useModalOrchestratorStore.getState().backStack.length, 0);

		// Opening with pushBack records LIFO return target
		store.open({ kind: "doctor_wallet" });
		store.open({ kind: "doctor_payroll_detail", detail: { doctorId: "doc-7" } }, { pushBack: true });
		assert.equal(useModalOrchestratorStore.getState().active?.kind, "doctor_payroll_detail");
		assert.equal(useModalOrchestratorStore.getState().backStack.length, 1);
		assert.equal(useModalOrchestratorStore.getState().backStack[0]?.kind, "doctor_wallet");

		const nonceBeforeBack = useModalOrchestratorStore.getState().draftResetNonce;
		store.back();
		assert.equal(useModalOrchestratorStore.getState().active?.kind, "doctor_wallet");
		assert.equal(useModalOrchestratorStore.getState().backStack.length, 0);
		assert.equal(useModalOrchestratorStore.getState().draftResetNonce, nonceBeforeBack + 1);

		// Second back() closes completely
		store.back();
		assert.equal(useModalOrchestratorStore.getState().active, null);
		assert.equal(useModalOrchestratorStore.getState().backStack.length, 0);
	});

	it("2. Increments draftResetNonce on patient switch and modal close (Zero-Leak Draft)", () => {
		const store = useModalOrchestratorStore.getState();
		store.open({ kind: "emr_record", patientId: "pat-A" });
		assert.equal(useModalOrchestratorStore.getState().boundPatientId, "pat-A");

		const nonceInitial = useModalOrchestratorStore.getState().draftResetNonce;

		// Same patient should be idempotent
		store.onPatientChanged("pat-A");
		assert.equal(useModalOrchestratorStore.getState().draftResetNonce, nonceInitial);

		// Switching patient forces remount key bump
		store.onPatientChanged("pat-B");
		assert.equal(useModalOrchestratorStore.getState().boundPatientId, "pat-B");
		assert.equal(useModalOrchestratorStore.getState().draftResetNonce, nonceInitial + 1);

		// Closing modal also bumps draftResetNonce and clears orchestrated primary modal
		useUiSurfaceStore.getState().openPrimaryModal("loyalty");
		store.closeAll();
		assert.equal(useModalOrchestratorStore.getState().active, null);
		assert.equal(useModalOrchestratorStore.getState().draftResetNonce, nonceInitial + 2);
		assert.equal(useUiSurfaceStore.getState().primaryModal, null);
	});

	it("3. Coordinates studio navigation and toast events through typed clinicEventBus", () => {
		const openedKinds: Array<string | undefined> = [];
		const closedKinds: Array<string | undefined> = [];
		const toasts: ToastEventDetail[] = [];

		const unsubOpened = onClinicEvent("studio:opened", (p) => {
			if (p && typeof p === "object" && "kind" in p && typeof p.kind === "string") {
				openedKinds.push(p.kind);
			}
		});
		const unsubClosed = onClinicEvent("studio:closed", (p) => {
			if (p && typeof p === "object" && "kind" in p && typeof p.kind === "string") {
				closedKinds.push(p.kind);
			}
		});
		const unsubToast = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});

		try {
			navigateToStudio(
				{ kind: "consents", patientId: "pat-9" },
				{ kind: "patient_card", patientId: "pat-9" },
			);
			assert.deepEqual(useModalOrchestratorStore.getState().active, {
				kind: "consents",
				patientId: "pat-9",
			});
			assert.deepEqual(useModalOrchestratorStore.getState().backStack, [
				{ kind: "patient_card", patientId: "pat-9" },
			]);
			assert.deepEqual(openedKinds, ["consents"]);

			emitClinicEvent("ui:close-modals");
			assert.equal(useModalOrchestratorStore.getState().active, null);
			assert.deepEqual(closedKinds, ["consents"]);

			showToast("Черновик карты сохранён", "success", 2500);
			assert.equal(toasts.length, 1);
			assert.equal(toasts[0]?.text, "Черновик карты сохранён");
			assert.equal(toasts[0]?.type, "success");
		} finally {
			unsubOpened();
			unsubClosed();
			unsubToast();
		}
	});

	it("4. Resolves deep-link modal surfaces cleanly without false-positives on normal URLs", () => {
		assert.equal(resolveModalSurfaceFromLocation("?patientId=pat-123", ""), null);

		const cashbox = resolveModalSurfaceFromLocation("?stand=cashbox", "");
		assert.equal(cashbox?.kind, "cashbox");
		if (cashbox?.kind === "cashbox") {
			assert.equal(cashbox.mode, "studio");
		}

		assert.equal(resolveModalSurfaceFromLocation("", "#consents")?.kind, "consents");
		assert.equal(resolveModalSurfaceFromLocation("?wallet=1", "")?.kind, "doctor_wallet");
		assert.equal(resolveModalSurfaceFromLocation("", "#shift-closing")?.kind, "shift_close");

		const cert = resolveModalSurfaceFromLocation("?section=tax_deduction", "#egisz-certificates");
		assert.equal(cert?.kind, "egisz_certificates");
		if (cert?.kind === "egisz_certificates") {
			assert.equal(cert.section, "tax_deduction");
		}

		const resolvedCert = resolveClinicRoute("?section=extracts", "#egisz-certificates");
		assert.equal(resolvedCert.view, "documents");
		assert.deepEqual(resolvedCert.studio, {
			kind: "egisz_certificates",
			section: "extracts",
		});

		const resolvedCertSubTab = resolveClinicRoute("", "#egisz_certificates?subTab=tax_deduction");
		assert.equal(resolvedCertSubTab.view, "documents");
		assert.deepEqual(resolvedCertSubTab.studio, {
			kind: "egisz_certificates",
			section: "tax_deduction",
		});

		const resolvedCertDefault = resolveClinicRoute("", "#egisz-certificates?section=unknown");
		assert.equal(resolvedCertDefault.view, "documents");
		assert.deepEqual(resolvedCertDefault.studio, {
			kind: "egisz_certificates",
			section: "queue",
		});

		assert.equal(
			buildClinicHashUrl({ view: "documents", studio: "egisz_certificates" }),
			"#egisz-certificates?view=documents",
		);
	});

	it("5. Renders zero markup when idle and honest patient picker without disabled buttons when patient-bound studio has no patient", () => {
		assert.equal(renderToStaticMarkup(<ModalOrchestrator />), "");
		assert.equal(renderToStaticMarkup(<WorkspaceStudioOverlayHost />), "");

		const pickerHtml = renderToStaticMarkup(
			<HonestStudioPatientPicker onClose={() => {}} onSelectPatient={() => {}} />,
		);

		assert.ok(pickerHtml.includes('data-testid="orchestrator-patient-picker"'));
		assert.ok(pickerHtml.includes("Выберите пациента"));
		assert.ok(pickerHtml.includes("Открыть пациентов"));
		assert.ok(pickerHtml.includes("Отмена"));
		assert.equal(/<button[^>]*\sdisabled(?=[\s>=])/i.test(pickerHtml), false);
	});

	it("5b. HonestStudioPatientPicker keeps referentially stable useSyncExternalStore snapshots when dashboard is null (#warranty loop regression)", () => {
		useAppStore.setState({ dashboard: null });
		const origUseSyncExternalStore = React.useSyncExternalStore;
		const unstableChecks: Array<{ first: unknown; second: unknown }> = [];

		React.useSyncExternalStore = (subscribe, getSnapshot, getServerSnapshot) => {
			const first = getSnapshot();
			const second = getSnapshot();
			if (!Object.is(first, second)) {
				unstableChecks.push({ first, second });
			}
			return origUseSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
		};

		try {
			const html = renderToStaticMarkup(
				<ModalOrchestrator surfaceOverride={{ kind: "warranty" }} />,
			);
			assert.equal(unstableChecks.length, 0, "getSnapshot MUST return cached reference across consecutive calls");
			assert.ok(html.includes('data-testid="orchestrator-patient-picker"'));
			assert.ok(html.includes("Выберите пациента"));
		} finally {
			React.useSyncExternalStore = origUseSyncExternalStore;
		}
	});

	it("6. Dispatches decomposed domain renderers cleanly across clinical, imaging, finance, and documents surfaces", () => {
		const store = useModalOrchestratorStore.getState();

		// Patient-bound clinical studio without patient renders HonestStudioPatientPicker
		store.open({ kind: "perio" });
		const pickerFallbackHtml = renderToStaticMarkup(
			<ModalOrchestrator surfaceOverride={useModalOrchestratorStore.getState().active} />,
		);
		assert.ok(pickerFallbackHtml.includes('data-testid="orchestrator-patient-picker"'));
		assert.ok(pickerFallbackHtml.includes("Выберите пациента"));

		// With bound patient, renders lazy Suspense fallback cleanly
		store.open({ kind: "emr_record", patientId: "pat-42" }, { patientId: "pat-42" });
		const clinicalHtml = renderToStaticMarkup(
			<ModalOrchestrator surfaceOverride={useModalOrchestratorStore.getState().active} />,
		);
		assert.ok(clinicalHtml.includes("Открытие раздела"));

		// Imaging / Lab domain
		store.open({ kind: "cbct_direct", patientId: "pat-42" });
		const imagingHtml = renderToStaticMarkup(
			<ModalOrchestrator surfaceOverride={useModalOrchestratorStore.getState().active} />,
		);
		assert.ok(imagingHtml.includes("Открытие раздела"));

		// Finance / Schedule domain
		store.open({ kind: "cashbox", mode: "studio", amountKopecks: 450000 });
		const financeHtml = renderToStaticMarkup(
			<ModalOrchestrator surfaceOverride={useModalOrchestratorStore.getState().active} />,
		);
		assert.ok(financeHtml.includes("Открытие раздела"));

		// Documents / System domain
		store.open({ kind: "consents", patientId: "pat-42", docId: "tax_deduction" });
		const docsHtml = renderToStaticMarkup(
			<ModalOrchestrator surfaceOverride={useModalOrchestratorStore.getState().active} />,
		);
		assert.ok(docsHtml.includes("Открытие раздела"));
	});

	it("7. syncFromLocation closes active studio overlay and bumps draftResetNonce when leaving studio routes (#copilot -> #warehouse/#marketing/#portal) without wiping URL or inline modals on same route", () => {
		const prevWindow = (globalThis as { window?: unknown }).window;
		const mockLoc = { pathname: "/", search: "", hash: "#copilot", href: "http://127.0.0.1:5173/#copilot" };
		(globalThis as { window: unknown }).window = {
			location: mockLoc,
			history: {
				replaceState: () => {
					throw new Error("syncFromLocation close must not overwrite new URL via replaceState");
				},
			},
		};

		try {
			const store = useModalOrchestratorStore.getState();
			store.syncFromLocation();
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "copilot");

			for (const nonStudioHash of ["#warehouse", "#lab", "#scanner", "#communications", "#analytics", "#marketing", "#/portal/cabinet/org-1"]) {
				mockLoc.hash = "#copilot";
				mockLoc.href = "http://127.0.0.1:5173/#copilot";
				useModalOrchestratorStore.getState().syncFromLocation();
				assert.equal(useModalOrchestratorStore.getState().active?.kind, "copilot");
				const nonceBefore = useModalOrchestratorStore.getState().draftResetNonce;

				mockLoc.hash = nonStudioHash;
				mockLoc.href = `http://127.0.0.1:5173/${nonStudioHash}`;
				useModalOrchestratorStore.getState().syncFromLocation();
				assert.equal(useModalOrchestratorStore.getState().active, null, `Studio overlay must close on ${nonStudioHash}`);
				assert.equal(useModalOrchestratorStore.getState().draftResetNonce, nonceBefore + 1);
				assert.equal(mockLoc.hash, nonStudioHash);
			}

			// Programmatic inline modal opened on #schedule stays open if location did not change
			mockLoc.hash = "#schedule";
			mockLoc.href = "http://127.0.0.1:5173/#schedule";
			useModalOrchestratorStore.getState().open({ kind: "cashbox" });
			useModalOrchestratorStore.getState().syncFromLocation();
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "cashbox");

			// Navigating away from #schedule to #marketing closes even the programmatic modal
			mockLoc.hash = "#marketing";
			mockLoc.href = "http://127.0.0.1:5173/#marketing";
			useModalOrchestratorStore.getState().syncFromLocation();
			assert.equal(useModalOrchestratorStore.getState().active, null);
		} finally {
			(globalThis as { window?: unknown }).window = prevWindow;
		}
	});
});
