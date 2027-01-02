import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Plus, Search, ShieldAlert } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteDateInput,
	DenteDrawer,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DentePopover,
	DenteProgressBar,
	DenteRingGauge,
	DenteSegmented,
	DenteSelect,
	DenteSkeleton,
	DenteStatTile,
	DenteStatusBanner,
	DenteTextarea,
	DenteVirtualTable,
	ResponsiveModalSurface,
} from "../index";
import {
	isValidFdiToothNumber as isWebValidFdiToothNumber,
	toCanonicalDbToothState,
} from "../../../utils/dentalFormulaFdi";
import {
	clearModalBackStack,
	getModalBackStackDepth,
	handleHardwareBackAction,
	pushModalBackHandler,
} from "../../../native/mobile/modalBackStack";

function assertCleanRenderedHtml(html: string, contextName: string, maxPrimaryCtas = 1): void {
	const visibleText = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

	assert.equal(
		/(?:043\/у|804н|54-ФЗ|257\/у)/i.test(visibleText),
		false,
		`[${contextName}] Регуляторные коды утекли в UI: ${visibleText.slice(0, 180)}`,
	);
	assert.equal(
		/(?:в\s*1\s*клик|1-клик|\bindexeddb\b|копеечн(?:ая|ой|ую|ые)?\s+точност)/i.test(visibleText),
		false,
		`[${contextName}] Утечка дев-жаргона в UI: ${visibleText.slice(0, 180)}`,
	);
	assert.equal(
		/[А-Яа-яЁё]+\s+&\s+[А-Яа-яЁё]+/.test(visibleText),
		false,
		`[${contextName}] Англицизм '&' вместо «и»`,
	);

	const classMatches = [...html.matchAll(/\bclass="([^"]*)"/gi)].map((m) => m[1] || "");
	for (const cls of classMatches) {
		assert.equal(
			/\bbg-\[var\(--teal(?:,[^\]/]+)?\)\](?!\/)/.test(cls),
			false,
			`[${contextName}] Запрещённый фон bg-[var(--teal)] в классе: ${cls}`,
		);
		assert.equal(
			/(?:bg-\[#(?:1e293b|334155|0f172a|2dd4bf)\]|bg-slate-(?:800|900)|bg-white(?![/\w-])|bg-gradient-to-)/.test(cls),
			false,
			`[${contextName}] Запрещённый цвет/градиент в классе: ${cls}`,
		);
		assert.equal(
			/\buppercase\b/.test(cls),
			false,
			`[${contextName}] Запрещённый класс uppercase в UI: ${cls}`,
		);
		assert.equal(
			/\bz-\[(?:[3-9]\d{2,}|1\d{3,})\]/.test(cls),
			false,
			`[${contextName}] Запрещённый z-[300+] в классе: ${cls}`,
		);
		assert.equal(
			/pointer:coarse/i.test(cls),
			false,
			`[${contextName}] Запрещённый pointer:coarse в классе: ${cls}`,
		);
	}

	const buttonMatches = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)];
	let primaryCount = 0;
	for (const [, attrs = "", inner = ""] of buttonMatches) {
		const clsMatch = attrs.match(/\bclass="([^"]*)"/i);
		const cls = clsMatch ? clsMatch[1] || "" : "";
		if (cls.includes("bg-[var(--primary)]")) {
			primaryCount++;
		}
		const txt = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
		assert.equal(
			/(?:^|\s)(?:->|=>)(?:\s|$)|\s>\s/.test(txt),
			false,
			`[${contextName}] ASCII-стрелка в тексте кнопки: ${txt}`,
		);
	}
	assert.ok(
		primaryCount <= maxPrimaryCtas,
		`[${contextName}] Превышен лимит Primary CTA: ${primaryCount} > ${maxPrimaryCtas}`,
	);
}

