/**
 * DENTE Dental CRM — zod schemas for every Electron IPC channel (E4b / S9-1).
 *
 * Schemas mirror the de-facto contract each bridge module reads today
 * (unknown/extra fields are stripped by zod default; paths, URLs, and
 * SQL-adjacent strings are validated strictly).
 */
const net = require("node:net");
const { z } = require("zod");
const {
	isAllowedKktHost,
	isCredentialFreeHttpUrl,
	isHttpsOrLoopbackPrivateUrl,
	isHttpsOrStrictLoopbackUrl,
	isStrictLoopbackUrl,
} = require("./lanBeaconDesktopBridge.cjs");
const { MAX_UPDATE_VERSION_LENGTH, isValidStrictSemver } = require("./windowLifecycleAndUpdater.cjs");

const strictSemverVersion = z
	.string()
	.min(1)
	.max(MAX_UPDATE_VERSION_LENGTH)
	.refine((v) => isValidStrictSemver(v), "must be a valid semver version");

/** SQL Server / LocalDB instance for sqlcmd -S: LocalDB name, host\instance or host,port — no option flags. */
const sqlServerInstance = z
	.string()
	.max(253)
	.regex(/^(\(localdb\)\\[A-Za-z0-9_.-]+|[A-Za-z0-9_.-]+(?:\\[A-Za-z0-9_.-]+)?(?:,\d+)?)$/, "unsupported serverInstance shape");

const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function hasForbiddenProtoKeyDeep(value, depth = 0) {
	if (depth > 8) return true;
	if (!value || typeof value !== "object") return false;
	if (Array.isArray(value)) {
		return value.some((item) => hasForbiddenProtoKeyDeep(item, depth + 1));
	}
	for (const key of Object.keys(value)) {
		if (FORBIDDEN_PROTO_KEYS.has(key)) return true;
		if (hasForbiddenProtoKeyDeep(value[key], depth + 1)) return true;
	}
	return false;
}

/** Plain key-value JSON map without prototype-pollution keys (sealed schema; rejects raw __proto__/constructor/prototype). */
const looseObject = z.custom(
	(v) =>
		v !== null &&
		typeof v === "object" &&
		!Array.isArray(v) &&
		Object.keys(v).every((k) => k.length <= 128) &&
		!hasForbiddenProtoKeyDeep(v),
	"must be a plain object without forbidden keys",
);

const stringy = z.string().max(4096);
const idString = z.string().min(1).max(512);

/** KKT / LAN thermal printer host: strictly loopback or RFC1918 private clinic address. */
const allowedKktHost = z
	.string()
	.max(253)
	.refine(
		(v) => isAllowedKktHost(v),
		"host must be a loopback or private clinic LAN address",
	);

