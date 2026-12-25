/**
 * DENTE CRM — Desktop Windows (.EXE) Native Hardware Bridge Types (Layer 0)
 *
 * Core typed interfaces for Electron / Tauri IPC, TWAIN sensors,
 * fiscal printers, 3D CT viewers, window states, and hardware events.
 */

import type { ParsedGs1DataMatrix, ClinicalAudioFeedbackType } from "../mobile/types";

export type { ClinicalAudioFeedbackType, ParsedGs1DataMatrix };

export interface DesktopSerialPortInfo {
	path: string;
	manufacturer?: string | undefined;
	serialNumber?: string | undefined;
	vendorId?: string | undefined;
	productId?: string | undefined;
}

export interface DesktopTwainDevice {
	id: string;
	name: string;
	type: "sensor" | "scanner" | "camera";
	connected: boolean;
}

export interface DesktopFiscalReceiptPayload {
	cashierName: string;
	items: Array<{
		name: string;
		priceRub: number;
		quantity: number;
		vatPercent?: number | undefined;
	}>;
	totalRub: number;
	paymentType: "cash" | "card" | "sbp" | "deposit";
	patientEmailOrPhone?: string | undefined;
}

export interface DesktopFiscalPrintResult {
	success: boolean;
	fiscalSign?: string | undefined;
	fiscalDocNum?: string | undefined;
	shiftNum?: number | undefined;
	kktSerialNumber?: string | undefined;
	fnSerial?: string | undefined;
	printedAt?: string | undefined;
	error?: string | undefined;
	bufferedOffline?: boolean | undefined;
	queueItemId?: string | undefined;
	userFriendlyMessageRu?: string | undefined;
}

export type WorkstationNodeRole =
	| "solo_local"
	| "server_host"
	| "client_workstation"
	| "warm_standby"
	| "cloud_saas"
	| "branch_cache"
	| "kiosk"
	| "lounge_display"
	| "second_monitor";

export type LowSpecOverrideMode = "auto" | "force_low_spec" | "force_full";

export interface DesktopWorkstationIdentity {
	deviceFingerprint: string;
	workstationId: string | null;
	hostname: string;
	osPlatform?: string | undefined;
	platform: "electron_win" | "electron_mac" | "electron_linux";
	arch?: string | undefined;
	displayName: string;
	nodeRole: WorkstationNodeRole | null;
	topologyConfigured?: boolean | undefined;
	needsTopologySetup?: boolean | undefined;
	lowSpecOverride: LowSpecOverrideMode;
	clinicId?: string | null | undefined;
	clinicHexId?: string | null | undefined;
	chairId?: string | null | undefined;
	clinicServerUrl?: string | null | undefined;
	fencingEpoch?: number | undefined;
	peripherals?: Record<string, unknown> | undefined;
	localBridges?: Record<string, unknown> | undefined;
	updatedAt?: string | undefined;
}

export interface DesktopWorkstationLocalConfigPatch {
	workstationId?: string | null | undefined;
	displayName?: string | undefined;
	nodeRole?: WorkstationNodeRole | null | undefined;
	topologyConfigured?: boolean | undefined;
	lowSpecOverride?: LowSpecOverrideMode | undefined;
	clinicId?: string | null | undefined;
	clinicHexId?: string | null | undefined;
	chairId?: string | null | undefined;
	clinicServerUrl?: string | null | undefined;
	fencingEpoch?: number | undefined;
	peripherals?: Record<string, unknown> | undefined;
	localBridges?: Record<string, unknown> | undefined;
}

export interface DesktopDetectedLegacyCrm {
	id?: string | undefined;
	vendor: string;
	crmVendor?: string | undefined;
	titleRu?: string | undefined;
	connectorKind?: string | undefined;
	detectionMethod?: string | undefined;
	detectedPath: string;
	estimatedSizeMb: number;
	databaseFiles?: string[] | undefined;
	imagingFileCount?: number | undefined;
	confidence?: number | undefined;
	requiresAuth?: boolean | undefined;
}

export interface DesktopRecoveryKeySheetResult {
	ok: boolean;
	alreadyExported?: boolean | undefined;
	recoveryExportedAt?: string | null | undefined;
	vaultId?: string | undefined;
	exportedAt?: string | undefined;
	checksum?: string | undefined;
	recoveryPhraseMasked: string;
	groupedKey?: string | undefined;
	recoveryPayload?: string | undefined;
	printableText?: string | undefined;
	printableHtml?: string | undefined;
	printableHtmlReady: boolean;
	error?: string | undefined;
}

export interface DesktopDentalHardwarePreset {
	id: string;
	vendor: string;
	family: string;
	name: string;
	description?: string | undefined;
	defaultPaths: string[];
	protocol: string;
	filePatterns: string[];
	exchangeFileName: string;
	defaultModality: string;
	cliTemplate: string;
}

export interface DesktopDetectedDentalHardware {
	presetId: string;
	vendor: string;
	family: string;
	name: string;
	detectedPath: string;
	protocol: string;
	exchangeFileName: string;
	defaultModality: string;
}

export interface DesktopDicomFileEvent {
	callbackId?: string | undefined;
	filePath: string;
	fileName: string;
	fileSize: number;
	detectedAt: string;
	patientName?: string | undefined;
	patientId?: string | undefined;
	toothCode?: string | undefined;
	vendor?: string | undefined;
	modality?: string | undefined;
	thumbnailDataUri?: string | null | undefined;
	previewStatus?: string | undefined;
	hasRawData?: boolean | undefined;
}

export interface DesktopKktStatusResult {
	online: boolean;
	paperOk: boolean;
	coverClosed: boolean;
	fnPresent: boolean;
	fnFiscalized: boolean;
	latencyMs: number;
	modelName?: string | undefined;
	fnSerial?: string | undefined;
	kktSerialNumber?: string | undefined;
	error?: string | undefined;
}

export interface DesktopPrinterInfo {
	name: string;
	isDefault: boolean;
	status: number;
	isThermal?: boolean | undefined;
}

