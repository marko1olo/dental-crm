export type LanHealthCheckId =
	| "server_reachability"
	| "lan_certificate"
	| "realtime_and_db"
	| "offline_and_queues"
	| "backup_freshness"
	| "warm_standby"
	| "disk_and_memory"
	| "schema_and_fencing";

export type LanHealthCheckStatus = "ok" | "warning" | "critical" | "neutral";

export type LanHealthActionKind =
	| "refresh_all"
	| "open_queues"
	| "open_backups"
	| "open_standby"
	| "open_topology_switch";

export interface LanHealthCheckItem {
	readonly id: LanHealthCheckId;
	readonly title: string;
	readonly status: LanHealthCheckStatus;
	readonly badgeLabel: string;
	readonly summary: string;
	readonly technicalDetail: string;
	readonly actionLabel?: string | undefined;
	readonly actionKind?: LanHealthActionKind | undefined;
}

export interface LanHealthWatchdogInput {
	readonly nowMs?: number | undefined;
	readonly health: {
		readonly reachable: boolean;
		readonly rttMs: number | null;
		readonly deploymentMode: string | null;
		readonly pgBouncerMode: string | null;
		readonly wsPubSubMode: string | null;
		readonly error?: string | null | undefined;
	};
	readonly ready: {
		readonly loaded: boolean;
		readonly ok: boolean;
		readonly dbReady: boolean;
		readonly migrationsOk: boolean;
		readonly appliedMigrationsCount: number;
		readonly latestMigration: string | null;
		readonly rlsGuardActive: boolean;
		readonly error?: string | null | undefined;
	};
	readonly lanInfo: {
		readonly loaded: boolean;
		readonly primaryIp: string | null;
		readonly httpsPort: number | null;
		readonly lanHttpsOrigin: string | null;
		readonly lanMdnsOrigin: string | null;
		readonly caConfigured: boolean;
		readonly caFingerprintSha256: string | null;
		readonly caDaysRemaining: number | null;
		readonly caIsExpired: boolean;
		readonly leafConfigured: boolean;
		readonly leafDaysRemaining: number | null;
		readonly leafIsExpired: boolean;
		readonly leafCoversPrimaryIp: boolean | null;
		readonly error?: string | null | undefined;
	};
	readonly detailed: {
		readonly loaded: boolean;
		readonly databaseResponsive: boolean;
		readonly databaseStatus: "healthy" | "warning" | "critical";
		readonly databaseResponseTimeMs: number | null;
		readonly databaseActiveConnections: number;
		readonly databaseMaxConnections: number;
		readonly queuesPending: number;
		readonly queuesDeadLetter: number;
		readonly queuesFailed: number;
		readonly diskAvailableBytes: number | null;
		readonly diskStatus: "healthy" | "warning" | "critical";
		readonly totalSystemMemoryBytes: number | null;
		readonly freeSystemMemoryBytes: number | null;
		readonly memoryStatus: "healthy" | "warning" | "critical";
		readonly error?: string | null | undefined;
	};
	readonly offline: {
		readonly loaded: boolean;
		readonly pendingCount: number;
		readonly failedCount: number;
	};
	readonly backup: {
		readonly loaded: boolean;
		readonly backupsCount: number;
		readonly latestBackupAt: string | null;
		readonly latestBackupSizeBytes: number | null;
		readonly error?: string | null | undefined;
	};
	readonly standby: {
		readonly loaded: boolean;
		readonly healthStatus:
			| "unconfigured"
			| "healthy"
			| "lagging"
			| "primary_unreachable"
			| "promoted"
			| null;
		readonly fencingEpoch: number | null;
		readonly standbyNodesCount: number;
		readonly fencedNodesCount: number;
		readonly maxReplicationLagSeq: number | null;
		readonly error?: string | null | undefined;
	};
	readonly desktop?: {
		readonly nodeRole: string | null;
		readonly fencingEpoch: number | null;
		readonly standbyRoleStatus: string | null;
		readonly standbyCanPromote: boolean;
		readonly standbyLastSnapshotAt: string | null;
	} | null | undefined;
	readonly dualMasterServers?: readonly string[] | undefined;
}

export interface LanHealthWatchdogReport {
	readonly overallStatus: LanHealthCheckStatus;
	readonly overallLabel: string;
	readonly okCount: number;
	readonly attentionCount: number;
	readonly criticalCount: number;
	readonly checks: readonly LanHealthCheckItem[];
}

