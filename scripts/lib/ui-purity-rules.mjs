/**
 * scripts/lib/ui-purity-rules.mjs
 *
 * AST-анализатор статического качества фронтенда (TSX/JSX + CSS) с минимальным числом ложных срабатываний.
 * Использует официальный TypeScript Compiler AST (`ts.createSourceFile`), поэтому:
 *   - Игнорирует комментарии, SQL-схемы, API-контракты и внутренние имена переменных.
 *   - Проверяет ТОЛЬКО реальные JSX-теги (`<button>`, `<a>`, `<tr>`, модалки), их `className`,
 *     пользовательские атрибуты (`title`, `aria-label`, `placeholder`) и видимый текст `JsxText`.
 *   - Гарантирует защиту по порогам (Ratchet) из `scripts/config/ui-purity-baseline.json`:
 *     любой рост долга или регресс с 0 немедленно блокирует сборку/коммит.
 */

import ts from "typescript";

export const FORBIDDEN_BUTTON_CIRCUS_CLASS_RE =
	/\b(?:bg-amber-100|hover:bg-amber-100|text-yellow-600|border-amber-400|hover:border-amber-400|bg-purple-100|hover:bg-purple-100|bg-orange-100|hover:bg-orange-100|bg-teal-400|bg-teal-300)\b|\bbg-\[#2dd4bf\](?!\/)/i;

// Solid bg-[var(--teal)] or bg-[var(--teal,#0d9488)] without alpha slash `/10`, `/15`, `/20`
export const SOLID_VAR_TEAL_BG_RE = /\bbg-\[var\(--teal(?:,[^\]/]+)?\)\](?!\/)/;

// Blue dark mode cards incompatible with DENTE emerald dark palette
export const BLUE_DARK_CARD_RE = /\b(?:bg-\[#(?:1e293b|334155|0f172a)\]|(?:dark:)?bg-slate-800(?![/\w-])|(?:dark:)?bg-slate-900(?![/\w-]))/;

// Gradients forbidden on canonical buttons/tabs
export const GRADIENT_CONTROL_RE = /\bbg-gradient-to-(?:r|l|t|b|tr|tl|br|bl)\b/;

// Light-only neutral surface on buttons/tabs without dark: counterpart -> looks broken/washed-out in dark mode
export const UNTHEMED_LIGHT_SURFACE_RE = /\b(?:bg-white|bg-slate-(?:100|200)|bg-gray-(?:100|200)|bg-zinc-(?:100|200))\b(?![/\w-])/;

// Dark unreadable text on colored/dark chips without dark:text-* counterpart
export const UNTHEMED_DARK_TEXT_RE = /\b(?:text-slate-(?:700|800|900)|text-gray-(?:700|800|900)|text-black)\b(?![/\w-])/;

// Monster z-index magic numbers breaking canonical layer hierarchy (20/30/40/50/100/200)
export const MONSTER_ZINDEX_RE = /\bz-\[(?:[3-9]\d{2,}|1\d{3,})\]/;

// Primary CTA styling forbidden inside repeating <tr>/<tbody> rows
export const PRIMARY_BUTTON_TOKEN_RE = /\b(?:dente-btn-primary|primary-button)\b|\bbg-\[var\(--primary\)\]/;

// Visible JSX text / copy defects (low-FP rules targeting real UI text only)
const DEV_JARGON_RE = /(?:в\s*1\s*клик|1-клик|\bindexeddb\b|копеечн(?:ая|ой|ую|ые)?\s+точност|идемпотентност\w*\s+пакет|интерактивный\s+индекс\s+здоровь|\bmodeFit\b|Мандат\s*8)/i;
const REG_CODE_UI_RE = /(?:043\/у|804н|54-ФЗ|257\/у)/i;
const HARDCODED_BRAND_UI_RE = /(?:\bTS3S3510S\b|\bArticaini\b|\bD2\s*\(Misch\))/i;
const CYRILLIC_AMPERSAND_RE = /[А-Яа-яЁё]+\s+&\s+[А-Яа-яЁё]+/;
const BUTTON_ASCII_ARROW_RE = /(?:^|\s)(?:->|=>)(?:\s|$)|\s>\s/;
const BROKEN_PLURAL_CONSENT_RE = /\b[02-9]\s+информированное\s+согласие\b/i;
const CARTOON_EMOJI_UI_RE = /[🚀🎉🔥🥳🤩💯🦄]/u;
const RAW_ISO_DATE_JSX_RE = /\b(?:19\d{2}|20\d{2})-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/;

export const UI_PURITY_RULE_KEYS = [
	"circus_or_neon_button",
	"table_row_primary_fence",
	"solid_var_teal_button",
	"gradient_on_control",
	"unthemed_light_control",
	"unthemed_dark_text",
	"blue_dark_card_surface",
	"monster_zindex_override",
	"unlayered_css_utility",
	"duplicate_modal_close",
	"duplicate_primary_cta_jsx",
	"global_pointer_coarse",
	"ui_dev_jargon",
	"ui_reg_code_leak",
	"ui_hardcoded_brand",
	"ui_cyrillic_ampersand",
	"ui_button_ascii_arrow",
	"ui_broken_plural",
	"ui_cartoon_emoji",
	"ui_raw_iso_date",
	"all_caps_ui_text",
	"hardcoded_bg_white_ui",
	"segmented_primary_abuse",
	"reverse_auth_token_order",
	"swallowed_fetch_or_json_fallback",
	"browser_blocking_dialog",
	"duplicate_format_kopecks_clone",
];

/**
 * Migration ceilings (Wave F2-C): start at current codebase count and strictly ratchet down to 0
 * as screens migrate onto @/components/ui primitives (`DenteButton`, `DenteVirtualTable`).
 */
export const UI_KIT_MIGRATION_RULE_KEYS = [
	"raw_button_outside_ui_kit",
	"raw_table_outside_ui_kit",
	"raw_input_outside_ui_kit",
	"raw_checkbox_radio_outside_ui_kit",
	"raw_select_outside_ui_kit",
	"raw_textarea_outside_ui_kit",
	"raw_slider_date_file_outside_ui_kit",
	"raw_modal_overlay_outside_ui_kit",
	"inline_style_token_bypass",
	"clinical_admin_secret_leak",
	"web_kopecks_div_100",
	"web_blind_json_parse_as",
	"css_monster_zindex",
	"css_uppercase",
	"css_important",
];

export const ALL_UI_PURITY_RULE_KEYS = [...UI_PURITY_RULE_KEYS, ...UI_KIT_MIGRATION_RULE_KEYS];

// Allowlisted fullscreen studios / radiology darkrooms allowed to combine fixed inset-0 + data-fullscreen-backdrop="true" + role="dialog"
export const FULLSCREEN_STUDIO_DIALOG_ALLOWLIST = [
	{ pattern: /(?:^|\/)DicomViewerModal\.tsx$/i, reason: "Полноэкранный DICOM-просмотрщик (darkroom viewport)" },
	{ pattern: /(?:^|\/)ImagingAuxiliaryModals\.tsx$/i, reason: "Полноэкранная студия цифровой рентгенологии и КЛКТ" },
	{ pattern: /(?:^|\/)PlanScanViewerModal\.tsx$/i, reason: "Полноэкранный darkroom просмотра плана/скана" },
	{ pattern: /(?:^|\/)DsdAestheticStudioModal\.tsx$/i, reason: "Полноэкранная студия цифрового дизайна улыбки (DSD)" },
	{ pattern: /(?:^|\/)PrescriptionStudioModal\.tsx$/i, reason: "Полноэкранная рабочая студия рецептов" },
	{ pattern: /(?:^|\/)CbctMprImplantStudioModal\.tsx$/i, reason: "Полноэкранная 3D-студия КЛКТ и имплантации (darkroom)" },
	{ pattern: /(?:^|\/)DirectRvgCaptureModal\.tsx$/i, reason: "Полноэкранный захват RVG-сенсора (darkroom)" },
	{ pattern: /(?:^|\/)HotFolderIntakeModal\.tsx$/i, reason: "Полноэкранный приём снимков из hot-folder (darkroom)" },
	{ pattern: /(?:^|\/)MobilePatientShowcaseOverlay\.tsx$/i, reason: "Полноэкранная демонстрация снимка пациенту на мобильном" },
];

export function isAllowlistedFullscreenStudioDialog(filePath) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	return FULLSCREEN_STUDIO_DIALOG_ALLOWLIST.some((entry) => entry.pattern.test(norm));
}

export const UI_PURITY_GUIDANCE = {
	circus_or_neon_button:
		"[ЧТО НАРУШЕНО] На интерактивной кнопке/чипе использован кислотный циан #2dd4bf или цирковые жёлто-фиолетовые цвета (в className или inline style). -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] На светлом и тёмном экранах белый текст на #2dd4bf теряет контраст (<2:1), глаза врача устают за 12-часовую смену, а акценты CTA размываются. -> " +
		"[КАК ЧИНИТЬ] Для главного CTA ставь строго bg-[var(--primary)] text-white (DenteButton variant='primary'), для второстепенных — var(--paper) + border-[var(--line)].",
	hardcoded_bg_white_ui:
		"[ЧТО НАРУШЕНО] Жёсткий белый фон (`bg-white` или inline `style={{ backgroundColor: '#ffffff' }}`) на экранном блоке без `dark:bg-*` и вне `.print-paper-sheet`. -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] В Dark Mode в тёмном рентген-кабинете на экран вылетает слепящая белая плита с белым текстом (`text-[var(--ink)]`). -> " +
		"[КАК ЧИНИТЬ] Замени на семантические токены `bg-[var(--paper)]` или `bg-[var(--paper-strong)]` (чистый `#fff` допустим только внутри A4-листа `.print-paper-sheet`).",
	blue_dark_card_surface:
		"[ЧТО НАРУШЕНО] Синяя тёмная поверхность `#1e293b` / `#334155` / `slate-800` (className или inline style) внутри изумрудной палитры DENTE. -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] Ломает визуальную консистентность Dark Mode и создаёт эффект «склеенного из кусков» интерфейса. -> " +
		"[КАК ЧИНИТЬ] Переведи фон карточки на `bg-[var(--paper)]` / `bg-[var(--paper-soft)]` и границу `border-[var(--line)]`.",
	monster_zindex_override:
		"[ЧТО НАРУШЕНО] Магический `z-[300+]` / `z-[9999]` / inline `zIndex: 9999` поверх канонической шкалы слоёв. -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] Слои начинают произвольно перекрывать порталы, выпадающие меню, BottomSheet и тосты ошибок; модалки уходят под нижнюю навигацию. -> " +
		"[КАК ЧИНИТЬ] Соблюдай единый Z-Index DAG: Sticky `20`, TopBar `30`, Portal `40`, Sheet `50`, Studio `100`, Toast `200`.",
	inline_style_token_bypass:
		"[ЧТО НАРУШЕНО] Inline `style={{ ... }}` протаскивает захардкоженные hex-цвета (`#fff`, `#0f172a`, `#1e293b`, `#2dd4bf`), `linear-gradient(...)`, `textTransform: 'uppercase'` или `zIndex >= 300` в обход className и CSS-токенов. -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] Inline-стили перебивают семантические темы Dark/Light Mode, слепят врача в тёмном кабинете и ломают слои порталов. -> " +
		"[КАК ЧИНИТЬ] Вынеси стили в Tailwind-классы с токенами `var(--paper)`, `var(--primary)`, `z-40/50/100` и Sentence case.",
	clinical_admin_secret_leak:
		"[ЧТО НАРУШЕНО] Клинический модуль (пациенты, визит, карта, касса) вызывает `denteAdminSecretRequestHeaders` вместо штатных `denteClinicalReadHeaders` / `denteClinicalMutationHeaders`. -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] Клинический клиент пытается слать административный control-plane заголовок: ломает RBAC, аудит персонала и проваливает CORS/безопасность браузера. -> " +
		"[КАК ЧИНИТЬ] Замени `denteAdminSecretRequestHeaders` строго на `denteClinicalReadHeaders()` / `denteClinicalMutationHeaders()` с приоритетом `staffToken || clinicToken`.",
	reverse_auth_token_order:
		"[ЧТО НАРУШЕНО] В заголовке Authorization поставлен `clinicToken || staffToken` — общий токен клиники перекрывает персональный токен врача. -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] На сервере теряется `principal.userId` и проверка отзыва сессии врача (`verifyActiveStaffSession`), врач действует с неверными правами или анонимно. -> " +
		"[КАК ЧИНИТЬ] Передавай строго `staffToken || clinicToken` (взяв канонические `denteClinicalReadHeaders` / `denteClinicalMutationHeaders`).",
	swallowed_fetch_or_json_fallback:
		"[ЧТО НАРУШЕНО] Молчаливое проглатывание сбоя сети/JSON через `fetch().catch(...)` или `.json().catch(() => [])`. -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] При сбое API клиника видит пустой прайс, пустую кассу или «0 ₽» вместо честной ошибки и кнопки «Повторить» (Мандат 8bi). -> " +
		"[КАК ЧИНИТЬ] Проверяй `res.ok`, пробрасывай ошибку в UI-состояние с честным тостом/экраном повтора и парси ответ через `unwrapEnvelope` + Zod.",
	raw_input_outside_ui_kit:
		"[ЧТО НАРУШЕНО] Сырой HTML `<input>` вне `@/components/ui`. -> " +
		"[КАК ЧИНИТЬ] Замени на `<DenteInput>` или `<DenteMaskedInput>` из `@/components/ui` (со встроенными ошибками `DenteFormField`, диктовкой и 44px мобильной тач-зоной).",
	raw_checkbox_radio_outside_ui_kit:
		"[ЧТО НАРУШЕНО] Сырой `<input type='checkbox'|'radio'>` вне `@/components/ui`. -> " +
		"[КАК ЧИНИТЬ] Замени на `<DenteCheckbox>`, `<DenteSwitch>` или `<DenteRadioGroup>` из `@/components/ui`.",
	raw_select_outside_ui_kit:
		"[ЧТО НАРУШЕНО] Сырой HTML `<select>` вне `@/components/ui`. -> " +
		"[КАК ЧИНИТЬ] Замени на `<DenteSelect>` из `@/components/ui` с порталом (`createPortal`) и клавиатурной навигацией.",
	raw_textarea_outside_ui_kit:
		"[ЧТО НАРУШЕНО] Сырая HTML `<textarea>` вне `@/components/ui`. -> " +
		"[КАК ЧИНИТЬ] Замени на `<DenteTextarea>` из `@/components/ui` с поддержкой голосовой диктовки.",
	raw_slider_date_file_outside_ui_kit:
		"[ЧТО НАРУШЕНО] Сырой `<input type='range'|'date'|'time'|'datetime-local'|'file'>` вне `@/components/ui`. -> " +
		"[КАК ЧИНИТЬ] Замени на `<DenteSlider>`, `<DenteDateInput>` (clinicTimezone-safe!) или `<DenteFileDropzone>`.",
	raw_modal_overlay_outside_ui_kit:
		"[ЧТО НАРУШЕНО] Ручной модальный оверлей `fixed inset-0` вне `ResponsiveModalSurface` / `DenteDrawer`. -> " +
		"[КАК ЧИНИТЬ] Переведи на `<ResponsiveModalSurface>` или `<DenteDrawer>` (для non-modal фонов поставь `data-fullscreen-backdrop='true'`).",
	duplicate_format_kopecks_clone:
		"[ЧТО НАРУШЕНО] Локальное объявление `function formatKopecks*` / `const formatKopecks*` вне канонического SSOT (`packages/shared/src/money.ts`, `apps/api/src/lib/moneyBigint.ts`). -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] Клоны форматирования денег порождают float-дрейф `/ 100`, молчаливое зануление отрицательных долгов (`Math.max(0, ...)`) и конфликтующие форматы под одним именем (MINE-45 / Мандаты 8bf, 8bm). -> " +
		"[КАК ЧИНИТЬ] Удали локальное объявление и используй прямой импорт или чистый реэкспорт `export { ... } from \"@dental/shared\"`.",
	web_kopecks_div_100:
		"[ЧТО НАРУШЕНО] Прямое деление `*Kopecks`/`*Cents` на `100` или `100n` на фронтенде (включая `Number(kopecks / 100n)`, теряющее копейки!). -> " +
		"[КАК ЧИНИТЬ] Используй `formatKopecksToRub` / `kopecksToRubles` из `@dental/shared/src/money.ts`.",
	web_blind_json_parse_as:
		"[ЧТО НАРУШЕНО] Слепое приведение типа `JSON.parse(...) as T` на фронтенде без Zod/рантайм-гарда (при повреждённом localStorage/draft/API-кэше UI падает TypeError!). -> " +
		"[КАК ЧИНИТЬ] Парси через Zod `.safeParse()` или типовой предикат (`isPlainRecord` / явный валидатор).",
	css_monster_zindex:
		"[ЧТО НАРУШЕНО] `z-index >= 300` в непечатном CSS-файле (ломает иерархию Sticky 20 / TopBar 30 / Portal 40 / Sheet 50 / Studio 100 / Toast 200). -> " +
		"[КАК ЧИНИТЬ] Приведи слой к канонической шкале `20..200` и вынеси меню в `createPortal`.",
	css_uppercase:
		"[ЧТО НАРУШЕНО] `text-transform: uppercase` в непечатном CSS-файле (нарушает Sentence case, Мандат 8am). -> " +
		"[КАК ЧИНИТЬ] Убери `text-transform: uppercase` и оставь нормальный регистр.",
	css_important:
		"[ЧТО НАРУШЕНО] `!important` в непечатном CSS-файле (ломает 6-слойный CSS DAG, Мандат 8ak/8bh). -> " +
		"[КАК ЧИНИТЬ] Устрани конфликт специфичности переносом правила в нужный `@layer`.",
};

function extractStaticStringsFromExpr(node, out = []) {
	if (!node) return out;
	if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
		out.push(node.text);
		return out;
	}
	if (ts.isTemplateExpression(node)) {
		if (node.head?.text) out.push(node.head.text);
		for (const span of node.templateSpans) {
			extractStaticStringsFromExpr(span.expression, out);
			if (span.literal?.text) out.push(span.literal.text);
		}
		return out;
	}
	if (ts.isBinaryExpression(node) || ts.isConditionalExpression(node)) {
		ts.forEachChild(node, (child) => extractStaticStringsFromExpr(child, out));
		return out;
	}
	if (ts.isCallExpression(node) || ts.isArrayLiteralExpression(node) || ts.isParenthesizedExpression(node)) {
		ts.forEachChild(node, (child) => extractStaticStringsFromExpr(child, out));
		return out;
	}
	return out;
}

