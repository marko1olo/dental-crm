/**
 * mediaVaultSync.ts — Thin facade for streaming encrypted tenant Media Vault backup & restore (W23-E).
 *
 * Preserves 100% backward compatibility of all public exports by re-exporting from `./mediaVaultModules/*`.
 */

export {
	type CreateMediaVaultBackupOptions,
	type CreateMediaVaultBackupResult,
	MEDIA_BLOB_MAGIC,
	MEDIA_VAULT_FORMAT,
	type MediaRootKind,
	type MediaVaultEntry,
	type MediaVaultManifest,
	MediaVaultPathTraversalError,
	type RestoreMediaVaultOptions,
	type RestoreMediaVaultResult,
} from "./mediaVaultModules/mediaVaultTypes.js";
export {
	getMediaManifestPathForArchive,
	getMediaVaultDirForBackup,
	parseMediaVaultManifest,
	resolveSafeVaultTarget,
} from "./mediaVaultModules/mediaVaultPathsAndManifest.pure.js";
export { verifyMediaVaultBlobSha256Streaming } from "./mediaVaultModules/mediaVaultBlobVerify.js";
export {
	createTenantMediaVaultBackup,
	restoreTenantMediaVault,
} from "./mediaVaultModules/mediaVaultOrchestrator.js";
