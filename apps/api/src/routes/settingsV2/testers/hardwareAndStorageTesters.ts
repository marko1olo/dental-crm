import fs from "node:fs";
import { isValidS3BucketName, type ConnectionTestResult } from "@dental/shared";
import { loadCloudRelayConfigFromEnv } from "../../../services/cloudRelayClient.js";
import { LanKktDriverService } from "../../../services/hardware/lanKktDriverService.js";
import { isPrivateBridgeHost } from "../../systemRoutes/systemHealthHandlers.js";
import {
	buildTesterResult,
	isBlockedMetadataOrLoopbackUrl,
	probeHttpEndpointWithTimeout,
	readStringSetting,
	TESTER_TIMEOUT_MS,
	type TesterExecutionContext,
} from "./testerUtils.js";

function parseHostPortEndpoint(raw: string): { host: string; port: number } | null {
	const cleaned = raw.trim().replace(/^tcp:\/\//i, "");
	if (!cleaned) return null;
	const colonIdx = cleaned.lastIndexOf(":");
	if (colonIdx <= 0) {
		return { host: cleaned, port: 5555 };
	}
	const host = cleaned.slice(0, colonIdx).trim();
	const portNum = Number.parseInt(cleaned.slice(colonIdx + 1).trim(), 10);
	if (!host || !Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) {
		return null;
	}
	return { host, port: portNum };
}

function isBlockedPrivateLinkLocalHost(host: string): boolean {
	const lower = host.toLowerCase().replace(/^\[|\]$/g, "");
	return (
		lower === "169.254.169.254" ||
		lower.startsWith("169.254.") ||
		lower === "metadata.google.internal"
	);
}

async function checkDirectoryAccessWithTimeout(
	dirPath: string,
): Promise<{ accessible: boolean; reasonRu?: string; code: string }> {
	const cleanPath = dirPath.trim();
	if (!cleanPath || cleanPath.includes("\0")) {
		return {
			accessible: false,
			code: "INVALID_PATH",
			reasonRu: "Указан некорректный путь к папке.",
		};
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TESTER_TIMEOUT_MS);
	try {
		await Promise.race([
			fs.promises.access(cleanPath, fs.constants.R_OK | fs.constants.W_OK),
			new Promise<never>((_, reject) => {
				controller.signal.addEventListener(
					"abort",
					() => reject(new Error("TIMEOUT_5S")),
					{ once: true },
				);
			}),
		]);
		return { accessible: true, code: "DIRECTORY_ACCESSIBLE" };
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error);
		return {
			accessible: false,
			code: msg === "TIMEOUT_5S" ? "TIMEOUT_5S" : "DIRECTORY_UNREACHABLE",
			reasonRu:
				msg === "TIMEOUT_5S"
					? "Превышено время проверки локальной папки (5 секунд)."
					: `Папка недоступна для чтения и записи: ${msg}`,
		};
	} finally {
		clearTimeout(timer);
	}
}

