/**
 * Многоключевой резолвер ссылок (D-03) между сущностями миграции 10..110.
 * Layer 2: Link Resolver Facade (strictly via `withTenantReadCtx` or explicit `tx`).
 */

import type { MigrationEntityKind } from "@dental/shared";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import type { ExtendedLinkPrefix } from "./batchPipeline.js";
import {
	applyHydratedSnapshotToIndexes,
	registerAppointmentInIndexes,
	registerInvoiceInIndexes,
	registerPaymentInIndexes,
	registerTreatmentPlanInIndexes,
	registerVisitInIndexes,
} from "./linkResolverModules/linkResolverIndexing.pure.js";
import {
	matchAppointmentIdInIndexes,
	matchChairIdInIndexes,
	matchClinicIdInIndexes,
	matchDoctorInIndexes,
	matchFamilyGroupIdInIndexes,
	matchInvoiceIdInIndexes,
	matchPatientInIndexes,
	matchPaymentIdInIndexes,
	matchServiceIdInIndexes,
	matchTreatmentPlanIdInIndexes,
	matchVisitIdInIndexes,
} from "./linkResolverModules/linkResolverMatchers.pure.js";
import {
	createEmptyLinkGraphIndexes,
	getExtendedMap,
} from "./linkResolverModules/linkResolverNormalization.pure.js";
import {
	DEFAULT_LINK_RESOLVER_PAGE_SIZE,
	loadHydratedLinkSnapshot,
} from "./linkResolverModules/linkResolverQueries.js";
import {
	registerChairInIndexes,
	registerClinicInIndexes,
	registerDoctorInIndexes,
	registerFamilyGroupInIndexes,
	registerPatientInIndexes,
	registerServiceInIndexes,
} from "./linkResolverModules/linkResolverRegisterCore.pure.js";
import type {
	AppointmentLookupHint,
	DoctorLinkLookupHint,
	InvoiceLookupHint,
	LinkResolverCreateOptions,
	PatientLinkLookupHint,
	PaymentLookupHint,
	RegisterAppointmentInput,
	RegisterChairInput,
	RegisterClinicInput,
	RegisterDoctorInput,
	RegisterFamilyGroupInput,
	RegisterInvoiceInput,
	RegisterPatientInput,
	RegisterPaymentInput,
	RegisterServiceInput,
	RegisterTreatmentPlanInput,
	RegisterVisitInput,
	ResolvedDoctorMatch,
	ResolvedPatientMatch,
	ServiceLookupHint,
	TreatmentPlanLookupHint,
	VisitLookupHint,
} from "./linkResolverModules/linkResolverTypes.js";

export type {
	DoctorLinkLookupHint,
	LinkResolverCreateOptions,
	PatientLinkLookupHint,
	ResolvedDoctorMatch,
	ResolvedPatientMatch,
} from "./linkResolverModules/linkResolverTypes.js";

export class MigrationLinkResolver {
	private readonly organizationId: string;
	private readonly sourceSystem: string;
	private readonly fastExternalIdOnly: boolean;
	private readonly pageSize: number;
	private readonly indexes = createEmptyLinkGraphIndexes();

	private constructor(
		organizationId: string,
		sourceSystem: string,
		options?: LinkResolverCreateOptions,
	) {
		this.organizationId = organizationId;
		this.sourceSystem = sourceSystem;
		this.fastExternalIdOnly = options?.fastExternalIdOnly ?? false;
		this.pageSize = options?.pageSize ?? DEFAULT_LINK_RESOLVER_PAGE_SIZE;
	}

	static async create(
		organizationId: string,
		sourceSystem: string,
		options?: LinkResolverCreateOptions,
	): Promise<MigrationLinkResolver> {
		const resolver = new MigrationLinkResolver(
			organizationId,
			sourceSystem,
			options,
		);
		await resolver.hydrate(options?.existingTx);
		return resolver;
	}

	/** Проверяет в памяти наличие хотя бы одной сохранённой ссылки без запроса к БД. */
	hasAnyEntityLink(
		entityKind: MigrationEntityKind,
		sourceEntityIds: readonly string[],
	): boolean {
		const map = this.indexes.linkByKind.get(entityKind);
		if (!map || map.size === 0) return false;
		for (const id of sourceEntityIds) {
			if (map.has(id)) return true;
		}
		return false;
	}