function readAttrTexts(openingNode, attrNames) {
	const found = [];
	const attrs = openingNode.attributes?.properties || [];
	for (const attr of attrs) {
		if (!ts.isJsxAttribute(attr)) continue;
		const name = ts.isIdentifier(attr.name) ? attr.name.text : attr.name?.getText?.() || "";
		if (!attrNames.has(name)) continue;
		if (!attr.initializer) continue;
		if (ts.isStringLiteral(attr.initializer)) {
			found.push({ name, text: attr.initializer.text, pos: attr.getStart() });
		} else if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
			for (const s of extractStaticStringsFromExpr(attr.initializer.expression)) {
				found.push({ name, text: s, pos: attr.getStart() });
			}
		}
	}
	return found;
}

function getTagName(openingNode) {
	return openingNode.tagName ? openingNode.tagName.getText() : "";
}

function collectJsxTextInside(elementNode) {
	const chunks = [];
	function walkText(node) {
		if (ts.isJsxText(node)) {
			const txt = node.getText().replace(/\s+/g, " ").trim();
			if (txt) chunks.push(txt);
			return;
		}
		if (ts.isJsxExpression(node) && node.expression) {
			for (const s of extractStaticStringsFromExpr(node.expression)) {
				const clean = s.replace(/\s+/g, " ").trim();
				if (clean) chunks.push(clean);
			}
			return;
		}
		ts.forEachChild(node, walkText);
	}
	if (elementNode.children) {
		for (const child of elementNode.children) walkText(child);
	}
	return chunks.join(" ").trim();
}

/**
 * Inspects a single TSX/JSX source string using TypeScript JSX AST.
 * Returns structured findings with exact 1-based line numbers and zero comment/type noise.
 */
