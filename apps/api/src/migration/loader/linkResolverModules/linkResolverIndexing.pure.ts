import { type ExtendedLinkPrefix, stripLinkPrefix } from "../batchPipeline.js";
import {
	getExtendedMap,
	getKindMap,
	normalizeLookupText,
	readAdminString,
} from "./linkResolverNormalization.pure.js";
import {
	registerChairInIndexes,
	registerClinicInIndexes,
	registerDoctorInIndexes,
	registerFamilyGroupInIndexes,
	registerPatientInIndexes,
	registerServiceInIndexes,
} from "./linkResolverRegisterCore.pure.js";
import type {
	HydratedLinkSnapshot,
	LinkGraphIndexes,
	RegisterAppointmentInput,
	RegisterInvoiceInput,
	RegisterPaymentInput,
	RegisterTreatmentPlanInput,
	RegisterVisitInput,
} from "./linkResolverTypes.js";

const EXTENDED_PREFIXES: readonly ExtendedLinkPrefix[] = [
	"clinic",
	"branch",
	"family_group",
	"invoice",
	"inventory_item",
	"imaging_study",
];

export function registerAppointmentInIndexes(
	indexes: LinkGraphIndexes,
	input: RegisterAppointmentInput,
): void {
	if (input.externalId?.trim()) {
		getKindMap(indexes.linkByKind, "appointment").set(
			input.externalId.trim(),
			input.id,
		);
	}
	if (input.naturalKey?.trim()) {
		getKindMap(indexes.naturalByKind, "appointment").set(
			input.naturalKey.trim(),
			input.id,
		);
	}
	if (input.patientId) {
		indexes.appointmentByPatientStartsAt.set(
			`${input.patientId}|${input.startsAt.toISOString()}`,
			input.id,
		);
	}
}

export function registerVisitInIndexes(
	indexes: LinkGraphIndexes,
	fastExternalIdOnly: boolean,
	input: RegisterVisitInput,
): void {
	if (input.externalId?.trim()) {
		getKindMap(indexes.linkByKind, "visit").set(
			input.externalId.trim(),
			input.id,
		);
	}
	if (fastExternalIdOnly) return;
	if (input.naturalKey?.trim()) {
		getKindMap(indexes.naturalByKind, "visit").set(
			input.naturalKey.trim(),
			input.id,
		);
	}
	if (input.appointmentId) {
		indexes.visitByAppointmentId.set(input.appointmentId, input.id);
	}
}

export function registerTreatmentPlanInIndexes(
	indexes: LinkGraphIndexes,
	input: RegisterTreatmentPlanInput,
): void {
	if (input.externalId?.trim()) {
		getKindMap(indexes.linkByKind, "treatment_plan").set(
			input.externalId.trim(),
			input.id,
		);
	}
	if (input.naturalKey?.trim()) {
		getKindMap(indexes.naturalByKind, "treatment_plan").set(
			input.naturalKey.trim(),
			input.id,
		);
	}
	const titleKey = normalizeLookupText(input.title);
	if (titleKey) {
		indexes.planByPatientTitle.set(`${input.patientId}|${titleKey}`, input.id);
	}
}

export function registerInvoiceInIndexes(
	indexes: LinkGraphIndexes,
	input: RegisterInvoiceInput,
): void {
	if (input.externalId?.trim()) {
		getExtendedMap(indexes, "invoice").set(input.externalId.trim(), input.id);
	}
	if (input.patientId && input.visitId) {
		indexes.invoiceByPatientVisit.set(
			`${input.patientId}|${input.visitId}`,
			input.id,
		);
	}
}

export function registerPaymentInIndexes(
	indexes: LinkGraphIndexes,
	input: RegisterPaymentInput,
): void {
	if (input.externalId?.trim()) {
		getKindMap(indexes.linkByKind, "payment").set(
			input.externalId.trim(),
			input.id,
		);
	}
	if (input.clientMutationId?.trim()) {
		indexes.paymentByMutationId.set(input.clientMutationId.trim(), input.id);
	}
}

/** Наполняет индексы связей в памяти из снимка строк БД. */
export function applyHydratedSnapshotToIndexes(
	indexes: LinkGraphIndexes,
	snapshot: HydratedLinkSnapshot,
	fastExternalIdOnly: boolean,
): void {
	for (const row of snapshot.linkRows) {
		getKindMap(indexes.linkByKind, row.entityKind).set(
			row.sourceEntityId,
			row.targetEntityId,
		);
		if (row.naturalKey) {
			getKindMap(indexes.naturalByKind, row.entityKind).set(
				row.naturalKey,
				row.targetEntityId,
			);
		}
		if (row.entityKind === "unknown") {
			for (const prefix of EXTENDED_PREFIXES) {
				if (row.sourceEntityId.startsWith(`${prefix}:`)) {
					getExtendedMap(indexes, prefix).set(
						stripLinkPrefix(prefix, row.sourceEntityId),
						row.targetEntityId,
					);
				}
			}
		}
	}

	if (snapshot.clinicRows.length === 1 && snapshot.clinicRows[0]) {
		indexes.defaultClinicIdValue = snapshot.clinicRows[0].id;
	}
	for (const c of snapshot.clinicRows) {
		registerClinicInIndexes(indexes, { id: c.id, name: c.name, phone: c.phone });
	}
	for (const ch of snapshot.chairRows) {
		registerChairInIndexes(indexes, ch);
	}
	for (const u of snapshot.userRows) {
		registerDoctorInIndexes(indexes, {
			id: u.id,
			fullName: u.fullName,
			phone: u.phone,
			email: u.email,
			snils: u.snils,
		});
	}
	for (const s of snapshot.serviceRows) {
		registerServiceInIndexes(indexes, s);
	}
	for (const fg of snapshot.familyRows) {
		registerFamilyGroupInIndexes(indexes, {
			id: fg.id,
			name: fg.name ?? fg.groupName,
			groupName: fg.groupName,
		});
	}
	for (const p of snapshot.patientRows) {
		registerPatientInIndexes(indexes, fastExternalIdOnly, {
			id: p.id,
			fullName: p.fullName,
			phone: p.phone,
			birthDate: p.birthDate,
			externalId: readAdminString(p.administrativeProfile, "legacyExternalId"),
			cardNumber: readAdminString(p.administrativeProfile, "legacyCardNumber"),
		});
	}
	for (const a of snapshot.appointmentRows) {
		registerAppointmentInIndexes(indexes, {
			id: a.id,
			patientId: a.patientId,
			startsAt: a.startsAt,
		});
	}
	for (const v of snapshot.visitRows) {
		if (v.appointmentId) {
			indexes.visitByAppointmentId.set(v.appointmentId, v.id);
		}
	}
	for (const tp of snapshot.planRows) {
		registerTreatmentPlanInIndexes(indexes, {
			id: tp.id,
			patientId: tp.patientId,
			title: tp.title,
		});
	}
	for (const inv of snapshot.invoiceRows) {
		registerInvoiceInIndexes(indexes, {
			id: inv.id,
			patientId: inv.patientId,
			visitId: inv.visitId,
		});
	}
	for (const pay of snapshot.paymentRows) {
		if (pay.clientMutationId) {
			indexes.paymentByMutationId.set(pay.clientMutationId, pay.id);
		}
	}
}
