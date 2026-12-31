/**
 * apps/api/src/services/sync/outboxUpcasterRegistry.ts
 *
 * Outbox Schema Evolution & Server Upcaster Registry (BE-01 / P0-4).
 *
 * Executes a deterministic chain of pure payload upcasters (`v1 -> v2 -> ... -> targetVersion`)
 * BEFORE `.strict()` Zod schema validation in the SyncGateway handler.
 * Guarantees that offline mutations recorded on older tablet/desktop builds (`v2.4`) never crash
 * with HTTP 400 after an overnight `.exe`/server upgrade (`v2.5`), and routes genuinely unrecoverable
 * payloads into explicit `"quarantined"` status with zero silent data loss.
 */

import {
	CURRENT_OUTBOX_SCHEMA_VERSION,
	LEGACY_OUTBOX_SCHEMA_VERSION,
	type SyncMutationEntityKind,
	type SyncMutationEnvelope,
	isValidFdiToothNumber,
	patientAdministrativeProfileBaseSchema,
	resolveEnvelopeSchemaVersion,
	rubToKopecks,
} from "@dental/shared";
import { sanitizeZodIssuesToFieldErrors, type ApiFieldIssue } from "@dental/shared/errors";
import { z } from "zod";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("outboxUpcasterRegistry");

export type SyncUpcasterEntityKind = SyncMutationEntityKind | "invoice" | "tooth_state";

export const SUPPORTED_UPCASTER_ENTITY_KINDS: readonly SyncUpcasterEntityKind[] = [
	"visit",
	"visit_diary",
	"odontogram_state",
	"tooth_state",
	"payment",
	"patient",
	"appointment",
	"patient_invoice",
	"invoice",
	"treatment_item",
	"clinical_task",
	"patient_administrative_profile",
] as const;

export interface OutboxUpcasterContext {
	readonly entityKind: SyncUpcasterEntityKind;
	readonly entityId?: string | undefined;
	readonly clientAppVersion?: string | undefined;
}

export type OutboxPayloadUpcasterFn = (
	payload: Readonly<Record<string, unknown>>,
	context: OutboxUpcasterContext,
) => Record<string, unknown>;

export interface OutboxUpcasterRegistration {
	readonly entityKind: SyncUpcasterEntityKind;
	readonly fromVersion: number;
	readonly toVersion: number;
	readonly description: string;
	readonly upcast: OutboxPayloadUpcasterFn;
}

export interface OutboxUpcastSuccess {
	readonly ok: true;
	readonly fromVersion: number;
	readonly toVersion: number;
	readonly appliedSteps: readonly string[];
	readonly payload: Record<string, unknown>;
}

export interface OutboxUpcastQuarantine {
	readonly ok: false;
	readonly quarantine: true;
	readonly errorCode:
		| "OUTBOX_INVALID_PAYLOAD_OBJECT"
		| "OUTBOX_FUTURE_SCHEMA_VERSION"
		| "OUTBOX_UPCASTER_EXECUTION_FAILED"
		| "OUTBOX_SCHEMA_VALIDATION_FAILED"
		| "OUTBOX_UPCAST_CYCLE_GUARD";
	readonly errorMessage: string;
	readonly failedAtVersion: number;
	readonly issues?: readonly ApiFieldIssue[] | undefined;
}

export type OutboxUpcastOutcome = OutboxUpcastSuccess | OutboxUpcastQuarantine;

export interface OutboxEnvelopeUpcastSuccess {
	readonly ok: true;
	readonly fromVersion: number;
	readonly toVersion: number;
	readonly appliedSteps: readonly string[];
	readonly mutation: SyncMutationEnvelope;
}

export type OutboxEnvelopeUpcastOutcome =
	| OutboxEnvelopeUpcastSuccess
	| OutboxUpcastQuarantine;

const MAX_UPCAST_HOPS = 20;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSupportedUpcasterEntityKind(value: string): value is SyncUpcasterEntityKind {
	return SUPPORTED_UPCASTER_ENTITY_KINDS.some((k) => k === value);
}

function normalizeSurfacesToken(raw: unknown): string[] | undefined {
	if (Array.isArray(raw)) {
		const cleaned = raw
			.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
			.map((item) => item.trim().toUpperCase());
		return cleaned.length > 0 ? Array.from(new Set(cleaned)) : undefined;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim().toUpperCase();
		if (!trimmed) return undefined;
		if (/^[MODVLPB]+$/.test(trimmed)) {
			return Array.from(new Set(trimmed.split("")));
		}
		const parts = trimmed
			.split(/[\s,;/+-]+/)
			.map((part) => part.trim())
			.filter(Boolean);
		return parts.length > 0 ? Array.from(new Set(parts)) : undefined;
	}
	return undefined;
}

function toFiniteNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) {
		return value;
	}
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value.trim());
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * Deterministic registry of versioned outbox payload upcasters and target `.strict()` Zod schemas.
 */