test("DenteButton enforces Primary token, mobile 44px max-md targets, and clinicalAutonomy unlock", () => {
	const primaryHtml = renderToStaticMarkup(
		React.createElement(DenteButton, {
			variant: "primary",
			disabled: true,
			leftIcon: React.createElement(Plus),
			children: "Сохранить приём",
		}),
	);
	assertCleanRenderedHtml(primaryHtml, "DenteButton.primary", 1);
	assert.ok(primaryHtml.includes("bg-[var(--primary)]"), "Primary must use var(--primary)");
	assert.ok(primaryHtml.includes("text-[var(--primary-fg)]"), "Primary must use semantic var(--primary-fg)");
	assert.equal(primaryHtml.includes("text-white"), false, "Primary must not hardcode text-white");
	assert.ok(primaryHtml.includes('data-size="md"'), "Primary size must use :where() data-size token");
	assert.equal(
		/<button\b[^>]*\sdisabled(?:=""|\s|>)/i.test(primaryHtml),
		false,
		"Mandate 8e: clinicalAutonomy keeps Primary CTA unlocked",
	);

	const disabledSecondaryHtml = renderToStaticMarkup(
		React.createElement(DenteButton, {
			variant: "secondary",
			disabled: true,
			children: "Вторичная",
		}),
	);
	assert.equal(
		/<button\b[^>]*\sdisabled(?:=""|\s|>)/i.test(disabledSecondaryHtml),
		true,
		"Secondary button respects explicit disabled prop",
	);

	const variantsHtml = renderToStaticMarkup(
		React.createElement(
			"div",
			null,
			React.createElement(DenteButton, { variant: "secondary", size: "sm", children: "Отмена" }),
			React.createElement(DenteButton, { variant: "ghost", size: "md", children: "Сбросить" }),
			React.createElement(DenteButton, { variant: "destructive", size: "md", children: "Удалить" }),
			React.createElement(DenteButton, { variant: "destructive-ghost", size: "lg", children: "Аннулировать" }),
		),
	);
	assertCleanRenderedHtml(variantsHtml, "DenteButton.variants", 0);
	assert.ok(variantsHtml.includes('data-size="lg"'), "lg size uses :where() data-size token for 52px sticky mobile CTA");

	const iconOnlyMdHtml = renderToStaticMarkup(
		React.createElement(DenteButton, {
			variant: "ghost",
			size: "md",
			"aria-label": "Удалить правило",
			leftIcon: React.createElement(Plus),
		}),
	);
	assert.ok(iconOnlyMdHtml.includes("dente-ui-btn--icon-only"));
	assert.ok(iconOnlyMdHtml.includes('data-icon-only="true"'));
	assert.ok(iconOnlyMdHtml.includes('data-size="md"'));
	assert.equal(/\bpx-3\.5\b/.test(iconOnlyMdHtml), false, "Icon-only md button must not emit px-3.5 that squashes SVG");
	assert.equal(/max-md:px-4\b/.test(iconOnlyMdHtml), false, "Icon-only md button must not emit max-md:px-4 that squashes SVG");
});

test("DenteMoney formats integer/bigint kopecks strictly and renders em-dash for null/undefined/NaN", () => {
	const nullHtml = renderToStaticMarkup(React.createElement(DenteMoney, { kopecks: null }));
	const undefHtml = renderToStaticMarkup(React.createElement(DenteMoney, { kopecks: undefined }));
	const nanHtml = renderToStaticMarkup(React.createElement(DenteMoney, { kopecks: Number.NaN }));
	assert.ok(nullHtml.includes("—") && !nullHtml.includes("0"), "null must render '—', never 0 ₽");
	assert.ok(undefHtml.includes("—") && !undefHtml.includes("0"), "undefined must render '—'");
	assert.ok(nanHtml.includes("—") && !nanHtml.includes("0"), "NaN must render '—'");

	const exactHtml = renderToStaticMarkup(
		React.createElement(DenteMoney, {
			kopecks: 150050,
			showKopecks: true,
			showSign: true,
			size: "hero",
			emphasize: "positive",
		}),
	);
	assert.ok(exactHtml.includes("+1\u00a0500,50\u00a0₽"), `Unexpected money format: ${exactHtml}`);
	assert.ok(exactHtml.includes("dente-money"), "Must include .dente-money class");
	assert.ok(exactHtml.includes("tabular-nums"), "Must enforce tabular-nums");

	const bigintHtml = renderToStaticMarkup(
		React.createElement(DenteMoney, { kopecks: 250000n, emphasize: "debt" }),
	);
	assert.ok(bigintHtml.includes("2\u00a0500\u00a0₽"), `Unexpected bigint format: ${bigintHtml}`);
});

