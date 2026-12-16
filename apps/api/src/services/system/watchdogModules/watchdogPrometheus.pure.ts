import type { HealthStatus, SystemMetrics } from "./watchdog.types.js";

function statusToGaugeNum(status: HealthStatus): 0 | 1 | 2 {
	if (status === "healthy") return 0;
	if (status === "warning") return 1;
	return 2;
}

export function formatPrometheusExposition(metrics: SystemMetrics): string {
	const lines: string[] = [
		"# HELP process_uptime_seconds Process uptime in seconds",
		"# TYPE process_uptime_seconds gauge",
		`process_uptime_seconds ${metrics.uptimeSeconds}`,
		"",
		"# HELP dente_health_status Overall server health status (0=healthy, 1=warning, 2=critical)",
		"# TYPE dente_health_status gauge",
		`dente_health_status ${statusToGaugeNum(metrics.status)}`,
		"",
		"# HELP nodejs_memory_heap_used_bytes Process heap memory used in bytes",
		"# TYPE nodejs_memory_heap_used_bytes gauge",
		`nodejs_memory_heap_used_bytes ${metrics.memory.heapUsed}`,
		"",
		"# HELP nodejs_memory_heap_total_bytes Process heap memory total in bytes",
		"# TYPE nodejs_memory_heap_total_bytes gauge",
		`nodejs_memory_heap_total_bytes ${metrics.memory.heapTotal}`,
		"",
		"# HELP nodejs_memory_rss_bytes Process resident set size in bytes",
		"# TYPE nodejs_memory_rss_bytes gauge",
		`nodejs_memory_rss_bytes ${metrics.memory.rss}`,
		"",
		"# HELP nodejs_memory_external_bytes Process external memory in bytes",
		"# TYPE nodejs_memory_external_bytes gauge",
		`nodejs_memory_external_bytes ${metrics.memory.external}`,
		"",
		"# HELP nodejs_memory_heap_size_limit_bytes V8 heap size limit in bytes",
		"# TYPE nodejs_memory_heap_size_limit_bytes gauge",
		`nodejs_memory_heap_size_limit_bytes ${metrics.memory.heapSizeLimit}`,
		"",
		"# HELP nodejs_memory_heap_usage_ratio Ratio of heap used to heap size limit",
		"# TYPE nodejs_memory_heap_usage_ratio gauge",
		`nodejs_memory_heap_usage_ratio ${metrics.memory.heapUsageRatio.toFixed(4)}`,
		"",
		"# HELP nodejs_memory_status Memory health status (0=healthy, 1=warning, 2=critical)",
		"# TYPE nodejs_memory_status gauge",
		`nodejs_memory_status ${statusToGaugeNum(metrics.memory.status)}`,
		"",
		"# HELP pg_pool_connections_total Total connections in PostgreSQL pool",
		"# TYPE pg_pool_connections_total gauge",
		`pg_pool_connections_total ${metrics.database.totalCount}`,
		"",
		"# HELP pg_pool_connections_idle Idle connections in PostgreSQL pool",
		"# TYPE pg_pool_connections_idle gauge",
		`pg_pool_connections_idle ${metrics.database.idleCount}`,
		"",
		"# HELP pg_pool_connections_active Active connections currently checked out",
		"# TYPE pg_pool_connections_active gauge",
		`pg_pool_connections_active ${metrics.database.activeCount}`,
		"",
		"# HELP pg_pool_connections_max Maximum connections configured for pool",
		"# TYPE pg_pool_connections_max gauge",
		`pg_pool_connections_max ${metrics.database.maxConnections}`,
		"",
		"# HELP pg_pool_waiting_requests Total requests queued waiting for a client",
		"# TYPE pg_pool_waiting_requests gauge",
		`pg_pool_waiting_requests ${metrics.database.waitingCount}`,
		"",
		"# HELP pg_pool_is_responsive PostgreSQL responsive check (1=responsive, 0=unresponsive)",
		"# TYPE pg_pool_is_responsive gauge",
		`pg_pool_is_responsive ${metrics.database.isResponsive ? 1 : 0}`,
		"",
		"# HELP pg_pool_status Database pool health status (0=healthy, 1=warning, 2=critical)",
		"# TYPE pg_pool_status gauge",
		`pg_pool_status ${statusToGaugeNum(metrics.database.status)}`,
	];

	if (metrics.database.responseTimeMs !== null) {
		lines.push(
			"",
			"# HELP pg_ping_response_time_ms PostgreSQL ping round-trip time in milliseconds",
			"# TYPE pg_ping_response_time_ms gauge",
			`pg_ping_response_time_ms ${metrics.database.responseTimeMs}`,
		);
	}

	lines.push(
		"",
		"# HELP dente_unhandled_rejections_total Unhandled promise rejections caught since process start (process stays alive, failures are logged)",
		"# TYPE dente_unhandled_rejections_total counter",
		`dente_unhandled_rejections_total ${metrics.unhandledRejections}`,
		"",
		"# HELP dente_queue_status Background queue health status (0=healthy, 1=warning, 2=critical)",
		"# TYPE dente_queue_status gauge",
		`dente_queue_status ${statusToGaugeNum(metrics.queues.status)}`,
		"",
		"# HELP dente_queue_jobs_total Total background jobs by status",
		"# TYPE dente_queue_jobs_total gauge",
		`dente_queue_jobs_total{status="pending"} ${metrics.queues.pending}`,
		`dente_queue_jobs_total{status="processing"} ${metrics.queues.processing}`,
		`dente_queue_jobs_total{status="dead_letter"} ${metrics.queues.deadLetter}`,
		`dente_queue_jobs_total{status="failed"} ${metrics.queues.failed}`,
		`dente_queue_jobs_total{status="completed"} ${metrics.queues.completed}`,
		`dente_queue_jobs_total{status="cancelled"} ${metrics.queues.cancelled}`,
	);

	for (const [qName, qStats] of Object.entries(metrics.queues.queues)) {
		const escapedQName = qName
			.replace(/\\/g, "\\\\")
			.replace(/"/g, '\\"')
			.replace(/\n/g, "\\n");
		lines.push(
			`dente_queue_jobs{queue="${escapedQName}",status="pending"} ${qStats.pending}`,
			`dente_queue_jobs{queue="${escapedQName}",status="processing"} ${qStats.processing}`,
			`dente_queue_jobs{queue="${escapedQName}",status="dead_letter"} ${qStats.deadLetter}`,
			`dente_queue_jobs{queue="${escapedQName}",status="failed"} ${qStats.failed}`,
		);
	}

	if (metrics.disk) {
		lines.push(
			"",
			"# HELP dente_disk_available_bytes Available filesystem bytes for clinic storage",
			"# TYPE dente_disk_available_bytes gauge",
			`dente_disk_available_bytes ${metrics.disk.availableBytes}`,
			"",
			"# HELP dente_disk_total_bytes Total filesystem bytes for clinic storage",
			"# TYPE dente_disk_total_bytes gauge",
			`dente_disk_total_bytes ${metrics.disk.totalBytes}`,
			"",
			"# HELP dente_disk_status Disk space health status (0=healthy, 1=warning, 2=critical)",
			"# TYPE dente_disk_status gauge",
			`dente_disk_status ${statusToGaugeNum(metrics.disk.status)}`,
		);
	}

	lines.push("");
	return lines.join("\n");
}