export class OutboxUpcasterRegistry {
	private readonly stepsByEntity: Partial<
		Record<SyncUpcasterEntityKind, Record<number, OutboxUpcasterRegistration>>
	> = {};

	private readonly validatorsByEntity: Partial<
		Record<
			SyncUpcasterEntityKind,
			{ readonly version: number; readonly schema: z.ZodType<Record<string, unknown>> }
		>
	> = {};

	public listRegisteredEntityKinds(): SyncUpcasterEntityKind[] {
		const kinds = new Set<SyncUpcasterEntityKind>();
		for (const key of Object.keys(this.stepsByEntity)) {
			if (isSupportedUpcasterEntityKind(key)) kinds.add(key);
		}
		for (const key of Object.keys(this.validatorsByEntity)) {
			if (isSupportedUpcasterEntityKind(key)) kinds.add(key);
		}
		return Array.from(kinds);
	}

	/**
	 * Registers a pure `fromVersion -> toVersion` upcaster step.
	 * Enforces monotonic `toVersion > fromVersion` and prevents duplicate registrations.
	 */
	public registerUpcaster(step: OutboxUpcasterRegistration): this {
		if (!Number.isInteger(step.fromVersion) || step.fromVersion < 1) {
			throw new Error(`Invalid upcaster fromVersion: ${step.fromVersion}`);
		}
		if (!Number.isInteger(step.toVersion) || step.toVersion <= step.fromVersion) {
			throw new Error(
				`Upcaster toVersion (${step.toVersion}) must be strictly greater than fromVersion (${step.fromVersion})`,
			);
		}

		let entitySteps = this.stepsByEntity[step.entityKind];
		if (!entitySteps) {
			entitySteps = {};
			this.stepsByEntity[step.entityKind] = entitySteps;
		}
		if (Object.prototype.hasOwnProperty.call(entitySteps, step.fromVersion)) {
			throw new Error(
				`Duplicate upcaster registration for ${step.entityKind} at v${step.fromVersion}`,
			);
		}
		entitySteps[step.fromVersion] = step;
		return this;
	}

	/**
	 * Registers the canonical `.strict()` Zod validator for the latest schema version of an entity.
	 */
	public registerStrictValidator(
		entityKind: SyncUpcasterEntityKind,
		targetVersion: number,
		schema: z.ZodType<Record<string, unknown>>,
	): this {
		if (!Number.isInteger(targetVersion) || targetVersion < 1) {
			throw new Error(`Invalid target schema version: ${targetVersion}`);
		}
		this.validatorsByEntity[entityKind] = { version: targetVersion, schema };
		return this;
	}

	public getTargetVersion(entityKind: SyncUpcasterEntityKind): number {
		const validatorEntry = this.validatorsByEntity[entityKind];
		if (validatorEntry) {
			return validatorEntry.version;
		}
		const steps = this.stepsByEntity[entityKind];
		if (!steps) {
			return CURRENT_OUTBOX_SCHEMA_VERSION;
		}
		const values = Object.values(steps);
		if (values.length === 0) {
			return CURRENT_OUTBOX_SCHEMA_VERSION;
		}
		let maxVer = LEGACY_OUTBOX_SCHEMA_VERSION;
		for (const step of values) {
			if (step.toVersion > maxVer) {
				maxVer = step.toVersion;
			}
		}
		return maxVer;
	}