test("ResponsiveModalSurface isolates two instances via useId, renders 1 [X] button, and integrates Android back stack", () => {
	const html = renderToStaticMarkup(
		React.createElement(
			"div",
			null,
			React.createElement(ResponsiveModalSurface, {
				open: true,
				onClose: () => {},
				title: "Оформление счёта",
				subtitle: "Иванова Мария",
				primaryAction: { label: "Принять оплату", onClick: () => {} },
				children: React.createElement("p", null, "Сумма к оплате"),
			}),
			React.createElement(ResponsiveModalSurface, {
				open: true,
				onClose: () => {},
				title: "План лечения",
				children: React.createElement("p", null, "Этапы"),
			}),
		),
	);

	assertCleanRenderedHtml(html, "ResponsiveModalSurface", 1);

	const labelledByIds = [...html.matchAll(/aria-labelledby="([^"]+)"/g)].map((m) => m[1]);
	assert.equal(labelledByIds.length, 2);
	assert.notEqual(labelledByIds[0], labelledByIds[1], "Two modals must have unique useId aria-labelledby");

	const closeBtns = html.match(/aria-label="Закрыть"/g) ?? [];
	assert.equal(closeBtns.length, 2, "Each modal has strictly 1 [X] close button");
	assert.equal(/>Закрыть<\/button>/i.test(html), false, "Must never render duplicate text 'Закрыть' button");
	assert.ok(html.includes("Отмена") && html.includes("Принять оплату"));
	assert.ok(html.includes("max-md:rounded-t-[24px]"), "Mobile BottomSheet radius required");

	// Verify LIFO Android back stack integration
	clearModalBackStack();
	let closedOrder: string[] = [];
	const unsub1 = pushModalBackHandler("modal-base", () => {
		closedOrder.push("base");
		return true;
	}, 10);
	const unsub2 = pushModalBackHandler("modal-top", () => {
		closedOrder.push("top");
		return true;
	}, 20);
	assert.equal(getModalBackStackDepth(), 2);
	assert.equal(handleHardwareBackAction(), true);
	assert.deepEqual(closedOrder, ["top"]);
	assert.equal(handleHardwareBackAction(), true);
	assert.deepEqual(closedOrder, ["top", "base"]);
	assert.equal(handleHardwareBackAction(), false);
	unsub1();
	unsub2();
	clearModalBackStack();
});

test("DenteSegmented, DenteInput, DenteTextarea, DenteSelect, DentePopover render cleanly without Primary tab abuse", () => {
	const html = renderToStaticMarkup(
		React.createElement(
			"div",
			null,
			React.createElement(DenteSegmented, {
				value: "optimum",
				onChange: () => {},
				options: [
					{ value: "economy", label: "Эконом", count: 2 },
					{ value: "optimum", label: "Оптимум", count: 3 },
					{ value: "premium", label: "Премиум", count: 1 },
				],
			}),
			React.createElement(DenteInput, {
				label: "Поиск пациента",
				placeholder: "ФИО или телефон",
				value: "Иванова",
				onChange: () => {},
				onClear: () => {},
				leftIcon: React.createElement(Search),
				voiceContext: "patient-search",
				onVoiceTrigger: () => {},
			}),
			React.createElement(DenteTextarea, {
				label: "Дневник приёма",
				value: "Жалобы отсутствуют",
				onChange: () => {},
				onVoiceInsert: () => {},
			}),
			React.createElement(DenteSelect, {
				label: "Врач",
				value: "doc-1",
				onChange: () => {},
				options: [
					{ value: "doc-1", label: "Орлов А. В." },
					{ value: "doc-2", label: "Соколова Е. П." },
				],
			}),
			React.createElement(DentePopover, {
				trigger: React.createElement(DenteButton, { variant: "secondary", children: "Фильтры" }),
				children: React.createElement("div", null, "Контент поповера"),
			}),
		),
	);

	assertCleanRenderedHtml(html, "FormAndNavigationPrimitives", 0);
	assert.ok(html.includes('role="tablist"') && html.includes('role="tab"'));
	assert.ok(html.includes("pl-10"), "Input with leftIcon must have pl-10 to prevent icon-text overlap");
	assert.ok(html.includes('aria-label="Голосовой ввод"'));
	assert.ok(html.includes('aria-label="Очистить поле"'));
	assert.ok(html.includes('aria-haspopup="listbox"'));
});

