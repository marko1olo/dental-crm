/**
 * apps/web/src/lib/query/index.ts
 *
 * Единая точка экспорта Data Layer React Query для DENTE CRM (Пакет F1-A).
 */

export {
	clinicQueryKeys,
	extractOrgIdFromClinicQueryKey,
	isPersistableClinicQueryKey,
	resolveActiveClinicQueryOrgId,
	type PatientsListQueryFilters,
} from "./clinicQueryKeys.js";

export {
	createIdbQueryPersister,
	DEFAULT_BOOTSTRAP_PERSIST_TTL_MS,
	DEFAULT_CATALOG_PERSIST_TTL_MS,
	DEFAULT_SCHEDULE_PERSIST_TTL_MS,
	QUERY_CACHE_IDB_NAME,
	QUERY_CACHE_IDB_VERSION,
	QUERY_CACHE_STORE_NAME,
	type ClinicQueryPersister,
	type IdbQueryPersisterOptions,
	type MinimalIdbDatabase,
	type MinimalIdbFactory,
	type MinimalIdbObjectStore,
	type MinimalIdbOpenRequest,
	type MinimalIdbRequest,
	type MinimalIdbTransaction,
	type PersistedQueryRecord,
} from "./idbQueryPersister.js";

export {
	createCombinedAbortSignal,
	DEFAULT_CLINIC_QUERY_TIMEOUT_MS,
	fetchClinicQueryData,
	useClinicQuery,
	type ClinicQueryOptions,
	type CombinedAbortSignalResult,
	type FetchClinicQueryParams,
} from "./useClinicQuery.js";

export {
	Conflict409Error,
	executeClinicMutation,
	useClinicMutation,
	type ClinicMutationDoctorSummary,
	type ClinicMutationOfflinePolicy,
	type ClinicMutationOptions,
	type ClinicMutationOutcome,
	type ClinicMutationOutboxMeta,
	type ClinicMutationQueuedOutcome,
	type ClinicMutationSuccessOutcome,
	type ExecuteClinicMutationParams,
} from "./useClinicMutation.js";

export {
	applyOrganizationSwitchBarrier,
	attachOrganizationStorageListener,
	buildBootstrapEndpoint,
	fetchClinicBootstrap,
	hasClinicBootstrapCredentials,
	hydrateStoresFromBootstrap,
	useClinicBootstrapQuery,
	type ClinicBootstrapQueryOptions,
} from "./useClinicBootstrapQuery.js";

export {
	clearCatalogEtagCache,
	extractCatalogItems,
	fetchCatalogWithEtag,
	getCachedCatalogEtagEntry,
	staticCatalogPayloadSchema,
	useCatalogQuery,
	type StaticCatalogKind,
	type StaticCatalogPayload,
	type UseCatalogQueryOptions,
} from "./useCatalogQuery.js";

export {
	buildPatientsKeysetEndpoint,
	fetchPatientsKeysetPage,
	hydratePatientsFromKeysetItems,
	mergeUniquePatientsById,
	patientRecordSchema,
	patientsKeysetEnvelopeSchema,
	usePatientsKeysetQuery,
	useUpdatePatientMutation,
	type FetchPatientsKeysetParams,
	type PatientsKeysetPage,
	type UpdatePatientMutationInput,
	type UsePatientsKeysetQueryOptions,
} from "./usePatientsQuery.js";

export {
	buildInvoicesKeysetEndpoint,
	extractInvoicesFromResponse,
	fetchInvoicesKeysetPage,
	invoiceRecordSchema,
	invoicesKeysetResponseSchema,
	useInvoicesKeysetQuery,
	useUpdateInvoiceMutation,
	type FetchInvoicesKeysetParams,
	type InvoicesKeysetResponse,
	type UpdateInvoiceMutationInput,
	type UseInvoicesKeysetQueryOptions,
} from "./useInvoicesQuery.js";

export {
	invalidateClinicDomains,
	useClinicDomainInvalidation,
	useSafeClinicQueryClient,
	type ClinicInvalidationDomain,
} from "./useClinicDomainInvalidation.js";