	private async hydrate(existingTx?: TenantDb): Promise<void> {
		const runHydrate = async (tx: TenantDb) => {
			const snapshot = await loadHydratedLinkSnapshot(
				tx,
				this.organizationId,
				this.sourceSystem,
				this.pageSize,
			);
			applyHydratedSnapshotToIndexes(
				this.indexes,
				snapshot,
				this.fastExternalIdOnly,
			);
		};
		if (existingTx) {
			await runHydrate(existingTx);
		} else {
			await withTenantReadCtx(this.organizationId, runHydrate);
		}
	}

	getDefaultClinicId(): string | null {
		return this.indexes.defaultClinicIdValue;
	}

	registerClinic(input: RegisterClinicInput): void {
		registerClinicInIndexes(this.indexes, input);
	}

	registerChair(input: RegisterChairInput): void {
		registerChairInIndexes(this.indexes, input);
	}

	registerDoctor(input: RegisterDoctorInput): void {
		registerDoctorInIndexes(this.indexes, input);
	}

	registerService(input: RegisterServiceInput): void {
		registerServiceInIndexes(this.indexes, input);
	}

	registerFamilyGroup(input: RegisterFamilyGroupInput): void {
		registerFamilyGroupInIndexes(this.indexes, input);
	}

	registerPatient(input: RegisterPatientInput): void {
		registerPatientInIndexes(this.indexes, this.fastExternalIdOnly, input);
	}

	registerAppointment(input: RegisterAppointmentInput): void {
		registerAppointmentInIndexes(this.indexes, input);
	}

	registerVisit(input: RegisterVisitInput): void {
		registerVisitInIndexes(this.indexes, this.fastExternalIdOnly, input);
	}

	registerTreatmentPlan(input: RegisterTreatmentPlanInput): void {
		registerTreatmentPlanInIndexes(this.indexes, input);
	}

	registerInvoice(input: RegisterInvoiceInput): void {
		registerInvoiceInIndexes(this.indexes, input);
	}

	registerPayment(input: RegisterPaymentInput): void {
		registerPaymentInIndexes(this.indexes, input);
	}

	/** 5-ключевой каскад поиска пациента (D-03): link -> card -> phone -> (fio+dob) -> unique fio. */
	resolvePatient(hint: PatientLinkLookupHint): ResolvedPatientMatch | null {
		return matchPatientInIndexes(this.indexes, hint);
	}

	resolveDoctor(hint: DoctorLinkLookupHint): ResolvedDoctorMatch | null {
		return matchDoctorInIndexes(this.indexes, hint);
	}

	resolveClinicId(ref: string | null | undefined): string | null {
		return matchClinicIdInIndexes(this.indexes, ref);
	}

	resolveChairId(
		ref: string | null | undefined,
		clinicId?: string | null | undefined,
	): string | null {
		return matchChairIdInIndexes(this.indexes, ref, clinicId);
	}

	resolveServiceId(hint: ServiceLookupHint): string | null {
		return matchServiceIdInIndexes(this.indexes, hint);
	}

	resolveFamilyGroupId(ref: string | null | undefined): string | null {
		return matchFamilyGroupIdInIndexes(this.indexes, ref);
	}

	resolveAppointmentId(hint: AppointmentLookupHint): string | null {
		return matchAppointmentIdInIndexes(this.indexes, hint);
	}

	resolveVisitId(hint: VisitLookupHint): string | null {
		return matchVisitIdInIndexes(this.indexes, hint);
	}

	resolveTreatmentPlanId(hint: TreatmentPlanLookupHint): string | null {
		return matchTreatmentPlanIdInIndexes(this.indexes, hint);
	}

	resolveInvoiceId(refOrHint: InvoiceLookupHint): string | null {
		return matchInvoiceIdInIndexes(this.indexes, refOrHint);
	}

	resolvePaymentId(hint: PaymentLookupHint): string | null {
		return matchPaymentIdInIndexes(this.indexes, hint);
	}

	getExtendedLinkMap(prefix: ExtendedLinkPrefix): Map<string, string> {
		return getExtendedMap(this.indexes, prefix);
	}
}