export interface DesktopThermalPrintParams {
	html?: string | undefined;
	labelHtml?: string | undefined;
	text?: string | undefined;
	printerName?: string | undefined;
	silent?: boolean | undefined;
	widthMm?: number | undefined;
	heightMm?: number | undefined;
	copies?: number | undefined;
}

export interface DesktopThermalPrintResult {
	success: boolean;
	printedAt?: string | undefined;
	printerName?: string | undefined;
	printerUsed?: string | undefined;
	widthMm?: number | undefined;
	heightMm?: number | undefined;
	copies?: number | undefined;
	silent?: boolean | undefined;
	error?: string | undefined;
}

export interface DesktopEscPosPrintParams {
	host?: string | undefined;
	port?: number | undefined;
	printerName?: string | undefined;
	rawEscPosBase64?: string | undefined;
	text?: string | undefined;
	html?: string | undefined;
	silent?: boolean | undefined;
	widthMm?: number | undefined;
	cutPaper?: boolean | undefined;
	copies?: number | undefined;
}

export interface DesktopEscPosPrintResult {
	success: boolean;
	printedAt?: string | undefined;
	target?: string | undefined;
	printerName?: string | undefined;
	printerUsed?: string | undefined;
	bytesSent?: number | undefined;
	silent?: boolean | undefined;
	error?: string | undefined;
}

export interface DesktopWindowState {
	isFullScreen: boolean;
	isKiosk: boolean;
	isMaximized?: boolean | undefined;
}

export interface DesktopUpdateInfo {
	updateAvailable: boolean;
	currentVersion: string;
	latestVersion?: string | undefined;
	releaseNotes?: string | undefined;
	downloadUrl?: string | undefined;
	error?: string | undefined;
}

export interface DesktopUpdateInstallResult {
	success: boolean;
	message?: string | undefined;
	error?: string | undefined;
}

export interface InstalledCtViewerInfo {
	id: string;
	name: string;
	vendor: string;
	exePath: string;
	iconKey?: string | undefined;
	isDefault: boolean;
}

export interface LaunchCtViewerParams {
	viewerId?: string | undefined;
	exePath?: string | undefined;
	studyPath?: string | undefined;
}

export interface LaunchCtViewerResult {
	success: boolean;
	pid?: number | undefined;
	viewerName?: string | undefined;
	error?: string | undefined;
	windowId?: number | undefined;
	canFallbackToInternalStudio?: boolean | undefined;
	commandLine?: string | undefined;
}

export interface RecentDownloadsCtItem {
	path: string;
	fileName: string;
	sizeBytes: number;
	createdAt: string;
	detectedModality: string;
	patientHint?: string | undefined;
}

export interface ScanDownloadsCtOptions {
	hotFolderPath?: string | undefined;
	maxDays?: number | undefined;
	maxDepth?: number | undefined;
}

export interface DesktopCtDownloadItem {
	id: string;
	fileName: string;
	filePath?: string | undefined;
	fileSizeBytes: number;
	detectedAtIso: string;
	patientName?: string | undefined;
	modality: "cbct" | "ct" | "dicom_archive";
	sliceCountEstimate?: number | undefined;
	source: "downloads" | "hot_folder" | "drag_drop";
	isZip: boolean;
	externalViewerExecutable?: string | undefined;
}

export interface DesktopExternalViewerInfo {
	id: string;
	name: string;
	vendor: string;
	executablePath?: string | undefined;
	isAvailable: boolean;
	icon?: string | undefined;
	isDefault?: boolean | undefined;
}

export interface DesktopWarmStandbyStatus {
	version?: number | undefined;
	roleStatus:
		| "standby_idle"
		| "syncing"
		| "paused_low_disk"
		| "paused_for_priority_workload"
		| "error"
		| "promoted_main_host"
		| "fenced_split_brain";
	primaryServerUrl: string | null;
	fencingEpoch: number;
	lastSeqId: number;
	lastSnapshotPath: string | null;
	lastSnapshotSha256: string | null;
	lastSnapshotBytes: number;
	lastSnapshotAtIso: string | null;
	lastMediaVaultSyncAtIso: string | null;
	mediaChunksSynced: number;
	primaryReachable: boolean;
	consecutivePrimaryFailures: number;
	primaryUnreachableSinceIso: string | null;
	promotedAtIso: string | null;
	promoteReason: string | null;
	lastError: string | null;
	updatedAtIso: string;
	standbyDir?: string | undefined;
	statePath?: string | undefined;
	running: boolean;
	isSyncing: boolean;
	throttleBytesPerSec?: number | undefined;
	intervalMs?: number | undefined;
	canPromote: boolean;
}

export interface DesktopWarmStandbySyncResult {
	ok: boolean;
	skipped?: boolean | undefined;
	paused?: boolean | undefined;
	reason?: string | undefined;
	error?: string | undefined;
	snapshotBytes?: number | undefined;
	snapshotSha256?: string | undefined;
	mediaChunksSynced?: number | undefined;
	lastSeqId?: number | undefined;
	status: DesktopWarmStandbyStatus;
}

export interface DesktopWarmStandbyPromoteResult {
	ok: boolean;
	code?: string | undefined;
	error?: string | undefined;
	fencingEpoch?: number | undefined;
	previousEpoch?: number | undefined;
	snapshotPath?: string | null | undefined;
	snapshotSha256?: string | undefined;
	status?: DesktopWarmStandbyStatus | undefined;
}

export interface DesktopBranchLeaseEscrowReserve {
	walletSourceType: string;
	walletId: string;
	sourceLegalInn: string;
	reservedKopecks: number;
	spentOfflineKopecks: number;
	availableKopecks: number;
}

export interface DesktopBranchLeaseStatus {
	status: "no_lease" | "active" | "expired" | "overdraft_reconciliation";
	wanOnline: boolean;
	running: boolean;
	leaseId: string | null;
	leaseEpoch: number;
	clinicId: string | null;
	deviceId: string | null;
	legalInn: string | null;
	expiresAtIso: string | null;
	remainingMs: number;
	signatureEd25519Present: boolean;
	escrowReserves: DesktopBranchLeaseEscrowReserve[];
	pendingSettlementsCount: number;
	lastRefreshAtIso: string | null;
	lastSettleAtIso: string | null;
	lastError: string | null;
	statePath?: string | undefined;
}