test("DenteSegmented prevents screen-reader duplicate text for equal and distinct shortLabel", () => {
	const segHtml = renderToStaticMarkup(
		React.createElement(DenteSegmented, {
			value: "installment",
			onChange: () => {},
			options: [
				{ value: "installment", label: "Рассрочка", shortLabel: "Рассрочка" },
				{ value: "full", label: "Полная оплата", shortLabel: "Сразу" },
			],
		}),
	);
	assertCleanRenderedHtml(segHtml, "DenteSegmented.shortLabel", 0);

	const tabs = [...segHtml.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)];
	assert.equal(tabs.length, 2);

	const [, equalAttrs = "", equalInner = ""] = tabs[0] ?? [];
	assert.equal((equalInner.match(/<span\b/gi) ?? []).length, 1, "Identical shortLabel must render exactly 1 <span>");
	assert.equal(equalInner.includes("РассрочкаРассрочка"), false);
	assert.equal(/aria-label=/i.test(equalAttrs), false, "Identical shortLabel must not add redundant aria-label");

	const [, distinctAttrs = "", distinctInner = ""] = tabs[1] ?? [];
	assert.ok(distinctAttrs.includes('aria-label="Полная оплата"'), "Distinct shortLabel must expose full label via aria-label");
	const hiddenSpans = distinctInner.match(/<span\b[^>]*aria-hidden="true"/gi) ?? [];
	assert.equal(hiddenSpans.length, 2, "Distinct shortLabel spans must both be aria-hidden to prevent double SR readout");
});

test("DenteBadge, DenteCard, DenteEmptyState, DenteSkeleton, DenteDrawer, DenteStatusBanner enforce layout and zero-noise", () => {
	const silentBannerHtml = renderToStaticMarkup(
		React.createElement(DenteStatusBanner, {
			tone: "allergy",
			message: null,
		}),
	);
	assert.equal(silentBannerHtml, "", "Normal state (null message) must render 0px (empty)");

	const html = renderToStaticMarkup(
		React.createElement(
			"div",
			null,
			React.createElement(DenteStatusBanner, {
				tone: "allergy",
				message: "Аллергия на лидокаин",
				detail: "Подтверждено пациентом",
			}),
			React.createElement(DenteCard, {
				title: "Сводка визита",
				subtitle: "Текущий приём у кресла",
				headerActions: React.createElement(DenteBadge, {
					tone: "success",
					dot: true,
					"data-testid": "badge-forwarded-id",
					title: "Статус оплаты",
					"aria-label": "Оплачен полностью",
					children: "Оплачен",
				}),
				children: React.createElement(DenteSkeleton, { variant: "line", lines: 2 }),
			}),
			React.createElement(DenteEmptyState, {
				icon: React.createElement(ShieldAlert),
				title: "Записей пока нет",
				description: "Создайте первый визит в расписании клиники.",
				actionLabel: "Открыть расписание",
				onAction: () => {},
			}),
			React.createElement(DenteDrawer, {
				open: true,
				embedded: true,
				onClose: () => {},
				title: "Шаблоны карты",
				children: React.createElement("div", null, "Физиологическая норма"),
			}),
		),
	);

	assertCleanRenderedHtml(html, "SurfaceAndStatusPrimitives", 0);
	assert.ok(html.includes('data-testid="badge-forwarded-id"'));
	assert.ok(html.includes('title="Статус оплаты"'));
	assert.ok(html.includes('aria-label="Оплачен полностью"'));
	assert.ok(html.includes("Аллергия на лидокаин"));
	assert.ok(html.includes("dente-skeleton"));
	assert.ok(html.includes("w-10 h-10"), "EmptyState icon must be w-10 h-10");
	assert.ok(html.includes("width:380px"), "Embedded drawer defaults to 380px width");

	const cardVariantsHtml = renderToStaticMarkup(
		React.createElement(
			"div",
			null,
			React.createElement(DenteCard, { variant: "flat", padding: "md", children: "Flat card" }),
			React.createElement(DenteCard, { variant: "subtle", padding: "sm", children: "Subtle card" }),
			React.createElement(DenteCard, { variant: "elevated", padding: "lg", children: "Elevated card" }),
			React.createElement(DenteEmptyState, { variant: "plain", title: "Снимков пока нет" }),
		),
	);
	assertCleanRenderedHtml(cardVariantsHtml, "DenteCardVariants", 0);
	assert.ok(cardVariantsHtml.includes('data-card-variant="flat"'));
	assert.ok(cardVariantsHtml.includes('data-card-variant="subtle"'));
	assert.ok(cardVariantsHtml.includes('data-card-variant="elevated"'));
	assert.ok(cardVariantsHtml.includes("bg-[var(--paper-soft)]"));
	assert.ok(cardVariantsHtml.includes("bg-transparent border-0"));
});

