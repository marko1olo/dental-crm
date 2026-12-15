import type {
	BundleReconciliationResponse,
	MigrationEntityKind,
	MigrationReconciliationCheck,
	MigrationReconciliationReport,
} from "@dental/shared";
import {
	formatKopecksRu,
	kopecksToNumericString,
	migrationEntityKindTitles,
	parseKopecks,
	toExactKopecks,
} from "@dental/shared";

export function rublesFromKopecks(kopecks: number | bigint): number {
	if (typeof kopecks === "bigint") {
		if (
			kopecks <= BigInt(Number.MAX_SAFE_INTEGER) &&
			kopecks >= BigInt(Number.MIN_SAFE_INTEGER)
		) {
			return Number(kopecksToNumericString(toExactKopecks(kopecks)));
		}
		const neg = kopecks < 0n;
		const abs = neg ? -kopecks : kopecks;
		const whole = abs / 100n;
		const frac = (abs % 100n).toString().padStart(2, "0");
		return Number(`${neg ? "-" : ""}${whole}.${frac}`);
	}
	return Number(kopecksToNumericString(toExactKopecks(Math.round(kopecks))));
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

export function formatBigIntKopecksRu(kopecksRaw: string): string {
	const trimmed = (kopecksRaw || "0").trim();
	const kop = /^-?\d+$/.test(trimmed) ? BigInt(trimmed) : 0n;
	const negative = kop < 0n;
	const abs = negative ? -kop : kop;
	const rub = abs / 100n;
	const frac = (abs % 100n).toString().padStart(2, "0");
	const rubStr = rub.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
	return `${negative ? "-" : ""}${rubStr},${frac} ₽`;
}

/** Печатный HTML-акт сверки переноса (А4) по пакету миграции. */
export function buildBundleReconciliationHtml(input: {
	bundleTitle: string;
	vendorName: string | null;
	generatedAtIso: string;
	report: BundleReconciliationResponse;
}): string {
	const title = escapeHtml(input.bundleTitle);
	const vendor = escapeHtml(input.vendorName ?? "Выгрузка клиники");
	const verdictText = input.report.balanced
		? "Перенос полностью сошёлся до копейки"
		: "Обнаружены расхождения — часть записей требует разбора";
	const verdictColor = input.report.balanced ? "#0d9488" : "#b91c1c";

	const entityTotals = new Map<
		MigrationEntityKind,
		{ source: number; created: number; updated: number; dup: number; quar: number }
	>();
	const allChecks: MigrationReconciliationCheck[] = [];
	for (const runRep of input.report.runReports) {
		for (const check of runRep.checks) {
			allChecks.push(check);
		}
		for (const eb of runRep.entityBreakdown) {
			const prev = entityTotals.get(eb.entityKind) ?? {
				source: 0,
				created: 0,
				updated: 0,
				dup: 0,
				quar: 0,
			};
			prev.source += eb.sourceRows;
			prev.created += eb.created;
			prev.updated += eb.updated;
			prev.dup += eb.duplicates;
			prev.quar += eb.quarantined;
			entityTotals.set(eb.entityKind, prev);
		}
	}

	const entityRowsHtml = Array.from(entityTotals.entries())
		.map(([kind, counts]) => {
			const label = escapeHtml(migrationEntityKindTitles[kind] ?? kind);
			return `<tr>
				<td>${label}</td>
				<td class="num">${counts.source}</td>
				<td class="num">${counts.created}</td>
				<td class="num">${counts.updated}</td>
				<td class="num">${counts.dup}</td>
				<td class="num">${counts.quar}</td>
			</tr>`;
		})
		.join("\n");

	const checksHtml = allChecks
		.slice(0, 32)
		.map((check) => {
			const mark = check.passed ? "✓" : "!";
			const cls = check.passed ? "ok" : "bad";
			return `<tr class="${cls}">
				<td>${mark} ${escapeHtml(check.title)}</td>
				<td>${escapeHtml(String(check.expected))}</td>
				<td>${escapeHtml(String(check.actual))}</td>
				<td>${escapeHtml(check.detail)}</td>
			</tr>`;
		})
		.join("\n");

	return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>Акт сверки переноса данных — ${title}</title>
<style>
	@page { size: A4; margin: 16mm; }
	body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #f8fafc; }
	.sheet { max-width: 820px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px 32px; }
	h1 { font-size: 20px; margin: 0 0 6px; }
	.meta { color: #64748b; font-size: 13px; margin-bottom: 18px; }
	.verdict { border-left: 4px solid ${verdictColor}; background: #f1f5f9; padding: 12px 16px; border-radius: 8px; margin-bottom: 20px; font-weight: 600; color: ${verdictColor}; }
	.kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 22px; }
	.kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; }
	.kpi-label { font-size: 11px; color: #64748b; }
	.kpi-val { font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 4px; }
	h2 { font-size: 15px; margin: 20px 0 8px; }
	table { width: 100%; border-collapse: collapse; font-size: 12.5px; margin-bottom: 16px; }
	th, td { border-bottom: 1px solid #e2e8f0; padding: 7px 8px; text-align: left; }
	th { color: #475569; font-weight: 600; background: #f8fafc; }
	.num { text-align: right; font-variant-numeric: tabular-nums; }
	tr.bad td { color: #b91c1c; }
	.sign { display: flex; justify-content: space-between; margin-top: 28px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #475569; }
	@media print { body { background: #fff; padding: 0; } .sheet { border: none; padding: 0; } }
</style>
</head>
<body>
<div class="sheet">
	<h1>Акт сверки переноса данных в DENTE CRM</h1>
	<div class="meta">Пакет: ${title} · Источник: ${vendor} · Дата: ${escapeHtml(input.generatedAtIso.slice(0, 16).replace("T", " "))}</div>
	<div class="verdict">${escapeHtml(verdictText)}</div>
	<div class="kpis">
		<div class="kpi"><div class="kpi-label">Сумма оплат в источнике</div><div class="kpi-val">${escapeHtml(formatBigIntKopecksRu(input.report.sourceMoneyTotalKopecks))}</div></div>
		<div class="kpi"><div class="kpi-label">Перенесено в DENTE</div><div class="kpi-val">${escapeHtml(formatBigIntKopecksRu(input.report.loadedMoneyTotalKopecks))}</div></div>
		<div class="kpi"><div class="kpi-label">В списке на разбор</div><div class="kpi-val">${escapeHtml(formatBigIntKopecksRu(input.report.quarantinedMoneyTotalKopecks))}</div></div>
		<div class="kpi"><div class="kpi-label">Авансы в источнике / перенесено</div><div class="kpi-val">${escapeHtml(formatBigIntKopecksRu(input.report.sourceAdvancesKopecks))} / ${escapeHtml(formatBigIntKopecksRu(input.report.loadedAdvancesKopecks))}</div></div>
		<div class="kpi"><div class="kpi-label">Долги пациентов / перенесено</div><div class="kpi-val">${escapeHtml(formatBigIntKopecksRu(input.report.sourceDebtsKopecks))} / ${escapeHtml(formatBigIntKopecksRu(input.report.loadedDebtsKopecks))}</div></div>
		<div class="kpi"><div class="kpi-label">Таблиц в сверке</div><div class="kpi-val">${input.report.runReports.length}</div></div>
	</div>
	<h2>Итоги по разделам клиники</h2>
	<table>
		<thead><tr><th>Раздел</th><th class="num">В файле</th><th class="num">Создано</th><th class="num">Обновлено</th><th class="num">Совпадений</th><th class="num">На разбор</th></tr></thead>
		<tbody>${entityRowsHtml || '<tr><td colspan="6">Нет табличных данных</td></tr>'}</tbody>
	</table>
	<h2>Контрольные проверки сохранности</h2>
	<table>
		<thead><tr><th>Проверка</th><th>Ожидалось</th><th>Факт</th><th>Комментарий</th></tr></thead>
		<tbody>${checksHtml || '<tr><td colspan="4">Проверки ещё не выполнялись</td></tr>'}</tbody>
	</table>
	<div class="sign">
		<span>Руководитель клиники: _____________________</span>
		<span>Ответственный за перенос: _____________________</span>
	</div>
</div>
</body>
</html>`;
}

/** Отчёт сверки в CSV — для передачи клинике вместе с актом о переносе. */
export function reconciliationReportCsv(
	report: MigrationReconciliationReport,
): string {
	const cell = (value: string | number | boolean | null): string => {
		if (value === null) return "";
		const text = String(value).replace(/\s+/g, " ").trim();
		return /[;"\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
	};

	const lines: string[] = [];
	lines.push(`Отчёт сверки переноса;${cell(report.runId)}`);
	lines.push(`Сформирован;${cell(report.generatedAt)}`);
	lines.push(
		`Итог;${report.balanced ? "СОШЛОСЬ" : "НЕ СОШЛОСЬ — перенос неполон"}`,
	);
	lines.push("");
	lines.push("Проверка;Ожидалось;Получено;Результат;Пояснение");
	for (const check of report.checks) {
		lines.push(
			[
				check.title,
				check.expected,
				check.actual,
				check.passed ? "пройдена" : "НЕ ПРОЙДЕНА",
				check.detail,
			]
				.map(cell)
				.join(";"),
		);
	}
	lines.push("");
	lines.push(
		"Сущность;Строк в источнике;Создано;Обновлено;Дублей;В карантине;Пропущено",
	);
	for (const entity of report.entityBreakdown) {
		lines.push(
			[
				entity.entityKind,
				entity.sourceRows,
				entity.created,
				entity.updated,
				entity.duplicates,
				entity.quarantined,
				entity.skipped,
			]
				.map(cell)
				.join(";"),
		);
	}
	const anyMoneyFigure =
		report.sourceMoneyTotalRub !== null ||
		report.loadedMoneyTotalRub !== null ||
		report.quarantinedMoneyTotalRub !== null;
	if (anyMoneyFigure) {
		lines.push("");
		lines.push("Деньги;Значение");
		const csvMoney = (value: number | null): string =>
			value === null ? "не определяется" : formatKopecksRu(parseKopecks(value));
		lines.push(
			`Сумма в источнике;${cell(csvMoney(report.sourceMoneyTotalRub))}`,
		);
		lines.push(`Загружено;${cell(csvMoney(report.loadedMoneyTotalRub))}`);
		lines.push(
			`В карантине;${cell(csvMoney(report.quarantinedMoneyTotalRub))}`,
		);
		if (report.sourceMoneyTotalRub === null) {
			lines.push(
				`Почему сумма в источнике не определяется;${cell(
					"Независимая сумма платежей источника не посчитана; сверьте суммы по выгрузке источника вручную.",
				)}`,
			);
		}
	}

	return lines.join("\r\n");
}