export async function runKktTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const vendor =
		ctx.overrides.provider ??
		readStringSetting(ctx.settings, "hardware.kkt.driver_vendor", "none");
	const transport =
		ctx.overrides.transport ??
		readStringSetting(ctx.settings, "hardware.kkt.connection_transport", "tcp");
	const endpointRaw =
		ctx.overrides.endpointUrl ??
		(ctx.overrides.host
			? `${ctx.overrides.host}:${ctx.overrides.port ?? 5555}`
			: readStringSetting(ctx.settings, "hardware.kkt.endpoint_address"));

	if (vendor === "none" && !endpointRaw) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "KKT_NOT_CONFIGURED",
			summaryRu: "Кассовый аппарат (ККТ) ещё не настроен.",
			remediationHintRu:
				"Выберите модель драйвера (АТОЛ, Штрих-М или Эвотор) и укажите сетевой адрес или порт.",
		});
	}

	if (transport === "usb" || transport === "com") {
		const bridgeUrl = process.env.KKT_BRIDGE_URL?.trim() || "";
		if (!bridgeUrl) {
			return buildTesterResult({
				ok: false,
				status: "offline",
				startedAtMs,
				code: "KKT_USB_BRIDGE_OFFLINE",
				summaryRu:
					"Локальный драйвер USB/COM-кассы недоступен из серверного контура.",
				remediationHintRu:
					"Запустите настольное приложение на компьютере с подключённой кассой или укажите TCP/IP адрес ККТ.",
				metadata: { transport, vendor },
			});
		}
		const urlCheck = isBlockedMetadataOrLoopbackUrl(bridgeUrl);
		if (!urlCheck.valid || !urlCheck.url) {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: "KKT_BRIDGE_URL_INVALID",
				summaryRu: urlCheck.reasonRu ?? "Некорректный адрес службы печати ККТ.",
			});
		}
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:kkt_bridge`,
			url: urlCheck.url,
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				summaryRu: probe.reason,
				endpointRedacted: probe.endpointRedacted,
			});
		}
		const isHealthy = probe.statusCode >= 200 && probe.statusCode < 300;
		return buildTesterResult({
			ok: isHealthy,
			status: isHealthy ? "ok" : "error",
			startedAtMs,
			code: isHealthy ? "KKT_BRIDGE_OK" : "KKT_BRIDGE_HTTP_ERROR",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: isHealthy
				? "Связь со службой кассового аппарата установлена."
				: `Служба кассового аппарата ответила с кодом ${probe.statusCode}.`,
		});
	}

	const parsedHostPort = parseHostPortEndpoint(endpointRaw);
	if (!parsedHostPort) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "KKT_ENDPOINT_MISSING",
			summaryRu: "Не указан сетевой адрес и порт кассового аппарата.",
			remediationHintRu: "Введите адрес в формате IP:порт, например 192.168.1.50:5555.",
		});
	}

	if (isBlockedPrivateLinkLocalHost(parsedHostPort.host)) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "KKT_HOST_BLOCKED",
			summaryRu: "Указанный адрес ККТ заблокирован политикой безопасности.",
		});
	}

	const ping = await LanKktDriverService.pingSocket(
		parsedHostPort.host,
		parsedHostPort.port,
		TESTER_TIMEOUT_MS,
	);
	if (!ping.reachable) {
		return buildTesterResult({
			ok: false,
			status: "offline",
			startedAtMs,
			code: "KKT_TCP_UNREACHABLE",
			endpointRedacted: `${parsedHostPort.host}:${parsedHostPort.port}`,
			summaryRu: `Кассовый аппарат недоступен по адресу ${parsedHostPort.host}:${parsedHostPort.port}.`,
			remediationHintRu:
				ping.error ||
				"Проверьте питание кассы, сетевой кабель и порт драйвера АТОЛ/Штрих-М.",
		});
	}

	return buildTesterResult({
		ok: true,
		status: "ok",
		startedAtMs,
		code: "KKT_TCP_OK",
		endpointRedacted: `${parsedHostPort.host}:${parsedHostPort.port}`,
		summaryRu: `Соединение с ККТ (${parsedHostPort.host}:${parsedHostPort.port}) установлено.`,
		metadata: { vendor, transport },
	});
}

export async function runPrinterTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const printerName =
		ctx.overrides.deviceName ??
		readStringSetting(ctx.settings, "hardware.printer.a4_device_name");
	const bridgeUrlRaw =
		ctx.overrides.endpointUrl ??
		(process.env.LOCAL_PRINT_BRIDGE_URL?.trim() || "");

	if (!printerName && !bridgeUrlRaw) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "PRINTER_NOT_CONFIGURED",
			summaryRu: "Принтер формата A4 не выбран в настройках рабочего места.",
			remediationHintRu:
				"Укажите имя системного принтера для печати договоров, ИДС и справок.",
		});
	}

	if (!bridgeUrlRaw) {
		return buildTesterResult({
			ok: false,
			status: "offline",
			startedAtMs,
			code: "PRINTER_BRIDGE_UNAVAILABLE",
			summaryRu: `Принтер «${printerName}» задан, но локальный мост печати не отвечает.`,
			remediationHintRu:
				"Проверьте запуск настольного клиента клиники и подключение принтера в системе.",
			metadata: { printerName },
		});
	}

	const urlCheck = isBlockedMetadataOrLoopbackUrl(bridgeUrlRaw);
	if (!urlCheck.valid || !urlCheck.url) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "PRINTER_BRIDGE_URL_INVALID",
			summaryRu: urlCheck.reasonRu ?? "Некорректный адрес службы печати.",
		});
	}
	if (!isPrivateBridgeHost(urlCheck.url.hostname)) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "PRINTER_REMOTE_HOST_BLOCKED",
			summaryRu: "Удалённые адреса для локального принтера заблокированы.",
		});
	}

	const probe = await probeHttpEndpointWithTimeout({
		circuitKey: `tester:${ctx.organizationId}:printer`,
		url: urlCheck.url,
		fetchFn: ctx.fetchFn,
	});
	if (!probe.ok) {
		return buildTesterResult({
			ok: false,
			status: probe.status,
			startedAtMs,
			code: probe.code,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: probe.reason,
			remediationHintRu: "Убедитесь, что локальная служба печати запущена.",
		});
	}

	const ok = probe.statusCode >= 200 && probe.statusCode < 300;
	return buildTesterResult({
		ok,
		status: ok ? "ok" : "error",
		startedAtMs,
		code: ok ? "PRINTER_BRIDGE_OK" : "PRINTER_BRIDGE_HTTP_ERROR",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: ok
			? `Принтер «${printerName || "по умолчанию"}» готов к печати.`
			: `Служба печати ответила кодом ${probe.statusCode}.`,
	});
}

export async function runRadiologyBridgeTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const hotFolder =
		ctx.overrides.path ??
		readStringSetting(ctx.settings, "hardware.imaging.rvg_hot_folder_path");
	const dicomUrlRaw =
		ctx.overrides.endpointUrl ??
		(process.env.LOCAL_DICOM_BRIDGE_URL?.trim() ||
			process.env.DICOM_BRIDGE_URL?.trim() ||
			"");

	if (!hotFolder && !dicomUrlRaw) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "RADIOLOGY_NOT_CONFIGURED",
			summaryRu: "Папка выгрузки снимков и шлюз визиографа не настроены.",
			remediationHintRu:
				"Укажите локальную папку выгрузки визиографа или адрес локального DICOM-шлюза.",
		});
	}

	if (dicomUrlRaw) {
		const urlCheck = isBlockedMetadataOrLoopbackUrl(dicomUrlRaw);
		if (!urlCheck.valid || !urlCheck.url) {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: "DICOM_URL_INVALID",
				summaryRu: urlCheck.reasonRu ?? "Некорректный адрес DICOM-шлюза.",
			});
		}
		if (!isPrivateBridgeHost(urlCheck.url.hostname)) {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: "DICOM_REMOTE_HOST_BLOCKED",
				summaryRu:
					"Шлюз рентген-оборудования разрешён только в локальной сети клиники.",
			});
		}
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:radiology`,
			url: urlCheck.url,
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: probe.endpointRedacted,
				summaryRu: probe.reason,
				remediationHintRu: "Проверьте питание рентген-шлюза и его запуск в локальной сети.",
			});
		}
		const ok = probe.statusCode >= 200 && probe.statusCode < 300;
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "RADIOLOGY_BRIDGE_OK" : "RADIOLOGY_BRIDGE_HTTP_ERROR",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: ok
				? "Связь со шлюзом рентген-диагностики установлена."
				: `Рентген-шлюз ответил кодом ${probe.statusCode}.`,
		});
	}

	const dirStatus = await checkDirectoryAccessWithTimeout(hotFolder);
	if (!dirStatus.accessible) {
		return buildTesterResult({
			ok: false,
			status: dirStatus.code === "INVALID_PATH" ? "error" : "offline",
			startedAtMs,
			code: dirStatus.code,
			summaryRu: dirStatus.reasonRu ?? "Папка снимков визиографа недоступна.",
			remediationHintRu:
				"Проверьте, что папка существует и у программы есть права на чтение и запись.",
		});
	}

	return buildTesterResult({
		ok: true,
		status: "ok",
		startedAtMs,
		code: "RADIOLOGY_HOTFOLDER_OK",
		summaryRu: `Папка выгрузки снимков (${hotFolder}) доступна для чтения и записи.`,
	});
}