test("DenteVirtualTable keeps <= 35 DOM <tr> rows for 10,000 items and never puts Primary CTAs in rows", () => {
	const tenThousandRows = Array.from({ length: 10_000 }, (_, i) => ({
		id: `row-${i + 1}`,
		patient: `Пациент №${i + 1}`,
		amountKopecks: (i + 1) * 15000,
	}));

	const html = renderToStaticMarkup(
		React.createElement(DenteVirtualTable, {
			rows: tenThousandRows,
			getRowKey: (r) => r.id,
			rowHeightPx: 48,
			containerHeightPx: 480,
			columns: [
				{
					key: "patient",
					header: "Пациент",
					render: (r) => r.patient,
				},
				{
					key: "amount",
					header: "Сумма",
					align: "right",
					render: (r) => React.createElement(DenteMoney, { kopecks: r.amountKopecks }),
				},
				{
					key: "action",
					header: "Действие",
					align: "right",
					render: () => React.createElement(DenteButton, { variant: "secondary", size: "sm", children: "Открыть" }),
				},
			],
		}),
	);

	assertCleanRenderedHtml(html, "DenteVirtualTable", 0);

	const tbodyMatch = html.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i);
	assert.ok(tbodyMatch, "Must render <tbody>");
	const trMatches = tbodyMatch[1]?.match(/<tr\b/gi) ?? [];
	assert.ok(trMatches.length > 0 && trMatches.length <= 35, `Expected 1..35 <tr> rows for 10,000 items, got ${trMatches.length}`);
	assert.ok(html.includes('role="list"'), "Must include mobile Apple HIG GroupedList container");
});

test("08U W83: DenteRingGauge clamps bounds, isolates useId(), classifies targetRange tone, and emits zero inline style=", () => {
	const html = renderToStaticMarkup(
		React.createElement(
			"div",
			null,
			React.createElement(DenteRingGauge, {
				valuePct: 0,
				testId: "ring-zero",
				label: "Пусто",
			}),
			React.createElement(DenteRingGauge, {
				valuePct: 50,
				targetRange: [65, 85],
				testId: "ring-under",
			}),
			React.createElement(DenteRingGauge, {
				valuePct: 76,
				targetRange: [65, 85],
				testId: "ring-optimal",
			}),
			React.createElement(DenteRingGauge, {
				valuePct: 135,
				targetRange: [65, 85],
				testId: "ring-over",
			}),
			React.createElement(DenteRingGauge, {
				valuePct: Number.NaN,
				testId: "ring-nan",
			}),
		),
	);
	assertCleanRenderedHtml(html, "DenteRingGauge", 0);
	assert.equal(html.includes("style="), false, "DenteRingGauge must emit zero inline style attributes");
	assert.ok(html.includes('data-testid="ring-zero"') && html.includes('aria-valuenow="0"'));
	assert.ok(html.includes('data-testid="ring-under" data-ring-tone="warning"'));
	assert.ok(html.includes('data-testid="ring-optimal" data-ring-tone="positive"'));
	assert.ok(html.includes('data-testid="ring-over" data-ring-tone="negative"'));
	assert.ok(html.includes('aria-valuenow="100"'), "Values >100% must clamp to 100");
	assert.ok(html.includes('data-ring-norm-zone="65-85"'));

	const titleIds = [...html.matchAll(/<title id="([^"]+)"/g)].map((m) => m[1]);
	assert.equal(titleIds.length, 5);
	assert.equal(new Set(titleIds).size, 5, "Each DenteRingGauge instance must isolate SVG title id via useId()");
});