export interface DesktopBranchLeaseRefreshResult {
	ok: boolean;
	reason?: string | undefined;
	statusCode?: number | undefined;
	error?: string | undefined;
	status: DesktopBranchLeaseStatus;
}

export interface DesktopBranchLeaseSettleResult {
	ok: boolean;
	reason?: string | undefined;
	code?: string | undefined;
	statusCode?: number | undefined;
	error?: string | undefined;
	settledCount?: number | undefined;
	remainingPendingCount?: number | undefined;
	status: DesktopBranchLeaseStatus;
}

export interface DesktopSelfHealParams {
	readonly actions: readonly string[];
	readonly context?: Record<string, unknown> | undefined;
}

export interface DesktopSelfHealOutcome {
	readonly action: string;
	readonly status: "repaired" | "healthy" | "manual_required" | "failed";
	readonly message: string;
	readonly port?: string | null | undefined;
	readonly probeOk?: boolean | null | undefined;
	readonly statusCode?: number | null | undefined;
	readonly checkedAtIso?: string | undefined;
	readonly checkedPortsCount?: number | undefined;
	readonly checkedPorts?: readonly string[] | undefined;
	readonly details?: Record<string, unknown> | undefined;
	readonly rebound?: ReadonlyArray<{
		readonly bindingId?: string | undefined;
		readonly deviceRole?: string | undefined;
		readonly oldPort?: string | null | undefined;
		readonly newPort: string;
		readonly vendorId?: string | null | undefined;
		readonly productId?: string | null | undefined;
		readonly chipVendor?: string | null | undefined;
		readonly kktVerified?: boolean | undefined;
		readonly statusCode?: number | undefined;
		readonly kktSerialNumber?: string | undefined;
	}> | undefined;
}

export interface DesktopSupportBundleParams {
	readonly appVersion?: string | undefined;
	readonly platform?: string | undefined;
	readonly workstations?: readonly Record<string, unknown>[] | undefined;
	readonly hardwareDevices?: readonly Record<string, unknown>[] | undefined;
	readonly firewallStatus?: Record<string, unknown> | undefined;
	readonly systemHealth?: Record<string, unknown> | undefined;
	readonly kktStatus?: Record<string, unknown> | undefined;
	readonly frictionTelemetry?: Record<string, unknown> | undefined;
	readonly logsText?: string | undefined;
}

export interface DesktopSupportBundleResult {
	readonly zipBase64: string;
	readonly sizeBytes: number;
	readonly filename?: string | undefined;
}

export interface DesktopGraphicsDiagnostics {
	readonly isSoftwareFallback: boolean;
	readonly isRemoteSession: boolean;
	readonly isVirtualGpu: boolean;
	readonly webglStatus: string;
	readonly webgl2Status: string;
	readonly compositingStatus: string;
	readonly gpuRenderer: string | null;
	readonly gpuVendor: string | null;
	readonly gpuDisabledByGuard: boolean;
	readonly reasons: readonly string[];
	readonly warningMessageRu: string | null;
	readonly checkedAtIso: string;
}

export interface DesktopDiagnosticJournalEntry {
	readonly timestampIso: string;
	readonly kind: "lifecycle" | "action" | "error" | "gpu" | "update";
	readonly message: string;
	readonly meta?: Record<string, unknown> | undefined;
}

export interface DesktopDiagnosticJournalResult {
	readonly ok: boolean;
	readonly fileName: string;
	readonly entryCount: number;
	readonly entries: readonly DesktopDiagnosticJournalEntry[];
	readonly jsonlText: string;
}

export interface DesktopRollbackStatus {
	readonly available: boolean;
	readonly code: string;
	readonly reasonRu: string | null;
	readonly currentVersion: string | null;
	readonly previousVersion: string | null;
	readonly activeSlot: "a" | "b" | null;
	readonly previousSlot: "a" | "b" | null;
	readonly pendingVerification: boolean;
	readonly lastRollbackReason: string | null;
}

export interface DesktopRollbackResult {
	readonly ok: boolean;
	readonly status?: string | undefined;
	readonly code?: string | undefined;
	readonly restoredSlot?: "a" | "b" | undefined;
	readonly previousSlot?: "a" | "b" | undefined;
	readonly restoredVersion?: string | null | undefined;
	readonly messageRu?: string | undefined;
	readonly error?: string | undefined;
}

export interface DesktopExternalCtMediaFile {
	readonly path: string;
	readonly sizeBytes: number;
}

export interface DesktopScanExternalCtMediaParams {
	readonly rootPath: string;
	readonly maxFiles?: number | undefined;
	readonly maxDepth?: number | undefined;
}

export interface DesktopScanExternalCtMediaResult {
	readonly rootPath: string;
	readonly hasDicomDir: boolean;
	readonly dicomFiles: readonly DesktopExternalCtMediaFile[];
	readonly archiveFiles: readonly DesktopExternalCtMediaFile[];
	readonly skippedExecutableFilesCount: number;
	readonly skippedSymlinkCount: number;
}

export interface DesktopPosTerminalConfig {
	readonly driver?: "sb_pilot" | "inpas_dcservice" | "tbank_smartpos" | string | undefined;
	readonly sbPilotPath?: string | undefined;
	readonly workDir?: string | undefined;
	readonly host?: string | undefined;
	readonly port?: number | undefined;
	readonly terminalId?: string | undefined;
	readonly timeoutMs?: number | undefined;
}

export interface DesktopPosTerminalCommand {
	readonly operation?: "sale" | "refund" | "void" | "settlement" | "ping" | "status" | string | undefined;
	readonly amountKopecks?: number | undefined;
	readonly rrn?: string | undefined;
	readonly sagaId?: string | undefined;
	readonly timeoutMs?: number | undefined;
}