/** Local file path: no shell metacharacters, no URI encoding tricks. */
const safePath = z
	.string()
	.max(4096)
	.refine((v) => !/[\0\r\n"']|%2e/i.test(v), "path contains forbidden characters");

/** http(s) URL string without embedded credentials. */
const httpUrl = z
	.string()
	.url()
	.refine((v) => isCredentialFreeHttpUrl(v), "must be an http(s) URL without credentials");

/** Strict loopback URL (127.0.0.1 / ::1 / localhost) without embedded credentials. */
const strictLoopbackUrl = z
	.string()
	.max(2048)
	.refine((v) => isStrictLoopbackUrl(v), "must be a loopback http(s) URL without credentials");

/** HTTPS URL or strict loopback HTTP URL without embedded credentials. */
const httpsOrStrictLoopbackUrl = z
	.string()
	.max(2048)
	.refine(
		(v) => isHttpsOrStrictLoopbackUrl(v),
		"must be an https:// URL or loopback http:// URL without credentials",
	);

/** HTTPS URL or loopback/RFC1918 private HTTP URL without embedded credentials or cloud metadata hosts. */
function isSafeMigrationProbeUrl(rawUrl) {
	if (!isHttpsOrLoopbackPrivateUrl(rawUrl)) return false;
	try {
		const host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
		if (host === "metadata.google.internal" || host === "metadata.goog") return false;
		const normalized = host.startsWith("::ffff:") ? host.slice(7) : host;
		if (/^169\.254\./.test(normalized)) return false;
		return true;
	} catch {
		return false;
	}
}

const httpsOrLoopbackPrivateUrl = z
	.string()
	.max(2048)
	.refine(
		(v) => isSafeMigrationProbeUrl(v),
		"must be an https:// URL or loopback/private http:// URL without credentials or metadata hosts",
	);

/** Same-origin relative API path or safe HTTPS / loopback-private HTTP endpoint URL. */
const standbyEndpointUrl = z
	.string()
	.max(2048)
	.refine(
		(v) => (v.startsWith("/") && !v.startsWith("//")) || isHttpsOrLoopbackPrivateUrl(v),
		"endpoint must be a relative path or safe https:// / loopback-private http:// URL",
	);

const patientSchema = z
	.object({
		patientId: z.string().max(128).optional(),
		lastName: z.string().max(256).optional(),
		firstName: z.string().max(256).optional(),
		middleName: z.string().max(256).optional(),
		birthDate: z.string().max(32).optional(),
		gender: z.enum(["M", "F", "U"]).optional(),
		command: z.string().max(128).optional(),
		toothCode: z.string().max(32).optional(),
		modality: z.string().max(32).optional(),
		version: z.string().max(32).optional(),
		returnFilePath: safePath.optional(),
		action: z.string().max(64).optional(),
	})
	.strict();

const printOptionsSchema = z
	.object({
		marginType: z.string().max(64).optional(),
		marginTop: z.number().optional(),
		marginBottom: z.number().optional(),
		marginLeft: z.number().optional(),
		marginRight: z.number().optional(),
		top: z.number().optional(),
		bottom: z.number().optional(),
		left: z.number().optional(),
		right: z.number().optional(),
	})
	.strict();

const posCommandObjectSchema = z
	.object({
		operation: z.string().min(1).max(64).optional(),
		sagaId: z.string().max(128).optional(),
		amountKopecks: z.number().int().nonnegative().max(1_000_000_000).optional(),
		currencyCode: z.string().max(16).optional(),
		rrn: z.string().max(64).optional(),
		authCode: z.string().max(64).optional(),
		timeoutMs: z.number().int().min(100).max(300_000).optional(),
	})
	.strict();

const posConfigSchema = z
	.object({
		driver: z.string().max(64).optional(),
		sbPilotPath: safePath.optional(),
		arcus2ExePath: safePath.optional(),
		commandLineExePath: safePath.optional(),
		workDir: safePath.optional(),
		outputDir: safePath.optional(),
		journalPath: safePath.optional(),
		slipEncoding: z.string().max(32).optional(),
		resultFileName: z.string().max(128).optional(),
		outputDataFileName: z.string().max(128).optional(),
		receiptFileName: z.string().max(128).optional(),
		currencyCode: z.string().max(16).optional(),
		opCodes: z.record(z.string(), z.union([z.string().max(16), z.number().int()])).optional(),
		host: allowedKktHost.optional(),
		port: z.number().int().min(1).max(65535).optional(),
		terminalId: z.string().max(64).optional(),
		timeoutMs: z.number().int().nonnegative().optional(),
		allowInpasProbe: z.boolean().optional(),
		allowCustomGateway: z.boolean().optional(),
		customEndpointUrl: z
			.string()
			.max(2048)
			.refine((value) => {
				try {
					const parsed = new URL(value);
					return (
						parsed.protocol === "http:" &&
						!parsed.username &&
						!parsed.password &&
						isAllowedKktHost(parsed.hostname)
					);
				} catch {
					return false;
				}
			}, "customEndpointUrl must be a credential-free http:// loopback or private LAN URL")
			.optional(),
	})
	.strict();

/** Schemas per channel name. Keys must cover every registered channel 1:1. */
const ipcSchemas = {
	// ---------------------------------------------------------------- serial / scanner / imaging
	"dente:list-serial-ports": z.undefined(),
	"dente:list-twain-devices": z
		.object({
			twainDirs: z.array(safePath).max(16).optional(),
			hotFolders: z.array(safePath).max(64).optional(),
			skipWia: z.boolean().optional(),
			wiaQueryFn: z.undefined().optional(),
		})
		.optional(),
	"dente:acquire-twain-image": stringy.optional(),
	"dente:validate-hot-folder": safePath,
	"dente:detect-dental-hardware": z.undefined(),
	"dente:get-dental-hardware-presets": z.undefined(),
	"dente:launch-slida-export": z
		.object({
			vendor: stringy.optional(),
			targetDir: safePath.optional(),
			patient: patientSchema.optional(),
			format: z.enum(["ini", "xml"]).optional(),
			sifiledbPath: safePath.optional(),
			encoding: z.string().max(32).optional(),
		})
		.optional(),
	"dente:launch-vdds-export": z
		.object({
			targetDir: safePath.optional(),
			patient: patientSchema.optional(),
			systemName: stringy.optional(),
			xRayType: stringy.optional(),
			mmiIniPath: safePath.optional(),
			executePatdat: z.boolean().optional(),
			encoding: z.string().max(32).optional(),
		})
		.optional(),
	"dente:launch-cli-bridge": z
		.object({
			vendor: stringy.optional(),
			exePath: safePath.optional(),
			patient: patientSchema.optional(),
			outputDir: safePath.optional(),
			extraArgs: z.array(stringy).max(64).optional(),
			encoding: z.string().max(32).optional(),
		})
		.optional(),
	"dente:parse-slida-response": z.string().max(2_000_000).optional(),
	"dente:parse-vdds-response": z.string().max(2_000_000).optional(),
	"dente:get-photo-protocol-slots": z.undefined(),
	"dente:match-photo-protocol-slot": z.string().max(1024).optional(),
	"dente:parse-hot-folder-metadata": z
		.object({
			fileName: z.string().max(1024).optional(),
			targetPath: safePath.optional(),
		})
		.optional(),

	// ---------------------------------------------------------------- printing / fiscal
	"dente:list-printers": z.undefined(),
	"dente:print-thermal-label": z
		.object({
			html: z.string().max(2_000_000).optional(),
			text: z.string().max(2_000_000).optional(),
			printerName: z.string().max(256).optional(),
			silent: z.boolean().optional(),
			widthMm: z.number().finite().min(10).max(300).optional(),
			heightMm: z.number().finite().min(10).max(300).optional(),
			copies: z.number().int().min(1).max(999).optional(),
		})
		.optional(),
	"dente:print-escpos-receipt": z
		.object({
			host: allowedKktHost.optional(),
			port: z.number().int().min(1).max(65535).optional(),
			printerName: z.string().max(256).optional(),
			rawEscPosBase64: z.string().max(8_000_000).regex(/^[A-Za-z0-9+/=\s]*$/).optional(),
			text: z.string().max(2_000_000).optional(),
			html: z.string().max(2_000_000).optional(),
			silent: z.boolean().optional(),
			widthMm: z.number().finite().min(10).max(300).optional(),
			cutPaper: z.boolean().optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:print-fiscal-receipt-tcp": z
		.object({
			host: allowedKktHost.optional(),
			port: z.number().int().min(1).max(65535).optional(),
			protocol: z.enum(["atol", "shtrih"]).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
			payloadJson: z.union([z.string().max(2_000_000), looseObject]).optional(),
		})
		.optional(),
	"dente:check-kkt-status-tcp": z
		.object({
			host: allowedKktHost.optional(),
			port: z.number().int().min(1).max(65535).optional(),
			protocol: z.enum(["atol", "shtrih"]).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:print-atol10-fiscal-receipt": z
		.object({
			host: allowedKktHost.optional(),
			port: z.number().int().min(1).max(65535).optional(),
			payloadJson: z.union([z.string().max(2_000_000), looseObject]).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:print-shtrih-fiscal-receipt": z
		.object({
			host: allowedKktHost.optional(),
			port: z.number().int().min(1).max(65535).optional(),
			payloadJson: z.union([z.string().max(2_000_000), looseObject]).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:print-document-silent": z
		.object({
			htmlContent: z.string().max(8_000_000).optional(),
			pdfBase64: z.string().max(12_000_000).regex(/^[A-Za-z0-9+/=\s]*$/).optional(),
			printerName: z.string().max(256).optional(),
			title: z.string().max(512).optional(),
			silent: z.boolean().optional(),
			copies: z.number().int().min(1).max(999).optional(),
			pageSize: z.enum(["A4", "A5", "Letter", "Legal"]).optional(),
			landscape: z.boolean().optional(),
			margins: printOptionsSchema.optional(),
		})
		.optional(),

	// ---------------------------------------------------------------- DICOM hot folder / window
	"dente:watch-dicom-folder": z
		.object({
			folderPath: safePath,
			callbackId: stringy,
		})
		.optional(),
	"dente:unwatch-dicom-folder": z.object({ folderPath: safePath }).optional(),
	"dente:start-auto-hardware-watchers": z
		.object({
			optIn: z.boolean(),
			folders: z
				.array(
					z.union([
						safePath,
						z.object({
							folderPath: safePath,
							callbackId: stringy.optional(),
						}).strict(),
					]),
				)
				.max(32),
			callbackIdPrefix: stringy.optional(),
		})
		.strict(),
	"dente:stop-auto-hardware-watchers": z
		.object({
			folders: z.array(safePath).max(32).optional(),
		})
		.strict()
		.optional(),
	"dente:drain-pending-watch-events": z
		.object({
			maxItems: z.number().int().min(1).max(128).optional(),
		})
		.strict()
		.optional(),
	"dente:toggle-fullscreen": z.boolean().optional(),
	"dente:toggle-kiosk": z.boolean().optional(),
	"dente:get-window-state": z.undefined(),
	"dente:get-runtime-graphics-diagnostics": z.undefined(),
	"dente:get-diagnostic-journal": z
		.object({
			limit: z.number().int().min(1).max(200).optional(),
		})
		.optional(),

	// ---------------------------------------------------------------- embedded server / vault / LAN
	"dente:get-local-server-status": z.undefined(),
	"dente:get-loopback-url": z.undefined(),
	"dente:get-startup-progress": z.undefined(),
	"dente:switch-local-database-mode": z.string().max(64).optional(),
	"dente:get-vault-status": z.undefined(),
	"dente:export-recovery-key": z.object({ forceReexport: z.boolean().optional() }).strict().optional(),
	"dente:restore-recovery-key": z.union([
		z.string().max(8192),
		z.object({
			clinicEncryptionKey: z.string().min(32).max(8192).optional(),
			checksum: z.string().max(128).optional(),
		}).strict().optional(),
	]),
	"dente:discover-lan-servers": z
		.object({
			port: z.number().int().min(1).max(65535).optional(),
			timeoutMs: z.number().int().min(0).max(60_000).optional(),
			broadcastAddress: z.string().max(64).optional(),
		})
		.strict()
		.optional(),
	"dente:probe-lan-server": httpUrl,
	"dente:rediscover-relocated-lan-server": z
		.object({
			currentBaseUrl: httpUrl.optional(),
			expectedClinicHexId: z.string().max(64).nullable().optional(),
			timeoutMs: z.number().int().min(200).max(15_000).optional(),
		})
		.strict()
		.optional(),

	// ---------------------------------------------------------------- vault backup / updates
	"dente:run-vault-backup": z
		.object({
			apiBaseUrl: strictLoopbackUrl.optional(),
			authToken: z.string().max(4096).optional(),
		})
		.strict()
		.optional(),
	"dente:list-vault-backups": z.object({ vaultDir: safePath.optional() }).strict().optional(),
	"dente:check-for-updates": z.undefined(),
	"dente:install-update": z.undefined(),
	"dente:get-update-prefs": z.undefined(),
	"dente:set-skip-update-version": z.union([strictSemverVersion, z.null()]),
	"dente:set-install-update-on-quit": z.boolean(),
	"dente:get-update-recovery-status": z.undefined(),
	"dente:get-rollback-status": z.undefined(),
	"dente:rollback-to-previous-version": z.object({
		confirmed: z.literal(true),
		reason: z.string().min(1).max(256).optional(),
	}),

	// ---------------------------------------------------------------- CT viewer / popout
	"dente:detect-installed-ct-viewers": z.undefined(),
	"dente:launch-external-ct-viewer": z
		.object({
			viewerId: stringy.optional(),
			exePath: safePath.optional(),
			studyPath: safePath.optional(),
		})
		.optional(),
	"dente:scan-downloads-for-ct": z
		.object({
			hotFolderPath: safePath.optional(),
			downloadsDir: safePath.optional(),
			includeDownloads: z.boolean().optional(),
			maxDays: z.number().int().nonnegative().optional(),
			maxDepth: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:open-cbct-popout-window": z
		.object({
			url: z.string().max(2048).optional(),
			organizationId: stringy.optional(),
			orgId: stringy.optional(),
			studyId: stringy.optional(),
			patientId: stringy.optional(),
			patientName: z.string().max(256).optional(),
			title: z.string().max(256).optional(),
			targetDisplayId: z.union([stringy, z.number()]).optional(),
			width: z.number().int().positive().optional(),
			height: z.number().int().positive().optional(),
		})
		.optional(),

	// ---------------------------------------------------------------- migration
	"dente:migration-discover-local-crms": z
		.object({
			timeoutMs: z.number().int().min(200).max(60_000).optional(),
			skipServices: z.boolean().optional(),
		})
		.optional(),
	"dente:migration-probe-connection": z
		.object({
			connectorKind: stringy.optional(),
			server: z.string().max(253).optional(),
			instanceName: z.string().max(128).optional(),
			host: z.string().max(253).optional(),
			port: z.number().int().min(1).max(65535).optional(),
			user: z.string().max(256).optional(),
			password: z.string().max(4096).optional(),
			token: z.string().max(4096).optional(),
			database: z.string().max(256).optional(),
			charset: z.enum(["WIN1251", "UTF8"]).optional(),
			encrypt: z.boolean().optional(),
			trustServerCertificate: z.boolean().optional(),
			timeoutMs: z.number().int().positive().max(60_000).optional(),
			requestTimeoutMs: z.number().int().positive().max(60_000).optional(),
			filePath: safePath.optional(),
			baseUrl: httpsOrLoopbackPrivateUrl.optional(),
		})
		.strict(),
	"dente:migration-restore-bak-localdb": z
		.object({
			bakPath: safePath,
			serverInstance: sqlServerInstance.optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.strict()
		.optional(),
	"dente:migration-extract-to-local-ndjson": z
		.object({
			outputDir: safePath.optional(),
			batchSize: z.number().int().positive().optional(),
			tables: z.array(stringy).max(512).optional(),
			fbkPath: safePath.optional(),
			gbakPath: safePath.optional(),
			user: z.string().max(256).optional(),
			password: z.string().max(4096).optional(),
			connectorKind: stringy.optional(),
			filePath: safePath.optional(),
			server: z.string().max(253).optional(),
			instanceName: z.string().max(128).optional(),
			host: z.string().max(253).optional(),
			port: z.number().int().min(1).max(65535).optional(),
			database: z.string().max(256).optional(),
			charset: z.enum(["WIN1251", "UTF8"]).optional(),
			encrypt: z.boolean().optional(),
			trustServerCertificate: z.boolean().optional(),
			ingestUrl: z
				.string()
				.max(2048)
				.refine((value) => isSafeMigrationProbeUrl(value), {
					message: "ingestUrl допускает только локальный или сохранённый https/приватный сервер клиники.",
				})
				.optional(),
			authToken: z.string().max(4096).optional(),
			ingestTimeoutMs: z.number().int().positive().max(120_000).optional(),
		})
		.strict(),
	"dente:migration-scan-imaging-root": z
		.object({
			rootDir: safePath,
			deadlineMs: z.number().int().nonnegative().optional(),
		})
		.strict()
		.optional(),

	// ---------------------------------------------------------------- workstation / POS
	"dente:pick-directory-dialog": z
		.object({
			title: z.string().max(256).optional(),
			defaultPath: safePath.optional(),
		})
		.optional(),
	"dente:get-workstation-identity": z.undefined(),
	"dente:save-workstation-local-config": z
		.object({
			workstationId: z.string().max(128).nullable().optional(),
			displayName: z.string().max(120).optional(),
			nodeRole: z.string().max(64).nullable().optional(),
			topologyConfigured: z.boolean().optional(),
			clinicHexId: z.string().max(64).nullable().optional(),
			fencingEpoch: z.number().int().min(1).optional(),
			lowSpecOverride: z.enum(["auto", "force_low_spec", "force_full"]).optional(),
			clinicId: z.string().max(64).nullable().optional(),
			chairId: z.string().max(64).nullable().optional(),
			clinicServerUrl: z
				.string()
				.max(512)
				.refine(
					(value) => isHttpsOrLoopbackPrivateUrl(value),
					"clinicServerUrl допускает только https:// или loopback/приватный http:// без логина и пароля.",
				)
				.nullable()
				.optional(),
			peripherals: looseObject.optional(),
			localBridges: looseObject.optional(),
		})
		.strict()
		.optional(),
	"dente:detect-local-legacy-crms": z.object({}).optional(),
	"dente:export-recovery-key-sheet": z.object({}).optional(),
	"dente:scan-external-ct-media": z
		.object({
			rootPath: safePath,
			maxFiles: z.number().int().positive().optional(),
			maxDepth: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:execute-pos-terminal": z.union([
		z
			.object({
				command: z.union([stringy, posCommandObjectSchema]),
				config: posConfigSchema.optional(),
			})
			.strict(),
		posConfigSchema,
	]),
	"dente:second-display-get-displays": z.undefined(),
	"dente:second-display-update": z
		.object({
			reset: z.boolean().optional(),
			clinicBrandTitle: z.string().max(256).optional(),
			patientId: stringy.optional(),
			mode: z.string().max(64).optional(),
			title: z.string().max(256).optional(),
			subtitle: z.string().max(512).optional(),
			amountKopecks: z.number().optional(),
			qrPayload: z.string().max(4096).optional(),
			imageUrl: z.string().max(2048).optional(),
			documentSummary: z.string().max(8192).optional(),
			scene: z
				.object({
					mode: z.string().max(64).optional(),
					title: z.string().max(256).optional(),
					subtitle: z.string().max(512).optional(),
					amountKopecks: z.number().optional(),
					qrPayload: z.string().max(4096).optional(),
					imageUrl: z.string().max(2048).optional(),
					documentSummary: z.string().max(8192).optional(),
				})
				.strict()
				.optional(),
		})
		.strict(),
	"dente:second-display-get-state": z.undefined(),
	"dente:run-self-healing": z
		.object({
			actions: z.array(z.string().max(128)).max(64).optional(),
			context: z
				.object({
					kktHost: allowedKktHost.optional(),
					kktPort: z.number().int().min(1).max(65535).optional(),
					kktProtocol: z.enum(["atol", "shtrih"]).optional(),
					detectedPorts: z.array(z.union([z.string().max(128), looseObject])).max(256).optional(),
					bindings: z.array(looseObject).max(128).optional(),
					knownKktPort: z.string().max(64).optional(),
					kktUsbVid: z.string().max(32).optional(),
					kktUsbPid: z.string().max(32).optional(),
					kktSerialNumber: z.string().max(128).optional(),
					shiftExceeded24h: z.boolean().optional(),
					networkProfileCategory: z.string().max(64).optional(),
					lanHttpsPort: z.number().int().min(1).max(65535).optional(),
					dicomScpRunning: z.boolean().optional(),
					tempCacheDir: safePath.optional(),
				})
				.strict()
				.optional(),
		})
		.strict()
		.optional(),

	// ---------------------------------------------------------------- support bundle / AI keys / STT
	"dente:build-support-bundle": z
		.object({
			appVersion: z.string().max(128).optional(),
			platform: z.string().max(64).optional(),
			workstations: z.array(looseObject).max(10_000).optional(),
			hardwareDevices: z.array(looseObject).max(10_000).optional(),
			firewallStatus: looseObject.optional(),
			logsText: z.string().max(4_000_000).optional(),
			systemHealth: looseObject.optional(),
			kktStatus: looseObject.optional(),
			frictionTelemetry: looseObject.optional(),
		})
		.strict()
		.optional(),
	"dente:save-sealed-ai-key": z.object({
		providerId: z.string().min(1).max(128),
		apiKey: z.string().min(6).max(4096),
	}),
	"dente:delete-sealed-ai-key": z.string().min(1).max(128),
	"dente:get-sealed-ai-keys-status": z.undefined(),
	"dente:get-stt-storage-info": z.undefined(),
	"dente:trigger-ai-manifest-sync": z
		.object({
			loopbackUrl: strictLoopbackUrl.optional(),
			authToken: z.string().max(4096).optional(),
			clinicToken: z.string().max(4096).optional(),
		})
		.optional(),

	// ---------------------------------------------------------------- Zero-Brick fleet guard / TLS / standby
	"dente:get-boot-slot-state": z.undefined(),
	"dente:evaluate-upgrade-safety-gate": z
		.object({
			targetDir: safePath.optional(),
			pgdataSizeBytes: z.number().nonnegative().optional(),
			activeFiscalSagasCount: z.number().int().nonnegative().optional(),
			activeKktPrintsCount: z.number().int().nonnegative().optional(),
			activeOfflineLeasesCount: z.number().int().nonnegative().optional(),
			targetVersion: z.string().max(64).optional(),
		})
		.optional(),
	"dente:acquire-resource-lease": z
		.object({
			workload: z.string().max(128).optional(),
			holderId: z.string().max(128).optional(),
			requestedRamMb: z.number().nonnegative().optional(),
			ttlMs: z.number().nonnegative().optional(),
		})
		.optional(),
	"dente:ensure-lan-tls": z
		.object({
			clinicHex: z.string().max(128).optional(),
			httpsPort: z.number().int().min(1).max(65535).optional(),
			lanIps: z
				.array(z.string().max(45).refine((v) => net.isIPv4(v.trim()), "must be a valid IPv4 address"))
				.max(64)
				.optional(),
		})
		.optional(),
	"dente:trust-lan-ca": z.object({
		caCertPem: z.string().min(64).max(32_768),
		expectedFingerprintSha256: z
			.string()
			.trim()
			.regex(/^[a-fA-F0-9]{64}$/, "expectedFingerprintSha256 must be exactly 64 hex characters"),
		serverOrigin: httpUrl.nullable().optional(),
	}),
	"dente:warm-standby-status": z.undefined(),
	"dente:warm-standby-sync-now": z
		.object({
			primaryServerUrl: httpsOrLoopbackPrivateUrl.optional(),
			snapshotEndpoint: standbyEndpointUrl.optional(),
			mediaDeltaEndpoint: standbyEndpointUrl.optional(),
			authToken: z.string().max(4096).optional(),
			nodeId: z.string().max(128).optional(),
			hmacSecret: z.string().max(1024).optional(),
			organizationId: z.string().max(128).optional(),
			displayName: z.string().max(120).optional(),
			standbyLanOrigin: httpsOrLoopbackPrivateUrl.optional(),
			requestTimeoutMs: z.number().int().min(100).max(120_000).optional(),
			timeoutMs: z.number().int().min(100).max(120_000).optional(),
			maxDeltaPages: z.number().int().min(1).max(100).optional(),
			deltaLimit: z.number().int().min(1).max(500).optional(),
		})
		.strict()
		.optional(),
	"dente:warm-standby-promote": z
		.object({
			reason: z.string().max(256).optional(),
			clusterApiUrl: httpsOrLoopbackPrivateUrl.optional(),
			standbyNodeId: z.string().max(128).optional(),
			expectedFencingEpoch: z.number().int().min(1).optional(),
			forceEmergency: z.boolean().optional(),
			notifyClusterApi: z.boolean().optional(),
			authToken: z.string().max(4096).optional(),
			hmacSecret: z.string().max(1024).optional(),
			organizationId: z.string().max(128).optional(),
			timeoutMs: z.number().int().min(100).max(120_000).optional(),
		})
		.strict()
		.optional(),
	"dente:branch-lease-status": z.undefined(),
	"dente:branch-lease-refresh": z
		.object({
			cloudApiBaseUrl: httpsOrStrictLoopbackUrl.optional(),
			clinicId: stringy.optional(),
			deviceId: stringy.optional(),
			legalInn: z.string().max(64).optional(),
			authToken: z.string().max(4096).optional(),
			syncReplicationSecret: z.string().max(1024).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
			ttlMinutes: z.number().int().min(1).max(10_080).optional(),
			maxOfflineReceipts: z.number().int().min(1).max(10_000).optional(),
			escrowRequests: z.array(looseObject).max(200).optional(),
		})
		.strict()
		.optional(),
	"dente:branch-lease-settle": z
		.object({
			cloudApiBaseUrl: httpsOrStrictLoopbackUrl.optional(),
			authToken: z.string().max(4096).optional(),
			syncReplicationSecret: z.string().max(1024).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
			releaseUnusedEscrow: z.boolean().optional(),
		})
		.strict()
		.optional(),

	// ---------------------------------------------------------------- STT (stt/index.cjs facade)
	"stt:list-packages": z.undefined(),
	"stt:download-package": z.object({ packId: idString }),
	"stt:cancel-download": z.object({ packId: z.string().max(128).optional() }),
	"stt:delete-package": z.object({ packId: z.string().max(128).optional() }),
	"stt:transcribe-pcm16": z.object({
		pcmBase64: z.string().max(16_000_000).optional(),
		packId: z.string().max(128).optional(),
		isOnline: z.boolean().optional(),
		rfOnly: z.boolean().optional(),
	}),
};

module.exports = {
	ipcSchemas,
};