	/**
	 * Runs the chain of registered upcasters (`fromVersion -> ... -> targetVersion`)
	 * and then validates the resulting payload against the registered `.strict()` Zod schema.
	 */
	public upcastPayload(
		entityKind: SyncUpcasterEntityKind,
		fromVersion: number,
		rawPayload: unknown,
		context?: Omit<OutboxUpcasterContext, "entityKind">,
	): OutboxUpcastOutcome {
		if (!isPlainRecord(rawPayload)) {
			return {
				ok: false,
				quarantine: true,
				errorCode: "OUTBOX_INVALID_PAYLOAD_OBJECT",
				errorMessage: "Outbox payload must be a plain JSON object",
				failedAtVersion: fromVersion,
			};
		}

		const safeFromVersion =
			Number.isInteger(fromVersion) && fromVersion >= 1
				? fromVersion
				: LEGACY_OUTBOX_SCHEMA_VERSION;
		const targetVersion = this.getTargetVersion(entityKind);

		if (safeFromVersion > targetVersion) {
			return {
				ok: false,
				quarantine: true,
				errorCode: "OUTBOX_FUTURE_SCHEMA_VERSION",
				errorMessage: `Payload schema version v${safeFromVersion} is newer than server supported v${targetVersion} for ${entityKind}`,
				failedAtVersion: safeFromVersion,
			};
		}

		let currentVersion = safeFromVersion;
		let currentPayload: Record<string, unknown> = { ...rawPayload };
		const appliedSteps: string[] = [];
		const entitySteps = this.stepsByEntity[entityKind];

		let hops = 0;
		while (currentVersion < targetVersion) {
			if (hops >= MAX_UPCAST_HOPS) {
				return {
					ok: false,
					quarantine: true,
					errorCode: "OUTBOX_UPCAST_CYCLE_GUARD",
					errorMessage: `Exceeded maximum upcaster hops (${MAX_UPCAST_HOPS}) for ${entityKind}`,
					failedAtVersion: currentVersion,
				};
			}

			const step = entitySteps?.[currentVersion];
			if (!step) {
				break;
			}

			try {
				const nextPayload = step.upcast(currentPayload, {
					entityKind,
					entityId: context?.entityId,
					clientAppVersion: context?.clientAppVersion,
				});
				if (!isPlainRecord(nextPayload)) {
					return {
						ok: false,
						quarantine: true,
						errorCode: "OUTBOX_UPCASTER_EXECUTION_FAILED",
						errorMessage: `Upcaster ${step.description} returned a non-object payload`,
						failedAtVersion: currentVersion,
					};
				}
				currentPayload = nextPayload;
				appliedSteps.push(`v${step.fromVersion}->v${step.toVersion}:${step.description}`);
				currentVersion = step.toVersion;
				hops++;
			} catch (err: unknown) {
				logger.warn(
					{ err: safeLogError(err), entityKind, fromVersion: currentVersion },
					"[OutboxUpcasterRegistry] Upcaster execution failed, quarantining payload",
				);
				return {
					ok: false,
					quarantine: true,
					errorCode: "OUTBOX_UPCASTER_EXECUTION_FAILED",
					errorMessage:
						err instanceof Error
							? err.message
							: `Failed to upcast ${entityKind} from v${currentVersion}`,
					failedAtVersion: currentVersion,
				};
			}
		}

		const validatorEntry = this.validatorsByEntity[entityKind];
		if (validatorEntry) {
			const validated = validatorEntry.schema.safeParse(currentPayload);
			if (!validated.success) {
				const sanitized = sanitizeZodIssuesToFieldErrors(validated.error);
				return {
					ok: false,
					quarantine: true,
					errorCode: "OUTBOX_SCHEMA_VALIDATION_FAILED",
					errorMessage: `Strict v${validatorEntry.version} schema validation failed for ${entityKind}: ${sanitized.issues.map((i) => `${i.path}: ${i.message}`).join("; ") || "invalid payload"}`,
					failedAtVersion: currentVersion,
					issues: sanitized.issues,
				};
			}
			currentPayload = validated.data;
		}

		return {
			ok: true,
			fromVersion: safeFromVersion,
			toVersion: currentVersion,
			appliedSteps,
			payload: currentPayload,
		};
	}

	/**
	 * Purely upgrades a `SyncMutationEnvelope` payload to the current server schema version.
	 */
	public upcastMutationEnvelope(
		mutation: SyncMutationEnvelope,
	): OutboxEnvelopeUpcastOutcome {
		const fromVersion = resolveEnvelopeSchemaVersion(mutation);
		const outcome = this.upcastPayload(mutation.entityKind, fromVersion, mutation.payload, {
			entityId: mutation.entityId,
			clientAppVersion: mutation.clientAppVersion,
		});
		if (!outcome.ok) {
			return outcome;
		}
		return {
			ok: true,
			fromVersion: outcome.fromVersion,
			toVersion: outcome.toVersion,
			appliedSteps: outcome.appliedSteps,
			mutation: {
				...mutation,
				payloadSchemaVersion: outcome.toVersion,
				payload: outcome.payload,
			},
		};
	}
}

// ============================================================================
// STRICT V2 PAYLOAD SCHEMAS FOR CORE CLINICAL & FINANCIAL ENTITIES
// ============================================================================

const ALLOWED_OUTBOX_PAYMENT_METHODS = new Set<string>([
	"cash",
	"card",
	"bank_transfer",
	"online",
	"sbp",
	"deposit",
	"family_wallet",
	"insurance",
	"split",
	"certificate",
	"loyalty",
	"warranty",
	"other",
]);

const ISO_4217_CURRENCY_CODE_RE = /^[A-Z]{3}$/;

let cachedIso4217Currencies: ReadonlySet<string> | null = null;

function getIso4217CurrencySet(): ReadonlySet<string> {
	if (cachedIso4217Currencies) return cachedIso4217Currencies;
	const supported =
		typeof Intl.supportedValuesOf === "function"
			? Intl.supportedValuesOf("currency")
			: [];
	cachedIso4217Currencies = new Set(supported.map((code) => code.toUpperCase()));
	return cachedIso4217Currencies;
}

export function isValidOutboxPaymentMethod(raw: unknown): raw is string {
	if (typeof raw !== "string") return false;
	const normalized = raw.trim().toLowerCase();
	return normalized.length > 0 && ALLOWED_OUTBOX_PAYMENT_METHODS.has(normalized);
}

export function isValidOutboxCurrencyCode(raw: unknown): raw is string {
	if (typeof raw !== "string") return false;
	const trimmed = raw.trim();
	if (!ISO_4217_CURRENCY_CODE_RE.test(trimmed)) return false;
	const supported = getIso4217CurrencySet();
	return supported.size === 0 ? true : supported.has(trimmed);
}

