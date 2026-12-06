import {
	clinicPublicLookupResponseSchema,
	documentIngestionResponseSchema,
	documentIngestionTargetSchema,
	importIntakeResponseSchema,
	importPreviewResponseSchema,
	importSourceKindSchema,
	type ClinicPublicLookupResponse,
	type Dashboard,
	type DocumentIngestionResponse,
	type DocumentIngestionTarget,
	type ImportIntakeResponse,
	type ImportPreviewResponse,
	type ImportSourceKind,
} from "@dental/shared";
import type { z } from "zod";
import { clinicPublicLookupFieldLabels } from "../../components/settings/SettingsViewHelpers";

function parseNullableSchema<T>(schema: z.ZodType<T>, raw: unknown): T | null {
	if (raw === null || raw === undefined) return null;
	const parsed = schema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

export interface MigrationDerivationsParams {
	dashboard?: Dashboard | null | undefined;
	clinicProfileDraft?: unknown;
	clinicPublicLookup?: unknown;
	importSourceLabels?: Record<string, string> | undefined;
	ingestionTargetLabels?: Record<string, string> | undefined;
	documentIngestion?: unknown;
	importIntake?: unknown;
	importPreview?: unknown;
	updateClinicProfileDraft: (key: string, value?: unknown) => void;
}

export function deriveMigrationSettings(params: MigrationDerivationsParams) {
	const {
		dashboard,
		clinicProfileDraft,
		clinicPublicLookup,
		importSourceLabels,
		ingestionTargetLabels,
		documentIngestion,
		importIntake,
		importPreview,
		updateClinicProfileDraft,
	} = params;

	const _typedImportBatches = dashboard?.importBatches ?? [];
	const _typedAuditEvents = dashboard?.auditEvents ?? [];
	const _typedImportSourceKinds: ImportSourceKind[] = Object.keys(
		importSourceLabels ?? {},
	).filter((key): key is ImportSourceKind =>
		importSourceKindSchema.safeParse(key).success,
	);
	const _typedDocumentIngestionTargets: DocumentIngestionTarget[] = Object.keys(
		ingestionTargetLabels ?? {},
	).filter((key): key is DocumentIngestionTarget =>
		documentIngestionTargetSchema.safeParse(key).success,
	);
	const _typedDocumentIngestion: DocumentIngestionResponse | null =
		parseNullableSchema(documentIngestionResponseSchema, documentIngestion);
	const _typedImportIntake: ImportIntakeResponse | null =
		parseNullableSchema(importIntakeResponseSchema, importIntake);
	const _typedImportPreview: ImportPreviewResponse | null =
		parseNullableSchema(importPreviewResponseSchema, importPreview);

	const migrationHandoffReportGuidanceId = "migration-handoff-report-guidance";

	const clinicLookupSuggestionFieldEntries = (
		fields: Record<string, unknown>,
	) =>
		Object.entries(fields || {}).filter(([key, value]) => {
			if (!Object.hasOwn(clinicPublicLookupFieldLabels || {}, key)) {
				return false;
			}
			if (value === null || typeof value === "undefined") return false;
			return String(value).trim().length > 0;
		});

	const clinicLookupSuggestionApplySummary = (
		fields: Record<string, unknown>,
	) => {
		const entries = clinicLookupSuggestionFieldEntries(fields);
		if (!entries.length) return "Нет применимых полей для профиля.";

		let emptyCount = 0;
		let replaceCount = 0;
		let unchangedCount = 0;
		entries.forEach(([key, value]) => {
			const rawCurrent =
				typeof clinicProfileDraft === "object" && clinicProfileDraft !== null
					? Reflect.get(clinicProfileDraft, key)
					: undefined;
			const currentValue = String(rawCurrent ?? "").trim();
			const suggestedValue = String(value).trim();
			if (!currentValue) emptyCount += 1;
			else if (currentValue === suggestedValue) unchangedCount += 1;
			else replaceCount += 1;
		});
		return `Будет подставлено полей: ${entries.length}. Новых: ${emptyCount}. Заменит текущих: ${replaceCount}. Совпадает: ${unchangedCount}.`;
	};

	const applyClinicLookupSuggestion = (fields: Record<string, unknown>) => {
		clinicLookupSuggestionFieldEntries(fields).forEach(([key, value]) => {
			updateClinicProfileDraft(key, String(value).trim());
		});
	};

	const typedClinicPublicLookup: ClinicPublicLookupResponse | null =
		parseNullableSchema(clinicPublicLookupResponseSchema, clinicPublicLookup);
	const typedClinicPublicLookupSuggestions =
		typedClinicPublicLookup?.suggestions ?? [];
	const typedClinicPublicLookupTargets =
		typedClinicPublicLookup?.publicLookupTargets ?? [];

	const migrationClinicLookupFieldCount = typedClinicPublicLookupSuggestions.reduce(
		(bestCount, suggestion) =>
			Math.max(
				bestCount,
				clinicLookupSuggestionFieldEntries(suggestion?.fields).length,
			),
		0,
	);

	return {
		_typedImportBatches,
		_typedAuditEvents,
		_typedImportSourceKinds,
		_typedDocumentIngestionTargets,
		_typedDocumentIngestion,
		_typedImportIntake,
		_typedImportPreview,
		migrationHandoffReportGuidanceId,
		clinicLookupSuggestionFieldEntries,
		clinicLookupSuggestionApplySummary,
		applyClinicLookupSuggestion,
		typedClinicPublicLookup,
		typedClinicPublicLookupSuggestions,
		typedClinicPublicLookupTargets,
		migrationClinicLookupFieldCount,
		migrationClinicFieldsFound: migrationClinicLookupFieldCount,
	};
}