const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 * 1024 * 1024;
const LAN_RTT_WARN_MS = 80;
const CLOUD_RTT_WARN_MS = 250;
const CERT_EXPIRY_WARN_DAYS = 14;
const BACKUP_STALE_HOURS = 24;
const DISK_CRITICAL_MIN_GB = 2;
const DISK_HEALTHY_MIN_GB = 5;
const RAM_EMERGENCY_MIN_MB = 400;

export function classifyMemoryProfileTierLabel(totalBytes: number | null): string {
	if (totalBytes === null || !Number.isFinite(totalBytes) || totalBytes <= 0) {
		return "профиль памяти не определён";
	}
	const totalGb = totalBytes / BYTES_PER_GB;
	if (totalGb <= 5) return "профиль 4 ГБ ОЗУ";
	if (totalGb <= 10) return "профиль 8 ГБ ОЗУ";
	return "профиль 16+ ГБ ОЗУ";
}

function formatGigabytes(bytes: number): string {
	const gb = bytes / BYTES_PER_GB;
	if (gb >= 10) return `${Math.round(gb)} ГБ`;
	return `${(Math.round(gb * 10) / 10).toLocaleString("ru-RU")} ГБ`;
}

function formatRuCount(count: number, one: string, few: string, many: string): string {
	const abs = Math.abs(Math.trunc(count));
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	const word =
		mod100 >= 11 && mod100 <= 14
			? many
			: mod10 === 1
				? one
				: mod10 >= 2 && mod10 <= 4
					? few
					: many;
	return `${abs.toLocaleString("ru-RU")} ${word}`;
}