test("08U W83: DenteProgressBar clamps bounds, renders targetMarkerPct/targetRange, and DenteStatTile supports sparkline, progress, formulaHint, and loading", () => {
	const barHtml = renderToStaticMarkup(
		React.createElement(
			"div",
			null,
			React.createElement(DenteProgressBar, {
				valuePct: 72,
				targetMarkerPct: 70,
				label: "Возвращаемость",
				showValue: true,
				testId: "bar-marker",
			}),
			React.createElement(DenteProgressBar, {
				valuePct: 140,
				targetRange: [65, 85],
				testId: "bar-clamp",
			}),
			React.createElement(DenteProgressBar, {
				valuePct: -15,
				testId: "bar-neg",
			}),
		),
	);
	assertCleanRenderedHtml(barHtml, "DenteProgressBar", 0);
	assert.ok(barHtml.includes('role="progressbar"'));
	assert.ok(barHtml.includes('aria-valuenow="72"'));
	assert.ok(barHtml.includes('data-progress-target-marker="70"'));
	assert.ok(barHtml.includes('data-progress-norm-zone="65-85"'));
	assert.ok(barHtml.includes('aria-valuenow="100"'));
	assert.ok(barHtml.includes('aria-valuenow="0"'));

	const tileHtml = renderToStaticMarkup(
		React.createElement(
			"div",
			null,
			React.createElement(DenteStatTile, {
				label: "Выручка клиники",
				moneyKopecks: 12_450_000,
				delta: "+14,2%",
				deltaTone: "positive",
				formulaHint: "Сумма всех оплат за период",
				sparklineValues: [
					{ label: "Нед. 1", value: 2_600_000 },
					{ label: "Нед. 2", value: 3_100_000 },
					{ label: "Нед. 3", value: 3_750_000 },
				],
				progressPct: 84,
				progressLabel: "План месяца",
				progressTargetPct: 80,
				hint: "За текущий месяц",
			}),
			React.createElement(DenteStatTile, {
				label: "Загружается",
				loading: true,
				hint: "Обновляем данные",
				testId: "loading-tile",
			}),
			React.createElement(DenteCard, {
				title: "Аналитика",
				icon: React.createElement(Plus),
				badge: React.createElement(DenteBadge, { tone: "success", dot: true, children: "Норма" }),
				interactive: true,
				children: "Содержимое",
			}),
		),
	);
	assertCleanRenderedHtml(tileHtml, "DenteStatTileAndCard08U", 0);
	assert.ok(tileHtml.includes("124\u00a0500\u00a0₽"));
	assert.ok(tileHtml.includes('data-testid="dente-stat-tile-formula"'));
	assert.ok(tileHtml.includes('data-sparkline-interactive="true"'));
	assert.ok(tileHtml.includes("План месяца"));
	assert.ok(tileHtml.includes('data-progress-target-marker="80"'));
	assert.ok(tileHtml.includes('data-testid="loading-tile-skeleton"'));
	assert.ok(tileHtml.includes("dente-ui-card--interactive"));
});

test("DenteDateInput handles undefined value safely without fake default dates and web FDI helper rejects junk", () => {
	const undefDateHtml = renderToStaticMarkup(
		React.createElement(DenteDateInput, {
			mode: "date",
			value: undefined,
			onChange: () => {},
		}),
	);
	assert.ok(undefDateHtml.includes("ДД.ММ.ГГГГ"), "Undefined date must render empty DD.MM.YYYY placeholder");
	assert.ok(undefDateHtml.includes('value=""'), "Undefined date must bind controlled empty string");

	const undefTimeHtml = renderToStaticMarkup(
		React.createElement(DenteDateInput, {
			mode: "time",
			value: undefined,
			onChange: () => {},
		}),
	);
	assert.ok(undefTimeHtml.includes('value=""'), "Undefined time must bind controlled empty string");

	const filledDateHtml = renderToStaticMarkup(
		React.createElement(DenteDateInput, {
			mode: "date",
			value: "2026-12-27",
			onChange: () => {},
		}),
	);
	assert.ok(filledDateHtml.includes("27.12.2026"));

	assert.equal(isWebValidFdiToothNumber(16), true);
	assert.equal(isWebValidFdiToothNumber("16"), true);
	assert.equal(isWebValidFdiToothNumber(" 55 "), true);
	assert.equal(isWebValidFdiToothNumber(85), true);
	assert.equal(isWebValidFdiToothNumber(11.5), false);
	assert.equal(isWebValidFdiToothNumber("16abc"), false);
	assert.equal(isWebValidFdiToothNumber("1 6"), false);
	assert.equal(isWebValidFdiToothNumber({ toString: () => "16" }), false);
	assert.equal(isWebValidFdiToothNumber(19), false);
	assert.equal(isWebValidFdiToothNumber(29), false);
	assert.equal(isWebValidFdiToothNumber(39), false);
	assert.equal(isWebValidFdiToothNumber(49), false);
	assert.equal(isWebValidFdiToothNumber(56), false);
	assert.equal(isWebValidFdiToothNumber(99), false);
	assert.equal(isWebValidFdiToothNumber(91), false);
	assert.equal(isWebValidFdiToothNumber(191), false);
	assert.equal(toCanonicalDbToothState("caries"), "Caries");
	assert.equal(toCanonicalDbToothState("norm"), "Healthy");
});

