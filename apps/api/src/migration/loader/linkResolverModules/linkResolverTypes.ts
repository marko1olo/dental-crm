import type { MigrationEntityKind } from "@dental/shared";
import type { TenantDb } from "../../../db/rls.js";
import type { ExtendedLinkPrefix } from "../batchPipeline.js";

export interface PatientLinkLookupHint {
	ref?: string | null | undefined;
	externalId?: string | null | undefined;
	cardNumber?: string | null | undefined;
	phone?: string | null | undefined;
	fullName?: string | null | undefined;
	birthDate?: string | null | undefined;
}

export interface DoctorLinkLookupHint {
	ref?: string | null | undefined;
	externalId?: string | null | undefined;
	snils?: string | null | undefined;
	phone?: string | null | undefined;
	email?: string | null | undefined;
	fullName?: string | null | undefined;
}

export interface ResolvedPatientMatch {
	id: string;
	matchedBy:
		| "entity_link"
		| "natural_key"
		| "external_id"
		| "card_number"
		| "phone"
		| "fio_birthdate"
		| "unique_fio";
}

export interface ResolvedDoctorMatch {
	id: string;
	matchedBy:
		| "entity_link"
		| "natural_key"
		| "snils"
		| "phone"
		| "email"
		| "unique_fio";
}

export interface LinkResolverCreateOptions {
	fastExternalIdOnly?: boolean | undefined;
	pageSize?: number | undefined;
	existingTx?: TenantDb | undefined;
}

export interface RegisterClinicInput {
	id: string;
	name: string;
	phone?: string | null | undefined;
	externalId?: string | null | undefined;
}

export interface RegisterChairInput {
	id: string;
	clinicId: string | null;
	name: string;
}

export interface RegisterDoctorInput {
	id: string;
	fullName: string;
	snils?: string | null | undefined;
	phone?: string | null | undefined;
	email?: string | null | undefined;
	externalId?: string | null | undefined;
	naturalKey?: string | null | undefined;
}

export interface RegisterServiceInput {
	id: string;
	title: string;
	code?: string | null | undefined;
	order804nCode?: string | null | undefined;
	externalId?: string | null | undefined;
	naturalKey?: string | null | undefined;
}

export interface RegisterFamilyGroupInput {
	id: string;
	name: string;
	groupName?: string | null | undefined;
	externalId?: string | null | undefined;
}

export interface RegisterPatientInput {
	id: string;
	fullName: string;
	phone?: string | null | undefined;
	birthDate?: string | null | undefined;
	externalId?: string | null | undefined;
	cardNumber?: string | null | undefined;
	naturalKey?: string | null | undefined;
}

export interface RegisterAppointmentInput {
	id: string;
	patientId?: string | null | undefined;
	startsAt: Date;
	externalId?: string | null | undefined;
	naturalKey?: string | null | undefined;
}

export interface RegisterVisitInput {
	id: string;
	appointmentId?: string | null | undefined;
	externalId?: string | null | undefined;
	naturalKey?: string | null | undefined;
}

export interface RegisterTreatmentPlanInput {
	id: string;
	patientId: string;
	title: string;
	externalId?: string | null | undefined;
	naturalKey?: string | null | undefined;
}

export interface RegisterInvoiceInput {
	id: string;
	patientId?: string | null | undefined;
	visitId?: string | null | undefined;
	externalId?: string | null | undefined;
}

export interface RegisterPaymentInput {
	id: string;
	externalId?: string | null | undefined;
	clientMutationId?: string | null | undefined;
}

export interface ServiceLookupHint {
	ref?: string | null | undefined;
	code?: string | null | undefined;
	code804n?: string | null | undefined;
	title?: string | null | undefined;
}

export interface AppointmentLookupHint {
	ref?: string | null | undefined;
	patientId?: string | null | undefined;
	startsAt?: Date | null | undefined;
}

export interface VisitLookupHint {
	ref?: string | null | undefined;
	appointmentId?: string | null | undefined;
}