const outboxPaymentMethodSchema = z
	.string()
	.min(1)
	.refine((val) => isValidOutboxPaymentMethod(val), {
		message: "Unsupported paymentMethod in outbox payload",
	});

const outboxCurrencyCodeSchema = z
	.string()
	.min(3)
	.max(3)
	.refine((val) => isValidOutboxCurrencyCode(val), {
		message: "currencyCode must be a valid ISO-4217 currency code (e.g. RUB)",
	});

const integerKopecksFieldSchema = z.union([
	z.number().int().nonnegative(),
	z.string().regex(/^\d+$/, "Kopecks string must contain non-negative integer digits"),
]);

export const visitOutboxPayloadV2Schema = z
	.object({
		organizationId: z.string().min(1).optional(),
		patientId: z.string().min(1).optional(),
		doctorId: z.string().min(1).optional(),
		visitId: z.string().min(1).optional(),
		appointmentId: z.string().min(1).optional(),
		complaints: z.string().optional(),
		anamnesis: z.string().optional(),
		objective: z.string().optional(),
		statusLocalis: z.string().optional(),
		diagnosisIcd10: z.string().optional(),
		diagnosisTooth: z.string().optional(),
		diagnosis: z.string().optional(),
		treatmentNotes: z.string().optional(),
		treatmentDescription: z.string().optional(),
		clinicalNotes: z.string().optional(),
		recommendations: z.string().optional(),
		complications: z.string().optional(),
		comorbidities: z.string().optional(),
		content: z.string().optional(),
		status: z.string().optional(),
		toothNotation: z.enum(["fdi", "universal", "palmer"]).optional(),
		updatedAt: z.string().optional(),
		diaryData: z.record(z.string(), z.unknown()).optional(),
		schemaMigratedFrom: z.number().int().positive().optional(),
	})
	.strict();

export const odontogramOutboxPayloadV2Schema = z
	.object({
		organizationId: z.string().min(1).optional(),
		patientId: z.string().min(1).optional(),
		visitId: z.string().min(1).optional(),
		toothNumber: z
			.number()
			.int()
			.refine((val) => isValidFdiToothNumber(val), {
				message: "toothNumber must be a canonical FDI tooth number (11-48 or 51-85)",
			})
			.optional(),
		state: z.string().min(1).optional(),
		surfaces: z.array(z.string().min(1)).optional(),
		notes: z.string().nullable().optional(),
		clinicalData: z.record(z.string(), z.unknown()).optional(),
		canalMeasurements: z.record(z.string(), z.unknown()).optional(),
		teeth: z
			.union([
				z.array(z.record(z.string(), z.unknown())),
				z.record(z.string(), z.record(z.string(), z.union([z.string(), z.null()]))),
			])
			.optional(),
		updatedAt: z.string().optional(),
		schemaMigratedFrom: z.number().int().positive().optional(),
	})
	.strict();

export const paymentOutboxPayloadV2Schema = z
	.object({
		organizationId: z.string().min(1).optional(),
		patientId: z.string().min(1).optional(),
		visitId: z.string().min(1).optional(),
		invoiceId: z.string().min(1).optional(),
		parentPaymentId: z.string().min(1).optional(),
		documentId: z.string().min(1).optional(),
		amountKopecks: integerKopecksFieldSchema,
		paymentMethod: outboxPaymentMethodSchema,
		currencyCode: outboxCurrencyCodeSchema.optional(),
		cashboxId: z.string().min(1).optional(),
		fiscalSign: z.string().optional(),
		fiscalReceiptNumber: z.string().max(128).optional(),
		fiscalReceiptIssuedAt: z.string().max(64).optional(),
		isFiscalized: z.boolean().optional(),
		isRefund: z.boolean().optional(),
		action: z.string().optional(),
		status: z.string().optional(),
		payerFullName: z.string().optional(),
		notes: z.string().optional(),
		note: z.string().optional(),
		updatedAt: z.string().optional(),
		schemaMigratedFrom: z.number().int().positive().optional(),
	})
	.strict();

export const patientOutboxPayloadV2Schema = z
	.object({
		organizationId: z.string().min(1).optional(),
		fullName: z.string().min(1).optional(),
		givenName: z.string().optional(),
		familyName: z.string().optional(),
		middleName: z.string().optional(),
		phone: z.string().optional(),
		email: z.string().optional(),
		address: z.string().optional(),
		birthDate: z.string().optional(),
		preferredLocale: z.string().optional(),
		notes: z.string().optional(),
		allergies: z.array(z.string()).optional(),
		stopFactors: z.array(z.string()).optional(),
		status: z.string().optional(),
		updatedAt: z.string().optional(),
		schemaMigratedFrom: z.number().int().positive().optional(),
	})
	.strict();