export function scanTsxUiPurity(filePath, content) {
	const scriptKind = filePath.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX;
	const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
	const normalizedPath = filePath.replace(/\\/g, "/");
	const numericConstZ = new Map();
	const indexConst = (n) => {
		if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isNumericLiteral(n.initializer)) {
			const val = Number(n.initializer.text);
			if (Number.isFinite(val)) numericConstZ.set(n.name.text, val);
		}
		ts.forEachChild(n, indexConst);
	};
	indexConst(sf);

	const collectZNums = (expr, out = []) => {
		if (!expr) return out;
		if (ts.isNumericLiteral(expr)) out.push(Number(expr.text));
		else if (ts.isIdentifier(expr) && numericConstZ.has(expr.text)) out.push(numericConstZ.get(expr.text));
		else if (ts.isConditionalExpression(expr)) {
			collectZNums(expr.whenTrue, out);
			collectZNums(expr.whenFalse, out);
		} else if (ts.isParenthesizedExpression(expr)) {
			collectZNums(expr.expression, out);
		}
		return out;
	};

	const isMoneyFormatterSsot =
		/(?:^|\/)packages\/shared\/src\/money\.ts$/.test(normalizedPath) ||
		/(?:^|\/)apps\/api\/src\/lib\/moneyBigint\.ts$/.test(normalizedPath);
	const trackUiKitMigration =
		normalizedPath.includes("/") &&
		!/\.(?:test|spec)\.[jt]sx?$/i.test(normalizedPath) &&
		!/(?:^|\/)components\/ui(?:\/|$)/.test(normalizedPath) &&
		!/(?:^|\/)styles(?:\/|$)/.test(normalizedPath);
	const findings = [];

	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const push = (rule, pos, element, snippet, message) => {
		findings.push({
			rule,
			file: filePath,
			line: lineOf(pos),
			element,
			snippet: snippet.replace(/\s+/g, " ").trim().slice(0, 140),
			message,
		});
	};

	const closeSignals = []; // track dialog close buttons per file for duplicate check
	const unconditionalPrimaryButtons = []; // track multiple sibling filled Primary CTAs

	function visit(node, ctx) {
		// Scan visible UI property assignments like { label: "...", title: "...", placeholder: "..." } in TSX UI files
		if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
			const propName = node.name.text;
			if (/^(?:label|title|subtitle|description|heading|placeholder|cta|actionLabel|badge)$/i.test(propName)) {
				for (const s of extractStaticStringsFromExpr(node.initializer)) {
					checkVisibleCopy(s, node.getStart(sf), `{${propName}}`);
				}
			}
		}

		if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
			const opening = ts.isJsxElement(node) ? node.openingElement : node;
			const tagName = getTagName(opening);
			const classAttrs = readAttrTexts(opening, new Set(["className"]));
			const classValue = classAttrs.map((a) => a.text).join(" ");
			const roleAttrs = readAttrTexts(opening, new Set(["role", "type", "aria-label", "title", "placeholder"]));
			const roleVal = roleAttrs.find((a) => a.name === "role")?.text || "";
			const hasOnClick = (opening.attributes?.properties || []).some(
				(p) => ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === "onClick",
			);

			const isInteractiveButton =
				tagName === "button" ||
				roleVal === "button" ||
				/\b(?:dente-btn|primary-button|secondary-button|cw-btn)\b/.test(classValue) ||
				(hasOnClick && /\b(?:pill|preset|chip|cursor-pointer)\b/.test(classValue));

			const nextCtx = {
				insideTableRow: ctx.insideTableRow || tagName === "tr",
				insideDialog: ctx.insideDialog || roleVal === "dialog" || /Modal|Drawer|Dialog$/.test(tagName),
				insideBranch: ctx.insideBranch || Boolean(node.parent && (ts.isConditionalExpression(node.parent) || ts.isBinaryExpression(node.parent))),
				insideSegmented: ctx.insideSegmented || roleVal === "tablist" || /\b(?:dente-segmented-bar|segmented)\b/.test(classValue),
				insidePrintSheet: ctx.insidePrintSheet || /\bprint-paper-sheet\b/.test(classValue),
			};

			// 0. Stage 2.3 & UK-1 UI Kit Migration Ratchet (raw controls & modal overlays outside components/ui)
			if (trackUiKitMigration && !nextCtx.insidePrintSheet) {
				if (tagName === "button") {
					push(
						"raw_button_outside_ui_kit",
						opening.getStart(sf),
						"<button>",
						classValue || "<button>",
						"Сырой HTML <button> вне UI Kit. Замени на <DenteButton> из @/components/ui (Волна F2-C).",
					);
				} else if (tagName === "table") {
					push(
						"raw_table_outside_ui_kit",
						opening.getStart(sf),
						"<table>",
						classValue || "<table>",
						"Сырая HTML <table> вне UI Kit. Замени на <DenteVirtualTable> / список карточек из @/components/ui (Волна F2-C).",
					);
				} else if (tagName === "select") {
					push(
						"raw_select_outside_ui_kit",
						opening.getStart(sf),
						"<select>",
						classValue || "<select>",
						"Сырой HTML <select> вне UI Kit. Замени на <DenteSelect> из @/components/ui.",
					);
				} else if (tagName === "textarea") {
					push(
						"raw_textarea_outside_ui_kit",
						opening.getStart(sf),
						"<textarea>",
						classValue || "<textarea>",
						"Сырая HTML <textarea> вне UI Kit. Замени на <DenteTextarea> из @/components/ui.",
					);
				} else if (tagName === "input") {
					const inputTypes = roleAttrs
						.filter((a) => a.name === "type")
						.map((a) => a.text.trim().toLowerCase())
						.filter(Boolean);
					const isHiddenOnly = inputTypes.length > 0 && inputTypes.every((t) => t === "hidden");
					if (!isHiddenOnly) {
						if (inputTypes.some((t) => t === "checkbox" || t === "radio")) {
							push(
								"raw_checkbox_radio_outside_ui_kit",
								opening.getStart(sf),
								`<input type="${inputTypes.join("|")}">`,
								classValue || `<input type="${inputTypes.join("|")}">`,
								"Сырой <input type='checkbox|radio'> вне UI Kit. Замени на <DenteCheckbox>/<DenteSwitch>/<DenteRadioGroup>.",
							);
						} else if (
							inputTypes.some(
								(t) =>
									t === "range" ||
									t === "date" ||
									t === "datetime-local" ||
									t === "time" ||
									t === "file",
							)
						) {
							push(
								"raw_slider_date_file_outside_ui_kit",
								opening.getStart(sf),
								`<input type="${inputTypes.join("|")}">`,
								classValue || `<input type="${inputTypes.join("|")}">`,
								"Сырой <input type='range|date|time|file'> вне UI Kit. Замени на <DenteSlider>/<DenteDateInput>/<DenteFileDropzone>.",
							);
						} else {
							push(
								"raw_input_outside_ui_kit",
								opening.getStart(sf),
								`<input${inputTypes.length ? ` type="${inputTypes.join("|")}"` : ""}>`,
								classValue || "<input>",
								"Сырой <input> вне UI Kit. Замени на <DenteInput>/<DenteMaskedInput>.",
							);
						}
					}
				}

				const hasFixedInset0 =
					Boolean(classValue) && /\bfixed\b/.test(classValue) && /\binset-0\b/.test(classValue);
				if (hasFixedInset0) {
					const hasFullscreenAttr = (opening.attributes?.properties || []).some(
						(p) =>
							ts.isJsxAttribute(p) &&
							ts.isIdentifier(p.name) &&
							p.name.text === "data-fullscreen-backdrop",
					);
					const ariaModalVals = readAttrTexts(opening, new Set(["aria-modal"])).map((a) => a.text.trim().toLowerCase());
					const isDialogOverlay = roleVal === "dialog" || ariaModalVals.includes("true");
					const isAllowlistedFullscreen =
						/(?:^|\/)(?:AuthArtBackground|DoctorPrivacyShield|DoctorPrivacyShieldContainer|GlobalToast)(?:\.|\/|$)/i.test(
							normalizedPath,
						);
					const isAllowlistedStudioDialog = isAllowlistedFullscreenStudioDialog(normalizedPath);
					if (hasFullscreenAttr && isDialogOverlay && !isAllowlistedStudioDialog) {
						push(
							"raw_modal_overlay_outside_ui_kit",
							opening.getStart(sf),
							`<${tagName}>`,
							classValue,
							"Читерский обход гейта: data-fullscreen-backdrop=\"true\" приклеен прямо на role=\"dialog\"/aria-modal=\"true\" вне allowlist полноэкранных студий! Это ломает focus trap, Escape-стек, клик по фону, мобильный BottomSheet и z-index DAG. Переведи модалку на <ResponsiveModalSurface> или <DenteDrawer>.",
						);
					} else if (!hasFullscreenAttr && !isAllowlistedFullscreen) {
						push(
							"raw_modal_overlay_outside_ui_kit",
							opening.getStart(sf),
							`<${tagName}>`,
							classValue,
							"Ручной оверлей fixed inset-0 вне ResponsiveModalSurface. Переведи на <ResponsiveModalSurface>/<DenteDrawer> или добавь data-fullscreen-backdrop='true' ТОЛЬКО для немодального фонового экрана/спиннера.",
						);
					}
				}
			}

			// 1. Circus or Neon hex colors on interactive buttons
			if (isInteractiveButton && classValue) {
				const circusHit = classValue.match(FORBIDDEN_BUTTON_CIRCUS_CLASS_RE);
				if (circusHit) {
					push(
						"circus_or_neon_button",
						opening.getStart(sf),
						`<${tagName}>`,
						circusHit[0],
						`Запрещённый цирковой/кислотный класс кнопки "${circusHit[0]}". Используй var(--primary) или var(--paper)+var(--line).`,
					);
				}

				// 2. Solid bg-[var(--teal)] fill on buttons -> becomes neon cyan #2dd4bf in dark mode
				if (SOLID_VAR_TEAL_BG_RE.test(classValue)) {
					push(
						"solid_var_teal_button",
						opening.getStart(sf),
						`<${tagName}>`,
						classValue,
						`bg-[var(--teal)] на кнопке превращается в кислотный циан #2dd4bf в Dark Mode. Замени на bg-[var(--primary)] text-white (для тега — bg-[var(--teal-surface)]).`,
					);
				}

				// 3. Filled Primary button inside <tr> table row -> Primary button fence
				if (ctx.insideTableRow && PRIMARY_BUTTON_TOKEN_RE.test(classValue)) {
					push(
						"table_row_primary_fence",
						opening.getStart(sf),
						`<${tagName}>`,
						classValue,
						`Primary-кнопка внутри строки таблицы <tr> создаёт забор акцентов! В строках таблиц разрешены ТОЛЬКО Secondary/Ghost кнопки.`,
					);
				} else if (nextCtx.insideSegmented && PRIMARY_BUTTON_TOKEN_RE.test(classValue)) {
					push(
						"segmented_primary_abuse",
						opening.getStart(sf),
						`<${tagName}>`,
						classValue,
						`Внутри segmented-переключателя активный таб раскрашен как Primary CTA! Переведи на bg-[var(--paper)] shadow-xs text-[var(--ink)], чтобы не конкурировать с главной CTA экрана.`,
					);
				} else if (PRIMARY_BUTTON_TOKEN_RE.test(classValue) && !nextCtx.insideBranch && tagName === "button") {
					unconditionalPrimaryButtons.push({ pos: opening.getStart(sf), classValue });
				}

				// 3b. Gradients on interactive buttons/tabs
				const gradHit = classValue.match(GRADIENT_CONTROL_RE);
				if (gradHit) {
					push(
						"gradient_on_control",
						opening.getStart(sf),
						`<${tagName}>`,
						gradHit[0],
						`Градиент "${gradHit[0]}" на кнопке/табе запрещён дизайн-кодом DENTE (Мандат 8am). Используй var(--primary) или var(--paper).`,
					);
				}

				// 3c. Light-only grey/white background on buttons/tabs without dark: counterpart
				const unthemedHit = classValue.match(UNTHEMED_LIGHT_SURFACE_RE);
				if (unthemedHit && !/\bdark:bg-/.test(classValue) && !/\bprint:/.test(classValue) && !nextCtx.insidePrintSheet) {
					push(
						"unthemed_light_control",
						opening.getStart(sf),
						`<${tagName}>`,
						classValue,
						`Светлый класс "${unthemedHit[0]}" на кнопке/табе без dark:bg-* в Dark Mode превращается в слепящую/серую битую плашку! Замени на bg-[var(--paper)] или bg-[var(--paper-soft)].`,
					);
				}
			}

			// 4. Blue dark surfaces (#1e293b / dark:bg-slate-800), unthemed dark text, hardcoded bg-white, uppercase UI, monster z-index, global pointer:coarse
			if (classValue) {
				const isTinyIndicatorBar = /\bw-(?:0\.5|1|\[[12]px\])\b|\bh-(?:0\.5|1|\[[12]px\])\b/.test(classValue);
				const isQrCanvasContainer = /QrCode|qr/i.test(filePath) || /QrCode|QR/i.test(ts.isJsxElement(node) ? collectJsxTextInside(node) : "");
				if (
					/\bbg-white(?![/\w-])/.test(classValue) &&
					!isInteractiveButton &&
					!isTinyIndicatorBar &&
					!isQrCanvasContainer &&
					!/\bdark:bg-/.test(classValue) &&
					!/\bprint:/.test(classValue) &&
					!nextCtx.insidePrintSheet
				) {
					push(
						"hardcoded_bg_white_ui",
						opening.getStart(sf),
						`<${tagName}>`,
						classValue,
						`Жёсткий экранный bg-white без dark:bg-* слепит врача в Dark Mode! Используй bg-[var(--paper)] / bg-[var(--paper-strong)] (белый лист разрешён только внутри .print-paper-sheet и print:).`,
					);
				}
				if (/\buppercase\b/.test(classValue) && !/\bprint:/.test(classValue) && !nextCtx.insidePrintSheet) {
					const inlineTxt = ts.isJsxElement(node) ? collectJsxTextInside(node) : "";
					if (inlineTxt.length >= 6 || !inlineTxt) {
						push(
							"all_caps_ui_text",
							opening.getStart(sf),
							`<${tagName}>`,
							classValue,
							`Класс "uppercase" превращает подписи («ВЫРУЧКА ЗА ДЕНЬ») в капслок-спам! По стандарту DENTE используй Sentence case.`,
						);
					}
				}
				const blueHit = classValue.match(BLUE_DARK_CARD_RE);
				if (blueHit) {
					push(
						"blue_dark_card_surface",
						opening.getStart(sf),
						`<${tagName}>`,
						blueHit[0],
						`Синяя тёмная поверхность "${blueHit[0]}" конфликтует с изумрудной палитрой DENTE. Используй bg-[var(--paper)] / bg-[var(--paper-soft)].`,
					);
				}
				const darkTxtHit = classValue.match(UNTHEMED_DARK_TEXT_RE);
				if (darkTxtHit && !/\bdark:text-/.test(classValue) && !/\bprint:/.test(classValue) && !/\bbg-(?:white|slate-50|slate-100|amber-100|emerald-100|sky-50)\b/.test(classValue)) {
					push(
						"unthemed_dark_text",
						opening.getStart(sf),
						`<${tagName}>`,
						darkTxtHit[0],
						`Тёмный текст "${darkTxtHit[0]}" без dark:text-* исчезает/не читается на тёмном фоне! Используй text-[var(--ink)] или text-[var(--ink-2)].`,
					);
				}
				const zHit = classValue.match(MONSTER_ZINDEX_RE);
				if (zHit) {
					push(
						"monster_zindex_override",
						opening.getStart(sf),
						`<${tagName}>`,
						zHit[0],
						`Мусорный z-index "${zHit[0]}" ломает единую иерархию слоёв (Sticky 20, TopBar 30, Portal 40, Sheet 50, Studio 100, Toast 200).`,
					);
				}
				if (/\[@media\(pointer:coarse\)\]/.test(classValue)) {
					push(
						"global_pointer_coarse",
						opening.getStart(sf),
						`<${tagName}>`,
						classValue,
						`Глобальный [@media(pointer:coarse)] раздувает кнопки на сенсорных ПК >=1024px! Используй max-md:* или .mobile-touch-shell.`,
					);
				}
			}

			// 5. User-visible string attributes (title, aria-label, placeholder)
			for (const attr of roleAttrs) {
				if (attr.name === "role" || attr.name === "type") continue;
				checkVisibleCopy(attr.text, attr.pos, `<${tagName} ${attr.name}>`);
			}

			// Walk JSX attribute expressions (e.g. onClick={() => fetch().catch() / window.confirm()})
			if (opening.attributes) {
				// 5b. Inline style={{ ... }} audit against hardcoded colors, gradients, uppercase, monster zIndex
				for (const attr of opening.attributes.properties || []) {
					if (
						ts.isJsxAttribute(attr) &&
						ts.isIdentifier(attr.name) &&
						attr.name.text === "style" &&
						attr.initializer &&
						ts.isJsxExpression(attr.initializer) &&
						attr.initializer.expression &&
						ts.isObjectLiteralExpression(attr.initializer.expression)
					) {
						for (const prop of attr.initializer.expression.properties) {
							if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
							const styleKey = prop.name.text;
							const valStrings = extractStaticStringsFromExpr(prop.initializer).join(" ").trim();
							const usesCssVarToken = /\bvar\s*\(\s*--/.test(valStrings);
							if ((styleKey === "background" || styleKey === "backgroundColor") && valStrings && !usesCssVarToken) {
								if (/#2dd4bf\b/i.test(valStrings)) {
									push(
										"inline_style_token_bypass",
										prop.getStart(sf),
										`<${tagName} style>`,
										`${styleKey}: ${valStrings}`,
										`Inline style '${styleKey}: ${valStrings}' протаскивает кислотный циан #2dd4bf в обход className! Используй var(--primary) / var(--paper).`,
									);
								} else if (/#(?:1e293b|334155|0f172a)\b/i.test(valStrings)) {
									push(
										"inline_style_token_bypass",
										prop.getStart(sf),
										`<${tagName} style>`,
										`${styleKey}: ${valStrings}`,
										`Inline style '${styleKey}: ${valStrings}' ставит синий dark-фон в обход палитры DENTE. Используй var(--paper).`,
									);
								} else if (/^(?:#fff(?:fff)?|white)$/i.test(valStrings) && !nextCtx.insidePrintSheet) {
									push(
										"inline_style_token_bypass",
										prop.getStart(sf),
										`<${tagName} style>`,
										`${styleKey}: ${valStrings}`,
										`Inline style '${styleKey}: ${valStrings}' слепит в Dark Mode! Замени на var(--paper) или var(--paper-strong).`,
									);
								}
							}
							if (
								isInteractiveButton &&
								(styleKey === "background" || styleKey === "backgroundImage") &&
								/linear-gradient\s*\(/i.test(valStrings)
							) {
								push(
									"inline_style_token_bypass",
									prop.getStart(sf),
									`<${tagName} style>`,
									`${styleKey}: ${valStrings}`,
									`Inline linear-gradient на кнопке/табе запрещён дизайн-кодом DENTE. Используй ровный var(--primary) или var(--paper).`,
								);
							}
							if (styleKey === "textTransform" && /^uppercase$/i.test(valStrings) && !nextCtx.insidePrintSheet) {
								push(
									"inline_style_token_bypass",
									prop.getStart(sf),
									`<${tagName} style>`,
									`textTransform: uppercase`,
									`Inline textTransform: 'uppercase' создаёт капслок-спам! Используй Sentence case.`,
								);
							}
							if (styleKey === "zIndex") {
								for (const zNum of collectZNums(prop.initializer)) {
									if (Number.isFinite(zNum) && zNum >= 300) {
										push(
											"inline_style_token_bypass",
											prop.getStart(sf),
											`<${tagName} style>`,
											`zIndex: ${zNum}`,
											`Inline zIndex: ${zNum} ломает единую иерархию слоёв (Sticky 20, TopBar 30, Portal 40, Sheet 50, Studio 100, Toast 200).`,
										);
									}
								}
							}
						}
					}
				}
				visit(opening.attributes, nextCtx);
			}

			// 6. Real button children copy & duplicate modal close tracking
			if (ts.isJsxElement(node)) {
				if (tagName === "button" || roleVal === "button") {
					const btnText = collectJsxTextInside(node);
					if (btnText && BUTTON_ASCII_ARROW_RE.test(btnText)) {
						push(
							"ui_button_ascii_arrow",
							opening.getStart(sf),
							`<${tagName}>`,
							btnText,
							`ASCII-стрелка '>'/'->' внутри текста кнопки "${btnText}". Убери мусорный символ или замени на Lucide-иконку.`,
						);
					}
					if (nextCtx.insideDialog || /Modal|Dialog/.test(filePath)) {
						const ariaLabel = roleAttrs.find((a) => a.name === "aria-label")?.text || "";
						if (/^Закрыть$/i.test(ariaLabel) && !btnText) {
							closeSignals.push({ kind: "icon_close", pos: opening.getStart(sf) });
						} else if (/^Закрыть$/i.test(btnText)) {
							closeSignals.push({ kind: "text_close", pos: opening.getStart(sf) });
						}
					}
				}
				for (const child of node.children) {
					visit(child, nextCtx);
				}
			}
			return;
		}

		// 7. Pure visible JsxText (never comments, never JS identifiers)
		if (ts.isJsxText(node)) {
			const txt = node.getText().replace(/\s+/g, " ").trim();
			if (txt.length >= 2) {
				checkVisibleCopy(txt, node.getStart(sf), "#text");
			}
		}

		// 7b. Client auth header token inversion: `clinicToken || staffToken` breaks RBAC (Mandate 8bo)
		if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
			const leftTxt = node.left.getText(sf);
			const rightTxt = node.right.getText(sf);
			if (/\bclinicToken\b/i.test(leftTxt) && /\bstaffToken\b/i.test(rightTxt)) {
				push(
					"reverse_auth_token_order",
					node.getStart(sf),
					"Authorization",
					`${leftTxt} || ${rightTxt}`,
					`Опасный баг авторизации: clinicToken стоит ПЕРЕД staffToken! Это ломает проверку роли/отзыва сессии. Ставь строго staffToken || clinicToken.`,
				);
			}
		}

		// 7c. Silent fetch().catch(() => null) / .json().catch(() => []) & blocking browser dialogs (alert/confirm/prompt)
		if (ts.isCallExpression(node)) {
			const callee = node.expression;
			if (
				ts.isPropertyAccessExpression(callee) &&
				callee.name.text === "catch" &&
				ts.isCallExpression(callee.expression)
			) {
				const innerCallee = callee.expression.expression;
				const innerName = ts.isIdentifier(innerCallee)
					? innerCallee.text
					: ts.isPropertyAccessExpression(innerCallee)
						? innerCallee.name.text
						: "";
				if (innerName === "fetch" || innerName === "json") {
					push(
						"swallowed_fetch_or_json_fallback",
						node.getStart(sf),
						`${innerName}().catch(...)`,
						node.getText(sf),
						`Молчаливое глушение ${innerName}().catch(...) обнуляет техкарты/склад или скрывает сбой сети от врача! Проверяй res.ok и показывай тост/ошибку.`,
					);
				}
			}
			const isWinDialog =
				(ts.isPropertyAccessExpression(callee) &&
					ts.isIdentifier(callee.expression) &&
					callee.expression.text === "window" &&
					/^(?:alert|confirm|prompt)$/.test(callee.name.text)) ||
				(ts.isIdentifier(callee) && /^(?:alert|confirm|prompt)$/.test(callee.text));
			if (isWinDialog) {
				push(
					"browser_blocking_dialog",
					node.getStart(sf),
					callee.getText(sf),
					node.getText(sf),
					`Нативный блокирующий диалог ${callee.getText(sf)}() ломает UX и зависает в мобильном/киоск-режиме! Используй тост или неблокирующую шторку.`,
				);
			}
		}

		// 7d. Clinical client code importing/calling `denteAdminSecretRequestHeaders`
		if (
			ts.isIdentifier(node) &&
			node.text === "denteAdminSecretRequestHeaders" &&
			!/\/(?:admin|superAdmin|auth)\b|Admin|Auth/i.test(normalizedPath)
		) {
			push(
				"clinical_admin_secret_leak",
				node.getStart(sf),
				"denteAdminSecretRequestHeaders",
				node.parent ? node.parent.getText(sf) : node.text,
				`Клинический модуль использует denteAdminSecretRequestHeaders вместо denteClinicalReadHeaders()/denteClinicalMutationHeaders() (Мандат 8bo)!`,
			);
		}

		// 7d2. Direct kopecks/cents division by 100/100n in web TS/TSX (loses kopecks in BigInt!)
		if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.SlashToken) {
			const leftTxt = node.left.getText(sf).trim();
			const rightTxt = node.right.getText(sf).trim();
			if (/\b[a-zA-Z0-9_$]*(?:Kopecks|Cents)$/.test(leftTxt) && /^(?:100n?|100\.0+)$/.test(rightTxt)) {
				push(
					"web_kopecks_div_100",
					node.getStart(sf),
					"money / 100",
					`${leftTxt} / ${rightTxt}`,
					`Ручное деление ${leftTxt} / ${rightTxt} теряет копейки и обходит money.ts! Используй @dental/shared/src/money.ts.`,
				);
			}
		}

		// 7d3. Hoisted CSS-properties object zIndex >= 300 (closes `const backdropStyle = { zIndex: 10050 }` bypass!)
		if (
			ts.isPropertyAssignment(node) &&
			ts.isIdentifier(node.name) &&
			node.name.text === "zIndex" &&
			!(node.parent && ts.isObjectLiteralExpression(node.parent) && node.parent.parent && ts.isJsxExpression(node.parent.parent))
		) {
			for (const zNum of collectZNums(node.initializer)) {
				if (Number.isFinite(zNum) && zNum >= 300) {
					push(
						"inline_style_token_bypass",
						node.getStart(sf),
						"style-object",
						`zIndex: ${zNum}`,
						`Слой zIndex: ${zNum} в стилевом объекте/хелпере обходит JSX-аудит и ломает иерархию слоёв (20..200)!`,
					);
				}
			}
		}

		// 7d4. Blind `JSON.parse(...) as T` cast on web I/O boundary (matches backend-rot rule!)
		if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
			const typeText = node.type.getText(sf).trim();
			if (typeText !== "unknown") {
				let inner = node.expression;
				while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
				if (
					ts.isCallExpression(inner) &&
					ts.isPropertyAccessExpression(inner.expression) &&
					inner.expression.expression.getText(sf).trim() === "JSON" &&
					inner.expression.name.text === "parse"
				) {
					push(
						"web_blind_json_parse_as",
						node.getStart(sf),
						"JSON.parse as",
						node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 110),
						`Слепой каст JSON.parse(...) as ${typeText} без Zod/рантайм-гарда падает при битом localStorage или неожиданном ответе сервера.`,
					);
				}
			}
		}

		// 7e. Duplicate `formatKopecks*` clone declarations outside SSOT (H-63 / MINE-45)
		if (!isMoneyFormatterSsot) {
			if (ts.isFunctionDeclaration(node) && node.name && /^formatKopecks/.test(node.name.text)) {
				push(
					"duplicate_format_kopecks_clone",
					node.getStart(sf),
					`function ${node.name.text}`,
					node.getText(sf).split("\n")[0] || `function ${node.name.text}`,
					`Клон ${node.name.text}() вне SSOT! Удали локальное объявление и импортируй/реэкспортируй чистый BigInt-форматтер из @dental/shared (packages/shared/src/money.ts).`,
				);
			} else if (
				ts.isVariableDeclaration(node) &&
				ts.isIdentifier(node.name) &&
				/^formatKopecks/.test(node.name.text)
			) {
				push(
					"duplicate_format_kopecks_clone",
					node.getStart(sf),
					`const ${node.name.text}`,
					node.getText(sf).split("\n")[0] || `const ${node.name.text}`,
					`Клон ${node.name.text} вне SSOT! Замени на прямой импорт или чистый реэкспорт export { ... } from "@dental/shared".`,
				);
			}
		}

		ts.forEachChild(node, (child) => visit(child, ctx));
	}

	function checkVisibleCopy(text, pos, element) {
		if (!text) return;
		if (DEV_JARGON_RE.test(text)) {
			push("ui_dev_jargon", pos, element, text, `Утечка дев-жаргона/ТЗ в видимый UI ("${text.slice(0, 80)}"). Перепиши на живой клинический русский.`);
		}
		if (REG_CODE_UI_RE.test(text)) {
			push("ui_reg_code_leak", pos, element, text, `Канцелярский номер приказа/формы (043/у, 804н, 54-ФЗ) в видимом UI ("${text.slice(0, 80)}").`);
		}
		if (HARDCODED_BRAND_UI_RE.test(text)) {
			push("ui_hardcoded_brand", pos, element, text, `Зашитый бренд/артикул импланта или анестетика в UI ("${text.slice(0, 80)}"). Выноси в каталог/данные клиники.`);
		}
		if (CYRILLIC_AMPERSAND_RE.test(text)) {
			push("ui_cyrillic_ampersand", pos, element, text, `Амперсанд '&' вместо русского союза «и» ("${text.slice(0, 80)}").`);
		}
		if (BROKEN_PLURAL_CONSENT_RE.test(text)) {
			push("ui_broken_plural", pos, element, text, `Сломанное падежное согласование ("${text.slice(0, 80)}"). Используй корректное склонение числительных.`);
		}
		if (CARTOON_EMOJI_UI_RE.test(text)) {
			push("ui_cartoon_emoji", pos, element, text, `Мультяшный эмодзи в боевом медицинском UI ("${text.slice(0, 80)}"). Замени на монохромную Lucide-иконку (w-4 h-4 currentColor).`);
		}
		if (element === "#text" && RAW_ISO_DATE_JSX_RE.test(text)) {
			push("ui_raw_iso_date", pos, element, text, `Сырая ISO-дата YYYY-MM-DD в видимом JSX-тексте ("${text.slice(0, 80)}"). Форматируй дату по-русски (ДД.ММ.ГГГГ) в clinicTimezone.`);
		}
	}

	visit(sf, { insideTableRow: false, insideDialog: false, insideBranch: false });

	if (unconditionalPrimaryButtons.length >= 3) {
		push(
			"duplicate_primary_cta_jsx",
			unconditionalPrimaryButtons[2].pos,
			`<button> (${unconditionalPrimaryButtons.length} Primary CTAs)`,
			unconditionalPrimaryButtons.map((b) => b.classValue.slice(0, 40)).join(" | "),
			`В одном компоненте одновременно отрендерено ${unconditionalPrimaryButtons.length} безусловных Primary CTA! Оставь 1 главный CTA на экран, остальные переведи в Secondary.`,
		);
	}

	const hasIconClose = closeSignals.some((s) => s.kind === "icon_close");
	const textCloses = closeSignals.filter((s) => s.kind === "text_close");
	if (hasIconClose && textCloses.length > 0) {
		push(
			"duplicate_modal_close",
			textCloses[0].pos,
			"<button>Закрыть</button>",
			"aria-label='Закрыть' + Закрыть",
			`Дубль кнопки закрытия в модалке: одновременно [X] в шапке и вторая кнопка «Закрыть». Для закрытия без формы оставь ТОЛЬКО один [X]!`,
		);
	}

	return findings;
}

