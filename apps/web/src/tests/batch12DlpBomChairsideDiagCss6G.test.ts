import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_PATIENT_FIELD_REQUIREMENTS } from "@dental/shared";
import { DiagnosticDrawerOfflineTab } from "../components/diagnostics/diagnosticDrawer/DiagnosticDrawerOfflineTab";
import { DiagnosticDrawerSystemTab } from "../components/diagnostics/diagnosticDrawer/DiagnosticDrawerSystemTab";
import { parseStrictPositiveQuantity } from "../components/inventory/bomModules/useMaterialBomsMutations";
import { PatientAnonymousIntakeCard } from "../components/patients/patientCreation/PatientAnonymousIntakeCard";
import { PatientBirthDateRow } from "../components/patients/patientCreation/PatientBirthDateRow";
import { PatientDuplicateConflictAlert } from "../components/patients/patientCreation/PatientDuplicateConflictAlert";
import { PatientPhoneBirthRow } from "../components/patients/patientCreation/PatientPhoneBirthRow";
import {
	DlpProtectionPanel,
	parseDlpForeignCardsHourlyLimit,
} from "../components/settings/DlpProtectionPanel";
import { ChairsidePatientQuickBar } from "../components/visit/mobileChairside/ChairsidePatientQuickBar";
import type { OfflineStore } from "../store/offlineStore";
import { INITIAL_NETWORK_STATE } from "../utils/networkConnectivity";
import type { OfflineMutation } from "../utils/offlineMutationQueue";

function makeOfflineStore(mutations: OfflineMutation[]): OfflineStore {
	return {
		networkState: INITIAL_NETWORK_STATE,
		setNetworkState: () => {},
		pendingMutations: mutations,
		pendingMutationCount: mutations.length,
		isSyncing: false,
		lastSyncAt: null,
		lastSyncError: null,
		activeOrganizationId: null,
		activeBranchId: null,
		setActiveBranchId: () => {},
		draftsByKey: {},
		metrics: {
			pendingCount: mutations.length,
			syncingCount: 0,
			failedCount: 0,
			syncedCount: 0,
			totalDrafts: 0,
		},
		refreshQueue: async () => {},
		enqueue: async () => {
			throw new Error("not used in SSR test");
		},
		syncOutbox: async () => ({ syncedCount: 0, failedCount: 0 }),
		removeMutation: async () => {},
		retryMutation: async () => ({ synced: false }),
		saveDraft: async () => {
			throw new Error("not used in SSR test");
		},
		loadDraft: async () => null,
		deleteDraft: async () => {},
		clearSynced: async () => 0,
	};
}

function makeMutation(mutationId: string, entityId: string): OfflineMutation {
	return {
		mutationId,
		idempotencyKey: mutationId,
		payloadHash: "h".repeat(64),
		entityType: "patient",
		entityId,
		action: "UPDATE",
		endpoint: "/api/patients",
		payload: { ok: true },
		timestamp: "2026-12-29T12:00:00.000Z",
		timestampMs: 1_798_545_600_000,
		organizationId: "01945000-0000-7000-8000-0000000000aa",
		mutationVector: {},
		authorUserId: "01945000-0000-7000-8000-0000000000bb",
		status: "pending",
		retryCount: 0,
		lastError: null,
	};
}