export const appointmentOutboxPayloadV2Schema = z
	.object({
		organizationId: z.string().min(1).optional(),
		patientId: z.string().min(1).optional(),
		doctorId: z.string().min(1).optional(),
		doctorUserId: z.string().min(1).optional(),
		assistantUserId: z.string().min(1).optional(),
		chairId: z.string().min(1).optional(),
		scheduledAt: z.string().min(1).optional(),
		startsAt: z.string().min(1).optional(),
		endsAt: z.string().min(1).optional(),
		date: z.string().optional(),
		startTime: z.string().optional(),
		endTime: z.string().optional(),
		durationMinutes: z.number().int().positive().optional(),
		serviceTitle: z.string().optional(),
		reason: z.string().optional(),
		comment: z.string().optional(),
		status: z.string().optional(),
		isOverbooking: z.boolean().optional(),
		notes: z.string().optional(),
		updatedAt: z.string().optional(),
		schemaMigratedFrom: z.number().int().positive().optional(),
	})
	.strict();

export const patientInvoiceOutboxPayloadV2Schema = z
	.object({
		organizationId: z.string().min(1).optional(),
		clinicId: z.string().min(1).optional(),
		patientId: z.string().min(1).optional(),
		treatmentPlanId: z.string().min(1).optional(),
		visitId: z.string().min(1).optional(),
		totalPriceKopecks: integerKopecksFieldSchema.optional(),
		amountKopecks: integerKopecksFieldSchema.optional(),
		currencyCode: outboxCurrencyCodeSchema.optional(),
		status: z.string().min(1).optional(),
		issuedAt: z.string().optional(),
		paidAt: z.string().optional(),
		notes: z.string().optional(),
		updatedAt: z.string().optional(),
		schemaMigratedFrom: z.number().int().positive().optional(),
	})
	.strict();

export const treatmentItemOutboxPayloadV2Schema = z
	.object({
		organizationId: z.string().min(1).optional(),
		patientId: z.string().min(1).optional(),
		visitId: z.string().min(1).nullable().optional(),
		treatmentPlanId: z.string().min(1).nullable().optional(),
		treatmentPlanItemId: z.string().min(1).nullable().optional(),
		invoiceId: z.string().min(1).nullable().optional(),
		serviceId: z.string().min(1).nullable().optional(),
		toothCode: z.string().nullable().optional(),
		title: z.string().min(1).optional(),
		quantity: z.union([z.number().positive(), z.string().min(1)]).optional(),
		priceKopecks: integerKopecksFieldSchema.optional(),
		unitPriceKopecks: integerKopecksFieldSchema.optional(),
		discountKopecks: integerKopecksFieldSchema.optional(),
		status: z
			.enum(["proposed", "approved", "in_progress", "completed", "cancelled"])
			.optional(),
		plannedDoctorUserId: z.string().min(1).nullable().optional(),
		plannedChairId: z.string().min(1).nullable().optional(),
		notes: z.string().nullable().optional(),
		updatedAt: z.string().optional(),
		schemaMigratedFrom: z.number().int().positive().optional(),
	})
	.strict();

export const clinicalTaskOutboxPayloadV2Schema = z
	.object({
		organizationId: z.string().min(1).optional(),
		patientId: z.string().min(1).optional(),
		treatmentPlanId: z.string().min(1).nullable().optional(),
		assignedDoctorId: z.string().min(1).nullable().optional(),
		taskType: z.string().min(1).optional(),
		status: z.enum(["pending", "in_progress", "completed", "cancelled"]).optional(),
		title: z.string().min(1).optional(),
		description: z.string().nullable().optional(),
		dueAt: z.string().nullable().optional(),
		completedAt: z.string().nullable().optional(),
		updatedAt: z.string().optional(),
		schemaMigratedFrom: z.number().int().positive().optional(),
	})
	.strict();

export const patientAdminProfileOutboxPayloadV2Schema =
	patientAdministrativeProfileBaseSchema
		.partial()
		.extend({
			id: z.string().min(1).optional(),
			patientId: z.string().min(1).optional(),
			organizationId: z.string().min(1).optional(),
			updatedAt: z.string().optional(),
			createdAt: z.string().optional(),
			version: z.number().int().nonnegative().optional(),
			administrativeProfile: patientAdministrativeProfileBaseSchema.partial().optional(),
			preferredLocale: z.string().optional(),
			schemaMigratedFrom: z.number().int().positive().optional(),
		})
		.strict();

// ============================================================================
// BUILT-IN V1 -> V2 UPCASTERS
// ============================================================================

function upcastVisitV1ToV2(payload: Readonly<Record<string, unknown>>): Record<string, unknown> {
	const next: Record<string, unknown> = { ...payload };

	if ("complaint" in next && next.complaints === undefined) {
		next.complaints = next.complaint;
	}
	delete next.complaint;

	if ("notes" in next && next.treatmentNotes === undefined) {
		next.treatmentNotes = next.notes;
	}
	delete next.notes;

	if ("diaryText" in next && next.clinicalNotes === undefined) {
		next.clinicalNotes = next.diaryText;
	}
	delete next.diaryText;

	if ("icd10" in next && next.diagnosisIcd10 === undefined) {
		next.diagnosisIcd10 = next.icd10;
	}
	delete next.icd10;

	if (next.toothNotation === undefined) {
		next.toothNotation = "fdi";
	}
	next.schemaMigratedFrom = LEGACY_OUTBOX_SCHEMA_VERSION;
	return next;
}