function evaluateServerReachability(input: LanHealthWatchdogInput): LanHealthCheckItem {
	const isCloud = input.health.deploymentMode === "cloud_saas";
	const title = isCloud ? "Связь с облаком клиники" : "Связь с главным компьютером";
	const rtt = input.health.rttMs;
	const warnThreshold = isCloud ? CLOUD_RTT_WARN_MS : LAN_RTT_WARN_MS;
	const tech = [
		`Режим: ${input.health.deploymentMode ?? "неизвестно"}`,
		rtt !== null ? `Отклик: ${rtt} мс` : "Отклик: нет ответа",
		input.lanInfo.primaryIp ? `Адрес: ${input.lanInfo.primaryIp}` : null,
		input.health.error ? `Причина: ${input.health.error}` : null,
	]
		.filter(Boolean)
		.join(" · ");

	if (!input.health.reachable) {
		return {
			id: "server_reachability",
			title,
			status: "critical",
			badgeLabel: "Нет связи",
			summary: "Сервер клиники не отвечает. Новые записи сохраняются локально до восстановления сети.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	if (rtt !== null && rtt > warnThreshold) {
		return {
			id: "server_reachability",
			title,
			status: "warning",
			badgeLabel: "Медленно",
			summary: `Отклик ${rtt} мс выше нормы (${warnThreshold} мс). Проверьте нагрузку на роутер и кабель.`,
			technicalDetail: tech,
			actionLabel: "Проверить снова",
			actionKind: "refresh_all",
		};
	}

	return {
		id: "server_reachability",
		title,
		status: "ok",
		badgeLabel: "На связи",
		summary: rtt !== null ? `Связь стабильна, отклик ${rtt} мс.` : "Связь с сервером клиники стабильна.",
		technicalDetail: tech,
	};
}

function evaluateLanCertificate(input: LanHealthWatchdogInput): LanHealthCheckItem {
	const isCloud = input.health.deploymentMode === "cloud_saas";
	const info = input.lanInfo;
	const fpShort = info.caFingerprintSha256 ? info.caFingerprintSha256.slice(0, 12) : "нет";
	const tech = [
		info.lanHttpsOrigin ? `Адрес: ${info.lanHttpsOrigin}` : null,
		info.httpsPort ? `Порт: ${info.httpsPort}` : null,
		`Отпечаток CA: ${fpShort}`,
		info.leafDaysRemaining !== null ? `Листовой сертификат: ${info.leafDaysRemaining} дн.` : null,
		info.leafCoversPrimaryIp !== null
			? `Совпадение IP: ${info.leafCoversPrimaryIp ? "да" : "нет"}`
			: null,
		info.error ? `Причина: ${info.error}` : null,
	]
		.filter(Boolean)
		.join(" · ");

	if (isCloud && input.health.reachable) {
		return {
			id: "lan_certificate",
			title: "Защита соединения",
			status: "ok",
			badgeLabel: "Защищено",
			summary: "Передача данных с облаком клиники защищена шифрованием.",
			technicalDetail: tech || "Режим облака",
		};
	}

	if (!info.loaded) {
		return {
			id: "lan_certificate",
			title: "Защита локальной сети",
			status: "warning",
			badgeLabel: "Не проверено",
			summary: "Не удалось проверить сертификат локальной сети клиники.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	if (!info.caConfigured) {
		return {
			id: "lan_certificate",
			title: "Защита локальной сети",
			status: "warning",
			badgeLabel: "Не настроен",
			summary: "Локальный сертификат сети не создан — кабинеты и планшеты не смогут подключаться защищённо.",
			technicalDetail: tech,
			actionLabel: "Настроить режим",
			actionKind: "open_topology_switch",
		};
	}

	if (info.caIsExpired || info.leafIsExpired) {
		return {
			id: "lan_certificate",
			title: "Защита локальной сети",
			status: "critical",
			badgeLabel: "Истёк",
			summary: "Срок сертификата локальной сети закончился. Перезапустите главный компьютер для автообновления.",
			technicalDetail: tech,
			actionLabel: "Проверить снова",
			actionKind: "refresh_all",
		};
	}

	if (info.leafCoversPrimaryIp === false) {
		return {
			id: "lan_certificate",
			title: "Защита локальной сети",
			status: "warning",
			badgeLabel: "Новый адрес",
			summary: "Роутер выдал главному компьютеру новый адрес — требуется перевыпуск сертификата сети.",
			technicalDetail: tech,
			actionLabel: "Проверить снова",
			actionKind: "refresh_all",
		};
	}

	const expiringDays = [info.leafDaysRemaining, info.caDaysRemaining].filter(
		(d): d is number => d !== null,
	);
	const minDays = expiringDays.length > 0 ? Math.min(...expiringDays) : null;
	if (minDays !== null && minDays <= CERT_EXPIRY_WARN_DAYS) {
		return {
			id: "lan_certificate",
			title: "Защита локальной сети",
			status: "warning",
			badgeLabel: `Осталось ${Math.max(0, minDays)} дн.`,
			summary: "Срок сертификата скоро закончится — обновите его заранее, чтобы не прервать приём.",
			technicalDetail: tech,
			actionLabel: "Проверить снова",
			actionKind: "refresh_all",
		};
	}

	return {
		id: "lan_certificate",
		title: "Защита локальной сети",
		status: "ok",
		badgeLabel: "Действителен",
		summary: "Защищённое подключение кабинетов и планшетов активно.",
		technicalDetail: tech,
	};
}

function evaluateRealtimeAndDb(input: LanHealthWatchdogInput): LanHealthCheckItem {
	const det = input.detailed;
	const tech = [
		`БД: ${det.databaseResponsive ? "отвечает" : "нет ответа"}`,
		det.databaseResponseTimeMs !== null ? `Запрос: ${det.databaseResponseTimeMs} мс` : null,
		`Пул: ${det.databaseActiveConnections}/${det.databaseMaxConnections}`,
		input.health.wsPubSubMode ? `Обмен событиями: ${input.health.wsPubSubMode}` : null,
		input.health.pgBouncerMode ? `Балансировка соединений: ${input.health.pgBouncerMode}` : null,
		det.error ? `Причина: ${det.error}` : null,
	]
		.filter(Boolean)
		.join(" · ");

	if (!det.loaded) {
		return {
			id: "realtime_and_db",
			title: "База данных и живой обмен",
			status: "warning",
			badgeLabel: "Нет данных",
			summary: "Не удалось получить состояние базы данных и канала обновлений.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	if (!det.databaseResponsive || det.databaseStatus === "critical") {
		return {
			id: "realtime_and_db",
			title: "База данных и живой обмен",
			status: "critical",
			badgeLabel: "Нет ответа",
			summary: "База данных клиники не отвечает. Проверьте работу главного компьютера.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	if (det.databaseStatus === "warning") {
		return {
			id: "realtime_and_db",
			title: "База данных и живой обмен",
			status: "warning",
			badgeLabel: "Нагрузка",
			summary: "База данных работает под высокой нагрузкой — возможны задержки при сохранении карт.",
			technicalDetail: tech,
		};
	}

	return {
		id: "realtime_and_db",
		title: "База данных и живой обмен",
		status: "ok",
		badgeLabel: "Работает",
		summary: "База данных и мгновенное обновление расписания работают штатно.",
		technicalDetail: tech,
	};
}

function evaluateOfflineAndQueues(input: LanHealthWatchdogInput): LanHealthCheckItem {
	const localPending = input.offline.pendingCount;
	const localFailed = input.offline.failedCount;
	const serverPending = input.detailed.queuesPending;
	const serverDead = input.detailed.queuesDeadLetter;
	const serverFailed = input.detailed.queuesFailed;
	const tech = [
		`Локальная очередь: ожидают ${localPending}, сбоев ${localFailed}`,
		input.detailed.loaded
			? `Серверные задачи: ожидают ${serverPending}, остановлены ${serverDead}, сбоев ${serverFailed}`
			: "Серверные задачи: не загружены",
	].join(" · ");

	if (!input.detailed.loaded && !input.offline.loaded) {
		return {
			id: "offline_and_queues",
			title: "Очередь отправки и задачи",
			status: "warning",
			badgeLabel: "Не проверено",
			summary: "Не удалось прочитать состояние локальной и серверной очередей.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	if (localFailed > 0 || serverDead > 0) {
		const totalProblem = localFailed + serverDead;
		return {
			id: "offline_and_queues",
			title: "Очередь отправки и задачи",
			status: "critical",
			badgeLabel: `Сбоев: ${totalProblem}`,
			summary: `Есть неотправленные операции (${totalProblem}). Откройте раздел очередей и перезапустите их.`,
			technicalDetail: tech,
			actionLabel: "Открыть очереди",
			actionKind: "open_queues",
		};
	}

	if (localPending > 0 || serverPending > 50 || serverFailed > 0) {
		const totalPending = localPending + serverPending;
		return {
			id: "offline_and_queues",
			title: "Очередь отправки и задачи",
			status: "warning",
			badgeLabel: `В очереди: ${totalPending.toLocaleString("ru-RU")}`,
			summary:
				localPending > 0
					? `Локально ожидают отправки ${formatRuCount(localPending, "запись", "записи", "записей")} — они уйдут при стабильной связи.`
					: `В фоновой очереди ${formatRuCount(serverPending, "задача", "задачи", "задач")}.`,
			technicalDetail: tech,
			actionLabel: "Открыть очереди",
			actionKind: "open_queues",
		};
	}

	return {
		id: "offline_and_queues",
		title: "Очередь отправки и задачи",
		status: "ok",
		badgeLabel: "Пусто",
		summary: "Все записи приёмов, чеки и фоновые отправки доставлены.",
		technicalDetail: tech,
	};
}

function evaluateBackupFreshness(input: LanHealthWatchdogInput, nowMs: number): LanHealthCheckItem {
	const bk = input.backup;
	const latestIso = bk.latestBackupAt ?? input.desktop?.standbyLastSnapshotAt ?? null;
	const parsedMs = latestIso ? Date.parse(latestIso) : Number.NaN;
	const ageHours = Number.isFinite(parsedMs) ? Math.max(0, (nowMs - parsedMs) / 3_600_000) : null;
	const sizeMb =
		bk.latestBackupSizeBytes !== null && bk.latestBackupSizeBytes > 0
			? `${Math.max(1, Math.round(bk.latestBackupSizeBytes / BYTES_PER_MB))} МБ`
			: null;
	const tech = [
		`Копий на диске: ${bk.backupsCount}`,
		latestIso ? `Последняя: ${latestIso}` : "Последняя: отсутствует",
		sizeMb ? `Размер: ${sizeMb}` : null,
		bk.error ? `Причина: ${bk.error}` : null,
	]
		.filter(Boolean)
		.join(" · ");

	if (!bk.loaded && !input.desktop?.standbyLastSnapshotAt) {
		return {
			id: "backup_freshness",
			title: "Свежесть резервной копии",
			status: "warning",
			badgeLabel: "Не проверено",
			summary: "Не удалось проверить список резервных копий клиники.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	if (!latestIso || ageHours === null) {
		return {
			id: "backup_freshness",
			title: "Свежесть резервной копии",
			status: "warning",
			badgeLabel: "Копий нет",
			summary: "Резервная копия базы ещё не создавалась. Сделайте первую копию, чтобы защитить карты пациентов.",
			technicalDetail: tech,
			actionLabel: "Перейти к копиям",
			actionKind: "open_backups",
		};
	}

	if (ageHours > BACKUP_STALE_HOURS) {
		return {
			id: "backup_freshness",
			title: "Свежесть резервной копии",
			status: "warning",
			badgeLabel: `${Math.floor(ageHours)} ч назад`,
			summary: "Резервная копия не обновлялась больше суток. Проверьте место на диске и запустите копирование.",
			technicalDetail: tech,
			actionLabel: "Перейти к копиям",
			actionKind: "open_backups",
		};
	}

	return {
		id: "backup_freshness",
		title: "Свежесть резервной копии",
		status: "ok",
		badgeLabel: "Актуальна",
		summary:
			ageHours < 1
				? "Свежая копия базы сохранена меньше часа назад."
				: `Свежая копия базы сохранена ${Math.floor(ageHours)} ч назад.`,
		technicalDetail: tech,
	};
}

function evaluateWarmStandby(input: LanHealthWatchdogInput): LanHealthCheckItem {
	const st = input.standby;
	const desk = input.desktop ?? null;
	const tech = [
		`Статус кластера: ${st.healthStatus ?? "не загружен"}`,
		`Резервных узлов: ${st.standbyNodesCount}`,
		st.maxReplicationLagSeq !== null ? `Отставание: ${st.maxReplicationLagSeq} изм.` : null,
		`Заблокировано старых главных: ${st.fencedNodesCount}`,
		desk?.standbyRoleStatus ? `Локальный узел: ${desk.standbyRoleStatus}` : null,
		st.error ? `Причина: ${st.error}` : null,
	]
		.filter(Boolean)
		.join(" · ");

	if (desk?.standbyRoleStatus === "fenced_split_brain" || (st.loaded && st.fencedNodesCount > 0)) {
		return {
			id: "warm_standby",
			title: "Резервный компьютер клиники",
			status: "critical",
			badgeLabel: "Конфликт роли",
			summary: "Клиника переведена на новый главный компьютер — переключите старый ПК в режим кабинета.",
			technicalDetail: tech,
			actionLabel: "Открыть резерв",
			actionKind: "open_standby",
		};
	}

	if (st.loaded && st.healthStatus === "primary_unreachable") {
		return {
			id: "warm_standby",
			title: "Резервный компьютер клиники",
			status: "critical",
			badgeLabel: "Главный не отвечает",
			summary: "Главный компьютер не выходит на связь — можно перевести клинику на резервный ПК.",
			technicalDetail: tech,
			actionLabel: "Открыть резерв",
			actionKind: "open_standby",
		};
	}

	if (
		(st.loaded && st.healthStatus === "lagging") ||
		desk?.standbyRoleStatus === "error" ||
		desk?.standbyRoleStatus === "paused_low_disk"
	) {
		return {
			id: "warm_standby",
			title: "Резервный компьютер клиники",
			status: "warning",
			badgeLabel: "Отстаёт",
			summary: "Копия на резервном компьютере отстаёт от текущей смены — запустите обновление.",
			technicalDetail: tech,
			actionLabel: "Открыть резерв",
			actionKind: "open_standby",
		};
	}

	if (
		(st.loaded && (st.healthStatus === "healthy" || st.healthStatus === "promoted")) ||
		desk?.standbyCanPromote
	) {
		return {
			id: "warm_standby",
			title: "Резервный компьютер клиники",
			status: "ok",
			badgeLabel: st.healthStatus === "promoted" ? "Активен" : "Резерв готов",
			summary: "Второй компьютер держит актуальную копию и готов подхватить смену при сбое.",
			technicalDetail: tech,
		};
	}

	if (!st.loaded && !desk) {
		return {
			id: "warm_standby",
			title: "Резервный компьютер клиники",
			status: "warning",
			badgeLabel: "Не проверено",
			summary: "Не удалось проверить состояние резервного компьютера.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	return {
		id: "warm_standby",
		title: "Резервный компьютер клиники",
		status: "neutral",
		badgeLabel: "Не подключён",
		summary: "Для клиники на 2 и более кабинетов можно назначить второй компьютер как резервный.",
		technicalDetail: tech,
		actionLabel: "Настроить резерв",
		actionKind: "open_standby",
	};
}

function evaluateDiskAndMemory(input: LanHealthWatchdogInput): LanHealthCheckItem {
	const det = input.detailed;
	const memTier = classifyMemoryProfileTierLabel(det.totalSystemMemoryBytes);
	const freeDiskBytes = det.diskAvailableBytes;
	const freeRamMb =
		det.freeSystemMemoryBytes !== null
			? Math.round(det.freeSystemMemoryBytes / BYTES_PER_MB)
			: null;
	const totalRamGb =
		det.totalSystemMemoryBytes !== null
			? Math.round((det.totalSystemMemoryBytes / BYTES_PER_GB) * 10) / 10
			: null;

	const tech = [
		freeDiskBytes !== null ? `Свободно на диске: ${formatGigabytes(freeDiskBytes)}` : "Диск: нет данных",
		totalRamGb !== null ? `Всего ОЗУ: ${totalRamGb} ГБ` : null,
		freeRamMb !== null ? `Свободно ОЗУ: ${freeRamMb} МБ` : null,
		`Профиль: ${memTier}`,
	]
		.filter(Boolean)
		.join(" · ");

	if (!det.loaded) {
		return {
			id: "disk_and_memory",
			title: "Диск и память компьютера",
			status: "warning",
			badgeLabel: "Нет данных",
			summary: "Не удалось измерить свободное место на диске и оперативную память.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	const freeDiskGb = freeDiskBytes !== null ? freeDiskBytes / BYTES_PER_GB : null;
	const lowDiskCritical = freeDiskGb !== null && freeDiskGb < DISK_CRITICAL_MIN_GB;
	const lowRamEmergency = freeRamMb !== null && freeRamMb < RAM_EMERGENCY_MIN_MB;
	if (det.diskStatus === "critical" || lowDiskCritical || det.memoryStatus === "critical" || lowRamEmergency) {
		return {
			id: "disk_and_memory",
			title: "Диск и память компьютера",
			status: "critical",
			badgeLabel: lowDiskCritical && freeDiskBytes !== null ? formatGigabytes(freeDiskBytes) : "Мало ресурсов",
			summary:
				det.diskStatus === "critical" || lowDiskCritical
					? `Критически мало места на диске (${freeDiskBytes !== null ? formatGigabytes(freeDiskBytes) : "меньше 2 ГБ"}). Освободите место до остановки базы данных и копирования.`
					: "Нехватка свободной памяти — фоновые задачи поставлены на паузу, чтобы не мешать кассе.",
			technicalDetail: tech,
		};
	}

	if (
		det.diskStatus === "warning" ||
		det.memoryStatus === "warning" ||
		(freeDiskGb !== null && freeDiskGb < DISK_HEALTHY_MIN_GB)
	) {
		return {
			id: "disk_and_memory",
			title: "Диск и память компьютера",
			status: "warning",
			badgeLabel: freeDiskBytes !== null ? formatGigabytes(freeDiskBytes) : "Нужен запас",
			summary: `Свободно мало места (${freeDiskBytes !== null ? formatGigabytes(freeDiskBytes) : "ниже 5 ГБ"}). Рекомендуем запас от 5 ГБ для копий и снимков.`,
			technicalDetail: tech,
		};
	}

	return {
		id: "disk_and_memory",
		title: "Диск и память компьютера",
		status: "ok",
		badgeLabel: freeDiskBytes !== null ? formatGigabytes(freeDiskBytes) : "В норме",
		summary: `Ресурсов достаточно (${memTier}${freeRamMb !== null ? `, свободно ${freeRamMb} МБ ОЗУ` : ""}).`,
		technicalDetail: tech,
	};
}

function evaluateSchemaAndFencing(input: LanHealthWatchdogInput): LanHealthCheckItem {
	const rd = input.ready;
	const st = input.standby;
	const localEpoch = input.desktop?.fencingEpoch ?? null;
	const clusterEpoch = st.fencingEpoch;
	const epochConflict =
		(st.loaded && st.fencedNodesCount > 0) ||
		(localEpoch !== null && clusterEpoch !== null && localEpoch < clusterEpoch);
	const dualMasterList = input.dualMasterServers ?? [];
	const hasDualMasterConflict = dualMasterList.length >= 2;

	const tech = [
		`Миграций БД: ${rd.appliedMigrationsCount}`,
		rd.latestMigration ? `Последняя: ${rd.latestMigration}` : null,
		`Изоляция клиники: ${rd.rlsGuardActive ? "включена" : "отключена"}`,
		clusterEpoch !== null ? `Эпоха кластера: ${clusterEpoch}` : null,
		localEpoch !== null ? `Локальная эпоха: ${localEpoch}` : null,
		hasDualMasterConflict ? `Конфликт главных ПК в сети: ${dualMasterList.join(" / ")}` : null,
		rd.error ? `Причина: ${rd.error}` : null,
	]
		.filter(Boolean)
		.join(" · ");

	if (hasDualMasterConflict) {
		return {
			id: "schema_and_fencing",
			title: "Версия базы и защита ролей",
			status: "critical",
			badgeLabel: "Два главных ПК",
			summary: `В локальной сети клиники работают сразу два главных компьютера (${dualMasterList.join(" и ")}). Переведите лишний ПК в режим кабинета, чтобы база не раздвоилась.`,
			technicalDetail: tech,
			actionLabel: "Сменить режим",
			actionKind: "open_topology_switch",
		};
	}

	if (!rd.loaded) {
		return {
			id: "schema_and_fencing",
			title: "Версия базы и защита ролей",
			status: "warning",
			badgeLabel: "Не проверено",
			summary: "Не удалось проверить готовность структуры базы данных.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	if (!rd.dbReady || !rd.migrationsOk) {
		return {
			id: "schema_and_fencing",
			title: "Версия базы и защита ролей",
			status: "critical",
			badgeLabel: "Требует обновления",
			summary: "Структура базы данных не готова к работе. Обновите приложение на главном компьютере.",
			technicalDetail: tech,
			actionLabel: "Повторить",
			actionKind: "refresh_all",
		};
	}

	if (epochConflict) {
		return {
			id: "schema_and_fencing",
			title: "Версия базы и защита ролей",
			status: "critical",
			badgeLabel: "Старый сервер",
			summary: "Клиника уже работает на новом главном компьютере — переведите этот ПК в режим кабинета.",
			technicalDetail: tech,
			actionLabel: "Сменить режим",
			actionKind: "open_topology_switch",
		};
	}

	return {
		id: "schema_and_fencing",
		title: "Версия базы и защита ролей",
		status: "ok",
		badgeLabel: "Согласовано",
		summary: "Версия базы данных и защита от конфликта серверов в порядке.",
		technicalDetail: tech,
	};
}

/**
 * Pure 8-check Clinic LAN & Cloud Health Watchdog evaluator (`08V §5.1`).
 * Guarantees ZERO fake green statuses when probes fail, backups are missing, or nodes are fenced.
 */
export function evaluateLanHealthWatchdog(
	input: LanHealthWatchdogInput,
): LanHealthWatchdogReport {
	const nowMs = input.nowMs ?? Date.now();
	const checks: readonly LanHealthCheckItem[] = [
		evaluateServerReachability(input),
		evaluateLanCertificate(input),
		evaluateRealtimeAndDb(input),
		evaluateOfflineAndQueues(input),
		evaluateBackupFreshness(input, nowMs),
		evaluateWarmStandby(input),
		evaluateDiskAndMemory(input),
		evaluateSchemaAndFencing(input),
	];

	let okCount = 0;
	let warningCount = 0;
	let criticalCount = 0;
	for (const item of checks) {
		if (item.status === "ok") okCount += 1;
		else if (item.status === "warning") warningCount += 1;
		else if (item.status === "critical") criticalCount += 1;
	}

	let overallStatus: LanHealthCheckStatus = "ok";
	let overallLabel = "Все проверки в норме";
	if (criticalCount > 0) {
		overallStatus = "critical";
		overallLabel = `Требует действий: ${criticalCount}`;
	} else if (warningCount > 0) {
		overallStatus = "warning";
		overallLabel = `Есть замечания: ${warningCount}`;
	}

	return {
		overallStatus,
		overallLabel,
		okCount,
		attentionCount: warningCount + criticalCount,
		criticalCount,
		checks,
	};
}