describe("Batch 12 Regressions: DLP strict int, BOM strict float, Chairside onClose, Diag UUIDv7, Mobile touch & pCTA", () => {
	test("1. DlpProtectionPanel parseDlpForeignCardsHourlyLimit rejects junk/out-of-range and accepts valid integers 10..500", () => {
		assert.equal(parseDlpForeignCardsHourlyLimit("10"), 10);
		assert.equal(parseDlpForeignCardsHourlyLimit("45"), 45);
		assert.equal(parseDlpForeignCardsHourlyLimit("500"), 500);
		assert.equal(parseDlpForeignCardsHourlyLimit(" 120 "), 120);

		for (const bad of ["45abc", "", "   ", "-5", "0", "9", "501", "45.5", "NaN", "Infinity"]) {
			assert.equal(
				parseDlpForeignCardsHourlyLimit(bad),
				null,
				`Expected "${bad}" to be rejected instead of falling back to 45`,
			);
		}

		const html = renderToStaticMarkup(
			React.createElement(DlpProtectionPanel, {
				userRole: "owner",
				isSoloDoctor: false,
				initialIncidents: [],
				skipInitialFetch: true,
			}),
		);
		assert.ok(html.includes('data-testid="dlp-foreign-limit-input"'));
		assert.ok(html.includes("noValidate") || html.includes("novalidate"));
		assert.equal(/data-testid="btn-save-dlp-policy"[^>]*\sdisabled/.test(html), false);
	});

	test("2. useMaterialBomsMutations parseStrictPositiveQuantity accepts comma/dot decimals and rejects junk/non-positive", () => {
		assert.equal(parseStrictPositiveQuantity("1,5"), 1.5);
		assert.equal(parseStrictPositiveQuantity("1.5"), 1.5);
		assert.equal(parseStrictPositiveQuantity("0,35"), 0.35);
		assert.equal(parseStrictPositiveQuantity(" 15 "), 15);

		for (const bad of ["12px", "1.5abc", "-1", "0", "0.0", "0,0", "", "   ", "NaN", "Infinity"]) {
			assert.equal(
				parseStrictPositiveQuantity(bad),
				null,
				`Expected "${bad}" to be rejected`,
			);
		}
	});

	test("3. ChairsidePatientQuickBar forwards onClose to ChairsidePatientHeaderActions", () => {
		const withCloseHtml = renderToStaticMarkup(
			React.createElement(ChairsidePatientQuickBar, {
				activePatient: { id: "pat-1", fullName: "Иванов Иван Иванович" },
				onClose: () => {},
				onPrevStep: () => {},
			}),
		);
		assert.ok(
			withCloseHtml.includes('data-testid="mobile-chairside-workspace-close-btn"'),
			"Mobile close button must render when onClose is provided",
		);
		assert.ok(withCloseHtml.includes('aria-label="Свернуть приём"'));

		const withoutCloseHtml = renderToStaticMarkup(
			React.createElement(ChairsidePatientQuickBar, {
				activePatient: { id: "pat-1", fullName: "Иванов Иван Иванович" },
				onClose: undefined,
				onPrevStep: () => {},
			}),
		);
		assert.equal(
			withoutCloseHtml.includes('data-testid="mobile-chairside-workspace-close-btn"'),
			false,
			"Mobile close button must stay hidden when onClose is omitted",
		);
	});

	test("4. DiagnosticDrawer tabs use formatShortEntityCode so same-prefix UUIDv7 values stay distinct", () => {
		const uuidA = "01945000-0000-7000-8000-0000000000a1";
		const uuidB = "01945000-0000-7000-8000-0000000000b2";
		assert.equal(uuidA.slice(0, 12), uuidB.slice(0, 12));

		const offlineHtml = renderToStaticMarkup(
			React.createElement(DiagnosticDrawerOfflineTab, {
				offlineStore: makeOfflineStore([
					makeMutation("01945000-0000-7000-8000-100000000001", uuidA),
					makeMutation("01945000-0000-7000-8000-100000000002", uuidB),
				]),
			}),
		);
		assert.ok(offlineHtml.includes("ID: 000000A1"));
		assert.ok(offlineHtml.includes("ID: 000000B2"));
		assert.equal(offlineHtml.includes("01945000-000"), false);

		const sysHtmlA = renderToStaticMarkup(
			React.createElement(DiagnosticDrawerSystemTab, {
				userRole: "owner",
				organizationId: uuidA,
				onExportReport: () => {},
			}),
		);
		const sysHtmlB = renderToStaticMarkup(
			React.createElement(DiagnosticDrawerSystemTab, {
				userRole: "owner",
				organizationId: uuidB,
				onExportReport: () => {},
			}),
		);
		assert.ok(sysHtmlA.includes("Org: 000000A1"));
		assert.ok(sysHtmlB.includes("Org: 000000B2"));
		assert.notEqual(sysHtmlA, sysHtmlB);
		assert.equal(sysHtmlA.includes("01945000-000"), false);
	});

	test("5. PatientBirthDateRow & PatientPhoneBirthRow enforce 44px mobile target on child toggle chip", () => {
		const birthRowHtml = renderToStaticMarkup(
			React.createElement(PatientBirthDateRow, {
				effectiveBirthDate: "",
				onBirthDateChange: () => {},
				isChild: false,
				onToggleChild: () => {},
				fieldRequirements: DEFAULT_PATIENT_FIELD_REQUIREMENTS,
			}),
		);
		assert.ok(birthRowHtml.includes('data-testid="patient-create-child-toggle"'));
		assert.ok(birthRowHtml.includes("max-md:min-h-[44px]"));

		const phoneBirthRowHtml = renderToStaticMarkup(
			React.createElement(PatientPhoneBirthRow, {
				effectivePhone: "",
				onPhoneChange: () => {},
				effectiveBirthDate: "",
				onBirthDateChange: () => {},
				isChild: true,
				onToggleChild: () => {},
				fieldRequirements: DEFAULT_PATIENT_FIELD_REQUIREMENTS,
			}),
		);
		assert.ok(phoneBirthRowHtml.includes('data-testid="patient-create-child-toggle"'));
		assert.ok(phoneBirthRowHtml.includes("max-md:min-h-[44px]"));
	});

	test("6. PatientAnonymousIntakeCard & PatientDuplicateConflictAlert avoid secondary primary CTAs (pCTA=1 in PatientCardModal)", () => {
		const anonActiveHtml = renderToStaticMarkup(
			React.createElement(PatientAnonymousIntakeCard, {
				isAnonymous: true,
				onToggleAnonymous: () => {},
			}),
		);
		assert.equal(anonActiveHtml.includes("bg-[var(--primary)]"), false);

		const anonIdleHtml = renderToStaticMarkup(
			React.createElement(PatientAnonymousIntakeCard, {
				isAnonymous: false,
				onToggleAnonymous: () => {},
			}),
		);
		assert.equal(anonIdleHtml.includes("bg-[var(--primary)]"), false);

		const conflictHtml = renderToStaticMarkup(
			React.createElement(PatientDuplicateConflictAlert, {
				duplicateConflict: {
					message: "Найден пациент с таким телефоном",
					existingPatientId: "pat-existing-1",
				},
				onCreateAsNewDuplicate: () => {},
				onSelectExistingPatient: () => {},
			}),
		);
		assert.ok(conflictHtml.includes('data-testid="open-conflict-existing-patient-btn"'));
		assert.equal(conflictHtml.includes("bg-[var(--primary)]"), false);
	});
});