function upcastOdontogramV1ToV2(
	payload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...payload };

	const legacyTooth = next.tooth ?? next.tooth_id;
	if (legacyTooth !== undefined && next.toothNumber === undefined) {
		const parsedTooth = toFiniteNumber(legacyTooth);
		if (parsedTooth !== null) {
			next.toothNumber = parsedTooth;
		}
	}
	delete next.tooth;
	delete next.tooth_id;

	if ("condition" in next && next.state === undefined) {
		next.state = next.condition;
	}
	delete next.condition;

	if ("statusCode" in next && next.state === undefined) {
		next.state = next.statusCode;
	}
	delete next.statusCode;

	if ("surface" in next && next.surfaces === undefined) {
		const normalizedSurfaces = normalizeSurfacesToken(next.surface);
		if (normalizedSurfaces) {
			next.surfaces = normalizedSurfaces;
		}
	}
	delete next.surface;

	if (next.surfaces !== undefined && !Array.isArray(next.surfaces)) {
		const normalized = normalizeSurfacesToken(next.surfaces);
		if (normalized) {
			next.surfaces = normalized;
		} else {
			delete next.surfaces;
		}
	}

	next.schemaMigratedFrom = LEGACY_OUTBOX_SCHEMA_VERSION;
	return next;
}

function upcastPaymentV1ToV2(payload: Readonly<Record<string, unknown>>): Record<string, unknown> {
	const next: Record<string, unknown> = { ...payload };

	if (next.amountKopecks === undefined) {
		const legacyKopecks = toFiniteNumber(next.totalKopecks);
		if (legacyKopecks !== null) {
			next.amountKopecks = Math.round(legacyKopecks);
		} else {
			const legacyRub = toFiniteNumber(next.amountRub ?? next.totalRub);
			if (legacyRub !== null) {
				next.amountKopecks = rubToKopecks(legacyRub);
			}
		}
	}
	// Legacy offline refunds could encode signed negative kopecks (-15000);
	// canonical v2 stores non-negative integer kopecks + explicit isRefund flag.
	// If caller explicitly sets isRefund: false on a negative amount, keep it negative so strict v2 quarantines the contradiction.
	const signedAmount = toFiniteNumber(next.amountKopecks);
	if (signedAmount !== null && signedAmount < 0 && next.isRefund !== false) {
		next.amountKopecks = Math.abs(Math.round(signedAmount));
		next.isRefund = true;
	}
	delete next.totalKopecks;
	delete next.amountRub;
	delete next.totalRub;

	if (next.paymentMethod === undefined) {
		if ("paymentType" in next) {
			next.paymentMethod = next.paymentType;
		} else if ("method" in next) {
			next.paymentMethod = next.method;
		}
	}
	delete next.paymentType;
	delete next.method;

	const hadCurrencyField = "currency" in payload || "currencyCode" in payload;
	if ("currency" in next && next.currencyCode === undefined) {
		if (typeof next.currency === "string" && /^[a-zA-Z]{3}$/.test(next.currency.trim())) {
			next.currencyCode = next.currency.trim().toUpperCase();
		} else {
			next.currencyCode = next.currency;
		}
		delete next.currency;
	} else if ("currency" in next) {
		delete next.currency;
	}

	if (!hadCurrencyField && next.currencyCode === undefined) {
		next.currencyCode = "RUB";
	}
	next.schemaMigratedFrom = LEGACY_OUTBOX_SCHEMA_VERSION;
	return next;
}

function upcastPatientV1ToV2(payload: Readonly<Record<string, unknown>>): Record<string, unknown> {
	const next: Record<string, unknown> = { ...payload };

	if (next.fullName === undefined) {
		if (typeof next.fio === "string" && next.fio.trim().length > 0) {
			next.fullName = next.fio.trim();
		} else if (typeof next.name === "string" && next.name.trim().length > 0) {
			next.fullName = next.name.trim();
		}
	}
	delete next.fio;
	delete next.name;

	if ("preferred_locale" in next && next.preferredLocale === undefined) {
		next.preferredLocale = next.preferred_locale;
	}
	delete next.preferred_locale;

	next.schemaMigratedFrom = LEGACY_OUTBOX_SCHEMA_VERSION;
	return next;
}

function upcastAppointmentV1ToV2(
	payload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...payload };

	if (
		next.scheduledAt === undefined &&
		typeof next.date === "string" &&
		typeof next.startTime === "string" &&
		next.date.trim().length > 0 &&
		next.startTime.trim().length > 0
	) {
		next.scheduledAt = `${next.date.trim()}T${next.startTime.trim()}:00`;
	}

	if ("duration" in next && next.durationMinutes === undefined) {
		const dur = toFiniteNumber(next.duration);
		if (dur !== null) {
			next.durationMinutes = Math.round(dur);
		}
	}
	delete next.duration;

	next.schemaMigratedFrom = LEGACY_OUTBOX_SCHEMA_VERSION;
	return next;
}