export type DesktopPosTerminalParams =
	| {
			readonly command: string | DesktopPosTerminalCommand;
			readonly config?: DesktopPosTerminalConfig | undefined;
	  }
	| DesktopPosTerminalConfig;

export interface DesktopPosTerminalResult {
	readonly approved: boolean;
	readonly hostCode: string;
	readonly humanMessage: string;
	readonly rrn?: string | undefined;
	readonly authCode?: string | undefined;
	readonly cardMask?: string | undefined;
	readonly slipText?: string | undefined;
}

export interface DesktopDisplayBounds {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface DesktopDisplayInfo {
	readonly id: string;
	readonly label: string;
	readonly bounds: DesktopDisplayBounds;
	readonly isPrimary: boolean;
}

export interface DesktopSecondDisplaySceneInput {
	readonly mode?: string | undefined;
	readonly title?: string | undefined;
	readonly subtitle?: string | undefined;
	readonly amountKopecks?: number | undefined;
	readonly qrPayload?: string | undefined;
	readonly imageUrl?: string | undefined;
	readonly documentSummary?: string | undefined;
}

export interface DesktopSecondDisplayUpdateParams {
	readonly reset?: boolean | undefined;
	readonly clinicBrandTitle?: string | undefined;
	readonly patientId?: string | undefined;
	readonly scene?: DesktopSecondDisplaySceneInput | undefined;
}

export interface DesktopSecondDisplayState {
	readonly mode: string;
	readonly title: string;
	readonly subtitle?: string | undefined;
	readonly amountKopecks?: number | undefined;
	readonly qrPayload?: string | undefined;
	readonly imageUrl?: string | undefined;
	readonly documentSummary?: string | undefined;
	readonly privacyMasked: boolean;
	readonly updatedAt: string;
}

export interface DesktopSealedAiKeySaveParams {
	readonly providerId: string;
	readonly apiKey: string;
}

export interface DesktopSealedAiKeySaveResult {
	readonly ok: boolean;
	readonly providerId: string;
	readonly configured: boolean;
	readonly fingerprint: string;
	readonly updatedAt: string;
}

export interface DesktopSealedAiKeyDeleteResult {
	readonly ok: boolean;
	readonly removed: boolean;
}

export interface DesktopSealedAiProviderKeyStatus {
	readonly providerId: string;
	readonly configured: boolean;
	readonly fingerprint: string;
	readonly updatedAt: string;
}

export interface DesktopSealedAiKeysStatus {
	readonly configuredCount: number;
	readonly providers: readonly DesktopSealedAiProviderKeyStatus[];
	readonly error?: string | undefined;
}

export interface DesktopSttStorageInfo {
	readonly storageRootPath: string;
	readonly excludedFromBackup: boolean;
}

export interface DesktopAiManifestSyncParams {
	readonly loopbackUrl?: string | undefined;
	readonly authToken?: string | undefined;
	readonly clinicToken?: string | undefined;
}

export interface DesktopAiManifestSyncResult {
	readonly synced?: boolean | undefined;
	readonly httpStatus?: number | undefined;
	readonly errorCode?: string | undefined;
	readonly errorMessage?: string | undefined;
	readonly [key: string]: unknown;
}

export interface DesktopBootSlotState {
	readonly activeSlot: "slot_a" | "slot_b";
	readonly standbySlot: "slot_a" | "slot_b";
	readonly activeVersion: string;
	readonly pendingVersion: string | null;
	readonly bootConfirmationsRemaining: number;
	readonly quarantinedVersions: readonly string[];
	readonly lastRollbackReason: string | null;
	readonly updatedAtIso: string;
}

export interface DesktopUpgradeSafetyGateParams {
	readonly targetDir?: string | undefined;
	readonly pgdataSizeBytes?: number | undefined;
	readonly activeFiscalSagasCount?: number | undefined;
	readonly activeKktPrintsCount?: number | undefined;
	readonly activeOfflineLeasesCount?: number | undefined;
	readonly targetVersion?: string | undefined;
}

export type DesktopUpgradeSafetyGateCode =
	| "VERSION_QUARANTINED"
	| "ACTIVE_FISCAL_SAGA_IN_FLIGHT"
	| "ACTIVE_KKT_PRINT_IN_FLIGHT"
	| "INSUFFICIENT_DISK_SPACE"
	| "GATE_OPEN";

export interface DesktopUpgradeSafetyGateResult {
	readonly allowed: boolean;
	readonly code: DesktopUpgradeSafetyGateCode | string;
	readonly reason: string;
	readonly requiredFreeBytes?: number | undefined;
}

export interface DesktopResourceLeaseParams {
	readonly workload?: string | undefined;
	readonly holderId?: string | undefined;
	readonly requestedRamMb?: number | undefined;
	readonly ttlMs?: number | undefined;
}

export interface DesktopResourceLease {
	readonly leaseId: string;
	readonly workload: string;
	readonly holderId: string;
	readonly priority: number;
	readonly grantedRamMb: number;
	readonly expiresAtMs: number;
	readonly preemptedLeaseIds: readonly string[];
}

export interface DesktopResourceLeaseResult {
	readonly granted: boolean;
	readonly reason: "granted" | "denied_hard_cap" | "denied_higher_priority_active" | string;
	readonly lease: DesktopResourceLease | null;
}

export interface DesktopNetworkOnlineRecoveredEvent {
	readonly recoveredAt: string;
}

export interface DesktopOsControlResult {
	readonly ok: boolean;
	readonly code?: string | undefined;
	readonly error?: string | undefined;
	readonly [key: string]: unknown;
}

export interface DesktopOsWindowActionParams {
	readonly action?: "list" | "focus" | "move_resize" | "minimize" | "maximize" | "restore" | "close" | undefined;
	readonly hwnd?: number | undefined;
	readonly x?: number | undefined;
	readonly y?: number | undefined;
	readonly width?: number | undefined;
	readonly height?: number | undefined;
}

export interface DesktopOsClipboardActionParams {
	readonly action: "read_text" | "write_text" | "read_image" | "write_image";
	readonly text?: string | undefined;
	readonly imageBase64?: string | undefined;
	readonly dataUri?: string | undefined;
}

export interface DesktopOsInputActionParams {
	readonly action: "mouse_move" | "mouse_click" | "mouse_drag" | "scroll" | "type_text" | "press_key" | "hotkey";
	readonly x?: number | undefined;
	readonly y?: number | undefined;
	readonly fromX?: number | undefined;
	readonly fromY?: number | undefined;
	readonly toX?: number | undefined;
	readonly toY?: number | undefined;
	readonly button?: "left" | "right" | "middle" | undefined;
	readonly clicks?: number | undefined;
	readonly deltaY?: number | undefined;
	readonly text?: string | undefined;
	readonly key?: string | undefined;
	readonly keys?: readonly string[] | undefined;
}

export interface DesktopOsUiTreeActionParams {
	readonly action?: "tree" | "find" | "click_element" | "set_value" | "read_value" | undefined;
	readonly hwnd?: number | undefined;
	readonly name?: string | undefined;
	readonly automationId?: string | undefined;
	readonly controlType?: string | undefined;
	readonly value?: string | undefined;
	readonly maxDepth?: number | undefined;
	readonly maxNodes?: number | undefined;
	readonly maxResults?: number | undefined;
}

export interface DesktopOsScreenCaptureParams {
	readonly targetScreenIndex?: number | undefined;
	readonly roi?: DesktopDisplayBounds | undefined;
	readonly maxWidth?: number | undefined;
	readonly saveToDisk?: boolean | undefined;
}

export interface DesktopOsScreenCaptureResult {
	readonly ok: boolean;
	readonly source?: string | undefined;
	readonly width?: number | undefined;
	readonly height?: number | undefined;
	readonly screenIndex?: number | undefined;
	readonly bytes?: number | undefined;
	readonly sizeBytes?: number | undefined;
	readonly sha256?: string | undefined;
	readonly filePath?: string | null | undefined;
	readonly savedPath?: string | null | undefined;
	readonly dataUriThumbnail?: string | undefined;
	readonly code?: string | undefined;
	readonly error?: string | undefined;
}

export interface DesktopOsProcessActionParams {
	readonly action?: "list" | "inspect" | "kill" | undefined;
	readonly filterName?: string | undefined;
	readonly pid?: number | undefined;
}

export interface DesktopOsProcessInfo {
	readonly pid: number;
	readonly name: string;
	readonly windowTitle: string;
	readonly memoryMb: number;
	readonly cpuSeconds: number | null;
	readonly protected: boolean;
}

export interface DesktopOsProcessResult {
	readonly ok: boolean;
	readonly processes?: readonly DesktopOsProcessInfo[] | undefined;
	readonly process?: DesktopOsProcessInfo | undefined;
	readonly killed?: boolean | undefined;
	readonly pid?: number | undefined;
	readonly code?: string | undefined;
	readonly error?: string | undefined;
}

export interface DesktopOsSystemStatus {
	readonly ok: boolean;
	readonly platform: string;
	readonly hostname: string;
	readonly uptimeSeconds: number;
	readonly cpu: {
		readonly model: string;
		readonly cores: number;
		readonly loadAvg: readonly number[];
	};
	readonly memory: {
		readonly totalBytes: number;
		readonly freeBytes: number;
		readonly usedBytes: number;
	};
	readonly disk: {
		readonly path: string;
		readonly totalBytes: number;
		readonly freeBytes: number;
	} | null;
	readonly printers: readonly DesktopPrinterInfo[];
	readonly serialPorts: readonly DesktopSerialPortInfo[];
}

export interface DesktopOsControlApi {
	readonly windows: (params?: DesktopOsWindowActionParams | undefined) => Promise<DesktopOsControlResult>;
	readonly clipboard: (params: DesktopOsClipboardActionParams) => Promise<DesktopOsControlResult>;
	readonly input: (params: DesktopOsInputActionParams) => Promise<DesktopOsControlResult>;
	readonly uiTree: (params?: DesktopOsUiTreeActionParams | undefined) => Promise<DesktopOsControlResult>;
	readonly captureScreen: (params?: DesktopOsScreenCaptureParams | undefined) => Promise<DesktopOsScreenCaptureResult>;
	readonly processes: (params?: DesktopOsProcessActionParams | undefined) => Promise<DesktopOsProcessResult>;
	readonly systemStatus: () => Promise<DesktopOsSystemStatus>;
}

export interface DesktopNativeApi {
	isDesktop: boolean;
	platform: "win32" | "darwin" | "linux" | "web";
	version: string;
	listSerialPorts: () => Promise<DesktopSerialPortInfo[]>;
	listTwainDevices: () => Promise<DesktopTwainDevice[]>;
	acquireTwainImage: (deviceId: string) => Promise<{ success: boolean; dataBase64?: string; status?: string; filePath?: string; error?: string }>;
	validateHotFolder?: (folderPath: string) => Promise<{ valid: boolean; exists: boolean; writable: boolean; path?: string; vendor?: string; error?: string }>;
	detectDentalHardware?: () => Promise<DesktopDetectedDentalHardware[]>;
	getDentalHardwarePresets?: () => Promise<DesktopDentalHardwarePreset[]>;
	launchSlidaExport?: (params: Record<string, unknown>) => Promise<{ success: boolean; filePath?: string; content?: string; vendor?: string; error?: string }>;
	launchVddsExport?: (params: Record<string, unknown>) => Promise<{ success: boolean; filePath?: string; returnFilePath?: string; content?: string; systemName?: string; error?: string }>;
	launchCliBridge?: (params: {
		vendor?: string | undefined;
		exePath?: string | undefined;
		patient?: Record<string, unknown> | undefined;
		outputDir?: string | undefined;
		extraArgs?: string[] | undefined;
	}) => Promise<{ success: boolean; pid?: number; code?: string; exePath?: string; args?: string[]; commandLine?: string; vendor?: string; launchedAt?: string; error?: string }>;
	parseSlidaResponse?: (content: string) => Promise<{ success: boolean; status: string; patientId?: string; toothCode?: string; modality?: string; imagePaths: string[]; error?: string }>;
	parseVddsResponse?: (content: string) => Promise<{ success: boolean; status: string; patientId?: string; toothCode?: string; modality?: string; imagePaths: string[]; error?: string }>;
	getPhotoProtocolSlots?: () => Promise<Array<{ index: number; id: string; titleRu: string; descriptionRu: string; category: string }>>;
	matchPhotoProtocolSlot?: (fileName: string) => Promise<{ index: number; id: string; titleRu: string; category: string } | undefined>;
	parseHotFolderMetadata?: (params: { fileName?: string; targetPath?: string }) => Promise<{
		fileName: string;
		fullPath?: string;
		toothCode?: string;
		patientId?: string;
		vendor: string;
		modality: string;
		fileCategory: string;
	}>;
	listPrinters?: () => Promise<DesktopPrinterInfo[]>;
	printThermalLabel?: (params: DesktopThermalPrintParams) => Promise<DesktopThermalPrintResult>;
	printEscPosReceipt?: (params: DesktopEscPosPrintParams) => Promise<DesktopEscPosPrintResult>;
	printFiscalReceiptTcp: (params: {
		host: string;
		port: number;
		protocol?: "atol" | "shtrih" | undefined;
		timeoutMs?: number | undefined;
		payloadJson: string;
	}) => Promise<DesktopFiscalPrintResult>;
	/**
	 * @remarks Optional — NOT currently exposed by `electron/preload.cjs` or `electron/src/ipcHandlers.cjs`
	 * (no COM/USB serial IPC driver implemented yet). Retained for live bridge/dispatcher callers & tests
	 * that gracefully fall back to the offline receipt queue / error response.
	 */
	printFiscalReceiptSerial?: (params: {
		port: string;
		baudRate?: number | undefined;
		protocol?: "atol" | "shtrih" | undefined;
		timeoutMs?: number | undefined;
		payloadJson: string;
	}) => Promise<DesktopFiscalPrintResult>;
	/**
	 * @remarks Optional — NOT currently exposed by `electron/preload.cjs` or `electron/src/ipcHandlers.cjs`
	 * (no raw serial write IPC driver implemented yet). Retained for live bridge callers & tests.
	 */
	sendSerialCommand?: (params: {
		port: string;
		baudRate?: number | undefined;
		dataHex: string;
		timeoutMs?: number | undefined;
	}) => Promise<{ success: boolean; responseHex?: string; error?: string }>;
	printAtol10FiscalReceipt?: (params: {
		host?: string;
		port?: number;
		payloadJson: string;
		timeoutMs?: number;
	}) => Promise<DesktopFiscalPrintResult>;
	printShtrihMFiscalReceipt?: (params: {
		host?: string;
		port?: number;
		payloadJson: string;
		timeoutMs?: number;
	}) => Promise<DesktopFiscalPrintResult>;
	checkKktStatusTcp?: (params: {
		host: string;
		port: number;
		protocol?: "atol" | "shtrih" | undefined;
		timeoutMs?: number | undefined;
	}) => Promise<DesktopKktStatusResult>;
	watchLocalDicomFolder: (folderPath: string, callbackId: string) => Promise<{ success: boolean; error?: string }>;
	unwatchLocalDicomFolder: (folderPath: string) => Promise<{ success: boolean }>;
	onDicomFileDetected?: (callback: (event: DesktopDicomFileEvent) => void) => () => void;
	onHardwareFileDetected?: (callback: (event: DesktopDicomFileEvent) => void) => () => void;
	toggleFullScreen?: (flag?: boolean | undefined) => Promise<DesktopWindowState>;
	toggleKioskMode?: (flag?: boolean | undefined) => Promise<DesktopWindowState>;
	getWindowState?: () => Promise<DesktopWindowState>;
	getRuntimeGraphicsDiagnostics?: () => Promise<DesktopGraphicsDiagnostics>;
	onGraphicsDiagnostics?: (callback: (diag: DesktopGraphicsDiagnostics) => void) => () => void;
	getDiagnosticJournal?: (options?: { limit?: number | undefined }) => Promise<DesktopDiagnosticJournalResult>;
	getRollbackStatus?: () => Promise<DesktopRollbackStatus>;
	rollbackToPreviousVersion?: (params: {
		reason?: string | undefined;
		confirmed: true;
	}) => Promise<DesktopRollbackResult>;
	getLocalServerStatus?: () => Promise<{
		isRunning: boolean;
		engine: string;
		host: string;
		port: number;
		databaseName: string;
		latencyMs: number;
		canAcceptWrites: boolean;
		isOfflineCapable: boolean;
		pendingMutationsCount: number;
		syncMode: string;
	}>;
	switchLocalDatabaseMode?: (mode: string) => Promise<{
		success: boolean;
		activeMode: string;
		message?: string;
	}>;
	checkForUpdates?: () => Promise<DesktopUpdateInfo>;
	installUpdate?: () => Promise<DesktopUpdateInstallResult>;
	onUpdateAvailable?: (callback: (info: DesktopUpdateInfo) => void) => () => void;
	printDocumentSilent?: (params: {
		htmlContent?: string | undefined;
		pdfBase64?: string | undefined;
		printerName?: string | undefined;
		title?: string | undefined;
		silent?: boolean | undefined;
		copies?: number | undefined;
		pageSize?: "A4" | "A5" | "Letter" | "Legal" | string | undefined;
		landscape?: boolean | undefined;
		margins?: {
			marginType?: "default" | "none" | "printableArea" | "custom";
			top?: number;
			bottom?: number;
			left?: number;
			right?: number;
		} | undefined;
	}) => Promise<{ success: boolean; error?: string }>;
	onDesktopSoftRefresh?: (callback: () => void) => () => void;
	onDesktopPrintRequest?: (callback: () => void) => () => void;
	onDesktopSaveRequest?: (callback: () => void) => () => void;
	onDesktopSearchRequest?: (callback: () => void) => () => void;
	onDesktopEscapeRequest?: (callback: () => void) => () => void;
	scanDownloadsForCt?: (options?: ScanDownloadsCtOptions) => Promise<RecentDownloadsCtItem[]>;
	detectInstalledCtViewers?: () => Promise<InstalledCtViewerInfo[]>;
	launchExternalCtViewer?: (params: LaunchCtViewerParams) => Promise<LaunchCtViewerResult>;
	getLoopbackUrl?: () => Promise<{ loopbackUrl: string | null }>;
	getStartupProgress?: () => Promise<{ stage: string; progressPercent: number; messageRu: string }>;
	onStartupProgress?: (callback: (payload: { stage: string; progressPercent: number; messageRu: string }) => void) => () => void;
	getVaultStatus?: () => Promise<Record<string, unknown>>;
	exportRecoveryKey?: (options?: { forceReexport?: boolean }) => Promise<Record<string, unknown>>;
	restoreRecoveryKey?: (recoveryInput: string | Record<string, unknown>) => Promise<{ ok: boolean; vaultId?: string; error?: string }>;
	discoverLanServers?: (options?: Record<string, unknown>) => Promise<{ servers: unknown[]; interfaces: unknown[] }>;
	probeLanServer?: (baseUrl: string) => Promise<Record<string, unknown>>;
	rediscoverRelocatedLanServer?: (options?: {
		currentBaseUrl?: string | undefined;
		expectedClinicHexId?: string | null | undefined;
		timeoutMs?: number | undefined;
	}) => Promise<{
		ok: boolean;
		relocated: boolean;
		activeBaseUrl: string | null;
		previousBaseUrl: string | null;
		address?: string | null | undefined;
		clinicHexId?: string | null | undefined;
		serverId?: string | null | undefined;
		reason?: string | undefined;
	}>;
	runVaultBackup?: (options?: Record<string, unknown>) => Promise<Record<string, unknown>>;
	listVaultBackups?: (options?: Record<string, unknown>) => Promise<Record<string, unknown>>;
	getUpdateRecoveryStatus?: () => Promise<Record<string, unknown> | null>;
	onUpdateStatus?: (callback: (status: Record<string, unknown>) => void) => () => void;
	migrationDiscoverLocalCrms?: (options?: Record<string, unknown>) => Promise<Record<string, unknown>>;
	migrationProbeConnection?: (params: Record<string, unknown>) => Promise<Record<string, unknown>>;
	migrationRestoreBakLocaldb?: (params: Record<string, unknown>) => Promise<Record<string, unknown>>;
	migrationExtractToLocalNdjson?: (params: Record<string, unknown>) => Promise<Record<string, unknown>>;
	migrationScanImagingRoot?: (params: Record<string, unknown>) => Promise<Record<string, unknown>>;
	pickDirectoryDialog?: (options?: { title?: string | undefined; defaultPath?: string | undefined }) => Promise<{ canceled: boolean; path: string | null; error?: string | undefined }>;
	getWorkstationIdentity?: () => Promise<DesktopWorkstationIdentity>;
	saveWorkstationLocalConfig?: (patch: DesktopWorkstationLocalConfigPatch) => Promise<{ ok: boolean; config?: DesktopWorkstationIdentity | undefined; error?: string | undefined }>;
	detectLocalLegacyCrms?: (options?: Record<string, unknown>) => Promise<DesktopDetectedLegacyCrm[]>;
	exportRecoveryKeySheet?: (options?: { forceReexport?: boolean | undefined }) => Promise<DesktopRecoveryKeySheetResult>;
	ensureLanTlsMaterial?: (options?: { clinicHex?: string | undefined; httpsPort?: number | undefined; lanIps?: string[] | undefined }) => Promise<{
		lanOrigin: string;
		mdnsOrigin: string;
		httpsPort: number;
		caFingerprintSha256: string;
		caCertPem: string;
		dnsNames: string[];
		ipAddresses: string[];
		caCreated: boolean;
		leafRefreshed: boolean;
	}>;
	trustLanCaCertificate?: (params: {
		caCertPem: string;
		expectedFingerprintSha256?: string | null | undefined;
		serverOrigin?: string | null | undefined;
	}) => Promise<{
		ok: boolean;
		caPath?: string | undefined;
		caCertPem?: string | undefined;
		caFingerprintSha256?: string | undefined;
		subject?: string | undefined;
		code?: string | undefined;
		error?: string | undefined;
	}>;
	warmStandbyGetStatus?: () => Promise<DesktopWarmStandbyStatus>;
	warmStandbySyncNow?: (options?: Record<string, unknown>) => Promise<DesktopWarmStandbySyncResult>;
	warmStandbyPromoteToMainHost?: (options?: Record<string, unknown>) => Promise<DesktopWarmStandbyPromoteResult>;
	branchLeaseGetStatus?: () => Promise<DesktopBranchLeaseStatus>;
	branchLeaseRefresh?: (options?: Record<string, unknown>) => Promise<DesktopBranchLeaseRefreshResult>;
	branchLeaseSettle?: (options?: Record<string, unknown>) => Promise<DesktopBranchLeaseSettleResult>;
	runSelfHealing?: (params: DesktopSelfHealParams) => Promise<DesktopSelfHealOutcome[]>;
	buildSupportBundle?: (params?: DesktopSupportBundleParams) => Promise<DesktopSupportBundleResult>;
	openCbctPopoutWindow?: (params: {
		url?: string | undefined;
		studyId?: string | undefined;
		patientId?: string | undefined;
		patientName?: string | undefined;
		title?: string | undefined;
		targetDisplayId?: number | undefined;
		width?: number | undefined;
		height?: number | undefined;
	}) => Promise<{ success: boolean; windowId?: number | undefined; isNewWindow?: boolean | undefined; url?: string | undefined; error?: string | undefined }>;
	scanExternalCtMedia?: (params?: DesktopScanExternalCtMediaParams | undefined) => Promise<DesktopScanExternalCtMediaResult>;
	executePosTerminal?: (params: DesktopPosTerminalParams) => Promise<DesktopPosTerminalResult>;
	secondDisplayGetDisplays?: () => Promise<DesktopDisplayInfo[]>;
	secondDisplayUpdate?: (params: DesktopSecondDisplayUpdateParams) => Promise<DesktopSecondDisplayState>;
	secondDisplayGetState?: () => Promise<DesktopSecondDisplayState>;
	onSecondDisplayState?: (callback: (state: DesktopSecondDisplayState) => void) => () => void;
	saveSealedAiProviderKey?: (params: DesktopSealedAiKeySaveParams) => Promise<DesktopSealedAiKeySaveResult>;
	deleteSealedAiProviderKey?: (providerId: string) => Promise<DesktopSealedAiKeyDeleteResult>;
	getSealedAiProviderKeysStatus?: () => Promise<DesktopSealedAiKeysStatus>;
	getSttStorageInfo?: () => Promise<DesktopSttStorageInfo>;
	triggerAiManifestSync?: (params?: DesktopAiManifestSyncParams | undefined) => Promise<DesktopAiManifestSyncResult>;
	getBootSlotState?: () => Promise<DesktopBootSlotState>;
	evaluateUpgradeSafetyGate?: (params?: DesktopUpgradeSafetyGateParams | undefined) => Promise<DesktopUpgradeSafetyGateResult>;
	acquireResourceLease?: (params?: DesktopResourceLeaseParams | undefined) => Promise<DesktopResourceLeaseResult>;
	onNetworkOnlineRecovered?: (callback: (payload: DesktopNetworkOnlineRecoveredEvent) => void) => () => void;
	osControl?: DesktopOsControlApi | undefined;
}

declare global {
	interface Window {
		denteDesktopNative?: DesktopNativeApi | undefined;
	}
}

export type TwainErrorCategory =
	| "usb_disconnected"
	| "driver_crash"
	| "exposure_timeout"
	| "user_cancelled"
	| "device_busy"
	| "desktop_required"
	| "unknown_hardware_fault";

export interface TwainAcquisitionResult {
	success: boolean;
	dataUri?: string | undefined;
	error?: string | undefined;
	errorCategory?: TwainErrorCategory | undefined;
	userFriendlyMessageRu?: string | undefined;
}

export interface DesktopDocumentPrintOptions {
	htmlContent?: string | undefined;
	pdfBase64?: string | undefined;
	printerName?: string | undefined;
	title?: string | undefined;
	silent?: boolean | undefined;
	copies?: number | undefined;
	pageSize?: "A4" | "A5" | "Letter" | "Legal" | string | undefined;
	landscape?: boolean | undefined;
	margins?: {
		marginType?: "default" | "none" | "printableArea" | "custom";
		top?: number;
		bottom?: number;
		left?: number;
		right?: number;
	} | undefined;
}

export interface DesktopDocumentPrintResult {
	success: boolean;
	method: "desktop_silent" | "iframe_silent" | "browser_dialog";
	printerName?: string | undefined;
	pageSize?: string | undefined;
	landscape?: boolean | undefined;
	error?: string | undefined;
}

export interface UsbHidScanEvent {
	rawCode: string;
	parsedGs1: ParsedGs1DataMatrix;
	timestamp: number;
	durationMs: number;
	charCount: number;
	source: "usb_hid_scanner";
}

export interface UsbHidScannerOptions {
	/** Max milliseconds between consecutive keystrokes to be considered a hardware scanner burst (default 65ms) */
	maxInterKeyDelayMs?: number;
	/** Minimum barcode character length (default 3) */
	minBarcodeLength?: number;
	/** Whether to preventDefault on Enter key when hardware scan detected (default true) */
	preventDefault?: boolean;
	/** Optional callback when hardware barcode scan is detected */
	onScan?: (event: UsbHidScanEvent) => void;
}

export interface DesktopHotkeyHandlers {
	/** Callback on F5 (prevents destructive browser reload, triggers soft schedule refresh / sync) */
	onF5Refresh?: () => void;
	/** Callback on Ctrl+S / Cmd+S / Ctrl+Ы (prevents Save HTML, triggers clinical card / draft save) */
	onSave?: () => Promise<void> | void;
	/** Callback on Ctrl+P / Cmd+P / Ctrl+З (prevents browser print dialog, triggers Form 043/u / receipt print) */
	onPrint?: () => Promise<void> | void;
	/** Callback on Escape (dismisses active modal / drawer) */
	onEscape?: () => void;
	/** Callback on F11 (toggles kiosk / fullscreen mode) */
	onToggleFullScreen?: () => void;
	/** Callback on F1 (clinical guidelines & nomenclature 804n) */
	onF1Help?: () => void;
	/** Callback on F2 or Ctrl+K / Cmd+K (quick patient search / Omnibar) */
	onF2SearchPatient?: () => void;
	/** Callback on Ctrl+K / Cmd+K / F2 (quick search / Omnibar alias) */
	onSearch?: () => void;
	/** Callback on F3 (new appointment booking) */
	onF3NewAppointment?: () => void;
	/** Callback on F4 (odontogram tooth formula) */
	onF4Odontogram?: () => void;
	/** Callback on F6 (clinical rules & warnings) */
	onF6ClinicalRules?: () => void;
	/** Callback on F7 (visiograph / X-ray image capture) */
	onF7Visiograph?: () => void;
	/** Callback on F8 (treatment plan & stages overview) */
	onF8TreatmentPlan?: () => void;
	/** Callback on F9 (cashier checkout 54-FZ) */
	onF9Checkout?: () => void;
	/** Callback on F10 (outpatient documents / Form 043/u) */
	onF10Documents?: () => void;
	/** Callback on F12 (quick print active diary Form 043/u) */
	onF12PrintDiary?: () => void;
}

export interface DesktopHotkeyOptions {
	target?: Window | HTMLElement | Document | EventTarget;
	enabled?: boolean;
	/** Whether to intercept and prevent destructive F5 page reload (default: true) */
	preventF5Reload?: boolean;
}