export async function runBackupStorageTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const localDir =
		ctx.overrides.path ??
		readStringSetting(ctx.settings, "data.backup.local_vault_directory");
	const cloudTarget =
		ctx.overrides.provider ??
		readStringSetting(ctx.settings, "data.backup.cloud_target", "none");
	const s3Endpoint =
		ctx.overrides.endpointUrl ??
		readStringSetting(ctx.settings, "data.backup.s3_endpoint_url");
	const s3Bucket =
		readStringSetting(ctx.settings, "data.backup.s3_bucket") ||
		process.env.S3_BUCKET?.trim() ||
		process.env.DENTE_CLOUD_BACKUP_BUCKET?.trim() ||
		"";

	if (!localDir && cloudTarget === "none" && !s3Endpoint) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "BACKUP_NOT_CONFIGURED",
			summaryRu: "Хранилище резервных копий не настроено.",
			remediationHintRu:
				"Укажите локальную папку для архивов базы данных или адрес облачного зеркала.",
		});
	}

	if (localDir) {
		const dirCheck = await checkDirectoryAccessWithTimeout(localDir);
		if (!dirCheck.accessible) {
			return buildTesterResult({
				ok: false,
				status: dirCheck.code === "INVALID_PATH" ? "error" : "offline",
				startedAtMs,
				code: dirCheck.code,
				summaryRu:
					dirCheck.reasonRu ?? "Локальная папка резервного копирования недоступна.",
				remediationHintRu: "Проверьте подключение внешнего диска и права на папку.",
			});
		}
		if (cloudTarget === "none" && !s3Endpoint) {
			return buildTesterResult({
				ok: true,
				status: "ok",
				startedAtMs,
				code: "BACKUP_LOCAL_VAULT_OK",
				summaryRu: `Локальный сейф резервных копий (${localDir}) готов к записи.`,
			});
		}
	}

	const effectiveCloudUrl =
		s3Endpoint ||
		(cloudTarget === "yandex_disk" ? "https://cloud-api.yandex.net/v1/disk" : "");
	if (!effectiveCloudUrl) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "BACKUP_CLOUD_ENDPOINT_MISSING",
			summaryRu: "Не указан адрес облачного хранилища резервных копий.",
			remediationHintRu: "Укажите URL объектного S3-хранилища в настройках данных.",
		});
	}

	const urlCheck = isBlockedMetadataOrLoopbackUrl(effectiveCloudUrl);
	if (!urlCheck.valid || !urlCheck.url) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "BACKUP_CLOUD_URL_INVALID",
			summaryRu: urlCheck.reasonRu ?? "Некорректный адрес облачного хранилища.",
		});
	}

	if (cloudTarget !== "yandex_disk") {
		if (s3Bucket && !isValidS3BucketName(s3Bucket)) {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: "BACKUP_S3_BUCKET_INVALID",
				summaryRu: "Некорректное имя бакета облачного хранилища S3.",
				remediationHintRu:
					"Укажите 3–63 символа: строчные латинские буквы, цифры, дефис или точку без пробелов и путей.",
			});
		}
		if (cloudTarget === "s3_ru" && !s3Bucket) {
			return buildTesterResult({
				ok: false,
				status: "not_configured",
				startedAtMs,
				code: "BACKUP_S3_BUCKET_MISSING",
				summaryRu: "Не указано имя бакета облачного хранилища S3.",
				remediationHintRu:
					"Задайте имя бакета в настройках резервного копирования или в конфигурации сервера.",
			});
		}
	}

	const accessKey =
		ctx.secrets.get("data.backup.s3_access_key") ||
		(cloudTarget === "yandex_disk"
			? ctx.secrets.get("data.backup.s3_secret_key") ?? ""
			: "");
	const headers: Record<string, string> = {};
	if (cloudTarget === "yandex_disk" && accessKey) {
		headers.Authorization = `OAuth ${accessKey}`;
	}

	const probe = await probeHttpEndpointWithTimeout({
		circuitKey: `tester:${ctx.organizationId}:backup_cloud`,
		url: urlCheck.url,
		method: cloudTarget === "yandex_disk" ? "GET" : "HEAD",
		headers,
		fetchFn: ctx.fetchFn,
	});
	if (!probe.ok) {
		return buildTesterResult({
			ok: false,
			status: probe.status,
			startedAtMs,
			code: probe.code,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: probe.reason,
			remediationHintRu: "Проверьте доступ в интернет и адрес облачного хранилища.",
		});
	}

	const authFailed = probe.statusCode === 401 || probe.statusCode === 403;
	const reachableOk = probe.statusCode < 500 && !authFailed;
	return buildTesterResult({
		ok: reachableOk,
		status: reachableOk ? "ok" : "error",
		startedAtMs,
		code: reachableOk
			? "BACKUP_STORAGE_OK"
			: authFailed
				? "BACKUP_AUTH_FAILED"
				: "BACKUP_STORAGE_HTTP_ERROR",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: reachableOk
			? "Облачное хранилище резервных копий доступно."
			: authFailed
				? "Облачное хранилище отклонило ключи доступа."
				: `Облачное хранилище ответило кодом ${probe.statusCode}.`,
		remediationHintRu: reachableOk
			? undefined
			: "Проверьте ключ доступа и секрет облачного хранилища.",
	});
}

