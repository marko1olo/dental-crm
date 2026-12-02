/**
 * Единая точка экспорта и агрегатор модулей загрузки данных миграции (14 сущностей 10..110).
 * Layer 5: Master Aggregator & Dispatcher.
 */

import type {
	MigrationBundleEntityKind,
	MigrationEntityKind,
	MigrationSyncMode,
} from "@dental/shared";
import { loadAppointments, loadVisits } from "./entityLoaderAppointments.js";
import { loadClinics, loadDoctors } from "./entityLoaderClinicsAndDoctors.js";
import { loadImagingStudies } from "./entityLoaderImaging.js";
import {
	loadDocuments,
	loadInventoryItems,
} from "./entityLoaderInventoryAndDocs.js";
import { loadInvoices } from "./entityLoaderInvoices.js";
import { loadToothStates } from "./entityLoaderOdontogram.js";
import { loadFamilyGroups, loadPatients } from "./entityLoaderPatients.js";
import { loadPayments } from "./entityLoaderPayments.js";
import { loadServices } from "./entityLoaderServices.js";
import { loadTreatmentPlans } from "./entityLoaderTreatmentPlans.js";
import type { MigrationLinkResolver } from "./linkResolver.js";
import type { LoadOutcome, StagedRow } from "./types.js";

export * from "./constants.js";
export type * from "./types.js";
export * from "./timezonePolicy.js";
export * from "./stagingStore.js";
export * from "./batchPipeline.js";
export * from "./linkResolver.js";
export * from "./valueAccessors.js";
export * from "./entityLoaderClinicsAndDoctors.js";
export * from "./entityLoaderServices.js";
export * from "./entityLoaderPatients.js";
export * from "./entityLoaderAppointments.js";
export * from "./entityLoaderOdontogram.js";
export * from "./entityLoaderTreatmentPlans.js";
export * from "./entityLoaderInvoices.js";
export * from "./entityLoaderPayments.js";
export * from "./entityLoaderInventoryAndDocs.js";
export * from "./entityLoaderImaging.js";

export type EntityLoaderFn = (input: {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	rows: StagedRow[];
	dryRun: boolean;
	syncMode?: MigrationSyncMode | undefined;
	resolver?: MigrationLinkResolver | undefined;
	onHeartbeat?: ((processedInPhase: number) => Promise<void>) | undefined;
}) => Promise<LoadOutcome>;

export function loaderForBundleEntity(
	bundleEntityKind: MigrationBundleEntityKind,
): EntityLoaderFn | null {
	switch (bundleEntityKind) {
		case "clinics":
		case "branches":
			return loadClinics;
		case "doctors":
			return loadDoctors;
		case "services":
			return loadServices;
		case "family_groups":
			return loadFamilyGroups;
		case "patients":
			return loadPatients;
		case "appointments":
			return loadAppointments;
		case "visits":
			return loadVisits;
		case "tooth_states":
			return loadToothStates;
		case "treatment_plans":
			return loadTreatmentPlans;
		case "invoices":
			return loadInvoices;
		case "payments":
			return loadPayments;
		case "inventory_items":
			return loadInventoryItems;
		case "patient_documents":
			return loadDocuments;
		case "dicom_studies":
			return loadImagingStudies;
		default:
			return null;
	}
}

/** Выбирает загрузчик по сущности (`MigrationEntityKind` или уточнённому `bundleEntityKind`). */
export function loaderFor(
	entityKind: MigrationEntityKind,
	bundleEntityKind?: MigrationBundleEntityKind | null,
): EntityLoaderFn | null {
	if (bundleEntityKind && bundleEntityKind !== "unknown") {
		const exact = loaderForBundleEntity(bundleEntityKind);
		if (exact) return exact;
	}

	switch (entityKind) {
		case "doctor":
			return loadDoctors;
		case "service":
			return loadServices;
		case "patient":
			return loadPatients;
		case "appointment":
			return loadAppointments;
		case "visit":
			return loadVisits;
		case "tooth_state":
			return loadToothStates;
		case "treatment_plan":
			return loadTreatmentPlans;
		case "payment":
			return loadPayments;
		case "document":
			return loadDocuments;
		default:
			return null;
	}
}

export { naturalKeyFor } from "../recordResolution.js";
