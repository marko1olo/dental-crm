import {
	documentIngestionResponseSchema,
	type DocumentIngestionResponse,
} from "@dental/shared";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { useAppStore } from "../../store/appStore";
import { useDocumentStore } from "../../store/documentStore";
import { logger } from "../../utils/logger";
import { fetchWithHandling } from "../../utils/networkUtils";

export interface MigrationAuthOptions {
	denteClinicalMutationHeaders?: (extra?: Record<string, string>) => Record<string, string>;
	denteClinicalReadHeaders?: (extra?: Record<string, string>) => Record<string, string>;
	[key: string]: unknown;
}

export interface UseMigrationQueriesOptions {
	auth?: MigrationAuthOptions | null | undefined;
	clinicalMutationHeaders?: ((extra?: Record<string, string>) => Record<string, string>) | undefined;
	clinicalReadHeaders?: ((extra?: Record<string, string>) => Record<string, string>) | undefined;
}

export function useMigrationQueries(options?: UseMigrationQueriesOptions) {
	const auth = options?.auth;
	const clinicalMutationHeaders = options?.clinicalMutationHeaders;
	const clinicalReadHeaders = options?.clinicalReadHeaders;

	const getHeaders = (isMutation: boolean, extra?: Record<string, string>): Record<string, string> => {
		if (auth) {
			if (isMutation && typeof auth.denteClinicalMutationHeaders === "function") {
				return auth.denteClinicalMutationHeaders(extra);
			}
			if (!isMutation && typeof auth.denteClinicalReadHeaders === "function") {
				return auth.denteClinicalReadHeaders(extra);
			}
		}
		if (isMutation && clinicalMutationHeaders) {
			return clinicalMutationHeaders(extra);
		}
		if (!isMutation && clinicalReadHeaders) {
			return clinicalReadHeaders(extra);
		}
		return extra || {};
	};

	const uploadFile = async (file: File) => {
		return fetchWithHandling("/api/migration/upload", {
			method: "POST",
			headers: getHeaders(true, {
				"content-type": "application/octet-stream",
				"x-migration-file-name": encodeURIComponent(file.name),
			}),
			body: file,
		});
	};

	const mapColumns = async (runId: string, useLlm: boolean) => {
		return fetchWithHandling(`/api/migration/${runId}/map`, {
			method: "POST",
			headers: getHeaders(true, { "content-type": "application/json" }),
			body: JSON.stringify({ allowLlm: useLlm }),
		});
	};

	const getStatus = async (runId: string) => {
		return fetchWithHandling(`/api/migration/${runId}`, {
			headers: getHeaders(false),
		});
	};

	const getReconciliation = async (runId: string) => {
		return fetchWithHandling(`/api/migration/${runId}/reconciliation`, {
			headers: getHeaders(false),
		});
	};

	const execute = async (runId: string, dryRun: boolean) => {
		return fetchWithHandling(`/api/migration/${runId}/execute`, {
			method: "POST",
			headers: getHeaders(true, { "content-type": "application/json" }),
			body: JSON.stringify({ dryRun, sourceSystem: "legacy" }),
		});
	};

	const rollback = async (runId: string) => {
		return fetchWithHandling("/api/migration/rollback", {
			method: "POST",
			headers: getHeaders(true, { "content-type": "application/json" }),
			body: JSON.stringify({ runId, confirm: true }),
		});
	};

	const discover = async () => {
		return fetchWithHandling("/api/migration/discover", {
			method: "POST",
			headers: getHeaders(true, { "content-type": "application/json" }),
			body: JSON.stringify({ roots: [], maxDepth: 5, timeBudgetMs: 30000 }),
		});
	};

	const previewImport = async (payload?: unknown) => {
		return fetchWithHandling("/api/imports/patients/intake", {
			method: "POST",
			headers: getHeaders(false, { "content-type": "application/json" }),
			body: JSON.stringify(payload ?? {}),
		});
	};

	const commitImport = async (payload?: unknown) => {
		return fetchWithHandling("/api/imports/patients/commit", {
			method: "POST",
			headers: getHeaders(true, { "content-type": "application/json" }),
			body: JSON.stringify(payload ?? {}),
		});
	};

	const ingestImportFile = async (file: File | Blob | null | undefined): Promise<DocumentIngestionResponse | null> => {
		if (!file) return null;
		const appStore = useAppStore.getState();
		const docStore = useDocumentStore.getState();
		const target = docStore.documentIngestionTarget || "patients";
		const fileName = file instanceof File ? file.name : "import_document.txt";
		const mimeType = file.type || null;

		try {
			const buf = await file.arrayBuffer();
			let binary = "";
			const bytes = new Uint8Array(buf);
			const chunkSize = 0x8000;
			for (let i = 0; i < bytes.length; i += chunkSize) {
				binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
			}
			const fileBase64 = btoa(binary);

			const res = await fetchWithHandling("/api/ingestion/extract", {
				method: "POST",
				headers: getHeaders(true, { "content-type": "application/json" }),
				body: JSON.stringify({
					fileName,
					mimeType,
					fileBase64,
					target,
				}),
			});
			if (!res.ok) {
				throw new Error(`Ошибка разбора файла (HTTP ${res.status})`);
			}
			const json: unknown = await res.json();
			const parsed = documentIngestionResponseSchema.safeParse(unwrapApiEnvelope(json));
			if (!parsed.success) {
				throw new Error("Некорректный формат ответа разбора файла");
			}
			const ingestion = parsed.data;
			docStore.setDocumentIngestion(ingestion);

			if (ingestion.extractedText) {
				if (target === "pricelist") {
					appStore.setPricelistText(ingestion.extractedText);
				} else {
					appStore.setImportText(ingestion.extractedText);
					appStore.setImportPreview(null);
					appStore.setImportCommit(null);
				}
			}
			return ingestion;
		} catch (err: unknown) {
			logger.error("ingestImportFile error", err);
			appStore.setError(err instanceof Error ? err.message : "Не удалось разобрать загруженный файл");
			return null;
		}
	};

	return {
		uploadFile,
		mapColumns,
		getStatus,
		getReconciliation,
		execute,
		rollback,
		discover,
		previewImport,
		commitImport,
		ingestImportFile,
	};
}