/**
 * AST-детектор незащищённых вызовов `navigator.clipboard.writeText(...)`.
 * Ловит голый `void navigator.clipboard.writeText(text)` и `await navigator.clipboard.writeText(text)`
 * вне `try { ... } catch`, без `.catch(...)` и без 2-го обработчика отказа в `.then(ok, err)`.
 */
export function scanUnsafeClipboardCalls(filePath, content) {
	const scriptKind = filePath.endsWith(".tsx")
		? ts.ScriptKind.TSX
		: filePath.endsWith(".jsx")
			? ts.ScriptKind.JSX
			: filePath.endsWith(".js") || filePath.endsWith(".mjs")
				? ts.ScriptKind.JS
				: ts.ScriptKind.TS;
	const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
	const findings = [];

	const isInsideTryWithCatch = (node) => {
		// Synchronous try/catch only catches a rejected promise when it is awaited (or returned in an async fn).
		let isAwaited = false;
		let checkAwait = node.parent;
		while (checkAwait && ts.isParenthesizedExpression(checkAwait)) checkAwait = checkAwait.parent;
		if (checkAwait && (ts.isAwaitExpression(checkAwait) || ts.isReturnStatement(checkAwait))) {
			isAwaited = true;
		}
		if (!isAwaited) return false;

		let cur = node.parent;
		while (cur) {
			if (ts.isFunctionLike(cur)) {
				// Inner function boundaries break outer try/catch capture
				return false;
			}
			if (ts.isTryStatement(cur) && cur.catchClause) {
				let walk = node;
				while (walk && walk !== cur) {
					if (walk === cur.tryBlock) return true;
					walk = walk.parent;
				}
			}
			cur = cur.parent;
		}
		return false;
	};

	const hasChainRejectionHandler = (callNode) => {
		let cur = callNode;
		while (cur.parent) {
			if (ts.isParenthesizedExpression(cur.parent) || ts.isAwaitExpression(cur.parent)) {
				cur = cur.parent;
				continue;
			}
			if (ts.isPropertyAccessExpression(cur.parent) && cur.parent.expression === cur && cur.parent.parent && ts.isCallExpression(cur.parent.parent)) {
				const methodName = cur.parent.name.text;
				const outerCall = cur.parent.parent;
				if (methodName === "catch" && outerCall.arguments.length >= 1) {
					return true;
				}
				if (methodName === "then" && outerCall.arguments.length >= 2) {
					return true;
				}
				if (methodName === "then" || methodName === "finally") {
					cur = outerCall;
					continue;
				}
			}
			break;
		}
		return false;
	};

	const visit = (node) => {
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === "writeText"
		) {
			const receiverText = node.expression.expression.getText(sf).replace(/\s+/g, "");
			if (/(?:navigator|globalThis\.navigator|window\.navigator)\??\.clipboard$/.test(receiverText)) {
				const safe = hasChainRejectionHandler(node) || isInsideTryWithCatch(node);
				if (!safe) {
					const pos = node.getStart(sf);
					const line = sf.getLineAndCharacterOfPosition(pos).line + 1;
					findings.push({
						rule: "unsafe_clipboard_write_text",
						file: filePath,
						line,
						snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 140),
						message:
							"Незащищённый navigator.clipboard.writeText(...) без try/catch и .catch()! В HTTP LAN-клиниках, iframe или при отказе прав браузера промис падает с NotAllowedError, а соседний showToast(..., 'success') врёт врачу, что текст скопирован. Замени на copyToClinicClipboard(text) из @/components/ui/CopyableValue и проверяй булев результат.",
					});
				}
			}
		}
		ts.forEachChild(node, visit);
	};

	visit(sf);
	return findings;
}