function upcastPatientInvoiceV1ToV2(
	payload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...payload };

	if (next.totalPriceKopecks === undefined) {
		const legacyKopecks = toFiniteNumber(next.totalKopecks ?? next.amountKopecks);
		if (legacyKopecks !== null) {
			next.totalPriceKopecks = Math.round(legacyKopecks);
		} else {
			const legacyRub = toFiniteNumber(
				next.totalAmountRub ?? next.totalRub ?? next.amountRub,
			);
			if (legacyRub !== null) {
				next.totalPriceKopecks = rubToKopecks(legacyRub);
			}
		}
	}
	delete next.totalKopecks;
	delete next.totalAmountRub;
	delete next.totalRub;
	delete next.amountRub;

	const hadCurrencyField = "currency" in payload || "currencyCode" in payload;
	if ("currency" in next && next.currencyCode === undefined) {
		if (typeof next.currency === "string" && /^[a-zA-Z]{3}$/.test(next.currency.trim())) {
			next.currencyCode = next.currency.trim().toUpperCase();
		} else {
			next.currencyCode = next.currency;
		}
	}
	delete next.currency;

	if (!hadCurrencyField && next.currencyCode === undefined) {
		next.currencyCode = "RUB";
	}
	next.schemaMigratedFrom = LEGACY_OUTBOX_SCHEMA_VERSION;
	return next;
}

function upcastTreatmentItemV1ToV2(
	payload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...payload };

	if ("name" in next && next.title === undefined && typeof next.name === "string") {
		next.title = next.name;
	}
	delete next.name;

	if (next.toothCode === undefined) {
		const legacyTooth = next.tooth ?? next.toothNumber;
		if (typeof legacyTooth === "number" && Number.isFinite(legacyTooth)) {
			next.toothCode = String(Math.trunc(legacyTooth));
		} else if (typeof legacyTooth === "string" && legacyTooth.trim().length > 0) {
			next.toothCode = legacyTooth.trim();
		}
	}
	delete next.tooth;
	delete next.toothNumber;

	if (next.priceKopecks === undefined) {
		const legacyRub = toFiniteNumber(next.priceRub);
		if (legacyRub !== null) {
			next.priceKopecks = rubToKopecks(legacyRub);
		}
	}
	delete next.priceRub;

	if (next.unitPriceKopecks === undefined) {
		const legacyUnitRub = toFiniteNumber(next.unitPriceRub);
		if (legacyUnitRub !== null) {
			next.unitPriceKopecks = rubToKopecks(legacyUnitRub);
		}
	}
	delete next.unitPriceRub;

	if (next.discountKopecks === undefined) {
		const legacyDiscRub = toFiniteNumber(next.discountRub);
		if (legacyDiscRub !== null) {
			next.discountKopecks = rubToKopecks(legacyDiscRub);
		}
	}
	delete next.discountRub;

	next.schemaMigratedFrom = LEGACY_OUTBOX_SCHEMA_VERSION;
	return next;
}

function upcastClinicalTaskV1ToV2(
	payload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...payload };

	if ("type" in next && next.taskType === undefined && typeof next.type === "string") {
		next.taskType = next.type;
	}
	delete next.type;

	if ("summary" in next && next.title === undefined && typeof next.summary === "string") {
		next.title = next.summary;
	}
	delete next.summary;

	if ("dueDate" in next && next.dueAt === undefined && typeof next.dueDate === "string") {
		next.dueAt = next.dueDate;
	}
	delete next.dueDate;

	if ("doctorId" in next && next.assignedDoctorId === undefined && typeof next.doctorId === "string") {
		next.assignedDoctorId = next.doctorId;
	}
	delete next.doctorId;

	next.schemaMigratedFrom = LEGACY_OUTBOX_SCHEMA_VERSION;
	return next;
}

function upcastPatientAdminProfileV1ToV2(
	payload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...payload };

	if ("preferred_locale" in next && next.preferredLocale === undefined) {
		next.preferredLocale = next.preferred_locale;
	}
	delete next.preferred_locale;

	if ("lead_source" in next && next.leadSource === undefined) {
		next.leadSource = next.lead_source;
	}
	delete next.lead_source;

	if ("preferred_appointment_start" in next && next.preferredAppointmentStart === undefined) {
		next.preferredAppointmentStart = next.preferred_appointment_start;
	}
	delete next.preferred_appointment_start;

	if ("preferred_appointment_end" in next && next.preferredAppointmentEnd === undefined) {
		next.preferredAppointmentEnd = next.preferred_appointment_end;
	}
	delete next.preferred_appointment_end;

	next.schemaMigratedFrom = LEGACY_OUTBOX_SCHEMA_VERSION;
	return next;
}

/**
 * Creates a fresh registry pre-populated with all 12/12 canonical DENTE CRM v1 -> v2 upcasters
 * and `.strict()` v2 validators covering 100% of `SyncGatewayService` entity kinds.
 */