export async function runCloudRelayTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const relayEnabled = ctx.settings.get("system.it.cloud_relay_enabled") === true;
	const envCfg = loadCloudRelayConfigFromEnv();
	const configuredUrlRaw = ctx.overrides.endpointUrl ?? envCfg.relayUrl;

	if (!relayEnabled && !configuredUrlRaw) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "CLOUD_RELAY_NOT_CONFIGURED",
			summaryRu: "Облачный туннель входящих событий отключён и адрес не задан.",
			remediationHintRu:
				"Включите защищённый туннель и задайте URL облачного ретранслятора.",
		});
	}

	if (!configuredUrlRaw) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "CLOUD_RELAY_URL_MISSING",
			summaryRu: "Туннель включён, но адрес ретранслятора не настроен.",
			remediationHintRu: "Укажите адрес облачного шлюза или переменную среды.",
		});
	}

	const httpCandidate = configuredUrlRaw
		.replace(/^wss:\/\//i, "https://")
		.replace(/^ws:\/\//i, "http://");
	const urlCheck = isBlockedMetadataOrLoopbackUrl(httpCandidate);
	if (!urlCheck.valid || !urlCheck.url) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "CLOUD_RELAY_URL_INVALID",
			summaryRu: urlCheck.reasonRu ?? "Некорректный URL облачного ретранслятора.",
		});
	}

	const probe = await probeHttpEndpointWithTimeout({
		circuitKey: `tester:${ctx.organizationId}:cloud_relay`,
		url: new URL("/health", `${urlCheck.url.protocol}//${urlCheck.url.host}`),
		fetchFn: ctx.fetchFn,
	});
	if (!probe.ok) {
		return buildTesterResult({
			ok: false,
			status: probe.status,
			startedAtMs,
			code: probe.code,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: probe.reason,
			remediationHintRu: "Проверьте интернет-канал и доступность облачного шлюза.",
		});
	}

	const ok = probe.statusCode >= 200 && probe.statusCode < 400;
	return buildTesterResult({
		ok,
		status: ok ? "ok" : "error",
		startedAtMs,
		code: ok ? "CLOUD_RELAY_OK" : "CLOUD_RELAY_HTTP_ERROR",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: ok
			? "Облачный шлюз доставки входящих событий отвечает штатно."
			: `Облачный шлюз ответил кодом ${probe.statusCode}.`,
	});
}