/**
 * Checks CSS files for global `@media (pointer: coarse)` bloat outside narrow mobile breakpoints,
 * monster z-index magic numbers, and top-level unlayered `.flex-1`/`.hidden` utility overrides.
 */
export function scanCssUiPurity(filePath, content) {
	const findings = [];
	const clean = content.replace(/\/\*[\s\S]*?\*\//g, "");
	const re = /@media[^{]*pointer\s*:\s*coarse/gi;
	let m;
	while ((m = re.exec(clean)) !== null) {
		const beforeRule = clean.slice(Math.max(0, m.index - 80), m.index + m[0].length);
		if (!/max-width\s*:\s*(?:768|640|480)px/i.test(beforeRule)) {
			const line = clean.slice(0, m.index).split("\n").length;
			findings.push({
				rule: "global_pointer_coarse",
				file: filePath,
				line,
				element: "@media",
				snippet: beforeRule.replace(/\s+/g, " ").trim().slice(0, 120),
				message: `Глобальный @media (pointer: coarse) без max-width <= 768px ломает сенсорные ПК-моноблоки!`,
			});
		}
	}

	// Unlayered bare utility class overrides (.flex-1 { ... } / .hidden { ... } outside @layer)
	if (!clean.includes("@layer utilities")) {
		const unlayeredRe = /(?:^|\n)\s*\.(?:flex-1|hidden|flex|block)\s*\{[^}]*\}/g;
		while ((m = unlayeredRe.exec(clean)) !== null) {
			const prefix = clean.slice(Math.max(0, m.index - 200), m.index);
			if (/@layer\s+/i.test(prefix)) continue;
			const line = clean.slice(0, m.index).split("\n").length;
			findings.push({
				rule: "unlayered_css_utility",
				file: filePath,
				line,
				element: "css-rule",
				snippet: m[0].replace(/\s+/g, " ").trim().slice(0, 120),
				message: `Неслойная утилита (.flex-1/.hidden/.flex) вне @layer перебивает Tailwind sm:flex-none / md:hidden и режет кнопки! Заверни в @layer.`,
			});
		}
	}

	// Monster z-index >= 300, `--z-*: >=300`, `var(--z-*, >=300)`, AND malformed `z-index: ...None` apply to ALL CSS!
	const badZValueRe = /z-index\s*:\s*[^;}\n]*(?:None|undefined|NaN)\b/gi;
	while ((m = badZValueRe.exec(clean)) !== null) {
		const line = clean.slice(0, m.index).split("\n").length;
		findings.push({
			rule: "css_monster_zindex",
			file: filePath,
			line,
			element: "z-index",
			snippet: m[0],
			message: `Невалидное CSS-значение "${m[0]}" — браузер проигнорирует слой и сбросит z-index в auto!`,
		});
	}
	const zRe = /(?:z-index|--z-[a-z0-9-]+)\s*:\s*(\d+)|var\(\s*--z-[a-z0-9-]+\s*,\s*(\d+)\s*\)/gi;
	while ((m = zRe.exec(clean)) !== null) {
		const zVal = Number(m[1] ?? m[2]);
		if (Number.isFinite(zVal) && zVal >= 300) {
			const line = clean.slice(0, m.index).split("\n").length;
			findings.push({
				rule: "css_monster_zindex",
				file: filePath,
				line,
				element: "z-index",
				snippet: m[0],
				message: `CSS ${m[0]} выходит за каноническую шкалу 20..200 (Sticky 20, TopBar 30, Portal 40, Sheet 50, Studio 100, Toast 200).`,
			});
		}
	}
	const isPrintCss = /(?:print|a4)/i.test(filePath);
	if (!isPrintCss) {
		const upperRe = /text-transform\s*:\s*uppercase\b/gi;
		while ((m = upperRe.exec(clean)) !== null) {
			const line = clean.slice(0, m.index).split("\n").length;
			findings.push({
				rule: "css_uppercase",
				file: filePath,
				line,
				element: "text-transform",
				snippet: m[0],
				message: `CSS text-transform: uppercase нарушает Sentence case в интерфейсе DENTE (Мандат 8am).`,
			});
		}
		const impRe = /!important\b/gi;
		while ((m = impRe.exec(clean)) !== null) {
			const line = clean.slice(0, m.index).split("\n").length;
			findings.push({
				rule: "css_important",
				file: filePath,
				line,
				element: "!important",
				snippet: m[0],
				message: `CSS !important ломает 6-слойный CSS DAG (Мандат 8ak/8bh). Устрани конфликт через @layer.`,
			});
		}
	}
	return findings;
}