export function createDefaultOutboxUpcasterRegistry(): OutboxUpcasterRegistry {
	const registry = new OutboxUpcasterRegistry();

	registry
		.registerUpcaster({
			entityKind: "visit",
			fromVersion: 1,
			toVersion: 2,
			description: "rename legacy complaint/notes/diaryText/icd10 fields to v2 visit contract",
			upcast: upcastVisitV1ToV2,
		})
		.registerStrictValidator("visit", CURRENT_OUTBOX_SCHEMA_VERSION, visitOutboxPayloadV2Schema)
		.registerUpcaster({
			entityKind: "visit_diary",
			fromVersion: 1,
			toVersion: 2,
			description: "rename legacy complaint/notes/diaryText/icd10 fields to v2 visit_diary contract",
			upcast: upcastVisitV1ToV2,
		})
		.registerStrictValidator("visit_diary", CURRENT_OUTBOX_SCHEMA_VERSION, visitOutboxPayloadV2Schema)
		.registerUpcaster({
			entityKind: "odontogram_state",
			fromVersion: 1,
			toVersion: 2,
			description: "normalize legacy tooth/condition/surface fields to canonical FDI v2 contract",
			upcast: upcastOdontogramV1ToV2,
		})
		.registerStrictValidator(
			"odontogram_state",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			odontogramOutboxPayloadV2Schema,
		)
		.registerUpcaster({
			entityKind: "tooth_state",
			fromVersion: 1,
			toVersion: 2,
			description: "normalize legacy tooth_state alias fields to canonical FDI v2 contract",
			upcast: upcastOdontogramV1ToV2,
		})
		.registerStrictValidator(
			"tooth_state",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			odontogramOutboxPayloadV2Schema,
		)
		.registerUpcaster({
			entityKind: "payment",
			fromVersion: 1,
			toVersion: 2,
			description: "convert legacy amountRub/totalRub to integer amountKopecks and paymentMethod",
			upcast: upcastPaymentV1ToV2,
		})
		.registerStrictValidator(
			"payment",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			paymentOutboxPayloadV2Schema,
		)
		.registerUpcaster({
			entityKind: "patient",
			fromVersion: 1,
			toVersion: 2,
			description: "normalize legacy fio/name/preferred_locale fields to v2 patient contract",
			upcast: upcastPatientV1ToV2,
		})
		.registerStrictValidator(
			"patient",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			patientOutboxPayloadV2Schema,
		)
		.registerUpcaster({
			entityKind: "appointment",
			fromVersion: 1,
			toVersion: 2,
			description: "compose scheduledAt and normalize duration -> durationMinutes",
			upcast: upcastAppointmentV1ToV2,
		})
		.registerStrictValidator(
			"appointment",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			appointmentOutboxPayloadV2Schema,
		)
		.registerUpcaster({
			entityKind: "patient_invoice",
			fromVersion: 1,
			toVersion: 2,
			description: "convert legacy totalAmountRub/totalRub/totalKopecks to integer totalPriceKopecks",
			upcast: upcastPatientInvoiceV1ToV2,
		})
		.registerStrictValidator(
			"patient_invoice",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			patientInvoiceOutboxPayloadV2Schema,
		)
		.registerUpcaster({
			entityKind: "invoice",
			fromVersion: 1,
			toVersion: 2,
			description: "convert legacy invoice alias fields to integer totalPriceKopecks",
			upcast: upcastPatientInvoiceV1ToV2,
		})
		.registerStrictValidator(
			"invoice",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			patientInvoiceOutboxPayloadV2Schema,
		)
		.registerUpcaster({
			entityKind: "treatment_item",
			fromVersion: 1,
			toVersion: 2,
			description: "convert legacy ruble prices/tooth/name to canonical treatment_item v2 contract",
			upcast: upcastTreatmentItemV1ToV2,
		})
		.registerStrictValidator(
			"treatment_item",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			treatmentItemOutboxPayloadV2Schema,
		)
		.registerUpcaster({
			entityKind: "clinical_task",
			fromVersion: 1,
			toVersion: 2,
			description: "normalize legacy type/summary/dueDate/doctorId fields to clinical_task v2 contract",
			upcast: upcastClinicalTaskV1ToV2,
		})
		.registerStrictValidator(
			"clinical_task",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			clinicalTaskOutboxPayloadV2Schema,
		)
		.registerUpcaster({
			entityKind: "patient_administrative_profile",
			fromVersion: 1,
			toVersion: 2,
			description: "normalize legacy snake_case administrative profile fields to v2 contract",
			upcast: upcastPatientAdminProfileV1ToV2,
		})
		.registerStrictValidator(
			"patient_administrative_profile",
			CURRENT_OUTBOX_SCHEMA_VERSION,
			patientAdminProfileOutboxPayloadV2Schema,
		);

	return registry;
}

export const defaultOutboxUpcasterRegistry = createDefaultOutboxUpcasterRegistry();