export interface TreatmentPlanLookupHint {
	ref?: string | null | undefined;
	patientId?: string | null | undefined;
	title?: string | null | undefined;
}

export type InvoiceLookupHint =
	| string
	| null
	| undefined
	| {
			ref?: string | null | undefined;
			patientId?: string | null | undefined;
			visitId?: string | null | undefined;
	  };

export interface PaymentLookupHint {
	ref?: string | null | undefined;
	clientMutationId?: string | null | undefined;
}

export interface HydratedEntityLinkRow {
	id: string;
	entityKind: MigrationEntityKind;
	sourceEntityId: string;
	naturalKey: string | null;
	targetEntityId: string;
}

export interface HydratedClinicRow {
	id: string;
	name: string;
	phone: string | null;
}

export interface HydratedChairRow {
	id: string;
	clinicId: string | null;
	name: string;
}

export interface HydratedDoctorRow {
	id: string;
	fullName: string;
	phone: string | null;
	email: string | null;
	snils: string | null;
}

export interface HydratedServiceRow {
	id: string;
	code: string | null;
	order804nCode: string | null;
	title: string;
}

export interface HydratedFamilyGroupRow {
	id: string;
	name: string | null;
	groupName: string;
}

export interface HydratedPatientRow {
	id: string;
	fullName: string;
	phone: string | null;
	birthDate: string | null;
	administrativeProfile: unknown;
}

export interface HydratedAppointmentRow {
	id: string;
	patientId: string | null;
	startsAt: Date;
}

export interface HydratedVisitRow {
	id: string;
	appointmentId: string | null;
}

export interface HydratedTreatmentPlanRow {
	id: string;
	patientId: string;
	title: string;
}

export interface HydratedInvoiceRow {
	id: string;
	patientId: string;
	visitId: string | null;
}

export interface HydratedPaymentRow {
	id: string;
	clientMutationId: string | null;
}

export interface HydratedLinkSnapshot {
	linkRows: HydratedEntityLinkRow[];
	clinicRows: HydratedClinicRow[];
	chairRows: HydratedChairRow[];
	userRows: HydratedDoctorRow[];
	serviceRows: HydratedServiceRow[];
	familyRows: HydratedFamilyGroupRow[];
	patientRows: HydratedPatientRow[];
	appointmentRows: HydratedAppointmentRow[];
	visitRows: HydratedVisitRow[];
	planRows: HydratedTreatmentPlanRow[];
	invoiceRows: HydratedInvoiceRow[];
	paymentRows: HydratedPaymentRow[];
}

export interface LinkGraphIndexes {
	linkByKind: Map<MigrationEntityKind, Map<string, string>>;
	naturalByKind: Map<MigrationEntityKind, Map<string, string>>;
	extendedLinks: Map<ExtendedLinkPrefix, Map<string, string>>;
	patientByLegacyExt: Map<string, string>;
	patientByCard: Map<string, string>;
	patientByPhone: Map<string, string>;
	patientByFioBirth: Map<string, string>;
	patientByUniqueFio: Map<string, string>;
	ambiguousPatientFios: Set<string>;
	doctorBySnils: Map<string, string>;
	doctorByPhone: Map<string, string>;
	doctorByEmail: Map<string, string>;
	doctorByUniqueFio: Map<string, string>;
	ambiguousDoctorFios: Set<string>;
	clinicByName: Map<string, string>;
	clinicByPhone: Map<string, string>;
	defaultClinicIdValue: string | null;
	chairByClinicAndName: Map<string, string>;
	chairByUniqueName: Map<string, string>;
	ambiguousChairNames: Set<string>;
	serviceByCode: Map<string, string>;
	serviceBy804n: Map<string, string>;
	serviceByUniqueTitle: Map<string, string>;
	ambiguousServiceTitles: Set<string>;
	familyGroupByName: Map<string, string>;
	appointmentByPatientStartsAt: Map<string, string>;
	visitByAppointmentId: Map<string, string>;
	planByPatientTitle: Map<string, string>;
	invoiceByPatientVisit: Map<string, string>;
	paymentByMutationId: Map<string, string>;
}