/* ----------------------------------------------------- ROT-058 AST Guards */

function rotScriptKindFor(filePath) {
	if (filePath.endsWith(".tsx")) return ts.ScriptKind.TSX;
	if (filePath.endsWith(".jsx")) return ts.ScriptKind.JSX;
	if (filePath.endsWith(".js") || filePath.endsWith(".mjs")) return ts.ScriptKind.JS;
	return ts.ScriptKind.TS;
}

function rotUnwrap(expr) {
	let cur = expr;
	while (cur && (ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur) || ts.isAsExpression(cur))) {
		cur = cur.expression;
	}
	return cur;
}

function getJsxClassText(openingNode, sf) {
	for (const p of openingNode.attributes?.properties || []) {
		if (ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === "className" && p.initializer) {
			if (ts.isStringLiteral(p.initializer)) return p.initializer.text;
			if (ts.isJsxExpression(p.initializer) && p.initializer.expression) {
				return extractStaticStringsFromExpr(p.initializer.expression).join(" ");
			}
		}
	}
	return "";
}

/**
 * ROT-058 Rule #7 (`cockpit-patient-prop-mismatch`):
 * Detects JSX passing a computed fallback `activePatient` (`a || b`, `a ?? b`, `c ? a : b`, or local var
 * initialized from one) alongside unscoped parent props (`activeCommunicationTasks={activeCommunicationTasks}`,
 * `activeImagingStudies`, `activeUsableDocuments`, `activePatientInsight`).
 */
