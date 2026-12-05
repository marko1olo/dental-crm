import type {
	ImportCommitResponse,
	ImportIntakeResponse,
	ImportPreviewResponse,
	ImportSourceKind,
} from "@dental/shared";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteQueryClient } from "../../../lib/queryClient";
import { invalidateClinicDomains } from "../../../lib/query/index";

export interface ImportStoreAccess {
	readonly importText: string;
	readonly importSourceKind: ImportSourceKind;
	readonly importPreview: ImportPreviewResponse | null;
	readonly setIsImportLoading: (loading: boolean) => void;
	readonly setIsImportCommitting: (committing: boolean) => void;
	readonly setImportIntake: (intake: ImportIntakeResponse | null) => void;
	readonly setImportPreview: (preview: ImportPreviewResponse | null) => void;
	readonly setImportCommit: (commit: ImportCommitResponse | null) => void;
}

export interface MigrationImportQueriesLike {
	readonly previewImport: (payload: {
		rawText: string;
		sourceKind: ImportSourceKind;
	}) => Promise<Response>;
	readonly commitImport: (payload: {
		rawText: string;
		sourceKind: ImportSourceKind;
	}) => Promise<Response>;
}

function isImportIntakeResponse(value: unknown): value is ImportIntakeResponse {
	return typeof value === "object" && value !== null && "preview" in value;
}

function isImportCommitResponse(value: unknown): value is ImportCommitResponse {
	return typeof value === "object" && value !== null;
}

export async function runImportPreviewWorkflow(params: {
	getStore: () => ImportStoreAccess;
	migrationQueries: Pick<MigrationImportQueriesLike, "previewImport">;
	setError: (message: string | null) => void;
}): Promise<void> {
	const { getStore, migrationQueries, setError } = params;
	const s = getStore();
	const rawText = String(s.importText ?? "").trim();
	const sourceKind = s.importSourceKind;
	if (!rawText) return;
	s.setIsImportLoading(true);
	try {
		const res = await migrationQueries.previewImport({ rawText, sourceKind });
		if (!res.ok) throw new Error(`Ошибка проверки импорта (${res.status})`);
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(rawJson);
		const intake = isImportIntakeResponse(unwrapped) ? unwrapped : null;
		s.setImportIntake(intake);
		s.setImportPreview(intake?.preview ?? null);
		s.setImportCommit(null);
	} catch (err: unknown) {
		setError(err instanceof Error ? err.message : "Ошибка предпросмотра импорта");
	} finally {
		getStore().setIsImportLoading(false);
	}
}

export async function runImportCommitWorkflow(params: {
	getStore: () => ImportStoreAccess;
	migrationQueries: Pick<MigrationImportQueriesLike, "commitImport">;
	setError: (message: string | null) => void;
	loadDashboard?: (() => Promise<void>) | undefined;
}): Promise<void> {
	const { getStore, migrationQueries, setError } = params;
	const s = getStore();
	const rawText = String(s.importText ?? "").trim();
	const importPreview = s.importPreview;
	if (!rawText || !importPreview) {
		return;
	}
	s.setIsImportCommitting(true);
	try {
		const res = await migrationQueries.commitImport({
			rawText,
			sourceKind: s.importSourceKind,
		});
		if (!res.ok) throw new Error(`Ошибка коммита импорта (${res.status})`);
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(rawJson);
		const commit = isImportCommitResponse(unwrapped) ? unwrapped : null;
		s.setImportCommit(commit);
		await invalidateClinicDomains(denteQueryClient, [
			"patients",
			"schedule",
			"catalogs",
			"billing",
			"bootstrap",
		]);
	} catch (err: unknown) {
		setError(err instanceof Error ? err.message : "Ошибка сохранения импорта");
	} finally {
		getStore().setIsImportCommitting(false);
	}
}