test("DenteSelect preserves explicit base width utilities instead of overriding them with w-full", () => {
	const defaultHtml = renderToStaticMarkup(
		React.createElement(DenteSelect, {
			ariaLabel: "По умолчанию",
			value: "a",
			onChange: () => {},
			options: [{ value: "a", label: "Опция А" }],
		}),
	);
	assert.ok(defaultHtml.startsWith('<div class="flex flex-col gap-1.5 min-w-0 w-full">'), `Expected default w-full wrapper, got: ${defaultHtml.slice(0, 120)}`);

	const responsiveOnlyHtml = renderToStaticMarkup(
		React.createElement(DenteSelect, {
			ariaLabel: "Адаптивная ширина",
			value: "a",
			onChange: () => {},
			className: "min-w-[200px] max-sm:min-w-0 max-sm:w-full",
			options: [{ value: "a", label: "Опция А" }],
		}),
	);
	assert.ok(responsiveOnlyHtml.includes("w-full min-w-[200px] max-sm:min-w-0 max-sm:w-full"), "Responsive-only width must keep default base w-full");

	for (const widthCls of ["w-[88px] shrink-0 text-xs", "w-20", "w-max", "w-min", "!w-[96px]"]) {
		const html = renderToStaticMarkup(
			React.createElement(DenteSelect, {
				ariaLabel: "Фиксированная ширина",
				value: "a",
				onChange: () => {},
				className: widthCls,
				options: [{ value: "a", label: "Опция А" }],
			}),
		);
		const rootClass = html.match(/^<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(rootClass.split(/\s+/).includes("w-full"), false, `Caller "${widthCls}" must not be overridden by w-full (got "${rootClass}")`);
		assert.ok(rootClass.includes(widthCls), `Caller class "${widthCls}" must be preserved`);
	}

	const explicitFullHtml = renderToStaticMarkup(
		React.createElement(DenteSelect, {
			ariaLabel: "Явный w-full",
			value: "a",
			onChange: () => {},
			className: "w-full md:w-[150px]",
			options: [{ value: "a", label: "Опция А" }],
		}),
	);
	const explicitRootClass = explicitFullHtml.match(/^<div class="([^"]+)"/)?.[1] ?? "";
	assert.equal(
		explicitRootClass.split(/\s+/).filter((tok) => tok === "w-full").length,
		1,
		`Explicit w-full must not be duplicated (got "${explicitRootClass}")`,
	);
});

test("DenteSegmented supports mobileLayout='grid3' and preserves fullWidth on desktop", () => {
	const grid3Html = renderToStaticMarkup(
		React.createElement(DenteSegmented, {
			size: "sm",
			fullWidth: true,
			mobileLayout: "grid3",
			ariaLabel: "Уровень самостоятельности",
			value: "balanced",
			onChange: () => {},
			options: [
				{ value: "confirm_all", label: "Всегда спрашивать", shortLabel: "Спрашивать" },
				{ value: "balanced", label: "Сбалансированный", shortLabel: "Баланс" },
				{ value: "autonomous", label: "Быстрая запись", shortLabel: "Быстро" },
			],
		}),
	);
	assertCleanRenderedHtml(grid3Html, "DenteSegmented.grid3", 0);
	assert.ok(grid3Html.includes("grid-cols-3"), "mobileLayout='grid3' must emit grid-cols-3");
	assert.ok(grid3Html.includes("md:flex md:w-full"), "fullWidth with grid3 must remain full-width flex on desktop");
	assert.equal(grid3Html.includes("dente-segmented-pill"), false, "grid3 mobile layout omits sliding pill to keep grid aligned");
});
