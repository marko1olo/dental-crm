/**
 * DENTE Dental CRM — zod schemas for every Electron IPC channel (E4b / S9-1).
 *
 * Schemas mirror the de-facto contract each bridge module reads today
 * (unknown/extra fields are stripped by zod default; paths, URLs, and
 * SQL-adjacent strings are validated strictly).
 */
const { z } = require("zod");
const { isLoopbackOrPrivateUrl } = require("./lanBeaconDesktopBridge.cjs");

/** SQL Server / LocalDB instance for sqlcmd -S: LocalDB name, host\instance or host,port — no option flags. */
const sqlServerInstance = z
	.string()
	.max(253)
	.regex(/^(\(localdb\)\\[A-Za-z0-9_.-]+|[A-Za-z0-9_.-]+(?:\\[A-Za-z0-9_.-]+)?(?:,\d+)?)$/, "unsupported serverInstance shape");

/** Any primitive or plain structure — used where the bridge itself JSON-round-trips the value. */
const looseObject = z.object({}).passthrough();

const stringy = z.string().max(4096);
const idString = z.string().min(1).max(512);

/** Local file path: no shell metacharacters, no URI encoding tricks. */
const safePath = z
	.string()
	.max(4096)
	.refine((v) => !/[\0\r\n"']|%2e/i.test(v), "path contains forbidden characters");

/** http(s) URL string. */
const httpUrl = z.string().url().refine((v) => /^https?:\/\//i.test(v), "must be an http(s) URL");

const patientSchema = z
	.object({
		patientId: z.string().max(128).optional(),
		lastName: z.string().max(256).optional(),
		firstName: z.string().max(256).optional(),
		birthDate: z.string().max(32).optional(),
		gender: z.enum(["M", "F", "U"]).optional(),
		command: z.string().max(128).optional(),
	})
	.passthrough();

const printOptionsSchema = z
	.object({
		marginType: z.string().max(64).optional(),
		marginTop: z.number().optional(),
		marginBottom: z.number().optional(),
		marginLeft: z.number().optional(),
		marginRight: z.number().optional(),
	})
	.passthrough();

const posConfigSchema = z
	.object({
		sbPilotPath: safePath.optional(),
		workDir: safePath.optional(),
		host: z.string().max(253).optional(),
		port: z.number().int().min(1).max(65535).optional(),
		terminalId: z.string().max(64).optional(),
		timeoutMs: z.number().int().nonnegative().optional(),
	})
	.passthrough();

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
			widthMm: z.number().optional(),
			heightMm: z.number().optional(),
			copies: z.number().int().min(1).max(999).optional(),
		})
		.optional(),
	"dente:print-escpos-receipt": z
		.object({
			host: z.string().max(253).optional(),
			port: z.number().int().min(1).max(65535).optional(),
			printerName: z.string().max(256).optional(),
			rawEscPosBase64: z.string().max(8_000_000).optional(),
			text: z.string().max(2_000_000).optional(),
			html: z.string().max(2_000_000).optional(),
			silent: z.boolean().optional(),
			widthMm: z.number().optional(),
			cutPaper: z.boolean().optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:print-fiscal-receipt-tcp": z
		.object({
			host: z.string().max(253).optional(),
			port: z.number().int().min(1).max(65535).optional(),
			protocol: z.enum(["atol", "shtrih"]).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
			payloadJson: z.union([z.string().max(2_000_000), looseObject]).optional(),
		})
		.optional(),
	"dente:check-kkt-status-tcp": z
		.object({
			host: z.string().max(253).optional(),
			port: z.number().int().min(1).max(65535).optional(),
			protocol: z.enum(["atol", "shtrih"]).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:print-atol10-fiscal-receipt": z
		.object({
			host: z.string().max(253).optional(),
			port: z.number().int().min(1).max(65535).optional(),
			payloadJson: z.union([z.string().max(2_000_000), looseObject]).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:print-shtrih-fiscal-receipt": z
		.object({
			host: z.string().max(253).optional(),
			port: z.number().int().min(1).max(65535).optional(),
			payloadJson: z.union([z.string().max(2_000_000), looseObject]).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.optional(),
	"dente:print-document-silent": z
		.object({
			htmlContent: z.string().max(8_000_000).optional(),
			pdfBase64: z.string().max(12_000_000).optional(),
			printerName: z.string().max(256).optional(),
			title: z.string().max(512).optional(),
			silent: z.boolean().optional(),
			copies: z.number().int().min(1).max(999).optional(),
			pageSize: z.string().max(64).optional(),
			landscape: z.boolean().optional(),
			margins: printOptionsSchema.passthrough().optional(),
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
	"dente:export-recovery-key": z.object({ forceReexport: z.boolean().optional() }).passthrough().optional(),
	"dente:restore-recovery-key": z.union([
		z.string().max(8192),
		z.object({
			clinicEncryptionKey: z.string().min(32).max(8192).optional(),
			checksum: z.string().max(128).optional(),
		}).passthrough().optional(),
	]),
	"dente:discover-lan-servers": z
		.object({
			port: z.number().int().min(1).max(65535).optional(),
			timeoutMs: z.number().int().min(0).max(60_000).optional(),
			broadcastAddress: z.string().max(64).optional(),
		})
		.passthrough()
		.optional(),
	"dente:probe-lan-server": httpUrl,
	"dente:rediscover-relocated-lan-server": z
		.object({
			currentBaseUrl: httpUrl.optional(),
			expectedClinicHexId: z.string().max(64).nullable().optional(),
			timeoutMs: z.number().int().min(200).max(15_000).optional(),
		})
		.passthrough()
		.optional(),

	// ---------------------------------------------------------------- vault backup / updates
	"dente:run-vault-backup": z
		.object({
			apiBaseUrl: httpUrl.optional(),
			authToken: z.string().max(4096).optional(),
			vaultSecrets: looseObject.optional(),
		})
		.passthrough()
		.optional(),
	"dente:list-vault-backups": z.object({ vaultDir: safePath.optional() }).passthrough().optional(),
	"dente:check-for-updates": z.undefined(),
	"dente:install-update": z.undefined(),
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
			host: z.string().max(253).optional(),
			port: z.number().int().min(1).max(65535).optional(),
			user: z.string().max(256).optional(),
			password: z.string().max(4096).optional(),
			database: z.string().max(256).optional(),
			filePath: safePath.optional(),
			baseUrl: httpUrl.optional(),
		})
		.passthrough(),
	"dente:migration-restore-bak-localdb": z
		.object({
			bakPath: safePath,
			serverInstance: sqlServerInstance.optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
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
			host: z.string().max(253).optional(),
			port: z.number().int().min(1).max(65535).optional(),
			database: z.string().max(256).optional(),
			ingestUrl: z
				.string()
				.max(2048)
				.refine((value) => isLoopbackOrPrivateUrl(value), {
					message: "ingestUrl допускает только loopback или приватные хосты.",
				})
				.optional(),
			authToken: z.string().max(4096).optional(),
			ingestTimeoutMs: z.number().int().positive().max(120_000).optional(),
		}),
	"dente:migration-scan-imaging-root": z
		.object({
			rootDir: safePath,
			deadlineMs: z.number().int().nonnegative().optional(),
		})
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
			clinicServerUrl: z.string().max(512).nullable().optional(),
			peripherals: looseObject.optional(),
			localBridges: looseObject.optional(),
		})
		.passthrough()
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
		z.object({
			command: z.union([stringy, looseObject]),
			config: posConfigSchema.optional(),
		}),
		posConfigSchema,
	]),
	"dente:second-display-get-displays": z.undefined(),
	"dente:second-display-update": z
		.object({
			reset: z.boolean().optional(),
			clinicBrandTitle: z.string().max(256).optional(),
			patientId: stringy.optional(),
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
				.passthrough()
				.optional(),
		})
		.passthrough(),
	"dente:second-display-get-state": z.undefined(),
	"dente:run-self-healing": z
		.object({
			actions: z.array(z.string().max(128)).max(64).optional(),
			context: z
				.object({
					kktHost: z.string().max(253).optional(),
					kktPort: z.number().int().min(1).max(65535).optional(),
					kktProtocol: z.enum(["atol", "shtrih"]).optional(),
				})
				.passthrough()
				.optional(),
		})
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
		.passthrough()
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
			loopbackUrl: httpUrl.optional(),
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
			lanIps: z.array(z.string().max(45)).max(64).optional(),
		})
		.optional(),
	"dente:trust-lan-ca": z.object({
		caCertPem: z.string().min(64).max(32_768),
		expectedFingerprintSha256: z.string().max(128).nullable().optional(),
		serverOrigin: httpUrl.nullable().optional(),
	}),
	"dente:warm-standby-status": z.undefined(),
	"dente:warm-standby-sync-now": z
		.object({
			primaryServerUrl: httpUrl.optional(),
			snapshotEndpoint: z.string().max(2048).optional(),
			mediaDeltaEndpoint: z.string().max(2048).optional(),
		})
		.passthrough()
		.optional(),
	"dente:warm-standby-promote": z.object({ reason: z.string().max(256).optional() }).passthrough().optional(),
	"dente:branch-lease-status": z.undefined(),
	"dente:branch-lease-refresh": z
		.object({
			cloudApiBaseUrl: httpUrl.optional(),
			clinicId: stringy.optional(),
			deviceId: stringy.optional(),
			legalInn: z.string().max(64).optional(),
			authToken: z.string().max(4096).optional(),
			timeoutMs: z.number().int().nonnegative().optional(),
		})
		.passthrough()
		.optional(),
	"dente:branch-lease-settle": z
		.object({
			cloudApiBaseUrl: httpUrl.optional(),
			authToken: z.string().max(4096).optional(),
		})
		.passthrough()
		.optional(),

	// ---------------------------------------------------------------- OS control bridge
	"dente:os-windows": z
		.object({
			action: z.enum(["list", "focus", "move_resize", "minimize", "maximize", "restore", "close"]).default("list"),
			hwnd: z.number().int().positive().optional(),
			x: z.number().int().optional(),
			y: z.number().int().optional(),
			width: z.number().int().min(50).max(16384).optional(),
			height: z.number().int().min(50).max(16384).optional(),
		})
		.optional(),
	"dente:os-clipboard": z.object({
		action: z.enum(["read_text", "write_text", "read_image", "write_image"]),
		text: z.string().max(1_000_000).optional(),
		imageBase64: z.string().max(8_000_000).optional(),
		dataUri: z.string().max(8_000_000).optional(),
	}),
	"dente:os-input": z.object({
		action: z.enum(["mouse_move", "mouse_click", "mouse_drag", "scroll", "type_text", "press_key", "hotkey"]),
		x: z.number().int().optional(),
		y: z.number().int().optional(),
		fromX: z.number().int().optional(),
		fromY: z.number().int().optional(),
		toX: z.number().int().optional(),
		toY: z.number().int().optional(),
		button: z.enum(["left", "right", "middle"]).optional(),
		clicks: z.number().int().min(1).max(3).optional(),
		deltaY: z.number().int().optional(),
		text: z.string().max(10_000).optional(),
		key: z.string().max(32).optional(),
		keys: z.array(z.string().max(32)).max(6).optional(),
	}),
	"dente:os-ui-tree": z
		.object({
			action: z.enum(["tree", "find", "click_element", "set_value", "read_value"]).default("tree"),
			hwnd: z.number().int().positive().optional(),
			name: z.string().max(512).optional(),
			automationId: z.string().max(512).optional(),
			controlType: z.string().max(128).optional(),
			value: z.string().max(10_000).optional(),
			maxDepth: z.number().int().min(1).max(6).optional(),
			maxNodes: z.number().int().min(10).max(250).optional(),
			maxResults: z.number().int().min(1).max(100).optional(),
		})
		.optional(),
	"dente:os-screen-capture": z
		.object({
			targetScreenIndex: z.number().int().min(0).max(8).optional(),
			roi: z
				.object({
					x: z.number().int().min(0),
					y: z.number().int().min(0),
					width: z.number().int().min(10).max(16384),
					height: z.number().int().min(10).max(16384),
				})
				.optional(),
			maxWidth: z.number().int().min(320).max(3840).optional(),
			saveToDisk: z.boolean().optional(),
		})
		.optional(),
	"dente:os-processes": z
		.object({
			action: z.enum(["list", "inspect", "kill"]).default("list"),
			filterName: z.string().max(256).optional(),
			pid: z.number().int().positive().optional(),
		})
		.optional(),
	"dente:os-system-status": z.undefined(),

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