export function scanCockpitPatientPropMismatch(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (!/\.(?:tsx|jsx)$/.test(norm) || /\.(?:test|spec)\.[jt]sx?$/.test(norm)) return [];
	if (!content.includes("activePatient")) return [];
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const SECONDARY_PROPS = new Set([
		"activeCommunicationTasks",
		"activeImagingStudies",
		"activeUsableDocuments",
		"activePatientInsight",
	]);

	const isComputedFallbackExpr = (expr) => {
		const e = rotUnwrap(expr);
		if (!e) return false;
		if (ts.isConditionalExpression(e)) return true;
		if (
			ts.isBinaryExpression(e) &&
			(e.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
				e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
		) {
			// Ignore simple `activePatient ?? null` or `activePatient || undefined`
			const r = rotUnwrap(e.right);
			if (!r || r.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(r) && r.text === "undefined")) {
				return false;
			}
			return true;
		}
		return false;
	};

	const computedPatientVars = new Set();
	const collectVars = (node) => {
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
			if (isComputedFallbackExpr(node.initializer)) {
				computedPatientVars.add(node.name.text);
			}
		}
		ts.forEachChild(node, collectVars);
	};
	collectVars(sf);

	const walk = (node) => {
		if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
			const attrs = new Map();
			for (const p of node.attributes?.properties || []) {
				if (ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.initializer && ts.isJsxExpression(p.initializer) && p.initializer.expression) {
					attrs.set(p.name.text, { expr: p.initializer.expression, node: p });
				}
			}
			const activePatientAttr = attrs.get("activePatient");
			if (activePatientAttr) {
				const apExpr = rotUnwrap(activePatientAttr.expr);
				const isComputed =
					isComputedFallbackExpr(apExpr) ||
					Boolean(apExpr && ts.isIdentifier(apExpr) && computedPatientVars.has(apExpr.text));
				if (isComputed) {
					for (const propName of SECONDARY_PROPS) {
						const sec = attrs.get(propName);
						if (!sec) continue;
						const secExpr = rotUnwrap(sec.expr);
						const isBareParentIdent =
							(secExpr && ts.isIdentifier(secExpr) && secExpr.text === propName) ||
							(secExpr &&
								ts.isPropertyAccessExpression(secExpr) &&
								secExpr.name.text === propName &&
								!/(?:cockpit|scoped|resolved)/i.test(secExpr.expression.getText(sf)));
						if (isBareParentIdent) {
							findings.push({
								rule: "cockpit_patient_prop_mismatch",
								file: norm,
								line: lineOf(sec.node.getStart(sf)),
								snippet: `${propName}={${sec.expr.getText(sf)}} next to activePatient={${activePatientAttr.expr.getText(sf)}}`,
								message:
									`Утечка ПДн между пациентами (152-ФЗ, прецедент \`ClinicalViewRouter.tsx:93-95\`): при вычисляемом \`activePatient\` передан голый родительский проп \`${propName}\` без скоупинга (\`resolvePatientCockpitScope\`)!`,
							});
						}
					}
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * ROT-058 Rule #8 (`ui-role-switcher-gates-api`):
 * Blocks using client UI view-switcher `selectedWorkspaceRole` inside `useEffect`/`useCallback`
 * or conditionals gating `*Api(...)` / `fetch(...)` calls (RBAC must come from session/token).
 */
export function scanUiRoleSwitcherGatesApi(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (!norm.startsWith("apps/web/src/") || /\.(?:test|spec)\.[jt]sx?$/.test(norm)) return [];
	if (!content.includes("selectedWorkspaceRole")) return [];
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const hasApiOrFetchCall = (root) => {
		let found = false;
		const inspect = (n) => {
			if (found) return;
			if (ts.isCallExpression(n)) {
				const callee = rotUnwrap(n.expression);
				const name = callee
					? ts.isIdentifier(callee)
						? callee.text
						: ts.isPropertyAccessExpression(callee)
							? callee.name.text
							: ""
					: "";
				if (name === "fetch" || /^[a-z][A-Za-z0-9]*Api$/.test(name)) {
					found = true;
					return;
				}
			}
			ts.forEachChild(n, inspect);
		};
		inspect(root);
		return found;
	};

	const mentionsRoleSwitcher = (root) => {
		let found = false;
		const inspect = (n) => {
			if (found) return;
			if (ts.isIdentifier(n) && n.text === "selectedWorkspaceRole") {
				found = true;
				return;
			}
			ts.forEachChild(n, inspect);
		};
		inspect(root);
		return found;
	};

	const seenLines = new Set();
	const walk = (node) => {
		if (ts.isCallExpression(node)) {
			const callee = rotUnwrap(node.expression);
			const fnName = callee
				? ts.isIdentifier(callee)
					? callee.text
					: ts.isPropertyAccessExpression(callee)
						? callee.name.text
						: ""
				: "";
			if ((fnName === "useEffect" || fnName === "useCallback") && mentionsRoleSwitcher(node) && hasApiOrFetchCall(node)) {
				const line = lineOf(node.getStart(sf));
				if (!seenLines.has(line)) {
					seenLines.add(line);
					findings.push({
						rule: "ui_role_switcher_gates_api",
						file: norm,
						line,
						endLine: lineOf(node.getEnd()),
						snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120),
						message:
							"Клиентский переключатель вида `selectedWorkspaceRole` управляет API/fetch-запросом (прецедент `403` в `ClinicMobileAppAndLicenseCard.tsx:170-174`)! Гейтинг запросов должен опираться на реальную сессию/токен (`hasPermission` / роль пользователя).",
					});
				}
			}
		} else if (ts.isIfStatement(node) && mentionsRoleSwitcher(node.expression) && hasApiOrFetchCall(node.thenStatement)) {
			const line = lineOf(node.getStart(sf));
			if (!seenLines.has(line)) {
				seenLines.add(line);
				findings.push({
					rule: "ui_role_switcher_gates_api",
					file: norm,
					line,
					endLine: lineOf(node.getEnd()),
					snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120),
					message:
						"Условие по `selectedWorkspaceRole` управляет API/fetch-вызовом! Проверяй реальную роль/разрешение из сессии (`hasPermission`), а не UI-переключатель вида.",
				});
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * ROT-058 Rule #9 (`web-locale-time-missing-tz` & `web-iso-date-slice`):
 * AST detector for `apps/web/src/**` catching multi-line & two-step `.toISOString().slice(0, 10)` /
 * `.split("T")[0]` and `.toLocaleTimeString()` / `.toLocaleDateString()` missing `timeZone` option
 * (immune to comment tricks like `// timeZone`).
 */
export function scanWebTimezoneAndIsoDateAst(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/(?:clinicTime|demoModeModules\/|\/demo\/|\/__tests__\/|\/tests\/)/i.test(norm) ||
		!/toLocale(?:Date|Time)String|toISOString|toJSON/.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const objHasTimeZoneProp = (objLit) =>
		objLit.properties.some((p) => {
			if (ts.isSpreadAssignment(p)) return true;
			if (ts.isShorthandPropertyAssignment(p) && p.name.text === "timeZone") return true;
			if (ts.isPropertyAssignment(p)) {
				const k = p.name.getText(sf).replace(/^["']|["']$/g, "");
				return k === "timeZone";
			}
			return false;
		});

	// Track local object-literal option variables and `const iso = d.toISOString()` variables
	const tzOptionVars = new Map(); // varName -> boolean (has timeZone)
	const isoStringVars = new Set();
	const collectDecls = (n) => {
		if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
			const init = rotUnwrap(n.initializer);
			if (init && ts.isObjectLiteralExpression(init)) {
				tzOptionVars.set(n.name.text, objHasTimeZoneProp(init));
			} else if (
				init &&
				ts.isCallExpression(init) &&
				ts.isPropertyAccessExpression(init.expression) &&
				(init.expression.name.text === "toISOString" || init.expression.name.text === "toJSON") &&
				!/Date\.UTC\s*\(/.test(init.expression.expression.getText(sf))
			) {
				isoStringVars.add(n.name.text);
			}
		}
		ts.forEachChild(n, collectDecls);
	};
	collectDecls(sf);

	const isCosmeticDownloadFilename = (node) => {
		let cur = node.parent;
		for (let d = 0; d < 5 && cur; d++) {
			const txt = cur.getText(sf);
			if (
				/(?:\.(?:download|filename)\s*=|["'`][^"'`\n]*\.(?:csv|xlsx|zip|pdf|json|xml|txt)["'`])/i.test(txt) &&
				!/\b(?:visitDate|appointmentDate|dateYmd|todayYmd|paidAt|journalDate|shiftDate|birthDate)\b/i.test(txt)
			) {
				return true;
			}
			cur = cur.parent;
		}
		return false;
	};

	const walk = (node) => {
		if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
			const method = node.expression.name.text;

			// 9a. .toLocaleTimeString / .toLocaleDateString without timeZone in options
			if (method === "toLocaleTimeString" || method === "toLocaleDateString") {
				const optsArg = node.arguments[1] ? rotUnwrap(node.arguments[1]) : null;
				let missingTz = false;
				if (!optsArg) {
					missingTz = true;
				} else if (ts.isObjectLiteralExpression(optsArg)) {
					missingTz = !objHasTimeZoneProp(optsArg);
				} else if (ts.isIdentifier(optsArg) && tzOptionVars.has(optsArg.text)) {
					missingTz = !tzOptionVars.get(optsArg.text);
				}
				if (missingTz) {
					findings.push({
						rule: "web_locale_time_missing_tz",
						file: norm,
						line: lineOf(node.getStart(sf)),
						endLine: lineOf(node.getEnd()),
						snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120),
						message:
							`Вызов \`.${method}(...)\` без \`{ timeZone: clinicTimezone }\`! На устройстве в другом часовом поясе дата/время сдвигаются — используй \`formatClinicDateRu\`/\`formatClinicTimeRu\` или передай \`timeZone\`.`,
					});
				}
			}

			// 9b. .toISOString().slice(0, 10) / .split("T")[0] (multi-line & two-step AST)
			if (method === "slice" || method === "substring" || method === "substr" || method === "split") {
				const recv = rotUnwrap(node.expression.expression);
				const isDirectIso =
					recv &&
					ts.isCallExpression(recv) &&
					ts.isPropertyAccessExpression(recv.expression) &&
					(recv.expression.name.text === "toISOString" || recv.expression.name.text === "toJSON") &&
					!/Date\.UTC\s*\(/.test(recv.expression.expression.getText(sf));
				const isIsoVar = Boolean(recv && ts.isIdentifier(recv) && isoStringVars.has(recv.text));
				if ((isDirectIso || isIsoVar) && !isCosmeticDownloadFilename(node)) {
					const a0 = node.arguments[0]?.getText(sf)?.trim();
					const a1 = node.arguments[1]?.getText(sf)?.trim();
					const isSliceDate =
						(method === "slice" || method === "substring" || method === "substr") &&
						node.arguments.length === 2 &&
						a0 === "0" &&
						(a1 === "10" || a1 === "7");
					const isSplitT =
						method === "split" &&
						node.arguments[0] &&
						ts.isStringLiteralLike(rotUnwrap(node.arguments[0])) &&
						rotUnwrap(node.arguments[0]).text === "T";
					if (isSliceDate || isSplitT) {
						findings.push({
							rule: "web_iso_date_slice",
							file: norm,
							line: lineOf(node.getStart(sf)),
							endLine: lineOf(node.getEnd()),
							snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120),
							message:
								"UTC-дрейф даты через `.toISOString()` + `.slice(0, 10)` / `.split('T')[0]`! Используй `getClinicTodayYmd(clinicTimezone)` / `formatDateIsoInTimeZone` из `@dental/shared/time/clinicTime`.",
						});
					}
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const SVG_DEF_TAGS = new Set(["linearGradient", "radialGradient", "clipPath", "mask", "filter", "pattern"]);

/**
 * ROT-058 Rule #10 (`svg-static-id-charts-print`):
 * AST guard blocking static SVG `id="..."` on gradient/clip/mask/filter/pattern defs and static
 * `"url(#...)"` refs without `useId()` / dynamic prefix in `charts/**`, `treatment-plans/**`, `odontogram/**`.
 */
export function scanSvgStaticIdsChartsAndPrint(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!/^apps\/web\/src\/components\/(?:ui\/charts|treatment-plans|odontogram)\//.test(norm) ||
		!/(?:linearGradient|radialGradient|clipPath|mask|filter|pattern|url\(#)/.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
			const tag = node.tagName.getText(sf);
			for (const p of node.attributes?.properties || []) {
				if (!ts.isJsxAttribute(p) || !ts.isIdentifier(p.name) || !p.initializer) continue;
				const attrName = p.name.text;
				const staticVal = ts.isStringLiteral(p.initializer)
					? p.initializer.text
					: ts.isJsxExpression(p.initializer) &&
						  p.initializer.expression &&
						  (ts.isStringLiteral(rotUnwrap(p.initializer.expression)) ||
								ts.isNoSubstitutionTemplateLiteral(rotUnwrap(p.initializer.expression)))
						? rotUnwrap(p.initializer.expression).text
						: null;
				if (staticVal === null) continue;

				if (attrName === "id" && SVG_DEF_TAGS.has(tag)) {
					findings.push({
						rule: "svg_static_id_charts_print",
						file: norm,
						line: lineOf(p.getStart(sf)),
						snippet: `<${tag} id="${staticVal}">`,
						message:
							`Статический SVG \`id="${staticVal}"\` в \`<${tag}>\` конфликтует в DOM при повторном/печатном рендере (ROT-057)! Используй \`useId().replace(/:/g, "")\` и \`id={\`\${uid}-...\`}\`.`,
					});
				} else if (/^url\(#[A-Za-z0-9_-]+\)$/.test(staticVal.trim())) {
					findings.push({
						rule: "svg_static_id_charts_print",
						file: norm,
						line: lineOf(p.getStart(sf)),
						snippet: `${attrName}="${staticVal}"`,
						message:
							`Статическая SVG-ссылка \`${staticVal}\` без \`useId()\`-префикса ломает заливку/клиппинг при 2+ графиках или печатных планах! Используй \`url(#\${uid}-...)\`.`,
					});
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * ROT-058 Rule #11 + L1 Live PNG Finding (`dark-teal-low-contrast`, `dark-primary-soft-low-contrast`,
 * `wcag-disabled-muted-opacity`):
 * - `dark:text-[#0d9488]` / `dark:text-teal-600` (`4.1:1 < 4.5:1` WCAG AA fail on dark surfaces)
 * - `bg-[var(--primary-soft)]` + `text-[var(--primary)]` without `text-[var(--primary-text)]` / `dark:text-*` (`2.14:1`!)
 * - `opacity-(40|45|50|55|60|70)` on `<label>` or wrapper directly containing `text-[var(--muted)]`/`text-[var(--ink-muted)]`.
 */
export function scanWcagDarkContrastAndMutedOpacity(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!/(?:dark:text-|primary-soft|opacity-)/.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const MUTED_OPACITY_RE = /(?<![:\w-])opacity-(?:40|45|50|55|60|70)(?![\w-])/;

	const walk = (node) => {
		if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
			const op = ts.isJsxElement(node) ? node.openingElement : node;
			const tag = op.tagName.getText(sf);
			const cls = getJsxClassText(op, sf);
			if (cls) {
				if (/\bdark:text-(?:\[#0d9488\]|teal-600)\b/i.test(cls) || /dark:text-\[#0d9488\]/i.test(cls)) {
					findings.push({
						rule: "dark_teal_low_contrast",
						file: norm,
						line: lineOf(op.getStart(sf)),
						snippet: `<${tag} className="...${cls.match(/dark:text-(?:\[#0d9488\]|teal-600)/i)?.[0]}...">`,
						message:
							"Низкий контраст в Dark Mode (`dark:text-[#0d9488]` / `dark:text-teal-600` даёт `4.1:1 < 4.5:1`)! Замени на `text-[var(--primary-text)]` (`#2dd4bf` в Dark Mode).",
					});
				}
				if (
					/\bbg-\[var\(--primary-soft\)\]/.test(cls) &&
					/\btext-\[var\(--primary\)\]/.test(cls) &&
					!/\b(?:text-\[var\(--primary-text\)\]|dark:text-)/.test(cls)
				) {
					findings.push({
						rule: "dark_primary_soft_low_contrast",
						file: norm,
						line: lineOf(op.getStart(sf)),
						snippet: `<${tag} className="${cls.slice(0, 100)}">`,
						message:
							"Критичный провал контраста Dark Mode (`2.14:1`!): `bg-[var(--primary-soft)]` + `text-[var(--primary)]` (`#0f766e`) не читается на тёмном фоне! Для текста/иконок ставь `text-[var(--primary-text)]`.",
					});
				}
				if (ts.isJsxElement(node) && MUTED_OPACITY_RE.test(cls) && (tag === "label" || tag === "div" || tag === "span")) {
					const hasDirectMutedChild = node.children.some((ch) => {
						if (ts.isJsxElement(ch) || ts.isJsxSelfClosingElement(ch)) {
							const childOp = ts.isJsxElement(ch) ? ch.openingElement : ch;
							return /text-\[var\(--(?:ink-)?muted\)\]/.test(getJsxClassText(childOp, sf));
						}
						if (ts.isJsxExpression(ch) && ch.expression) {
							return /text-\[var\(--(?:ink-)?muted\)\]/.test(ch.expression.getText(sf));
						}
						return false;
					});
					const hasOwnMuted = /text-\[var\(--(?:ink-)?muted\)\]/.test(cls);
					if (hasDirectMutedChild || hasOwnMuted) {
						findings.push({
							rule: "wcag_disabled_muted_opacity",
							file: norm,
							line: lineOf(op.getStart(sf)),
							snippet: `<${tag} className="${cls.slice(0, 90)}">`,
							message:
								"Двойное приглушение WCAG (`opacity-40..70` поверх `text-[var(--muted)]`/`--ink-muted`, прецедент `DenteSwitch.tsx:119`) роняет контраст подписи ниже 3:1! Убери `opacity-*` и используй только токен `text-[var(--ink-muted)]`.",
						});
					}
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const HARDCODED_RU_PLURAL_NOUN_RE =
	/^\s*(?:кресел|визитов|пациентов|записей|документов|карт|дней|часов)(?:[\s.,;:!?·•)»]|$)/i;
const HARDCODED_RU_PLURAL_TEMPLATE_RE =
	/^\s+(?:кресел|визитов|пациентов|записей|документов|карт|дней|часов)(?:[\s.,;:!?·•)»]|$)/i;

/**
 * ROT-058 Rule #12 (`hardcoded-ru-plural-noun`):
 * Catches `{expr} кресел|визитов|пациентов|записей|документов|карт|дней|часов` and template literals
 * `${expr} кресел|...` in `apps/web/src/**` and `apps/website/src/**` where `expr` is dynamic and not `formatPlural(...)`.
 */
export function scanHardcodedRuPluralNoun(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/")) ||
		!/\.(?:tsx|jsx|ts|js)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|demo|sampleData)\//.test(norm) ||
		!/(?:кресел|визитов|пациентов|записей|документов|карт|дней|часов)/i.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const isExemptExpr = (expr) => {
		const e = rotUnwrap(expr);
		if (!e) return true;
		if (ts.isStringLiteralLike(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isNumericLiteral(e)) return true;
		const txt = e.getText(sf);
		if (/formatPlural|plural|declOfNum|declineRu/i.test(txt)) return true;
		return false;
	};

	const walk = (node) => {
		if (ts.isJsxElement(node)) {
			const children = node.children;
			for (let i = 0; i < children.length - 1; i++) {
				const cur = children[i];
				const next = children[i + 1];
				if (ts.isJsxExpression(cur) && cur.expression && ts.isJsxText(next)) {
					if (isExemptExpr(cur.expression)) continue;
					const nextTxt = next.getText(sf);
					if (HARDCODED_RU_PLURAL_NOUN_RE.test(nextTxt)) {
						findings.push({
							rule: "hardcoded_ru_plural_noun",
							file: norm,
							line: lineOf(cur.getStart(sf)),
							snippet: `{${cur.expression.getText(sf)}} ${nextTxt.trim().slice(0, 40)}`,
							message:
								"Захардкоженный падеж множественного числа после динамического числа (прецедент «3 кресел» / «1 визитов»)! Используй `formatPlural('ru-RU', count, { one, few, many, other })`.",
						});
					}
				}
			}
		} else if (ts.isTemplateExpression(node)) {
			// Skip console/logger/Error templates
			let cur = node.parent;
			let inLogger = false;
			for (let d = 0; d < 4 && cur; d++) {
				if (ts.isCallExpression(cur) && /(?:console\.|logger\.|clientLogger\.)/i.test(cur.expression.getText(sf))) {
					inLogger = true;
					break;
				}
				if (ts.isNewExpression(cur) && /\bError$/.test(cur.expression.getText(sf))) {
					inLogger = true;
					break;
				}
				cur = cur.parent;
			}
			if (!inLogger) {
				for (const sp of node.templateSpans) {
					if (isExemptExpr(sp.expression)) continue;
					if (HARDCODED_RU_PLURAL_TEMPLATE_RE.test(sp.literal.text)) {
						findings.push({
							rule: "hardcoded_ru_plural_noun",
							file: norm,
							line: lineOf(sp.expression.getStart(sf)),
							snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 100),
							message:
								"Захардкоженный падеж множественного числа в шаблонной строке (`${n} визитов`/`кресел`/`дней`)! Замени на `formatPlural('ru-RU', n, { one, few, many, other })`.",
						});
					}
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * ROT-058 / L1 Mobile Table Guard (`mobile-table-min-width-css`):
 * In `docs/**` (excluding `docs/competitive-audit/`) and `apps/website/src/**` CSS/HTML `<style>`,
 * if a table rule declares `min-width >= 600px`, verifies a `@media (max-width: <=768px)` override
 * resets `min-width: 0` or switches to card/block layout so mobile 390px never suffers horizontal scroll.
 */
export function scanMobileTableMinWidthCss(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		norm.startsWith("docs/competitive-audit/") ||
		!(/^(?:docs\/|apps\/website\/src\/)/.test(norm) && /\.(?:css|html)$/.test(norm))
	) {
		return [];
	}
	const cssBlocks = [];
	if (norm.endsWith(".html")) {
		const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
		let m;
		while ((m = styleRe.exec(content)) !== null) {
			const baseLine = content.slice(0, m.index).split("\n").length;
			cssBlocks.push({ css: m[1], baseLine });
		}
	} else {
		cssBlocks.push({ css: content, baseLine: 1 });
	}

	const findings = [];
	for (const block of cssBlocks) {
		const clean = block.css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
		// Collect all @media (max-width: <= 768px) rule bodies
		let mobileMediaText = "";
		const mediaRe = /@media[^{]*max-width\s*:\s*(\d+)px[^{]*\{/gi;
		let mm;
		while ((mm = mediaRe.exec(clean)) !== null) {
			if (Number(mm[1]) > 768) continue;
			let depth = 1;
			let idx = mm.index + mm[0].length;
			const start = idx;
			while (idx < clean.length && depth > 0) {
				if (clean[idx] === "{") depth++;
				else if (clean[idx] === "}") depth--;
				idx++;
			}
			mobileMediaText += "\n" + clean.slice(start, idx - 1);
		}

		// Inspect top-level table selectors with `min-width: >= 600px`
		const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
		let rm;
		while ((rm = ruleRe.exec(clean)) !== null) {
			const selector = rm[1].trim();
			const decls = rm[2];
			if (!/\btable\b|table[-_]/i.test(selector)) continue;
			const minWMatch = /min-width\s*:\s*(\d+)px/i.exec(decls);
			if (!minWMatch || Number(minWMatch[1]) < 600) continue;
			// Skip if this declaration itself is inside a `@media (min-width: ...)` desktop-only block? No, even then check mobile!
			const hasMobileReset =
				/min-width\s*:\s*0\b/i.test(mobileMediaText) ||
				/display\s*:\s*block\b/i.test(mobileMediaText) ||
				/data-label/i.test(mobileMediaText);
			if (!hasMobileReset) {
				const line = block.baseLine + clean.slice(0, rm.index).split("\n").length - 1;
				findings.push({
					rule: "mobile_table_min_width_css",
					file: norm,
					line,
					snippet: `${selector.replace(/\s+/g, " ").slice(0, 60)} { ${minWMatch[0]} }`,
					message:
						`Таблица \`${selector.replace(/\s+/g, " ").slice(0, 40)}\` задаёт \`${minWMatch[0]}\` без сброса \`min-width: 0\` / карточного режима под \`@media (max-width: 768px)\` (урок \`42c193b6\`)!`,
				});
			}
		}
	}
	return findings;
}

/**
 * ROT-058 Bonus Rule (`popover-bottom-edge-clamp`):
 * Catches `Math.min(window.innerHeight - <small>, rect.bottom + ...)` without subtracting popover height
 * (precedent `StudioModalHeader.tsx:133`: placing popover top at `window.innerHeight - 16` clips 95% of
 * the popover below the viewport bottom edge!).
 */
export function scanPopoverBottomEdgeClamp(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!content.includes("window.innerHeight") ||
		!content.includes("rect.bottom")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			ts.isIdentifier(node.expression.expression) &&
			node.expression.expression.text === "Math" &&
			node.expression.name.text === "min" &&
			node.arguments.length === 2
		) {
			const a0 = node.arguments[0].getText(sf).replace(/\s+/g, " ").trim();
			const a1 = node.arguments[1].getText(sf).replace(/\s+/g, " ").trim();
			const pair = [a0, a1];
			const capExpr = pair.find((s) => /^window\.innerHeight\s*-\s*\d+$/.test(s));
			const rectBottomExpr = pair.find((s) => /^rect\.bottom(?:\s*\+\s*[\w$.]+)?$/.test(s));
			if (capExpr && rectBottomExpr) {
				const margin = Number(capExpr.match(/-\s*(\d+)$/)?.[1] ?? "0");
				if (margin < 80) {
					findings.push({
						rule: "popover_bottom_edge_clamp",
						file: norm,
						line: lineOf(node.getStart(sf)),
						snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120),
						message:
							`Поповер прижат к нижней кромке \`${capExpr}\` без вычета высоты панели (урок \`StudioModalHeader.tsx:133\`) — меню уйдёт за экран! Вычитай \`popoverHeight\` (\`window.innerHeight - panelHeight - 16\`) или разворачивай вверх.`,
					});
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}
