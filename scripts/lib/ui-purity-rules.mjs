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
const BROKEN_PLURAL_CONSENT_RE = /(?<![\p{L}\p{N}_])[02-9]\s+информированное\s+согласие(?![\p{L}\p{N}_])/iu;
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
	"unsafe_dangerously_set_inner_html",
	"primary_text_on_primary_bg",
	"web_dead_tailwind_rtl_variant",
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
	"hidden_money_label_mobile",
	"web_font_mono_money_slashed_zero",
	"web_tailwind_max_768_trap",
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
	unsafe_dangerously_set_inner_html:
		"[ЧТО НАРУШЕНО] `dangerouslySetInnerHTML` без явного санитайзера (`sanitizeSignatureSvg` / `sanitizePrintHtml` / `stripExecutablePrintScripts` / `DOMPurify.sanitize` / `escapeHtml`) либо непустая прямая запись `.innerHTML =` / `.outerHTML =` в DOM. -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] Открывает DOM XSS через ФИО пациента, комментарии или ответы оборудования. -> " +
		"[КАК ЧИНИТЬ] Оберни HTML/SVG в SSOT-санитайзер из `@dental/shared/utils/htmlSanitizer.ts` или очищай контейнер только пустой строкой `\"\"`.",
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
	primary_text_on_primary_bg:
		"[ЧТО НАРУШЕНО] На кнопке одновременно заданы сплошной `bg-[var(--primary)]` (или `variant='primary'`) и `!text-[var(--primary)]` без светлого `!bg-` переопределения — текст сливается с фоном (контраст ~1.0:1, прецедент Roadmap R1 #0f766e на #0f766e!). -> " +
		"[КАК ЧИНИТЬ] Убери `!text-[var(--primary)]` (оставь `text-white`) либо переведи кнопку в `variant='secondary'` / `!bg-[var(--primary-soft)]`.",
	hidden_money_label_mobile:
		"[ЧТО НАРУШЕНО] Критический финансовый показатель («Себестоимость», «Маржа», «Итого», «Цена», «Долг», «Выручка») скрыт на мобильном через `hidden sm:inline` / `hidden md:inline` без мобильного дубля `sm:hidden`/`md:hidden`! -> " +
		"[КАК ЧИНИТЬ] Покажи показатель в компактной строке на 390×844 (например, flex-wrap) вместо скрытия.",
	ui_hardcoded_brand_extended:
		"[ЧТО НАРУШЕНО] В видимой UI/UX-строке найден зашитый коммерческий бренд материала/системы (`ZrO2`, `ZrO₂`, `Prettau`, `Katana`, `IPS e.max`, `e.max`, `e-max`, `Spark Aligners`, `Variolink`, `Protemp`, `Bio-Oss`, `Bio-Gide`, `Prolene`, `Vicryl`, `Air-Flow`, `AirFlow`) (Мандат 8x/8ap). -> " +
		"[КАК ЧИНИТЬ] Используй брендонезависимое клиническое описание («Диоксид циркония», «Прессованная керамика», «Дисиликат лития», «Прозрачные элайнеры», «Композитный цемент», «Бис-акриловый композит», «Костнозамещающий материал», «Коллагеновая мембрана», «Шовный материал (полипропилен / полиглактин)», «Воздушно-абразивная чистка») либо выноси бренд в каталог клиники/данные БД. Внутренние `.includes()`, `.replace()` санитайзеры, `aliases`, `keywords`, словари речи и JS-свойства (`lease.maxOfflineReceipts`) не затрагиваются.",
	web_font_mono_money_slashed_zero:
		"[ЧТО НАРУШЕНО] На денежной сумме (`₽` / `formatKopecks*` / `formatSupplyUnitCostRu` / `formatSupplyMoneyRu` / `formatDisplayRub`) использован `font-mono` (создаёт monospace-разрыв перед `₽` и перечёркнутый ноль `0̶` на Windows, подтверждено R5 flash-критиком и `checkoutLayout.css:102-108`). -> " +
		"[КАК ЧИНИТЬ] Убери `font-mono` и оставь пропорциональный `var(--font-sans)` + `tabular-nums` (класс `.dente-money`). `font-mono` оставляй только для кодов, ИНН, UUID, штрихкодов, артикулов и номеров документов.",
	web_tailwind_max_768_trap:
		"[ЧТО НАРУШЕНО] Tailwind v4 `max-[768px]:*` компилируется в `@media (width < 768px)` и пропускает ровно планшет `768×1024` (кнопки остаются 32/36px вместо 44px!). -> " +
		"[КАК ЧИНИТЬ] Замени `max-[768px]:*` на `max-[767.98px]:*` или `max-md:*` (или `max-[768.02px]:*`, если цель — строго `<= 768px` включительно).",
	web_dead_tailwind_rtl_variant:
		"[ЧТО НАРУШЕНО] Использован Tailwind v4 вариант `rtl:` для трансформации/отражения (`rtl:rotate-*`, `rtl:-scale-x-*`, `rtl:translate-*`, `rtl:skew-*`). Tailwind v4 компилирует его в отдельные CSS-свойства `rotate`/`scale`/`translate`, оставляя `transform: none`, что конфликтует с проектным `.dente-rtl-mirror-icon` (`transform: scaleX(-1)`) и проверками `getComputedStyle(el).transform`. -> " +
		"[КАК ЧИНИТЬ] Для зеркалирования иконок используй `.dente-rtl-mirror-icon` (и `.dente-rtl-unflip` при совместном `rotate-180`) из `apps/web/src/i18n/rtlLogical.css:62`. Логические варианты вроде `rtl:space-x-reverse`, `rtl:flex-row-reverse`, `rtl:text-right` разрешены.",
	duplicate_responsive_span_text:
		"[ЧТО НАРУШЕНО] Соседние `<span>` дублируют текст для ПК и мобильного (`hidden <bp>:inline` + `<bp>:hidden`) без `aria-hidden=\"true\"` / `sr-only` и без `aria-label` на родительской кнопке/ссылке/заголовке. -> " +
		"[ПОЧЕМУ ОПАСНО ДЛЯ КЛИНИКИ] Скринридеры склеивают обе подписи подряд («Распечатать паспортПечать А5»), а DOM-текст кнопки удваивается. -> " +
		"[КАК ЧИНИТЬ] Оставь одну короткую универсальную подпись (`<span>Печать паспорта</span>`) либо задай `aria-label` на родителе и `aria-hidden=\"true\"` на дублирующих `<span>` (как в `DenteSegmented.tsx`).",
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

function extractClassBranches(expr) {
	if (!expr) return [""];
	if (ts.isParenthesizedExpression(expr)) return extractClassBranches(expr.expression);
	if (ts.isStringLiteralLike(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [expr.text];
	if (ts.isConditionalExpression(expr)) {
		return [...extractClassBranches(expr.whenTrue), ...extractClassBranches(expr.whenFalse)];
	}
	if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
		return [...extractClassBranches(expr.left), ...extractClassBranches(expr.right)];
	}
	if (ts.isTemplateExpression(expr)) {
		let combos = [expr.head.text];
		for (const span of expr.templateSpans) {
			const opts = extractClassBranches(span.expression);
			const next = [];
			for (const base of combos) {
				for (const o of opts) {
					next.push(`${base} ${o} ${span.literal.text}`);
					if (next.length >= 24) break;
				}
				if (next.length >= 24) break;
			}
			combos = next;
		}
		return combos;
	}
	return [""];
}

function getJsxOpeningClassBranches(openingNode) {
	const attrs = openingNode.attributes?.properties || [];
	for (const attr of attrs) {
		if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name) || attr.name.text !== "className") continue;
		if (!attr.initializer) return [""];
		if (ts.isStringLiteral(attr.initializer)) return [attr.initializer.text];
		if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
			return extractClassBranches(attr.initializer.expression);
		}
	}
	return [""];
}

function hasPrimaryVariantProp(openingNode) {
	const attrs = openingNode.attributes?.properties || [];
	for (const attr of attrs) {
		if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name) || attr.name.text !== "variant") continue;
		if (!attr.initializer) return false;
		if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text === "primary";
		if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
			return extractStaticStringsFromExpr(attr.initializer.expression).some((s) => s.trim() === "primary");
		}
	}
	return false;
}

const MONEY_LABEL_HIDDEN_RE = /(?:Себестоимость|Маржа|Итого|Цена|Долг|Выручка)(?![а-яё])/i;
const HIDDEN_MOBILE_INLINE_RE = /\bhidden\s+(?:sm|md):inline(?:-(?:block|flex))?\b/;
const SOLID_PRIMARY_BG_BRANCH_RE = /(?<![:\w!-])bg-\[var\(--primary\)\](?!\/)/;
const BARE_BANG_PRIMARY_TEXT_RE = /(?<![:\w-])!text-\[var\(--primary\)\]/;
const SOFT_BG_OVERRIDE_RE = /(?:!bg-\[var\(--(?:primary-soft|paper|paper-soft|teal-surface)\)\]|!bg-\[var\(--primary\)\]\/|!bg-transparent)/;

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

			// 3d. Invisible Primary CTA conflict: bg-[var(--primary)] / variant="primary" + !text-[var(--primary)] on same branch
			if (tagName === "button" || tagName === "DenteButton" || roleVal === "button") {
				const variantCanBePrimary = hasPrimaryVariantProp(opening);
				const branches = getJsxOpeningClassBranches(opening);
				const conflictingBranch = branches.find((b) => {
					if (!BARE_BANG_PRIMARY_TEXT_RE.test(b) || SOFT_BG_OVERRIDE_RE.test(b)) return false;
					if (SOLID_PRIMARY_BG_BRANCH_RE.test(b)) return true;
					return variantCanBePrimary && !/\bbg-\[var\(--primary-soft\)\]/.test(b);
				});
				if (conflictingBranch) {
					push(
						"primary_text_on_primary_bg",
						opening.getStart(sf),
						`<${tagName}>`,
						conflictingBranch,
						`Конфликт цвета на кнопке: сплошной bg-[var(--primary)] / variant="primary" + !text-[var(--primary)] делает текст невидимым (контраст ~1.0:1)! Оставь text-white либо переведи кнопку в variant="secondary" / !bg-[var(--primary-soft)].`,
					);
				}
			}

			// 3e. Mobile-hidden critical financial label without sm:hidden/md:hidden sibling alternative
			if (classValue && HIDDEN_MOBILE_INLINE_RE.test(classValue) && ts.isJsxElement(node)) {
				const labelTxt = collectJsxTextInside(node);
				if (MONEY_LABEL_HIDDEN_RE.test(labelTxt)) {
					const parentEl = node.parent;
					const hasMobileSibling =
						parentEl &&
						ts.isJsxElement(parentEl) &&
						parentEl.children.some((sib) => {
							if (sib === node) return false;
							const sibOpen = ts.isJsxElement(sib) ? sib.openingElement : ts.isJsxSelfClosingElement(sib) ? sib : null;
							if (!sibOpen) return false;
							const sibCls = readAttrTexts(sibOpen, new Set(["className"])).map((a) => a.text).join(" ");
							return /\b(?:sm|md):hidden\b/.test(sibCls);
						});
					if (!hasMobileSibling) {
						push(
							"hidden_money_label_mobile",
							opening.getStart(sf),
							`<${tagName}>`,
							labelTxt,
							`Финансовый показатель "${labelTxt.slice(0, 50)}" скрыт на мобильном (hidden sm:inline/md:inline) без альтернативы sm:hidden/md:hidden! Покажи его в компактной строке на 390×844.`,
						);
					}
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

	if (/\.(?:tsx|jsx)$/.test(normalizedPath) && content.includes("font-mono")) {
		findings.push(...scanFontMonoMoneySlashedZero(filePath, content));
	}
	if (content.includes("max-[768")) {
		findings.push(...scanTailwindMax768Trap(filePath, content, sf));
	}
	if (content.includes("rtl:")) {
		findings.push(...scanDeadTailwindRtlVariant(filePath, content, sf));
	}

	return findings;
}

const FONT_MONO_CLASS_TOKEN_RE = /(?:^|[\s:'"`])font-mono(?:$|[\s'"`])/;
const FONT_MONO_MONEY_EXPR_RE =
	/(?:₽|\b(?:formatKopecks\w*|formatSupplyUnitCostRu|formatSupplyMoneyRu|formatDisplayRub|formatRubles\w*|formatCurrency\w*|formatMoney\w*)\s*\()/;

/**
 * Guard-Hardener V19 (`web_font_mono_money_slashed_zero`):
 * Ratchet detector for JSX elements combining `font-mono` with monetary displays
 * (`₽`, `formatKopecks*`, `formatSupplyUnitCostRu`, `formatSupplyMoneyRu`, `formatDisplayRub`,
 * `formatRubles*`, `formatCurrency*`, `formatMoney*`).
 * Monospace fonts on Windows render slashed zeroes (`0̶`) and wide NBSP gaps before `₽`
 * (see `checkoutLayout.css:102-108`).
 * Skips `<pre>`/`<code>`, tests, parent containers whose nested `font-mono` child already
 * owns the money text (no double-count), and naturally ignores ID/INN/barcode/UUID/article-only fields.
 */
export function scanFontMonoMoneySlashedZero(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/(?:^|\/)(?:__tests__|tests|test-utils)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(norm) ||
		!content.includes("font-mono")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const hasDescendantMonoMoney = (jsxEl) => {
		let found = false;
		const inspect = (child) => {
			if (found) return;
			if (ts.isJsxElement(child)) {
				const childTag = getTagName(child.openingElement);
				if (childTag === "pre" || childTag === "code") return;
				const childBranches = getJsxOpeningClassBranches(child.openingElement);
				if (childBranches.some((b) => FONT_MONO_CLASS_TOKEN_RE.test(b))) {
					const childText = child.children.map((ch) => ch.getText(sf)).join(" ");
					if (FONT_MONO_MONEY_EXPR_RE.test(childText)) {
						found = true;
						return;
					}
				}
			}
			ts.forEachChild(child, inspect);
		};
		for (const ch of jsxEl.children) inspect(ch);
		return found;
	};

	const walkMono = (node) => {
		if (ts.isJsxElement(node)) {
			const tagName = getTagName(node.openingElement);
			if (tagName === "pre" || tagName === "code") return;
			const branches = getJsxOpeningClassBranches(node.openingElement);
			if (branches.some((b) => FONT_MONO_CLASS_TOKEN_RE.test(b))) {
				const directText = node.children
					.filter((ch) => {
						if (ts.isJsxElement(ch)) {
							const ct = getTagName(ch.openingElement);
							if (ct === "pre" || ct === "code") return false;
						}
						return true;
					})
					.map((ch) => ch.getText(sf))
					.join(" ");
				if (FONT_MONO_MONEY_EXPR_RE.test(directText) && !hasDescendantMonoMoney(node)) {
					const snippet = directText.replace(/\s+/g, " ").trim().slice(0, 140);
					findings.push({
						rule: "web_font_mono_money_slashed_zero",
						file: norm,
						line: lineOf(node.openingElement.getStart(sf)),
						element: `<${tagName}>`,
						snippet,
						message:
							"`font-mono` на денежной сумме рисует перечёркнутый ноль (`0̶`) на Windows и разрыв перед `₽`. Замени на `var(--font-sans)` + `tabular-nums` (`.dente-money`).",
					});
				}
			}
		}
		ts.forEachChild(node, walkMono);
	};
	walkMono(sf);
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
	/^\s*(?:кресел|визитов|пациентов|записей|документов|карт|дней|часов|врачей|филиалов|клиник|месяцев|недель|минут|планов|счетов|чеков|снимков)(?:[\s.,;:!?·•)»]|$)/i;
const HARDCODED_RU_PLURAL_TEMPLATE_RE =
	/^\s+(?:кресел|визитов|пациентов|записей|документов|карт|дней|часов|врачей|филиалов|клиник|месяцев|недель|минут|планов|счетов|чеков|снимков)(?:[\s.,;:!?·•)»]|$)/i;

/**
 * ROT-058 Rule #12 (`hardcoded-ru-plural-noun`):
 * Catches `{expr} кресел|визитов|пациентов|записей|документов|карт|дней|часов|врачей|...` and template literals
 * `${expr} кресел|...` in `apps/web/src/**` and `apps/website/src/**` where `expr` is dynamic and not `formatPlural(...)`.
 */
export function scanHardcodedRuPluralNoun(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/")) ||
		!/\.(?:tsx|jsx|ts|js)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|demo|sampleData)\//.test(norm) ||
		!/(?:кресел|визитов|пациентов|записей|документов|карт|дней|часов|врачей|филиалов|клиник|месяцев|недель|минут|планов|счетов|чеков|снимков)/i.test(content)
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

/* ----------------------------------------------------- ROT-062 V4 AST Guards */

function countBlockJsxChildren(jsxElement, sf) {
	let count = 0;
	for (const ch of jsxElement.children || []) {
		if (ts.isJsxElement(ch) || ts.isJsxSelfClosingElement(ch)) {
			const op = ts.isJsxElement(ch) ? ch.openingElement : ch;
			const tag = op.tagName.getText(sf);
			if (/^(?:div|p|header|section|article|footer|ul|ol|h[1-6])$/.test(tag)) {
				count++;
			} else if (tag === "span") {
				const cls = getJsxClassText(op, sf);
				if (/(?:^|\s)(?:block|flex|grid|w-full)(?:\s|$)/.test(cls)) count++;
			}
		}
	}
	return count;
}

/**
 * ROT-062 Rule #1 (`dente-button-h-auto-without-multiline`):
 * Catches `<DenteButton ... className="...h-auto..." />` missing the `multiline` prop
 * (on `<=768px`, `DenteButton.tsx:47` applies `max-md:h-11` (`44px`), squashing multi-line cards
 * like `BookingAnyDoctorCard`/`BookingDoctorCard`).
 * Strictly exempts single-line compact inline links that declare BOTH `min-h-0` and `p-0`
 * (e.g. `SnilsOmsFields.tsx:25`, `PatientChildRepresentativeSection.tsx:76`) without multi-line markers.
 */
export function scanDenteButtonHAutoWithoutMultiline(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!content.includes("DenteButton") ||
		!content.includes("h-auto")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
			const op = ts.isJsxElement(node) ? node.openingElement : node;
			const tag = op.tagName.getText(sf);
			if (tag === "DenteButton") {
				const cls = getJsxClassText(op, sf);
				if (/(?<![\w-])!?h-auto(?![\w-])/.test(cls)) {
					let hasMultiline = false;
					for (const attr of op.attributes.properties) {
						if (ts.isJsxAttribute(attr) && ts.isIdentifier(attr.name) && attr.name.text === "multiline") {
							if (!attr.initializer) {
								hasMultiline = true;
							} else if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
								const expr = rotUnwrap(attr.initializer.expression);
								if (expr && expr.kind !== ts.SyntaxKind.FalseKeyword) {
									hasMultiline = true;
								}
							}
						}
					}
					if (!hasMultiline) {
						const hasCompactInlineLink =
							/(?<![\w-])!?min-h-0(?![\w-])/.test(cls) &&
							/(?<![\w-])!?p-0(?![\w-])/.test(cls);
						const hasMultiLineCardSignals =
							/(?<![\w-])(?:flex-col|space-y-\d|min-h-\[(?:4[89]|[5-9]\d|\d{3,})px\])(?![\w-])/.test(cls) ||
							(ts.isJsxElement(node) && countBlockJsxChildren(node, sf) >= 2);
						if (!(hasCompactInlineLink && !hasMultiLineCardSignals)) {
							findings.push({
								rule: "dente_button_h_auto_without_multiline",
								file: norm,
								line: lineOf(op.getStart(sf)),
								snippet: `<DenteButton className="${cls.slice(0, 100)}">`,
								message:
									"`<DenteButton>` с `h-auto` без пропа `multiline` на `<=768px` перебивается классом `max-md:h-11` (`44px`) и сплющивает многострочные карточки (урок `BookingDoctorCard`)! Добавь проп `multiline`.",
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
 * ROT-062 Rule #2 (`mobile-multiline-button-missing-flex-col`):
 * Catches native `<button>` elements with vertical/multi-line layout (`space-y-*`, or `block`/un-flexed
 * container with `min-h-[48+px]` / `>=2` block children) missing `flex-col` — because `mobile-touch.css`
 * applies `button { display: inline-flex; align-items: center; }`, crushing stacked text horizontally
 * into `Б. -> О` on `390x844` (precedent `DenteSankeyFlow`).
 */
export function scanMobileMultilineButtonMissingFlexCol(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/")) ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!content.includes("<button")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (ts.isJsxElement(node)) {
			const op = node.openingElement;
			if (op.tagName.getText(sf) === "button") {
				const cls = getJsxClassText(op, sf);
				const hasFlexCol = /(?<![\w-])(?:!)?flex-col(?:-reverse)?(?![\w-])/.test(cls);
				const hasGrid = /(?<![\w-])(?:!)?(?:inline-)?grid(?![\w-])/.test(cls);
				if (!hasFlexCol && !hasGrid) {
					const hasSpaceY = /(?<![\w-])space-y-(?:[1-9]|\[\d+)/.test(cls);
					const blockChildren = countBlockJsxChildren(node, sf);
					const hasTallMinH = /(?<![\w-])min-h-(?:1[2-9]|2\d|\[(?:4[89]|[5-9]\d|\d{3,})px\])/.test(cls);
					const hasExplicitRowFlex = /(?<![\w-])(?:inline-)?flex(?![\w-])/.test(cls);
					const isHorizontalRowLayout =
						hasExplicitRowFlex &&
						/(?<![\w-])(?:justify-between|flex-row|items-center)(?![\w-])/.test(cls) &&
						!/(?<![\w-])block(?![\w-])/.test(cls);

					const isBrokenSpaceY = hasSpaceY;
					const isBrokenBlockStack = blockChildren >= 2 && (/(?<![\w-])block(?![\w-])/.test(cls) || (!hasExplicitRowFlex && hasTallMinH));
					const isBrokenTallMultiBlock = blockChildren >= 2 && hasTallMinH && !isHorizontalRowLayout;

					if (isBrokenSpaceY || isBrokenBlockStack || isBrokenTallMultiBlock) {
						findings.push({
							rule: "mobile_multiline_button_missing_flex_col",
							file: norm,
							line: lineOf(op.getStart(sf)),
							snippet: `<button className="${cls.slice(0, 100)}">`,
							message:
								"Многострочный `<button>` без `flex-col` (урок `DenteSankeyFlow`): на `<=768px` правило `mobile-touch.css` (`button { display: inline-flex; align-items: center }`) превращает стек в горизонтальную строку и сжимает текст! Добавь `flex flex-col items-stretch`.",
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

const PRINT_FILE_PATH_RE = /(?:Print|Contract|Memo|A4|Sheet|Payslip|Export|InvoiceHtml|DentalFormulaRowTable)/i;
const RAW_ENGLISH_TOOTH_STATES_RE =
	/(?<![A-Za-z0-9_-])(?:caries|pulpitis|periodontitis|root_canal|missing_tooth|crown_ceramic|implant_post)(?![A-Za-z0-9_-])/i;

function isSafeMappedToothState(expr, sf) {
	let cur = expr.parent;
	for (let depth = 0; depth < 4 && cur; depth++) {
		if (ts.isElementAccessExpression(cur) && cur.argumentExpression === expr) {
			return true; // e.g. TOOTH_STATE_LABELS[tooth.state]
		}
		if (ts.isCallExpression(cur)) {
			const callee = cur.expression.getText(sf);
			if (/(?:label|translate|format|localize|ru|map|display|getToothState|stateToRu|statusLabel)/i.test(callee)) {
				return true;
			}
		}
		if (ts.isBinaryExpression(cur)) {
			const op = cur.operatorToken.kind;
			if (
				op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
				op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
				op === ts.SyntaxKind.EqualsEqualsToken ||
				op === ts.SyntaxKind.ExclamationEqualsToken
			) {
				return true;
			}
		}
		if (ts.isConditionalExpression(cur) && cur.condition === expr) return true;
		cur = cur.parent;
	}
	return false;
}

function isInsideNonVisibleJsxAttr(node, sf) {
	let cur = node.parent;
	while (cur) {
		if (ts.isJsxAttribute(cur)) {
			const attrName = cur.name.getText(sf);
			if (
				attrName === "className" ||
				attrName === "key" ||
				attrName === "id" ||
				attrName === "style" ||
				attrName === "value" ||
				attrName.startsWith("data-") ||
				attrName.startsWith("on")
			) {
				return true;
			}
			return false;
		}
		if (ts.isJsxElement(cur) || ts.isFunctionLike(cur) || ts.isStatement(cur)) return false;
		cur = cur.parent;
	}
	return false;
}

function hasEnclosingNonZeroGuard(node, sf) {
	let cur = node.parent;
	for (let depth = 0; depth < 8 && cur; depth++) {
		if (ts.isConditionalExpression(cur)) {
			const cond = cur.condition.getText(sf);
			if (/(?:>\s*0|!==\s*0|!=\s*0|Math\.abs|Boolean\(|^[A-Za-z0-9_$.?]+$)/.test(cond.trim())) {
				return true;
			}
		}
		if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
			const left = cur.left.getText(sf);
			if (/(?:>\s*0|!==\s*0|!=\s*0|Math\.abs|discount|deduction|cost|expense|refund|fee|tax)/i.test(left)) {
				return true;
			}
		}
		if (ts.isIfStatement(cur)) {
			const cond = cur.expression.getText(sf);
			if (/(?:>\s*0|!==\s*0|!=\s*0|Math\.abs)/.test(cond)) {
				return true;
			}
		}
		if (ts.isFunctionLike(cur)) break;
		cur = cur.parent;
	}
	return false;
}

/**
 * ROT-062 Rule #3 (`print-raw-tooth-state-and-minus-zero`):
 * In print/contract/memo/A4/payslip files:
 *  a) catches raw `{tooth.state}` / `{formulaMap?.[t]?.state || ...}` / `${tooth.state}` rendered
 *     without a Russian mapper, or raw English tooth-state enums (`caries`/`pulpitis`/`periodontitis`) in JSX text;
 *  b) catches unguarded `-${expr} ₽` / `-{expr} ₽` without a `> 0` / `!== 0` guard (otherwise prints `-0 ₽`!).
 */
export function scanPrintRawToothStateAndMinusZero(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!PRINT_FILE_PATH_RE.test(norm)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const seen = new Set();
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const pushHit = (rule, pos, snippet, message) => {
		const line = lineOf(pos);
		const key = `${rule}:${line}`;
		if (seen.has(key)) return;
		seen.add(key);
		findings.push({ rule, file: norm, line, snippet: snippet.slice(0, 120), message });
	};

	const looksLikeToothStateAccess = (expr) => {
		const e = rotUnwrap(expr);
		if (!e) return false;
		if (ts.isPropertyAccessExpression(e)) {
			const prop = e.name.text;
			if (prop === "toothState") return true;
			if (prop === "state") {
				const base = e.expression.getText(sf);
				if (/(?:tooth|teeth|formula|dental|odontogram|jaw|cell)/i.test(base)) return true;
			}
		}
		if (
			ts.isBinaryExpression(e) &&
			(e.operatorToken.kind === ts.SyntaxKind.BarBarToken || e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
		) {
			return looksLikeToothStateAccess(e.left);
		}
		return false;
	};

	const walk = (node) => {
		// 3a-1: Raw English tooth state enum in visible JSX text
		if (ts.isJsxText(node)) {
			const txt = node.getText(sf).trim();
			if (txt && RAW_ENGLISH_TOOTH_STATES_RE.test(txt)) {
				pushHit(
					"print_raw_tooth_state_and_minus_zero",
					node.getStart(sf),
					txt,
					"В видимом тексте печатного бланка указан сырой английский статус зуба (`caries`/`pulpitis`/`periodontitis`)! Используй русский словарь статусов.",
				);
			}
		}

		// 3a-2: Raw `{tooth.state}` / `{formulaMap?.[t]?.state || defaultState}` in JSX expression
		if (ts.isJsxExpression(node) && node.expression && !isInsideNonVisibleJsxAttr(node, sf)) {
			if (looksLikeToothStateAccess(node.expression) && !isSafeMappedToothState(node.expression, sf)) {
				pushHit(
					"print_raw_tooth_state_and_minus_zero",
					node.getStart(sf),
					node.getText(sf).replace(/\s+/g, " "),
					"Сырой вывод `tooth.state` в печатном бланке (прецедент `DentalFormulaRowTable.tsx:40`) печатает английский enum вместо русского названия! Оберни в маппер перевода статусов.",
				);
			}
		}

		// 3a-3 & 3b-1: Template literal `${tooth.state}` and unguarded `-${...} ₽`
		if (ts.isTemplateExpression(node)) {
			let prevLiteral = node.head.text;
			for (const sp of node.templateSpans) {
				const expr = sp.expression;
				if (looksLikeToothStateAccess(expr) && !isSafeMappedToothState(expr, sf)) {
					pushHit(
						"print_raw_tooth_state_and_minus_zero",
						expr.getStart(sf),
						`\${${expr.getText(sf)}}`,
						"Сырой `${tooth.state}` в HTML/печатном шаблоне без словаря перевода на русский!",
					);
				}
				const nextLiteral = sp.literal.text;
				const hasLeadingMinus = /(?:^|[\s(>":])[-−]\s*$/.test(prevLiteral);
				const exprText = expr.getText(sf);
				const printsMoney =
					/^\s*₽/.test(nextLiteral) ||
					/(?:formatRub|formatKopecks|formatMoney|toLocaleString|kopecksToRub)/i.test(exprText);
				if (hasLeadingMinus && printsMoney && !hasEnclosingNonZeroGuard(node, sf)) {
					pushHit(
						"print_raw_tooth_state_and_minus_zero",
						expr.getStart(sf),
						`-\${${exprText}}${nextLiteral.slice(0, 12)}`,
						"Незащищённый минус перед суммой (`-${...} ₽`) печатает `-0 ₽` при нулевом значении (прецедент `doctorPayslipHtmlExporter.ts:80`)! Оберни в проверку `val > 0 ? ... : '0 ₽'`.",
					);
				}
				prevLiteral = nextLiteral;
			}
		}

		// 3b-2: JSX `-{expr} ₽` without enclosing `> 0` guard
		if (ts.isJsxElement(node)) {
			const ch = node.children;
			for (let i = 0; i < ch.length; i++) {
				const cur = ch[i];
				if (!ts.isJsxExpression(cur) || !cur.expression) continue;
				const prev = i > 0 ? ch[i - 1] : null;
				const next = i + 1 < ch.length ? ch[i + 1] : null;
				const prevTxt = prev && ts.isJsxText(prev) ? prev.getText(sf) : "";
				const nextTxt = next && ts.isJsxText(next) ? next.getText(sf) : "";
				const hasLeadingMinus = /(?:^|\s)[-−]\s*$/.test(prevTxt);
				const exprText = cur.expression.getText(sf);
				const printsMoney =
					/^\s*₽/.test(nextTxt) ||
					/(?:formatRub|formatKopecks|formatMoney|toLocaleString|kopecksToRub)/i.test(exprText);
				if (hasLeadingMinus && printsMoney && !hasEnclosingNonZeroGuard(cur, sf)) {
					pushHit(
						"print_raw_tooth_state_and_minus_zero",
						cur.getStart(sf),
						`-{${exprText}}${nextTxt.trim().slice(0, 10)}`,
						"Незащищённый `-{...} ₽` в JSX печатного бланка печатает `-0 ₽` при нулевой сумме! Проверяй `value > 0` до вывода минуса.",
					);
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const WEBSITE_VAR_OPACITY_RE = /(?<![\w-])(?:[a-z]+:)*(?:border|bg)-\[var\(--[A-Za-z0-9_-]+\)\]\/\d{1,3}(?![\w-])/g;

/**
 * ROT-062 Rule #4 (`tailwind-var-opacity-website`):
 * Strictly catches `border-[var(--...)]/<NN>` and `bg-[var(--...)]/<NN>` inside `apps/website/src/**`
 * (excluding `apps/web`). On browsers without `color-mix(in oklab, ...)` support, Tailwind compiles
 * these to an opaque solid fallback; use explicit semantic CSS tokens (`--primary-border`, `--paper-soft`).
 */
export function scanTailwindVarOpacityWebsite(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/website/src/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!content.includes("var(--")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const checkStr = (text, pos) => {
		WEBSITE_VAR_OPACITY_RE.lastIndex = 0;
		const m = WEBSITE_VAR_OPACITY_RE.exec(text);
		if (m) {
			findings.push({
				rule: "tailwind_var_opacity_website",
				file: norm,
				line: lineOf(pos),
				snippet: m[0],
				message:
					`Класс \`${m[0]}\` в \`apps/website/src\` опирается на \`color-mix(in oklab, ...)\` и даёт глухой непрозрачный fallback в старых движках! Заведи явный токен в \`website.css\` (например \`border-[var(--primary-border)]\`).`,
			});
		}
	};

	const walk = (node) => {
		if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			checkStr(node.text, node.getStart(sf));
		} else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
			checkStr(node.text, node.getStart(sf));
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * ROT-062 Rule #5a (`dark-watermark-override-missing-not`):
 * Catches CSS rules targeting `.print-paper-sheet`, `.pro-a4-physical-sheet`, or `.pro-a4-page-sheet`
 * wildcard/generic descendants (`*`, `div`, `span`) with `color: #000 !important` (or `#000000`/`black`)
 * WITHOUT `:not(.doc-watermark)` — which paints the semi-transparent «Черновик» watermark into a solid
 * black brick in Dark Mode (precedent `printIsolation.css:16` / `theme-overrides.css:311`).
 */
export function scanDarkWatermarkOverrideCss(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!norm.endsWith(".css") ||
		!/(?:print-paper-sheet|pro-a4-physical-sheet|pro-a4-page-sheet)/.test(content)
	) {
		return [];
	}
	const clean = content.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
	const findings = [];
	const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
	let rm;
	while ((rm = ruleRe.exec(clean)) !== null) {
		const selector = rm[1].trim();
		const decls = rm[2];
		if (!/(?:\.print-paper-sheet|\.pro-a4-physical-sheet|\.pro-a4-page-sheet)/.test(selector)) continue;
		if (!/(?:^|[;\s])color\s*:\s*(?:#000(?:000)?|black|rgb\(\s*0\s*,\s*0\s*,\s*0\s*\))\s*!important/i.test(decls)) {
			continue;
		}
		// Only generic wildcard / div / span descendant overrides paint `.doc-watermark` black;
		// narrow rules like `table.a4-table th, td` do not match `.doc-watermark`.
		const targetsGenericDescendant = /(?:\*|\bdiv\b|\bspan\b)/.test(selector);
		if (!targetsGenericDescendant) continue;
		if (/:not\(\s*\.doc-watermark\s*\)/.test(selector)) continue;

		const line = clean.slice(0, rm.index).split("\n").length;
		findings.push({
			rule: "dark_watermark_override_missing_not",
			file: norm,
			line,
			snippet: `${selector.replace(/\s+/g, " ").slice(0, 90)} { color: #000 !important }`,
			message:
				"CSS-правило `color: #000 !important` на `.print-paper-sheet`/`.pro-a4-physical-sheet` без `:not(.doc-watermark)` перекрашивает водяной знак «Черновик» в чёрный кирпич в Dark Mode! Добавь `:not(.doc-watermark)`.",
		});
	}
	return findings;
}

const TAB_FILTER_FILE_RE = /(?:Ribbon|Filter|Tab|Chip|Segment|Period)/i;

/**
 * ROT-062 Rule #5b (`tab-filter-primary-variant`):
 * Catches `<DenteButton variant={cond ? "primary" : "secondary"|"ghost"} />` on tabs, filters,
 * day ribbons, period pills, or chips (`*Ribbon*`/`*Filter*`/`*Tab*`/`*Chip*`, `role="tab"`,
 * `aria-selected`, `aria-pressed`, or inside `.map(...)`), which inflates `pCTA` to `3..5`
 * (precedent `BookingDaysRibbon` & `BookingSlotPeriodFilters`).
 */
export function scanTabFilterPrimaryVariant(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!content.includes("DenteButton") ||
		!content.includes("primary")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const baseName = norm.split("/").pop() || "";
	const isTabFilterFile = TAB_FILTER_FILE_RE.test(baseName);

	const hasAncestorTabOrMap = (node) => {
		let cur = node.parent;
		for (let d = 0; d < 12 && cur; d++) {
			if (ts.isJsxElement(cur)) {
				const op = cur.openingElement;
				for (const a of op.attributes.properties) {
					if (
						ts.isJsxAttribute(a) &&
						ts.isIdentifier(a.name) &&
						a.name.text === "role" &&
						a.initializer &&
						ts.isStringLiteral(a.initializer) &&
						(a.initializer.text === "tablist" || a.initializer.text === "radiogroup")
					) {
						return true;
					}
				}
			}
			if (
				ts.isCallExpression(cur) &&
				ts.isPropertyAccessExpression(cur.expression) &&
				cur.expression.name.text === "map"
			) {
				return true;
			}
			cur = cur.parent;
		}
		return false;
	};

	const walk = (node) => {
		if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
			const op = ts.isJsxElement(node) ? node.openingElement : node;
			if (op.tagName.getText(sf) === "DenteButton") {
				let variantConditional = null;
				let hasToggleAttr = false;
				for (const attr of op.attributes.properties) {
					if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name)) continue;
					const nm = attr.name.text;
					if (nm === "aria-pressed" || nm === "aria-selected") hasToggleAttr = true;
					if (nm === "role" && attr.initializer && ts.isStringLiteral(attr.initializer) && /^(?:tab|radio)$/.test(attr.initializer.text)) {
						hasToggleAttr = true;
					}
					if (nm === "variant" && attr.initializer && ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
						const expr = rotUnwrap(attr.initializer.expression);
						if (expr && ts.isConditionalExpression(expr)) {
							const tNode = rotUnwrap(expr.whenTrue);
							const fNode = rotUnwrap(expr.whenFalse);
							const tVal = tNode && ts.isStringLiteralLike(tNode) ? tNode.text : "";
							const fVal = fNode && ts.isStringLiteralLike(fNode) ? fNode.text : "";
							const pair = new Set([tVal, fVal]);
							if (pair.has("primary") && (pair.has("secondary") || pair.has("ghost"))) {
								variantConditional = expr;
							}
						}
					}
				}
				if (variantConditional && (hasToggleAttr || isTabFilterFile || hasAncestorTabOrMap(node))) {
					findings.push({
						rule: "tab_filter_primary_variant",
						file: norm,
						line: lineOf(variantConditional.getStart(sf)),
						snippet: `variant={${variantConditional.getText(sf).replace(/\s+/g, " ").slice(0, 90)}}`,
						message:
							"Переключение `variant={... ? 'primary' : 'secondary'}` на табе/фильтре/ленте плодит лишние Primary CTA (`pCTA > 1`, урок `BookingDaysRibbon`/`BookingSlotPeriodFilters`)! Используй `<DenteSegmented>` или `variant=\"secondary\"` + активную подсветку `bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)]`.",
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
 * ROT-062 Rule #5c (`modal-header-actions-no-mobile-wrap`):
 * Catches horizontal flex headers inside Modal/Dialog/Drawer/Sheet components that render `headerActions`
 * without `flex-wrap` / `max-md:flex-wrap` / `max-sm:flex-wrap`, causing mobile header overflow on 390px
 * (precedent `ResponsiveModalSurface.tsx:312,338`).
 */
export function scanModalHeaderActionsNoMobileWrap(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!content.includes("headerActions") ||
		!/(?:Modal|Dialog|Drawer|Sheet|Header)/.test(norm)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (ts.isJsxElement(node)) {
			const op = node.openingElement;
			const tag = op.tagName.getText(sf);
			if (tag === "div" || tag === "header") {
				const cls = getJsxClassText(op, sf);
				const hasFlex = /(?<![\w-])flex(?![\w-])/.test(cls);
				const hasFlexCol = /(?<![\w-])flex-col(?![\w-])/.test(cls);
				const hasWrap = /(?<![\w-])(?:max-(?:sm|md):)?flex-wrap(?![\w-])/.test(cls);
				if (hasFlex && !hasFlexCol && !hasWrap) {
					const hasDirectHeaderActions = node.children.some(
						(ch) => ts.isJsxExpression(ch) && ch.expression && /\bheaderActions\b/.test(ch.expression.getText(sf)),
					);
					if (hasDirectHeaderActions) {
						findings.push({
							rule: "modal_header_actions_no_mobile_wrap",
							file: norm,
							line: lineOf(op.getStart(sf)),
							snippet: `<${tag} className="${cls.slice(0, 95)}">`,
							message:
								"Шапка модалки/шторки с `headerActions` в `flex`-строке без `flex-wrap`/`max-md:flex-wrap` переполняет экран на `390×844` (прецедент `ResponsiveModalSurface.tsx`)! Добавь `flex-wrap` или `max-md:flex-wrap`.",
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
 * ROT-062 Rule #9b (`raw-hashchange-outside-router`):
 * AST guard forbidding `addEventListener("hashchange", ...)` or `.onhashchange = ...`
 * outside `apps/web/src/router/**` (protects 3-Shell routing SSOT from bypassing `routeResolver.ts`).
 */
export function scanRawHashchangeOutsideRouter(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		norm.startsWith("apps/web/src/router/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!content.includes("hashchange")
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
			node.expression.name.text === "addEventListener"
		) {
			const arg0 = node.arguments[0] ? rotUnwrap(node.arguments[0]) : null;
			if (arg0 && ts.isStringLiteralLike(arg0) && arg0.text === "hashchange") {
				findings.push({
					rule: "raw_hashchange_outside_router",
					file: norm,
					line: lineOf(node.getStart(sf)),
					snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 110),
					message:
						"Прямой слушатель `addEventListener('hashchange', ...)` вне `apps/web/src/router/` обходит единый роутер (`routeResolver.ts`) и ломает навигацию/deep-links! Подключайся через `apps/web/src/router/`.",
				});
			}
		} else if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
			ts.isPropertyAccessExpression(node.left) &&
			node.left.name.text === "onhashchange"
		) {
			findings.push({
				rule: "raw_hashchange_outside_router",
				file: norm,
				line: lineOf(node.getStart(sf)),
				snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 110),
				message:
					"Прямое присваивание `.onhashchange = ...` вне `apps/web/src/router/` обходит единый кодек роутера! Используй `apps/web/src/router/`.",
			});
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const DTO_KPI_METRIC_FIELD_RE =
	/(?:Percent|Pct|Rate|Ratio|Conversion|Retention|Rebooking|Attendance|Load|Margin|Romi|Score)$/i;
const DTO_OBJ_NAME_RE = /^(?:kpis|kpi|payload|data|dto|row|doc|d|summary|metrics|stats|res|response|item|doctor|clinic|overview)$/i;

/**
 * ROT-062 Rule #9c (`api-dto-zero-fallback-missing-field`):
 * Catches silently coalescing a missing KPI/percent/rate API DTO field to `0` (`readNumProp(d, "rebookingPercent") ?? 0`
 * or `Number(kpis.chairOccupancyRatePercent ?? 0)`), which masks broken/missing backend metrics as fake `0%`
 * instead of honest `null` / `«—»` (precedent `analyticsCatalogData.ts:349,386`).
 */
export function scanApiDtoZeroFallbackMissingField(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|demo|sampleData)\//.test(norm) ||
		!(content.includes("??") || content.includes("||"))
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (
			ts.isBinaryExpression(node) &&
			(node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
				node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
		) {
			const right = rotUnwrap(node.right);
			if (right && ts.isNumericLiteral(right) && Number(right.text) === 0) {
				const left = rotUnwrap(node.left);
				if (
					left &&
					ts.isCallExpression(left) &&
					ts.isIdentifier(left.expression) &&
					/^readNum(?:ber)?Prop$/.test(left.expression.text)
				) {
					const keyArg = left.arguments[1] ? rotUnwrap(left.arguments[1]) : null;
					const keyText = keyArg && ts.isStringLiteralLike(keyArg) ? keyArg.text : "";
					if (DTO_KPI_METRIC_FIELD_RE.test(keyText)) {
						findings.push({
							rule: "api_dto_zero_fallback_missing_field",
							file: norm,
							line: lineOf(node.getStart(sf)),
							snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 110),
							message:
								`Тихий фолбэк \`?? 0\` для метрики API \`${keyText}\` маскирует отсутствующее/сломанное поле бэкенда под фейковые \`0%\` (урок \`analyticsCatalogData.ts\`)! Храни \`number | null\` и показывай «—» при \`null\`.`,
						});
					}
				} else if (left && ts.isPropertyAccessExpression(left)) {
					const propName = left.name.text;
					const objNode = rotUnwrap(left.expression);
					const objName = objNode && ts.isIdentifier(objNode) ? objNode.text : "";
					if (DTO_KPI_METRIC_FIELD_RE.test(propName) && DTO_OBJ_NAME_RE.test(objName)) {
						findings.push({
							rule: "api_dto_zero_fallback_missing_field",
							file: norm,
							line: lineOf(node.getStart(sf)),
							snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 110),
							message:
								`Тихий фолбэк \`?? 0\` для DTO-метрики \`${objName}.${propName}\` маскирует отсутствующие данные под фейковые \`0%\`! Сохраняй \`null\` и отображай «—» в UI.`,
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

const ORDER_804N_CODE_RE = /(?<![\p{L}\p{N}_])[ABАВ]\d{2}\.\d{2,3}\.\d{3}(?:\.\d{3})?(?![\p{L}\p{N}_]|\.\d)/iu;
const VISIBLE_804N_ATTRS = new Set(["title", "aria-label", "label", "tooltip", "hint", "caption", "description"]);
const LEGAL_PRINT_ACT_EXEMPT_RE = /(?:ActPrint|ContractSheet|ConsentSheet|TaxCertificate)/i;

/**
 * ROT-067 (`visible_804n_code_in_jsx`):
 * Catches raw ministerial Order 804n codes (`A16.07.025.001`) rendered directly inside clinical JSX
 * text or visible attributes (precedent `AlignerCaseTracker.tsx:431`, `HygieneExpressPresetsStrip.tsx:298`).
 * Does NOT scan data arrays, `code804n:` / `statutoryCode:` props, `placeholder` examples, XML/1C
 * exporters, price-list mappers, legal act print sheets, or tests.
 */
export function scanVisible804nCodeInJsx(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|demo|sampleData)\//.test(norm) ||
		LEGAL_PRINT_ACT_EXEMPT_RE.test(norm) ||
		!ORDER_804N_CODE_RE.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (ts.isJsxText(node)) {
			const txt = node.getText(sf).trim();
			const m = ORDER_804N_CODE_RE.exec(txt);
			if (m) {
				findings.push({
					rule: "visible_804n_code_in_jsx",
					file: norm,
					line: lineOf(node.getStart(sf)),
					snippet: txt.slice(0, 110),
					message:
						`Ведомственный шифр \`${m[0]}\` (804н) в видимом клиническом JSX (Мандат 8x, прецедент \`AlignerCaseTracker.tsx:431\`)! Храни код в данных прейскуранта/экспорта 1С, а врачу показывай понятное название процедуры.`,
				});
			}
		} else if (ts.isJsxAttribute(node) && node.initializer && VISIBLE_804N_ATTRS.has(node.name.getText(sf))) {
			const init = node.initializer;
			const texts = [];
			if (ts.isStringLiteral(init)) texts.push(init.text);
			else if (ts.isJsxExpression(init) && init.expression) {
				const e = rotUnwrap(init.expression);
				if (e && (ts.isStringLiteralLike(e) || ts.isNoSubstitutionTemplateLiteral(e))) texts.push(e.text);
				else if (e && ts.isTemplateExpression(e)) texts.push([e.head.text, ...e.templateSpans.map((s) => s.literal.text)].join(" "));
			}
			for (const t of texts) {
				const m = ORDER_804N_CODE_RE.exec(t);
				if (m) {
					findings.push({
						rule: "visible_804n_code_in_jsx",
						file: norm,
						line: lineOf(init.getStart(sf)),
						snippet: `${node.name.getText(sf)}="${t.slice(0, 90)}"`,
						message:
							`Ведомственный шифр \`${m[0]}\` (804н) в видимом атрибуте \`${node.name.getText(sf)}\` (Мандат 8x)! Убери шифр из UI-подписи.`,
					});
				}
			}
		} else if (
			ts.isJsxExpression(node) &&
			node.expression &&
			node.parent &&
			(ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
		) {
			const e = rotUnwrap(node.expression);
			if (e && (ts.isStringLiteralLike(e) || ts.isNoSubstitutionTemplateLiteral(e))) {
				const m = ORDER_804N_CODE_RE.exec(e.text);
				if (m) {
					findings.push({
						rule: "visible_804n_code_in_jsx",
						file: norm,
						line: lineOf(e.getStart(sf)),
						snippet: `{"${e.text.slice(0, 90)}"}`,
						message:
							`Ведомственный шифр \`${m[0]}\` (804н) в JSX-выражении (Мандат 8x)! Вынеси код в данные прейскуранта.`,
					});
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const PAGINATION_CONFIG_NAME_RE =
	/\b(?:page|pageSize|perPage|limit|offset|radix|columns|cols|rows|tabIndex|concurrency|retries|port|fontSize|maxItems|minHeight|maxWidth|version|ttl|debounce)\b/i;

/**
 * ROT-067 (`silent_number_nonzero_fallback`):
 * Catches `parseFloat(x) || 0.2`, `parseInt(x, 10) || 16`, `Number.parseInt(x, 10) || 21.0`
 * (and `?? <non-zero>`), which silently fabricate phantom clinical/measurement values on empty/invalid
 * input or turn midnight `00` into `08:00` (precedents `AlignerCaseTracker.tsx:443,501`,
 * `VisitEmkOdontogramBar.tsx:107`, `therapyProtocols.ts:221`, `ZtlOcclusionDrawer.tsx:200,215`).
 * Excludes explicit UI pagination/layout/config parses (`pageSize || 20`, `limit || 50`).
 */
export function scanSilentNumberNonzeroFallback(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|demo|sampleData)\//.test(norm) ||
		/(?:money\.ts$|strictNumberParsing)/.test(norm) ||
		!(content.includes("parseFloat") || content.includes("parseInt"))
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const getEnclosingBindingName = (node) => {
		let cur = node.parent;
		for (let d = 0; d < 3 && cur; d++) {
			if (ts.isVariableDeclaration(cur) && ts.isIdentifier(cur.name)) return cur.name.text;
			if (ts.isPropertyAssignment(cur)) return cur.name.getText(sf).replace(/['"]/g, "");
			if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
				return cur.left.getText(sf);
			}
			cur = cur.parent;
		}
		return "";
	};

	const walk = (node) => {
		if (
			ts.isBinaryExpression(node) &&
			(node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
				node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
		) {
			const left = rotUnwrap(node.left);
			const right = rotUnwrap(node.right);
			if (
				left &&
				right &&
				ts.isCallExpression(left) &&
				/^(?:Number\.)?(?:parseFloat|parseInt)$/.test(left.expression.getText(sf)) &&
				ts.isNumericLiteral(right) &&
				Number(right.text) !== 0
			) {
				const argTxt = left.arguments[0]?.getText(sf) ?? "";
				const bindName = getEnclosingBindingName(node);
				if (!PAGINATION_CONFIG_NAME_RE.test(argTxt) && !PAGINATION_CONFIG_NAME_RE.test(bindName)) {
					findings.push({
						rule: "silent_number_nonzero_fallback",
						file: norm,
						line: lineOf(node.getStart(sf)),
						snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 110),
						message:
							`Тихий ненулевой фолбэк \`${node.getText(sf).replace(/\s+/g, " ").slice(0, 60)}\` подставляет выдуманное значение при пустом/битом вводе или \`0\` (прецедент \`AlignerCaseTracker.tsx:443\`)! Проверяй \`Number.isFinite(val)\` и возвращай \`null\` или ранний \`return\`.`,
					});
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const PROD_CONSOLE_EXEMPT_RE =
	/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.|clientLogger\.ts$|bootErrorBoundary\.tsx$|otaCrashGuard\.ts$|service-worker\.ts$)/i;

/**
 * ROT-067 (`prod_console_log`):
 * AST guard catching `console.log` / `console.warn` / `console.error` in production `apps/web/src`
 * (outside `__tests__`, `clientLogger.ts`, `bootErrorBoundary.tsx`, `otaCrashGuard.ts`, `service-worker.ts`).
 */
export function scanProdConsoleLog(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		PROD_CONSOLE_EXEMPT_RE.test(norm) ||
		!content.includes("console.")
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
			node.expression.expression.text === "console" &&
			(node.expression.name.text === "log" ||
				node.expression.name.text === "warn" ||
				node.expression.name.text === "error")
		) {
			findings.push({
				rule: "prod_console_log",
				file: norm,
				line: lineOf(node.getStart(sf)),
				snippet: `console.${node.expression.name.text}(...)`,
				message:
					`Прямой вызов \`console.${node.expression.name.text}\` в прод-коде \`apps/web/src\` (ROT-067)! Используй структурированный \`clientLogger\`.`,
			});
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const V6_VISIBLE_ATTRS = new Set([
	"title",
	"aria-label",
	"placeholder",
	"label",
	"description",
	"tooltip",
	"hint",
	"caption",
	"subtitle",
	"helperText",
]);

function collectV6AttrStrings(init, out = []) {
	if (!init) return out;
	if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
		out.push({ text: init.text, pos: init.getStart() });
	} else if (ts.isJsxExpression(init) && init.expression) {
		const e = rotUnwrap(init.expression);
		if (!e) return out;
		if (ts.isStringLiteralLike(e) || ts.isNoSubstitutionTemplateLiteral(e)) {
			out.push({ text: e.text, pos: e.getStart() });
		} else if (ts.isTemplateExpression(e)) {
			out.push({
				text: [e.head.text, ...e.templateSpans.map((s) => ` ${s.literal.text}`)].join(""),
				pos: e.getStart(),
			});
		} else if (ts.isConditionalExpression(e)) {
			collectV6AttrStrings(ts.factory.createJsxExpression(undefined, e.whenTrue), out);
			collectV6AttrStrings(ts.factory.createJsxExpression(undefined, e.whenFalse), out);
		}
	}
	return out;
}

const V6_MANDATE_TRACKER_RE =
	/(?:(?<![А-Яа-яЁё])Мандат(?:а|у|ом|е|ы|ов|ам|ами|ах)?\s+8[a-z]{0,2}(?![a-z])|\(\s*8[a-z]{1,2}(?:\s*(?:,|\/|и)\s*8[a-z]{1,2})*\s*\)|\bROT-\d{3}\b)/i;

/**
 * Guard-Hardener V6 (`visible_mandate_or_tracker_leak`):
 * Catches internal spec/tracker leaks like `(Мандаты 8e и 8n)`, `(8x)`, `ROT-067` inside visible JSX
 * text, string children, or UI attributes (precedent `SettingsBranding`, Last9 R4).
 * Ignores comments, tests, and non-rendered JS constants.
 */
export function scanVisibleMandateOrTrackerLeak(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/")) ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!V6_MANDATE_TRACKER_RE.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const check = (txt, pos) => {
		const m = V6_MANDATE_TRACKER_RE.exec(txt);
		if (!m) return;
		findings.push({
			rule: "visible_mandate_or_tracker_leak",
			file: norm,
			line: lineOf(pos),
			snippet: txt.replace(/\s+/g, " ").trim().slice(0, 110),
			message: `Утечка внутреннего мандата/трекера \`${m[0]}\` в видимый UI (прецедент \`SettingsBranding\` Last9 R4)! Убери служебные ссылки из интерфейса.`,
		});
	};
	const walk = (node) => {
		if (ts.isJsxText(node)) {
			check(node.getText(sf), node.getStart(sf));
		} else if (ts.isJsxAttribute(node) && node.initializer && V6_VISIBLE_ATTRS.has(node.name.getText(sf))) {
			for (const item of collectV6AttrStrings(node.initializer)) check(item.text, item.pos);
		} else if (
			ts.isJsxExpression(node) &&
			node.expression &&
			node.parent &&
			(ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
		) {
			const e = rotUnwrap(node.expression);
			if (e && (ts.isStringLiteralLike(e) || ts.isNoSubstitutionTemplateLiteral(e))) check(e.text, e.getStart(sf));
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const V6_GPU_JARGON_RE = /(?:\b(?:SwiftShader|0x0000C0DE|Catmull-Rom|Potato)\b|даунскейл\s*3d|c1-сплайн)/i;
const V6_BASE64_PLACEHOLDER_RE = /data:image\/[a-z+.-]+;base64,/i;

/**
 * Guard-Hardener V6 (`visible_gpu_or_base64_jargon`):
 * Catches raw GPU/WebGL/spline jargon (`Potato`, `SwiftShader`, `0x0000C0DE`, `Даунскейл 3D`,
 * `C1-сплайн`, `Catmull-Rom`) in visible UI strings and `placeholder="data:image/png;base64,..."`
 * (precedents `SettingsCbct`, `SettingsBranding`, Last9 R4).
 * Never flags TS types, enums, or comparisons like `tier === "potato"`.
 */
export function scanVisibleGpuOrBase64Jargon(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/")) ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!(V6_GPU_JARGON_RE.test(content) || V6_BASE64_PLACEHOLDER_RE.test(content))
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const check = (txt, pos, isPlaceholder = false) => {
		const m = V6_GPU_JARGON_RE.exec(txt) ?? (isPlaceholder ? V6_BASE64_PLACEHOLDER_RE.exec(txt) : null);
		if (!m) return;
		findings.push({
			rule: "visible_gpu_or_base64_jargon",
			file: norm,
			line: lineOf(pos),
			snippet: txt.replace(/\s+/g, " ").trim().slice(0, 110),
			message: `Технический жаргон GPU/WebGL/base64 \`${m[0]}\` в видимом UI (прецедент \`SettingsCbct\`/\`SettingsBranding\` Last9 R4)! Переведи на понятный русский для врача.`,
		});
	};
	const walk = (node) => {
		if (ts.isJsxText(node)) {
			check(node.getText(sf), node.getStart(sf), false);
		} else if (ts.isJsxAttribute(node) && node.initializer && V6_VISIBLE_ATTRS.has(node.name.getText(sf))) {
			const isPlaceholder = node.name.getText(sf) === "placeholder";
			for (const item of collectV6AttrStrings(node.initializer)) check(item.text, item.pos, isPlaceholder);
		} else if (
			ts.isJsxExpression(node) &&
			node.expression &&
			node.parent &&
			(ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
		) {
			const e = rotUnwrap(node.expression);
			if (e && (ts.isStringLiteralLike(e) || ts.isNoSubstitutionTemplateLiteral(e))) check(e.text, e.getStart(sf), false);
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const V6_FKEY_SHORTCUT_RE = /\(\s*F(?:[1-9]|1[0-2])\s*\)/;

/**
 * Guard-Hardener V6 (`visible_function_key_shortcut`):
 * Catches keyboard shortcut tags like `Подробнее (F1)` or `Экспорт (F8)` in visible JSX text
 * or UI attributes outside `components/help/` documentation (Mandate 8bi, Last9 R4).
 * Never flags `onKeyDown`, `e.key === "F8"`, or `key: "F1"`.
 */
export function scanVisibleFunctionKeyShortcut(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|help)\//.test(norm) ||
		!V6_FKEY_SHORTCUT_RE.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const check = (txt, pos) => {
		const m = V6_FKEY_SHORTCUT_RE.exec(txt);
		if (!m) return;
		findings.push({
			rule: "visible_function_key_shortcut",
			file: norm,
			line: lineOf(pos),
			snippet: txt.replace(/\s+/g, " ").trim().slice(0, 110),
			message: `Клавиатурный шорткод \`${m[0]}\` в видимой кнопке/баннере (Мандат 8bi, прецедент \`01_inventory_stock_pc\`)! Убери F-клавишу из UI-метки (оставь обработчик в \`onKeyDown\`).`,
		});
	};
	const walk = (node) => {
		if (ts.isJsxText(node)) {
			check(node.getText(sf), node.getStart(sf));
		} else if (ts.isJsxAttribute(node) && node.initializer && V6_VISIBLE_ATTRS.has(node.name.getText(sf))) {
			for (const item of collectV6AttrStrings(node.initializer)) check(item.text, item.pos);
		} else if (
			ts.isJsxExpression(node) &&
			node.expression &&
			node.parent &&
			(ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
		) {
			const e = rotUnwrap(node.expression);
			if (e && (ts.isStringLiteralLike(e) || ts.isNoSubstitutionTemplateLiteral(e))) check(e.text, e.getStart(sf));
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * Guard-Hardener V6 (`native_input_time`):
 * Prevents regression to native `<input type="time">` / `<DenteInput type="time">`, which renders
 * `AM/PM` in mixed/English Chrome locales. Use 24h `<DenteSelect>` with `timeOptions.ts`.
 */
export function scanNativeInputTime(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!content.includes("time")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const walk = (node) => {
		if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
			const tag = node.tagName.getText(sf);
			if (tag === "input" || tag === "DenteInput") {
				for (const prop of node.attributes.properties) {
					if (ts.isJsxAttribute(prop) && prop.name.getText(sf) === "type" && prop.initializer) {
						const vals = collectV6AttrStrings(prop.initializer).map((x) => x.text.trim().toLowerCase());
						if (vals.includes("time")) {
							findings.push({
								rule: "native_input_time",
								file: norm,
								line: lineOf(node.getStart(sf)),
								snippet: `<${tag} type="time">`,
								message: `Нативный \`<${tag} type="time">\` рисует \`AM/PM\` в Chrome! Используй 24-часовой \`<DenteSelect>\` с \`timeOptions.ts\`.`,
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
 * Guard-Hardener V6 (`jsx_colon_missing_space`):
 * Catches `<span>Все партии:{n}</span>` where JSX text ends with a colon with NO trailing space
 * immediately before a non-whitespace expression (precedent Last9 R4 `Все партии:10`).
 */
export function scanJsxColonMissingSpace(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/")) ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!content.includes(":{")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const walk = (node) => {
		if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
			const children = node.children;
			for (let i = 0; i < children.length - 1; i++) {
				const cur = children[i];
				const next = children[i + 1];
				if (ts.isJsxText(cur) && ts.isJsxExpression(next) && next.expression) {
					const raw = cur.getText(sf);
					if (/[А-Яа-яЁёA-Za-z]:$/.test(raw) && !/(?:https?|ftp|data|mailto|tel):$/i.test(raw)) {
						const e = rotUnwrap(next.expression);
						const isLeadingSpace = Boolean(e && ts.isStringLiteralLike(e) && /^\s/.test(e.text));
						if (!isLeadingSpace) {
							findings.push({
								rule: "jsx_colon_missing_space",
								file: norm,
								line: lineOf(cur.getStart(sf)),
								snippet: `${raw.trim().slice(-30)}{${next.expression.getText(sf).slice(0, 30)}}`,
								message: `Нет пробела после двоеточия перед JSX-выражением (\`Все партии:{n}\` -> \`Все партии: {n}\` или \`{" "}\`)!`,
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

const V6_BIDI_MONEY_CALL_RE = /\b(?:formatMoney|formatMinorMoney)\s*\(/;

/**
 * Guard-Hardener V6 (`rtl_bidi_money_prefix`):
 * Catches `+{formatMoney(...)}` inside `<bdi>` or template literals without stripping `\u200F`
 * (Right-to-Left Mark), which flips `+` to the right side in Arabic/RTL locales (`0.00+ د.إ.`, ROT-060 I2-A1 R2).
 */
export function scanRtlBidiMoneyPrefix(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!V6_BIDI_MONEY_CALL_RE.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const hasRlmStrip = (txt) => /\\u200[fF]|replace\([^)]*200[fF]/.test(txt);
	const walk = (node) => {
		if (ts.isTemplateExpression(node) && /\+$/.test(node.head.text)) {
			const span0 = node.templateSpans[0]?.expression;
			if (span0 && V6_BIDI_MONEY_CALL_RE.test(span0.getText(sf)) && !hasRlmStrip(span0.getText(sf))) {
				findings.push({
					rule: "rtl_bidi_money_prefix",
					file: norm,
					line: lineOf(node.getStart(sf)),
					snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 110),
					message: `Префикс \`+\` перед \`formatMoney\` без очистки \`\\u200F\` ломает RTL-отображение (\`0.00+ د.إ.\`, ROT-060 I2-A1)! Очисти \`.replace(/\\u200F/g, "")\` и оберни в \`<bdi dir="ltr">\`.`,
				});
			}
		} else if (ts.isJsxElement(node) && node.openingElement.tagName.getText(sf) === "bdi") {
			const body = node.children.map((c) => c.getText(sf)).join("");
			if (/\+\s*\{[^}]*(?:formatMoney|formatMinorMoney)\s*\(/.test(body) && !hasRlmStrip(body)) {
				findings.push({
					rule: "rtl_bidi_money_prefix",
					file: norm,
					line: lineOf(node.getStart(sf)),
					snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 110),
					message: `Префикс \`+\` перед \`formatMoney\` внутри \`<bdi>\` без очистки \`\\u200F\` переворачивает знак в RTL! Используй \`.replace(/\\u200F/g, "")\`.`,
				});
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const V6_SANITIZER_CALL_RE =
	/^(?:sanitizeSignatureSvg|sanitizePrintHtml|stripExecutablePrintScripts|sanitizeHtml|sanitizeSvg|escapeHtml)$/;

function isSanitizedHtmlExpr(expr, sf) {
	const e = rotUnwrap(expr);
	if (!e) return false;
	if (ts.isCallExpression(e)) {
		const callee = e.expression;
		if (ts.isIdentifier(callee) && V6_SANITIZER_CALL_RE.test(callee.text)) return true;
		if (
			ts.isPropertyAccessExpression(callee) &&
			ts.isIdentifier(callee.expression) &&
			callee.expression.text === "DOMPurify" &&
			callee.name.text === "sanitize"
		) {
			return true;
		}
	}
	return false;
}

/**
 * Guard-Hardener V6/V7 (`unsafe_dangerously_set_inner_html`):
 * Catches:
 *   1. `dangerouslySetInnerHTML={{ __html: rawExpr }}` in `apps/web/src/**` without an explicit
 *      sanitizer wrapper (`sanitizeSignatureSvg`, `sanitizePrintHtml`, `stripExecutablePrintScripts`,
 *      `DOMPurify.sanitize`, `escapeHtml`).
 *   2. Non-empty direct DOM assignments `el.innerHTML = expr` / `el.outerHTML = expr` / `+= expr`
 *      (sparing empty clear assignments `el.innerHTML = ""`).
 */
export function scanUnsafeDangerouslySetInnerHtml(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!(
			content.includes("dangerouslySetInnerHTML") ||
			content.includes("innerHTML") ||
			content.includes("outerHTML")
		)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const walk = (node) => {
		if (
			ts.isJsxAttribute(node) &&
			node.name.getText(sf) === "dangerouslySetInnerHTML" &&
			node.initializer &&
			ts.isJsxExpression(node.initializer) &&
			node.initializer.expression
		) {
			const obj = rotUnwrap(node.initializer.expression);
			if (obj && ts.isObjectLiteralExpression(obj)) {
				const htmlProp = obj.properties.find(
					(p) => ts.isPropertyAssignment(p) && p.name.getText(sf).replace(/['"]/g, "") === "__html",
				);
				if (htmlProp && ts.isPropertyAssignment(htmlProp) && !isSanitizedHtmlExpr(htmlProp.initializer, sf)) {
					findings.push({
						rule: "unsafe_dangerously_set_inner_html",
						file: norm,
						element: "dangerouslySetInnerHTML",
						line: lineOf(node.getStart(sf)),
						snippet: htmlProp.initializer.getText(sf).replace(/\s+/g, " ").slice(0, 110),
						message: `\`dangerouslySetInnerHTML\` без явного санитайзера (\`sanitizeSignatureSvg\` / \`sanitizePrintHtml\` / \`stripExecutablePrintScripts\` / \`DOMPurify.sanitize\`) — риск DOM XSS!`,
					});
				}
			}
		} else if (
			ts.isBinaryExpression(node) &&
			(node.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
				node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) &&
			ts.isPropertyAccessExpression(node.left) &&
			(node.left.name.text === "innerHTML" || node.left.name.text === "outerHTML")
		) {
			const rhs = rotUnwrap(node.right);
			const isEmptyClear =
				node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
				Boolean(
					rhs &&
						(ts.isStringLiteralLike(rhs) || ts.isNoSubstitutionTemplateLiteral(rhs)) &&
						rhs.text === "",
				);
			if (!isEmptyClear && !isSanitizedHtmlExpr(node.right, sf)) {
				findings.push({
					rule: "unsafe_dangerously_set_inner_html",
					file: norm,
					element: `.${node.left.name.text}`,
					line: lineOf(node.getStart(sf)),
					snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 110),
					message: `Прямая непустая запись \`.${node.left.name.text} ${node.operatorToken.getText(sf)}\` без санитайзера — риск DOM XSS!`,
				});
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const HOOK_DEP_NAMES = new Set(["useEffect", "useLayoutEffect", "useCallback", "useMemo"]);

function isInlineArrowFallbackExpr(expr) {
	const e = rotUnwrap(expr);
	if (!e || !ts.isBinaryExpression(e)) return false;
	if (
		e.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken &&
		e.operatorToken.kind !== ts.SyntaxKind.BarBarToken
	) {
		return false;
	}
	const rhs = rotUnwrap(e.right);
	return Boolean(rhs && (ts.isArrowFunction(rhs) || ts.isFunctionExpression(rhs)));
}

/**
 * Guard-Hardener V7 (`hook_inline_arrow_fallback_in_deps`):
 * Catches `const cb = options?.cb ?? ((...) => ...)` / `props.cb || (() => {})` inside a React
 * component or hook body when `cb` is subsequently placed inside the `[deps]` array of
 * `useEffect` / `useLayoutEffect` / `useCallback` / `useMemo`, as well as inline
 * `[cb ?? (() => {})]` directly in a dependency list.
 * Precedent: `useSanPinCyclesFetch.ts:170` caused a 72× HTTP 429 storm on every re-render!
 */
export function scanHookInlineArrowFallbackInDeps(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!content.includes("=>") ||
		!(content.includes("??") || content.includes("||")) ||
		!/(?:useEffect|useLayoutEffect|useCallback|useMemo)\s*\(/.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const seen = new Set();
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const pushHit = (line, snippet, msg) => {
		const key = `${norm}:${line}:${snippet}`;
		if (seen.has(key)) return;
		seen.add(key);
		findings.push({
			rule: "hook_inline_arrow_fallback_in_deps",
			file: norm,
			line,
			snippet: snippet.replace(/\s+/g, " ").trim().slice(0, 110),
			message: msg,
		});
	};

	const checkFnBody = (fnNode) => {
		const body = fnNode.body;
		if (!body || !ts.isBlock(body)) return;
		const unstableVars = new Map();
		for (const stmt of body.statements) {
			if (!ts.isVariableStatement(stmt)) continue;
			for (const decl of stmt.declarationList.declarations) {
				if (ts.isIdentifier(decl.name) && decl.initializer && isInlineArrowFallbackExpr(decl.initializer)) {
					unstableVars.set(decl.name.text, {
						line: lineOf(decl.getStart(sf)),
						text: decl.getText(sf),
					});
				}
			}
		}

		const scanDeps = (n) => {
			if (n !== fnNode && ts.isFunctionLike(n)) return;
			if (ts.isCallExpression(n) && n.arguments.length >= 2) {
				const hookName = ts.isIdentifier(n.expression)
					? n.expression.text
					: ts.isPropertyAccessExpression(n.expression)
						? n.expression.name.text
						: "";
				if (HOOK_DEP_NAMES.has(hookName)) {
					const deps = rotUnwrap(n.arguments[1]);
					if (deps && ts.isArrayLiteralExpression(deps)) {
						for (const el of deps.elements) {
							const unwrapped = rotUnwrap(el);
							if (unwrapped && ts.isIdentifier(unwrapped) && unstableVars.has(unwrapped.text)) {
								const info = unstableVars.get(unwrapped.text);
								pushHit(
									lineOf(n.getStart(sf)),
									`${unwrapped.text} -> ${hookName}`,
									`Нестабильный inline-fallback \`${info.text.replace(/\s+/g, " ").slice(0, 70)}\` (L${info.line}) попадает в deps \`${hookName}\` — создаёт новую ссылку на каждом рендере (риск HTTP 429 шторма, прецедент \`useSanPinCyclesFetch.ts:170\`)! Вынеси fallback в \`useRef\` или константу модуля.`,
								);
							} else if (unwrapped && isInlineArrowFallbackExpr(unwrapped)) {
								pushHit(
									lineOf(el.getStart(sf)),
									el.getText(sf),
									`Inline-arrow fallback прямо внутри deps \`${hookName}\` создаёт новую ссылку на каждом рендере (риск HTTP 429 шторма)! Вынеси fallback в \`useRef\` или константу модуля.`,
								);
							}
						}
					}
				}
			}
			ts.forEachChild(n, scanDeps);
		};
		scanDeps(body);
	};

	const walk = (node) => {
		if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
			checkFnBody(node);
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * Guard-Hardener V9 (`css_teal_dark_text_without_dark_override`):
 * Detects CSS `color: var(--teal-dark...)` in files that lack any `[data-theme="dark"]` / `.dark` override.
 * In `01-tokens.css`, `--teal-dark` stays `#115e59` in both light and dark themes, causing unreadable
 * ~1.9:1 contrast on dark backgrounds (use `var(--primary-text)` for text or add a dark override!).
 * Ignores `background:` / `border-color:` / `stroke:` / `fill:` where dark teal fills are intentional.
 */
export function scanCssTealDarkTextWithoutDarkOverride(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (!norm.startsWith("apps/web/src/") || !norm.endsWith(".css") || !content.includes("--teal-dark")) {
		return [];
	}
	const clean = content.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
	if (/\[data-theme=["']dark["']\]|\.dark\b/.test(clean)) {
		return [];
	}
	const findings = [];
	const lines = clean.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (/(?:^|[;{\s])color\s*:[^;]*var\(\s*--teal-dark\b/i.test(line)) {
			findings.push({
				rule: "css_teal_dark_text_without_dark_override",
				file: norm,
				line: i + 1,
				snippet: line.trim().slice(0, 120),
				message:
					"`color: var(--teal-dark)` без dark-override ломает контраст в Dark Mode (в `01-tokens.css` `--teal-dark: #115e59` одинаковый в светлой и тёмной темах!). Используй `var(--primary-text)` или добавь `:root[data-theme=\"dark\"]` override.",
			});
		}
	}
	return findings;
}

/**
 * Guard-Hardener V9 (`dente_button_ghost_with_bg`):
 * Detects `<DenteButton variant="ghost" className="...rounded-full...bg-[...]">` where `bg-transparent`
 * inside `DenteButton`'s `VARIANT_CLASSES.ghost` conflicts with a non-important pill/toggle track background
 * (use `variant="secondary"`, a native `<button role="switch">`, or explicit `!bg-...`).
 * Never flags `bg-transparent`, `bg-none`, `hover:bg-*`, `focus:bg-*`, or `!bg-*`.
 */
export function scanDenteButtonGhostWithBg(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		!content.includes("DenteButton") ||
		!content.includes("ghost")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const walk = (node) => {
		if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
			if (node.tagName.getText(sf) === "DenteButton") {
				let isGhost = false;
				let clsText = "";
				for (const attr of node.attributes.properties) {
					if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name)) continue;
					const nm = attr.name.text;
					if (nm === "variant" && attr.initializer) {
						const vTxt = attr.initializer.getText(sf);
						if (/["']ghost["']/.test(vTxt)) isGhost = true;
					}
					if (nm === "className") clsText = getJsxClassText(node, sf);
				}
				if (isGhost && /\brounded-full\b/.test(clsText)) {
					const hasBareBg = /(?<![:\w!-])bg-(?!transparent\b|none\b|clip-|origin-|size-|pos-|repeat-|attach-|fixed\b|local\b|scroll\b|center\b|top\b|bottom\b|left\b|right\b)/.test(clsText);
					if (hasBareBg) {
						findings.push({
							rule: "dente_button_ghost_with_bg",
							file: norm,
							line: lineOf(node.getStart(sf)),
							snippet: `<DenteButton variant="ghost" className="${clsText.replace(/\s+/g, " ").slice(0, 95)}">`,
							message:
								"`<DenteButton variant=\"ghost\">` с `rounded-full` и `bg-*` конфликтует с `bg-transparent` внутри `VARIANT_CLASSES.ghost` (стирает трек переключателя / фон пилюли!). Переведи в `variant=\"secondary\"`, `<button role=\"switch\">` или явный `!bg-*`.",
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

const SOLID_DARK_BG_WHITE_RE = /\bdark:bg-white(?![/\w-])/;

/**
 * Guard-Hardener V11 (`qr_dark_missing_preserve_white`):
 * Warns when a QR code container uses solid `dark:bg-white` without `data-preserve-white`
 * (or a `data-preserve-white` ancestor), because `theme-overrides.css` overrides `[class*="bg-white"]`
 * in Dark Mode and breaks QR scanner contrast!
 * Ignores translucent `dark:bg-white/5`, `dark:bg-white/10`, non-QR containers, and tests.
 */
export function scanQrDarkMissingPreserveWhite(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/")) ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!content.includes("dark:bg-white")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const fileHintsQr = /qr/i.test(norm.split("/").pop() || "");

	const hasPreserveWhiteAttr = (opening) => {
		for (const attr of opening.attributes.properties) {
			if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name) || attr.name.text !== "data-preserve-white") {
				continue;
			}
			if (!attr.initializer) return true;
			const vals = collectV6AttrStrings(attr.initializer).map((v) => v.text.trim().toLowerCase());
			if (vals.length === 0 || !vals.every((v) => v === "false")) return true;
		}
		return false;
	};

	const attrsHintQr = (opening) => {
		for (const attr of opening.attributes.properties) {
			if (!ts.isJsxAttribute(attr)) continue;
			const nm = attr.name.getText(sf);
			if (nm === "data-testid" || nm === "alt" || nm === "title" || nm === "aria-label" || nm === "dangerouslySetInnerHTML") {
				if (/qr/i.test(attr.initializer ? attr.initializer.getText(sf) : "")) return true;
			}
		}
		return false;
	};

	const nodeLooksQr = (node, opening) => {
		if (fileHintsQr || attrsHintQr(opening)) return true;
		if (ts.isJsxElement(node)) {
			const bodyTxt = node.children.map((ch) => ch.getText(sf)).join(" ");
			if (/(?<![\p{L}\p{N}_])(?:QrCode|qrCodeSvg|fnsQrSvg|qrSvg|dialQr|qrDataUrl|QR-код)(?![\p{L}\p{N}_])/iu.test(bodyTxt)) return true;
		}
		let anc = node.parent;
		for (let d = 0; d < 3 && anc; d++) {
			if (ts.isJsxElement(anc) && attrsHintQr(anc.openingElement)) return true;
			anc = anc.parent;
		}
		return false;
	};

	const walk = (node, preserved) => {
		if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
			const opening = ts.isJsxElement(node) ? node.openingElement : node;
			const nextPreserved = preserved || hasPreserveWhiteAttr(opening);
			const clsText = getJsxClassText(opening, sf);
			if (SOLID_DARK_BG_WHITE_RE.test(clsText) && !nextPreserved && nodeLooksQr(node, opening)) {
				findings.push({
					rule: "qr_dark_missing_preserve_white",
					file: norm,
					line: lineOf(opening.getStart(sf)),
					snippet: `<${opening.tagName.getText(sf)} className="${clsText.replace(/\s+/g, " ").slice(0, 95)}">`,
					message:
						"QR-контейнер с `dark:bg-white` без `data-preserve-white=\"true\"` гасится правилом `[class*=\"bg-white\"]` в Dark Mode (`theme-overrides.css`) и перестаёт сканироваться! Добавь `data-preserve-white=\"true\"`.",
				});
			}
			if (ts.isJsxElement(node)) {
				for (const ch of node.children) walk(ch, nextPreserved);
				return;
			}
			return;
		}
		ts.forEachChild(node, (ch) => walk(ch, preserved));
	};
	walk(sf, false);
	return findings;
}

/**
 * Guard-Hardener V11 (`scroll_into_view_block_start`):
 * Warns on `.scrollIntoView({ ..., block: "start" })` and `motionSafeScrollIntoView(el, { ..., block: "start" })`
 * because `block: "start"` tucks headings beneath the fixed TopBar on `390×844` mobile viewports.
 * Prefer `block: "nearest"` / `block: "center"` or apply `scroll-mt-*` and document why.
 */
export function scanScrollIntoViewBlockStart(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/")) ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!content.includes("scrollIntoView") && !content.includes("motionSafeScrollIntoView")
	) {
		return [];
	}
	// Ignore canonical localScroll.ts helper itself
	if (norm.endsWith("/utils/localScroll.ts") || norm === "apps/web/src/utils/localScroll.ts") {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (ts.isCallExpression(node)) {
			const callee = node.expression;
			const isMethod = ts.isPropertyAccessExpression(callee) && callee.name.text === "scrollIntoView";
			const isSafeHelper = ts.isIdentifier(callee) && callee.text === "motionSafeScrollIntoView";
			if (isMethod || isSafeHelper) {
				const optArg = isSafeHelper ? node.arguments[1] : node.arguments[0];
				const optObj = optArg ? rotUnwrap(optArg) : null;
				if (optObj && ts.isObjectLiteralExpression(optObj)) {
					for (const prop of optObj.properties) {
						if (!ts.isPropertyAssignment(prop)) continue;
						const key = prop.name.getText(sf).replace(/['"]/g, "");
						if (key !== "block") continue;
						const val = rotUnwrap(prop.initializer);
						if (val && (ts.isStringLiteralLike(val) || ts.isNoSubstitutionTemplateLiteral(val)) && val.text === "start") {
							findings.push({
								rule: "scroll_into_view_block_start",
								file: norm,
								line: lineOf(prop.getStart(sf)),
								snippet: node.getText(sf).replace(/\s+/g, " ").slice(0, 110),
								message:
									"`scrollIntoView({ block: \"start\" })` загоняет заголовки под фиксированный TopBar на `390×844`! Используй `block: \"nearest\"` или `block: \"center\"` (либо `scroll-mt-*`).",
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

const ZOD_SAFEPARSE_TEST_EXEMPT_RE = /(?:^|\/)(?:__tests__|tests)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

function isSilentEmptySafeParseFallback(expr, sf) {
	const e = rotUnwrap(expr);
	if (!e) return false;
	if (e.kind === ts.SyntaxKind.NullKeyword) return true;
	if (ts.isIdentifier(e) && e.text === "undefined") return true;
	if (ts.isArrayLiteralExpression(e) && e.elements.length === 0) return true;
	if (ts.isObjectLiteralExpression(e)) {
		if (e.properties.length === 0) return true;
		return e.properties.some(
			(p) =>
				ts.isPropertyAssignment(p) &&
				p.name.getText(sf).replace(/['"]/g, "") === "configured" &&
				rotUnwrap(p.initializer)?.kind === ts.SyntaxKind.FalseKeyword,
		);
	}
	return false;
}

function hasLogOrThrowInNode(node, sf) {
	let found = false;
	const inspect = (cur) => {
		if (found) return;
		if (ts.isThrowStatement(cur)) {
			found = true;
			return;
		}
		if (ts.isCallExpression(cur)) {
			const callee = cur.expression.getText(sf);
			if (/(?:^|\.)(?:logger|clientLogger|console)\.(?:warn|error|info|debug)$|log\w*\(|report\w*\(/i.test(callee)) {
				found = true;
				return;
			}
		}
		ts.forEachChild(cur, inspect);
	};
	inspect(node);
	return found;
}

function isErrorMessageFallbackTernary(condNode, sf) {
	let p = condNode.parent;
	while (p && ts.isParenthesizedExpression(p)) p = p.parent;
	if (p && ts.isBinaryExpression(p) && (p.operatorToken.kind === ts.SyntaxKind.BarBarToken || p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) {
		const rightTxt = p.right.getText(sf);
		if (/error|ошибк|не удалось/i.test(rightTxt)) return true;
		let anc = p.parent;
		for (let d = 0; d < 2 && anc; d++) {
			if (ts.isPropertyAssignment(anc) && /^(?:error|message|errorMessage)$/i.test(anc.name.getText(sf).replace(/['"]/g, ""))) {
				return true;
			}
			anc = anc.parent;
		}
	}
	return false;
}

function hasSiblingSuccessFlag(condNode, varName, sf) {
	let p = condNode.parent;
	for (let d = 0; d < 3 && p; d++) {
		if (ts.isPropertyAssignment(p) && p.parent && ts.isObjectLiteralExpression(p.parent)) {
			return p.parent.properties.some(
				(prop) =>
					ts.isPropertyAssignment(prop) &&
					prop !== p &&
					/^(?:ok|success|valid)$/i.test(prop.name.getText(sf).replace(/['"]/g, "")) &&
					prop.initializer.getText(sf).includes(`${varName}.success`),
			);
		}
		p = p.parent;
	}
	return false;
}

/**
 * Guard-Hardener V12 (`zod_safeparse_silent_empty_fallback`):
 * Detects `.safeParse(...)` followed by silent return/fallback `[]`, `{}`, `null`, `undefined`,
 * or `{ configured: false, ... }` without logging (`clientLogger`/`logger`/`console.warn|error`)
 * or throwing inside `apps/web/src/services/**` and `apps/web/src/features/**`.
 * Exempts honest `{ ok: parsed.success, data: parsed.success ? parsed.data : null }` payloads
 * and error-message extraction ternaries `(parsed.success ? parsed.data.message : undefined) || "Ошибка"`.
 */
export function scanZodSafeParseSilentEmptyFallback(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/services/") || norm.startsWith("apps/web/src/features/")) ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		ZOD_SAFEPARSE_TEST_EXEMPT_RE.test(norm) ||
		!content.includes(".safeParse(")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const seenLines = new Set();
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const safeParseVars = new Set();

	const findVars = (node) => {
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
			if (/\.safeParse\s*\(/.test(node.initializer.getText(sf))) {
				safeParseVars.add(node.name.text);
			}
		}
		ts.forEachChild(node, findVars);
	};
	findVars(sf);

	const pushHit = (node, snippetText) => {
		const ln = lineOf(node.getStart(sf));
		if (seenLines.has(ln)) return;
		seenLines.add(ln);
		findings.push({
			rule: "zod_safeparse_silent_empty_fallback",
			file: norm,
			line: ln,
			snippet: snippetText.replace(/\s+/g, " ").trim().slice(0, 120),
			message:
				"Молчаливый пустой возврат (`[]`/`{}`/`null`/`{ configured: false }`) при провале Zod `safeParse` без лога/`throw` скрывает поломку контракта (Мандат 8bi)! Залогируй `clientLogger.warn` с `issues` и пробрось ошибку либо верни явный `{ ok: false, error }`.",
		});
	};

	const matchSuccessVar = (condText, negated) => {
		for (const v of safeParseVars) {
			const re = negated ? new RegExp(`!\\s*${v}\\.success\\b`) : new RegExp(`\\b${v}\\.success\\b`);
			if (re.test(condText)) return v;
		}
		return null;
	};

	const walk = (node) => {
		if (ts.isIfStatement(node)) {
			const condTxt = node.expression.getText(sf);
			if (matchSuccessVar(condTxt, true) && !hasLogOrThrowInNode(node.thenStatement, sf)) {
				const stmts = ts.isBlock(node.thenStatement) ? node.thenStatement.statements : [node.thenStatement];
				const ret = stmts.find((s) => ts.isReturnStatement(s));
				if (ret?.expression && isSilentEmptySafeParseFallback(ret.expression, sf)) {
					pushHit(node, `if (${condTxt}) return ${ret.expression.getText(sf)}`);
				}
			}
		} else if (ts.isConditionalExpression(node)) {
			const condTxt = node.condition.getText(sf);
			const matchedVar = matchSuccessVar(condTxt, false);
			if (matchedVar && isSilentEmptySafeParseFallback(node.whenFalse, sf)) {
				if (
					!isErrorMessageFallbackTernary(node, sf) &&
					!hasSiblingSuccessFlag(node, matchedVar, sf) &&
					!hasLogOrThrowInNode(node.parent, sf)
				) {
					pushHit(node, `${condTxt} ? ... : ${node.whenFalse.getText(sf)}`);
				}
			} else if (
				/\.safeParse\s*\(/.test(condTxt) &&
				/\.success\b/.test(condTxt) &&
				isSilentEmptySafeParseFallback(node.whenFalse, sf) &&
				!isErrorMessageFallbackTernary(node, sf)
			) {
				pushHit(node, `${condTxt} ? ... : ${node.whenFalse.getText(sf)}`);
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const UNSCOPED_DENTE_STORAGE_KEYS = [
	"dente_pending_checkout",
	"dente_plan_draft_",
	"dente_pending_lab_order_draft",
	"dente_schedule_quick_booking_draft",
];
const UNSCOPED_STORAGE_EXEMPT_PATH_RE =
	/(?:^|\/)(?:__tests__|tests)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$|clinicScopedStorageCleanup\.ts$/i;
const SCOPED_KEY_HELPER_RE = /(?:orgScoped|clinicScoped|scopedStorage|build\w*StorageKey|scopeStorageKey|resolve\w*StorageKey)/i;

function isInsideLoggerCall(node, sf) {
	let p = node.parent;
	for (let d = 0; d < 4 && p; d++) {
		if (ts.isCallExpression(p)) {
			const callee = p.expression.getText(sf);
			if (/(?:logger|clientLogger|console)\.(?:log|warn|error|info|debug)|logStorageFallback/i.test(callee)) {
				return true;
			}
		}
		p = p.parent;
	}
	return false;
}

function isPassedToScopedKeyHelper(node, sf) {
	let p = node.parent;
	if (p && ts.isCallExpression(p) && SCOPED_KEY_HELPER_RE.test(p.expression.getText(sf))) {
		return true;
	}
	if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && /BASE_KEY$/i.test(p.name.text)) {
		return true;
	}
	return false;
}

/**
 * Guard-Hardener V12 (`unscoped_dente_localstorage_key`):
 * Detects bare clinic-scoped draft/checkout localStorage keys (`dente_pending_checkout`,
 * `dente_plan_draft_*`, `dente_pending_lab_order_draft`, `dente_schedule_quick_booking_draft`)
 * bypassing org-scoped storage key helpers (ROT-041 / 152-ФЗ cross-tenant leak on shared PC).
 * Explicitly exempts `dente_theme` and global UI prefs, logger text strings, `*BASE_KEY` constants,
 * `clinicScopedStorageCleanup.ts`, and calls routed through org-scoped helpers.
 */
export function scanUnscopedDenteLocalStorageKey(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/web/src/") ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		UNSCOPED_STORAGE_EXEMPT_PATH_RE.test(norm) ||
		!UNSCOPED_DENTE_STORAGE_KEYS.some((k) => content.includes(k))
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const matchBareKey = (text) => UNSCOPED_DENTE_STORAGE_KEYS.find((k) => text.includes(k)) ?? null;
	const walk = (node) => {
		if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			const matched = matchBareKey(node.text);
			if (matched && !isInsideLoggerCall(node, sf) && !isPassedToScopedKeyHelper(node, sf)) {
				findings.push({
					rule: "unscoped_dente_localstorage_key",
					file: norm,
					line: lineOf(node.getStart(sf)),
					snippet: JSON.stringify(node.text).slice(0, 120),
					message:
						`Голый ключ \`${matched}\` мимо org-scoped хелпера рискует протечь между филиалами/учётками на общем ПК (ROT-041 / 152-ФЗ)! Используй org-scoped ключ через \`build*StorageKey(orgId)\` / \`clinicScopedStorageKey\`.`,
				});
			}
		} else if (ts.isTemplateExpression(node)) {
			const head = node.head.text;
			const matched = matchBareKey(head);
			if (matched && !isInsideLoggerCall(node, sf)) {
				const fullTpl = node.getText(sf);
				const hasOrgScope = /\b(?:orgId|organizationId|safeOrg|clinicId|tenantId)\b/i.test(fullTpl);
				if (!hasOrgScope) {
					findings.push({
						rule: "unscoped_dente_localstorage_key",
						file: norm,
						line: lineOf(node.getStart(sf)),
						snippet: fullTpl.replace(/\s+/g, " ").slice(0, 120),
						message:
							`Шаблонный ключ \`${matched}...\` без \`orgId\`/\`organizationId\` в ключе рискует протечь между филиалами/учётками (ROT-041 / 152-ФЗ)!`,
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
 * Guard-Hardener V16/V21 (`ui_hardcoded_brand_extended`):
 * Strict Unicode word-boundary regex (`\p{L}\p{N}_` + `/iu`, ROT-058) for commercial
 * restorative/ortho/surgical/hygiene material brands missed by legacy `HARDCODED_BRAND_UI_RE`.
 * Lookbehind excludes `.` and identifier chars so JS member accesses like
 * `lease.maxOfflineReceipts`, `filterState.maxSharpness`, `estimatedIsqScore.maxIsq`, and
 * `state.maximizedViewport` produce 0 false positives.
 */
export const EXTENDED_HARDCODED_BRAND_UI_RE =
	/(?<![\p{L}\p{N}_.])(?:ZrO[2₂]|Prettau|Katana(?:\s*ML)?|IPS\s+e[.\-]?max|e[.\-]max|Spark\s+Aligners|Variolink|Protemp|Bio-?Oss|Bio-?Gide|Prolene|Vicryl|Air-?Flow)(?![\p{L}\p{N}_])/iu;

const EXTENDED_BRAND_EXEMPT_PATH_RE =
	/(?:^|\/)(?:__tests__|tests|migrations|drizzle|speech|grammar|dentalGrammar|pricelist\/analyzer)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$|dentalSpeechPostProcessor\.ts$|dentalStylesAndPhonetics\.ts$|dentalVocabulary\.ts$|dentalPrompt\.ts$|dentalSpeechPhrasesSchemas\.ts$|prostheticsDictionary\.ts$|icd10RulesRestoration\.ts$|clinicalSynonyms|clinicalRuleParserEngine\.ts$|anesthesiaAndProceduresParser\.ts$|diagnosisSpeechParser\.ts$/i;

const VISIBLE_BRAND_JSX_ATTRS = new Set([
	"title",
	"aria-label",
	"placeholder",
	"label",
	"subtitle",
	"description",
	"helperText",
	"tooltip",
	"hint",
	"caption",
	"emptyText",
	"emptyDescription",
	"error",
	"errorMessage",
	"message",
	"alt",
]);

const VISIBLE_BRAND_PROP_RE =
	/^(?:label|title|subtitle|description|heading|placeholder|cta|actionLabel|badge|desc|name|nameRu|titleRu|subtitleRu|descriptionRu|shortNameRu|badgeRu|categoryNameRu|serviceNameRu|clinicalDescription|treatmentProtocol|doctorNotesRu|customTitle|reason|serviceTitle|reasonRu|materialsHeadline|defaultMaterialsHeadlineRu|materialsAndSystems|materialsOrSystems|notes|clinicalNotes|messageRu|text|body|caption|tooltip|hint|stageName)$/i;

const NON_VISIBLE_MATCHER_PROP_RE =
	/^(?:aliases|keywords|patterns|synonyms|matchTokens|searchTerms)$/i;

const NON_VISIBLE_CALL_RE =
	/(?:^|\.)(?:includes|startsWith|endsWith|test|match|search|replace|replaceAll|ilike|like)$|^(?:console|logger|clientLogger|request\.log|fastify\.log)\./;

function extractBrandStringsFromExpr(expr, sf, out = []) {
	if (!expr) return out;
	if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
		return extractBrandStringsFromExpr(expr.expression, sf, out);
	}
	if (ts.isStringLiteralLike(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
		out.push({ text: expr.text, pos: expr.getStart(sf) });
		return out;
	}
	if (ts.isTemplateExpression(expr)) {
		if (expr.head.text) out.push({ text: expr.head.text, pos: expr.head.getStart(sf) });
		for (const span of expr.templateSpans) {
			if (span.literal.text) out.push({ text: span.literal.text, pos: span.literal.getStart(sf) });
		}
		return out;
	}
	if (ts.isConditionalExpression(expr)) {
		extractBrandStringsFromExpr(expr.whenTrue, sf, out);
		extractBrandStringsFromExpr(expr.whenFalse, sf, out);
		return out;
	}
	if (ts.isBinaryExpression(expr)) {
		if (
			expr.operatorToken.kind === ts.SyntaxKind.PlusToken ||
			expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
			expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
			expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
		) {
			extractBrandStringsFromExpr(expr.left, sf, out);
			extractBrandStringsFromExpr(expr.right, sf, out);
		}
		return out;
	}
	if (ts.isArrayLiteralExpression(expr)) {
		for (const el of expr.elements) {
			extractBrandStringsFromExpr(el, sf, out);
		}
		return out;
	}
	return out;
}

/**
 * AST-scans visible UI/UX copy (`JsxText`, visible JSX attrs, visible string children,
 * and user-facing object props like `label|title|placeholder|description|nameRu`) for
 * extended commercial brands (`ZrO2`, `ZrO₂`, `Prettau`, `Katana`, `IPS e.max`, `e.max`,
 * `e-max`, `Spark Aligners`, `Variolink`, `Protemp`, `Bio-Oss`, `Bio-Gide`, `Prolene`,
 * `Vicryl`, `Air-Flow`, `AirFlow`).
 * Zero false positives on JS member accesses, `.includes()`/`.replace()` matchers & sanitizers,
 * `aliases`/`keywords` arrays, speech dictionaries, comments, CSS, and test files.
 */
export function scanExtendedHardcodedBrandUi(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!/\.(?:tsx?|jsx?|mjs)$/.test(norm) ||
		EXTENDED_BRAND_EXEMPT_PATH_RE.test(norm) ||
		!EXTENDED_HARDCODED_BRAND_UI_RE.test(content)
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const seen = new Set();
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const checkText = (text, pos, element) => {
		if (!text) return;
		const match = text.match(EXTENDED_HARDCODED_BRAND_UI_RE);
		if (!match) return;
		const line = lineOf(pos);
		const dedupKey = `${line}:${match[0].toLowerCase()}`;
		if (seen.has(dedupKey)) return;
		seen.add(dedupKey);
		findings.push({
			rule: "ui_hardcoded_brand_extended",
			file: norm,
			line,
			element,
			brand: match[0],
			snippet: text.replace(/\s+/g, " ").trim().slice(0, 140),
			message:
				`Зашитый коммерческий бренд "${match[0]}" в видимом тексте (${element}). Замени на брендонезависимое описание (диоксид циркония, прессованная керамика, элайнеры, композитный цемент, костнозамещающий материал, коллагеновая мембрана, шовный материал, воздушно-абразивная чистка) или данные каталога клиники.`,
		});
	};

	const walk = (node) => {
		if (ts.isPropertyAssignment(node)) {
			const propName = ts.isIdentifier(node.name)
				? node.name.text
				: ts.isStringLiteral(node.name)
					? node.name.text
					: "";
			if (NON_VISIBLE_MATCHER_PROP_RE.test(propName)) {
				return;
			}
			if (VISIBLE_BRAND_PROP_RE.test(propName)) {
				for (const item of extractBrandStringsFromExpr(node.initializer, sf)) {
					checkText(item.text, item.pos, `{${propName}}`);
				}
				return;
			}
		}
		if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name)) {
			const attrName = node.name.text;
			if (VISIBLE_BRAND_JSX_ATTRS.has(attrName) && node.initializer) {
				if (ts.isStringLiteral(node.initializer)) {
					checkText(node.initializer.text, node.initializer.getStart(sf), `<attr ${attrName}>`);
				} else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
					for (const item of extractBrandStringsFromExpr(node.initializer.expression, sf)) {
						checkText(item.text, item.pos, `<attr ${attrName}>`);
					}
				}
				return;
			}
		}
		if (ts.isJsxText(node)) {
			const txt = node.getText(sf).replace(/\s+/g, " ").trim();
			if (txt.length >= 2) checkText(txt, node.getStart(sf), "#text");
			return;
		}
		if (
			ts.isJsxExpression(node) &&
			node.expression &&
			node.parent &&
			(ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
		) {
			for (const item of extractBrandStringsFromExpr(node.expression, sf)) {
				checkText(item.text, item.pos, "#jsx-expr");
			}
		}
		if (ts.isCallExpression(node)) {
			const calleeText = node.expression.getText(sf).replace(/\s+/g, "");
			if (NON_VISIBLE_CALL_RE.test(calleeText)) {
				return;
			}
		}
		ts.forEachChild(node, walk);
	};

	walk(sf);
	return findings;
}

const SCROLL_CONTAINER_CLASS_RE = /(?:^|[\s'"`])overflow-(?:y-auto|x-auto|auto|scroll|y-scroll|x-scroll)(?:$|[\s'"`])/;
const OVERFLOW_HIDDEN_CLASS_RE = /(?:^|[\s'"`])!?overflow-hidden(?:$|[\s'"`])/;
const STICKY_CLASS_RE = /(?:^|[\s'"`])sticky(?:$|[\s'"`])/;
const BANG_OVERFLOW_HIDDEN_RE = /(?:^|[\s'"`])!overflow-hidden(?:$|[\s'"`])/;
const SHELL_CONTAINER_HINT_RE = /\b(?:shell|workspace|settings-view|h-\[calc\(|dente-settings-shell)\b/i;

function readJsxClassNameText(opening, sf) {
	const props = opening?.attributes?.properties || [];
	for (const p of props) {
		if (!ts.isJsxAttribute(p) || !ts.isIdentifier(p.name) || p.name.text !== "className" || !p.initializer) continue;
		if (ts.isStringLiteral(p.initializer)) return { text: p.initializer.text, node: p.initializer };
		if (ts.isJsxExpression(p.initializer) && p.initializer.expression) {
			return { text: p.initializer.expression.getText(sf), node: p.initializer.expression };
		}
	}
	return { text: "", node: null };
}

function readJsxTestIdText(opening, sf) {
	const props = opening?.attributes?.properties || [];
	for (const p of props) {
		if (!ts.isJsxAttribute(p) || !ts.isIdentifier(p.name) || p.name.text !== "data-testid" || !p.initializer) continue;
		if (ts.isStringLiteral(p.initializer)) return p.initializer.text;
		if (ts.isJsxExpression(p.initializer) && p.initializer.expression) return p.initializer.expression.getText(sf);
	}
	return "";
}

/**
 * Guard-Hardener V17 (`overflow_hidden_wraps_sticky`):
 * Catches two real layout killers (precedent: `settings-chrome-w3` R4, fixed in `c80306fcca`):
 *  1. Non-scrolling `overflow-hidden` / `!overflow-hidden` ancestor wrapping a `sticky` descendant
 *     in the same TSX file (resets tracking across intermediate `overflow-y-auto` / `overflow-auto` /
 *     `overflow-scroll` / `overflow-x-auto` containers so `DenteVirtualTable` has 0 FP).
 *  2. `!overflow-hidden` forced onto a shell/workspace/view container (`data-testid="*-view"` or
 *     `shell`/`workspace`/`h-[calc(`), which breaks `position: sticky` in child components.
 *     Exempts canvas/DSD branches (e.g. `activeViewMode === 'dsd' ? '!p-0 !overflow-hidden' : ''`).
 */
export function scanOverflowHiddenWrapsSticky(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/")) ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		/\.(?:test|spec)\.[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!content ||
		!content.includes("overflow-hidden")
	) {
		return [];
	}
	if (!content.includes("sticky") && !content.includes("!overflow-hidden")) return [];

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const checkShellBangOverflow = (opening, clsText) => {
		if (!BANG_OVERFLOW_HIDDEN_RE.test(clsText)) return;
		if (/(?:dsd|canvas|cropper|viewer)/i.test(clsText)) return;
		const testId = readJsxTestIdText(opening, sf);
		const isShell = SHELL_CONTAINER_HINT_RE.test(clsText) || /(?:shell|workspace|view|settings)/i.test(testId);
		if (!isShell) return;
		findings.push({
			rule: "overflow_hidden_wraps_sticky",
			file: norm,
			line: lineOf(opening.getStart(sf)),
			snippet: clsText.replace(/\s+/g, " ").slice(0, 120),
			message:
				"`!overflow-hidden` на контейнере оболочки (`shell`/`workspace`/`*-view`) ломает `position: sticky` во всех дочерних компонентах (прецедент `SettingsWorkspaceShell.tsx`, `c80306fcca`)! Замени на `overflow-clip`.",
		});
	};

	const walk = (node, ovAncestor) => {
		let nextOv = ovAncestor;
		if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
			const opening = ts.isJsxElement(node) ? node.openingElement : node;
			const { text: clsText } = readJsxClassNameText(opening, sf);
			checkShellBangOverflow(opening, clsText);
			if (clsText && STICKY_CLASS_RE.test(clsText) && ovAncestor) {
				findings.push({
					rule: "overflow_hidden_wraps_sticky",
					file: norm,
					line: lineOf(opening.getStart(sf)),
					snippet: `sticky inside overflow-hidden@${ovAncestor.line}: ${clsText.replace(/\s+/g, " ").slice(0, 90)}`,
					message:
						`\`sticky\` внутри нескроллируемого \`overflow-hidden\` (строка ${ovAncestor.line}) перестаёт прилипать при прокрутке! Замени обёртку на \`overflow-clip\` или добавь внутренний \`overflow-y-auto\`.`,
				});
			}
			if (clsText && SCROLL_CONTAINER_CLASS_RE.test(clsText)) {
				nextOv = null;
			} else if (clsText && OVERFLOW_HIDDEN_CLASS_RE.test(clsText)) {
				nextOv = { line: lineOf(opening.getStart(sf)) };
			}
			if (ts.isJsxElement(node)) {
				for (const ch of node.children) walk(ch, nextOv);
			}
			return;
		}
		ts.forEachChild(node, (ch) => walk(ch, ovAncestor));
	};
	walk(sf, null);
	return findings;
}

/**
 * Guard-Hardener V18 (`mobile_breakpoint_768_1px_trap`):
 * Catches `max-width: 768px` (CSS) and `window.innerWidth <= 768` / `matchMedia("(max-width: 768px)")` (TS/TSX),
 * which disagree by 1px with Tailwind `max-md:` (`width < 768px`) and break the 768×1024 tablet Icon Rail.
 * Safe replacements: `@media (max-width: 767.98px)` / `@media (max-width: 767px)` / `window.innerWidth < 768`.
 */
export const MOBILE_BREAKPOINT_768_CSS_RE = /max-width\s*:\s*768(?:\.0+)?px(?![\d.])/gi;
const MOBILE_BREAKPOINT_768_EXEMPT_PATH_RE =
	/(?:^|\/)(?:__tests__|tests|test-utils|node_modules|dist)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

function stripCssCommentsPreserveNewlines(content) {
	return content.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\r\n]/g, " "));
}

export function scanMobileBreakpoint768TrapCss(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!norm.endsWith(".css") ||
		MOBILE_BREAKPOINT_768_EXEMPT_PATH_RE.test(norm) ||
		!content.includes("768")
	) {
		return [];
	}
	const clean = stripCssCommentsPreserveNewlines(content);
	const findings = [];
	const re = new RegExp(MOBILE_BREAKPOINT_768_CSS_RE.source, "gi");
	let m;
	while ((m = re.exec(clean)) !== null) {
		const line = clean.slice(0, m.index).split("\n").length;
		findings.push({
			rule: "mobile_breakpoint_768_1px_trap",
			file: norm,
			line,
			element: "@media",
			snippet: m[0],
			message:
				"1px-ловушка `@media (max-width: 768px)` конфликтует с Tailwind `max-md:` (`< 768px`) и ломает планшет `768×1024` Icon Rail. Используй `max-width: 767.98px` или `767px`.",
		});
	}
	return findings;
}

function isInnerWidthNode(node) {
	const e = rotUnwrap(node);
	if (!e) return false;
	if (ts.isIdentifier(e) && e.text === "innerWidth") return true;
	return (
		ts.isPropertyAccessExpression(e) &&
		e.name.text === "innerWidth" &&
		ts.isIdentifier(e.expression) &&
		(e.expression.text === "window" || e.expression.text === "globalThis")
	);
}

function isNumeric768(node) {
	const e = rotUnwrap(node);
	return Boolean(e && ts.isNumericLiteral(e) && Number(e.text) === 768);
}

export function scanMobileBreakpoint768TrapTs(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!/\.(?:tsx?|jsx?|mjs)$/.test(norm) ||
		MOBILE_BREAKPOINT_768_EXEMPT_PATH_RE.test(norm) ||
		!content.includes("768")
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const checkMediaString = (text, node) => {
		if (!text || !/max-width\s*:\s*768(?:\.0+)?px(?![\d.])/i.test(text)) return;
		const isMatchMediaArg =
			node.parent &&
			ts.isCallExpression(node.parent) &&
			/matchMedia$/i.test(node.parent.expression.getText(sf));
		const isMediaCssString = /@media\b|\[@media\(/i.test(text);
		if (!isMatchMediaArg && !isMediaCssString) return;
		findings.push({
			rule: "mobile_breakpoint_768_1px_trap",
			file: norm,
			line: lineOf(node.getStart(sf)),
			element: isMatchMediaArg ? "matchMedia" : "media-string",
			snippet: text.replace(/\s+/g, " ").trim().slice(0, 120),
			message:
				"1px-ловушка `max-width: 768px` конфликтует с Tailwind `max-md:` (`< 768px`) и ломает планшет `768×1024` Icon Rail. Используй `max-width: 767.98px` или `767px`.",
		});
	};

	const walk = (node) => {
		if (ts.isBinaryExpression(node)) {
			const op = node.operatorToken.kind;
			const isBadLte =
				op === ts.SyntaxKind.LessThanEqualsToken &&
				isInnerWidthNode(node.left) &&
				isNumeric768(node.right);
			const isBadGte =
				op === ts.SyntaxKind.GreaterThanEqualsToken &&
				isNumeric768(node.left) &&
				isInnerWidthNode(node.right);
			if (isBadLte || isBadGte) {
				findings.push({
					rule: "mobile_breakpoint_768_1px_trap",
					file: norm,
					line: lineOf(node.getStart(sf)),
					element: "innerWidth<=768",
					snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120),
					message:
						"1px-ловушка `innerWidth <= 768` конфликтует с Tailwind `max-md:` (`< 768px`) и ломает планшет `768×1024` Icon Rail. Используй `window.innerWidth < 768`.",
				});
			}
		} else if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			checkMediaString(node.text, node);
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const TAILWIND_MAX_768_TRAP_RE = /(?<![A-Za-z0-9_-])max-\[768(?:\.0+)?px\]:[A-Za-z0-9_[\]/.%:-]+/g;
const TAILWIND_RTL_TRANSFORM_VARIANT_RE =
	/(?<![A-Za-z0-9_-])rtl:-?(?:rotate|scale(?:-[xyz])?|translate(?:-[xyz])?|skew(?:-[xy])?)(?:-[A-Za-z0-9_[\]/.%]+)?/g;
const V20_TW_EXEMPT_PATH_RE =
	/(?:^|\/)(?:__tests__|tests|test-utils|node_modules|dist)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

function scanAstStringLiterals(filePath, content, preParsedSf, onText) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	const sf = preParsedSf ?? ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const walk = (node) => {
		if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			onText(node.text, node.getStart(sf), lineOf, norm);
		} else if (ts.isTemplateExpression(node)) {
			if (node.head?.text) onText(node.head.text, node.head.getStart(sf), lineOf, norm);
			for (const span of node.templateSpans) {
				if (span.literal?.text) onText(span.literal.text, span.literal.getStart(sf), lineOf, norm);
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
}

/**
 * Guard-Hardener V20 (`web_tailwind_max_768_trap`):
 * Catches Tailwind v4 `max-[768px]:<utility>` (and `max-[768.0px]:<utility>`) tokens in TS/TSX/JS/JSX
 * string/template literals. Tailwind v4 compiles `max-[768px]:` to `@media (width < 768px)`, skipping
 * exact `768×1024` tablets (touch buttons stay 32/36px instead of 44px).
 * Counts per utility token so sneaking another `max-[768px]:*` onto an existing line trips the ratchet.
 */
export function scanTailwindMax768Trap(filePath, content, preParsedSf = null) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		V20_TW_EXEMPT_PATH_RE.test(norm) ||
		!content.includes("max-[768")
	) {
		return [];
	}
	const findings = [];
	scanAstStringLiterals(norm, content, preParsedSf, (text, startPos, lineOf) => {
		if (!text.includes("max-[768")) return;
		const re = new RegExp(TAILWIND_MAX_768_TRAP_RE.source, "g");
		let m;
		while ((m = re.exec(text)) !== null) {
			const before = text.slice(0, m.index);
			const lineOffset = before ? before.split("\n").length - 1 : 0;
			findings.push({
				rule: "web_tailwind_max_768_trap",
				file: norm,
				line: lineOf(startPos) + lineOffset,
				element: "className",
				snippet: m[0],
				message:
					`Tailwind v4 \`${m[0]}\` компилируется в \`@media (width < 768px)\` и пропускает планшет \`768×1024\`! Для мобильной ветки \`< 768px\` используй \`max-md:*\` / \`max-[767.98px]:*\`, а для \`<= 768px\` включительно — \`max-[768.02px]:*\`.`,
			});
		}
	});
	return findings;
}

/**
 * Guard-Hardener V20 (`web_dead_tailwind_rtl_variant`):
 * Catches Tailwind v4 `rtl:` transform/mirror variants (`rtl:rotate-*`, `rtl:-scale-x-*`,
 * `rtl:translate-*`, `rtl:skew-*`). Tailwind v4.3.3 DOES compile them, but to individual CSS
 * properties (`rotate`, `scale`, `translate`), leaving `transform: none` and conflicting with
 * the project SSOT `.dente-rtl-mirror-icon` (`transform: scaleX(-1)` in `rtlLogical.css:62`).
 * Logical layout variants (`rtl:space-x-reverse`, `rtl:flex-row-reverse`, `rtl:text-right`,
 * `rtl:ms-*`, `rtl:pe-*`) are intentionally ALLOWED.
 */
export function scanDeadTailwindRtlVariant(filePath, content, preParsedSf = null) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!/\.(?:tsx?|jsx?)$/.test(norm) ||
		V20_TW_EXEMPT_PATH_RE.test(norm) ||
		!content.includes("rtl:")
	) {
		return [];
	}
	const findings = [];
	scanAstStringLiterals(norm, content, preParsedSf, (text, startPos, lineOf) => {
		if (!text.includes("rtl:")) return;
		const re = new RegExp(TAILWIND_RTL_TRANSFORM_VARIANT_RE.source, "g");
		let m;
		while ((m = re.exec(text)) !== null) {
			const before = text.slice(0, m.index);
			const lineOffset = before ? before.split("\n").length - 1 : 0;
			findings.push({
				rule: "web_dead_tailwind_rtl_variant",
				file: norm,
				line: lineOf(startPos) + lineOffset,
				element: "className",
				snippet: m[0],
				message:
					`Вариант \`${m[0]}\` в Tailwind v4 задаёт отдельное CSS-свойство (\`rotate\`/\`scale\`/\`translate\`), оставляя \`transform: none\`, и расходится с проектным SSOT \`.dente-rtl-mirror-icon\` (\`apps/web/src/i18n/rtlLogical.css:62\`). Используй \`.dente-rtl-mirror-icon\` (и \`.dente-rtl-unflip\` при совместном \`rotate-180\`).`,
			});
		}
	});
	return findings;
}

const NAV_ANIMATION_SELECTOR_RE = /(?:\.nav-item\b|\.sidebar\b|\[role\s*=\s*['"]?navigation['"]?\])/i;
const NAV_ANIMATION_FILL_RE = /animation(?:-fill-mode)?\s*:[^;]*\b(?:both|backwards)\b/i;

/**
 * Guard-Hardener V22 (`css_nav_animation_both`):
 * Brace-aware CSS scanner preventing invisible sidebar navigation items (Sev-1 precedent `app-shell.css:40-64`).
 * Catches `animation: ... (both|backwards)` and `animation-fill-mode: (both|backwards)` on
 * `.nav-item`, `.sidebar`, and `[role="navigation"]` selectors, including inside nested `@media`/`@layer`/`@supports`.
 * Ignores comments, non-nav selectors (e.g. `.accordion-panel`), `forwards`/`none`, and test files.
 */
export function scanCssNavAnimationBoth(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!norm.endsWith(".css") ||
		MOBILE_BREAKPOINT_768_EXEMPT_PATH_RE.test(norm) ||
		!/(?:both|backwards)/i.test(content) ||
		!/(?:\.nav-item|\.sidebar|navigation)/i.test(content)
	) {
		return [];
	}
	const clean = stripCssCommentsPreserveNewlines(content);
	const findings = [];
	const lineAt = (idx) => clean.slice(0, idx).split("\n").length;

	const stack = [];
	let buf = "";
	let bufStart = 0;
	let inQuote = null;

	for (let i = 0; i < clean.length; i++) {
		const ch = clean[i];
		if (inQuote) {
			if (buf.length === 0) bufStart = i;
			buf += ch;
			if (ch === "\\" && i + 1 < clean.length) {
				i++;
				buf += clean[i];
				continue;
			}
			if (ch === inQuote) inQuote = null;
			continue;
		}
		if (ch === '"' || ch === "'") {
			if (buf.length === 0) bufStart = i;
			buf += ch;
			inQuote = ch;
			continue;
		}
		if (ch === "{") {
			const header = buf.trim();
			const headerLine = lineAt(bufStart + (buf.length - buf.trimStart().length));
			stack.push({ header, headerLine, declStart: i + 1 });
			buf = "";
			bufStart = i + 1;
		} else if (ch === "}") {
			const frame = stack.pop();
			if (frame && !frame.header.startsWith("@") && NAV_ANIMATION_SELECTOR_RE.test(frame.header)) {
				const declText = buf;
				const matchRe = new RegExp(NAV_ANIMATION_FILL_RE.source, "gi");
				let m;
				while ((m = matchRe.exec(declText)) !== null) {
					const declLine = lineAt(frame.declStart + m.index);
					findings.push({
						rule: "css_nav_animation_both",
						file: norm,
						line: declLine,
						element: frame.header.replace(/\s+/g, " ").slice(0, 80),
						snippet: `${frame.header.replace(/\s+/g, " ").slice(0, 50)} { ${m[0].trim()} }`,
						message:
							"Sev-1 риск невидимой навигации: `animation-fill-mode: both|backwards` на `.nav-item`/`.sidebar`/`[role=\"navigation\"]` удерживает `opacity: 0` во время задержки (прецедент `app-shell.css:40-64`). Используй `forwards` или убери анимацию появления с навигации.",
					});
				}
			}
			buf = "";
			bufStart = i + 1;
		} else {
			if (buf.length === 0) bufStart = i;
			buf += ch;
		}
	}
	return findings;
}

const RESPONSIVE_SPAN_BPS = ["sm", "md", "lg", "xl", "2xl"];
const RESPONSIVE_SPAN_SHOW_RES = RESPONSIVE_SPAN_BPS.map((bp) => ({
	bp,
	showRe: new RegExp(
		`(?:^|[\\s'"\`])hidden(?:[\\s'"\`]+[^\\s'"\`]+)*?[\\s'"\`]+${bp}:(?:inline-flex|inline-block|inline|flex|block|grid)(?:$|[\\s'"\`])`,
	),
	hideRe: new RegExp(`(?:^|[\\s'"\`])${bp}:hidden(?:$|[\\s'"\`])`),
}));

function getJsxAttrRaw(opening, attrName, sf) {
	const props = opening?.attributes?.properties || [];
	for (const a of props) {
		if (!ts.isJsxAttribute(a) || !ts.isIdentifier(a.name) || a.name.text !== attrName || !a.initializer) continue;
		if (ts.isStringLiteral(a.initializer)) return a.initializer.text;
		if (ts.isJsxExpression(a.initializer) && a.initializer.expression) return a.initializer.expression.getText(sf);
	}
	return null;
}

function isJsxHiddenFromAt(opening, sf) {
	const ah = getJsxAttrRaw(opening, "aria-hidden", sf);
	if (ah === "true" || ah === '"true"' || ah === "'true'") return true;
	const cls = getJsxAttrRaw(opening, "className", sf) || "";
	return /(?:^|[\s'"`])sr-only(?:$|[\s'"`])/.test(cls);
}

function hasVisibleSpanText(el, sf) {
	if (!ts.isJsxElement(el)) return false;
	return el.children.some((c) => {
		if (ts.isJsxText(c)) return c.getText(sf).trim().length > 0;
		if (ts.isJsxExpression(c) && c.expression) {
			const e = c.expression;
			if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) return false;
			return !/^(?:null|undefined|false|true)$/.test(e.getText(sf).trim());
		}
		if (ts.isJsxElement(c)) return hasVisibleSpanText(c, sf);
		return false;
	});
}

/**
 * Guard-Hardener V23 (`duplicate_responsive_span_text`):
 * Catches sibling `<span>` elements pairing `hidden <bp>:inline*` with `<bp>:hidden` for the same
 * breakpoint (`sm|md|lg|xl|2xl`) without `aria-hidden="true"` / `sr-only` on at least one branch
 * and without `aria-label` / `aria-labelledby` on the enclosing control/label/element.
 * Precedent: `ImplantPassportCard.tsx:432-433` and `DenteSegmented.tsx:199-206`.
 * Exempts test files, layout `<div>` pairs (e.g. desktop SVG vs mobile grid), icon-only spans,
 * and properly labelled controls (`aria-label` + `aria-hidden="true"`).
 */
export function scanDuplicateResponsiveSpanText(filePath, content, preParsedSf = null) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		V20_TW_EXEMPT_PATH_RE.test(norm) ||
		!content.includes(":hidden") ||
		!content.includes("hidden")
	) {
		return [];
	}

	const sf = preParsedSf ?? ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const checkChildren = (children, ancestorLabeled) => {
		if (ancestorLabeled) return;
		const spans = children.filter(
			(c) =>
				ts.isJsxElement(c) &&
				ts.isIdentifier(c.openingElement.tagName) &&
				c.openingElement.tagName.text === "span" &&
				hasVisibleSpanText(c, sf),
		);
		if (spans.length < 2) return;

		for (const { bp, showRe, hideRe } of RESPONSIVE_SPAN_SHOW_RES) {
			const desktops = [];
			const mobiles = [];
			for (const el of spans) {
				const op = el.openingElement;
				const cls = getJsxAttrRaw(op, "className", sf) || "";
				if (!cls) continue;
				if (showRe.test(cls)) desktops.push({ el, op });
				else if (hideRe.test(cls)) mobiles.push({ el, op });
			}
			if (desktops.length === 0 || mobiles.length === 0) continue;
			const exposedDesktops = desktops.filter((d) => !isJsxHiddenFromAt(d.op, sf));
			const exposedMobiles = mobiles.filter((m) => !isJsxHiddenFromAt(m.op, sf));
			if (exposedDesktops.length === 0 || exposedMobiles.length === 0) continue;

			const dEl = exposedDesktops[0].el;
			const mEl = exposedMobiles[0].el;
			findings.push({
				rule: "duplicate_responsive_span_text",
				file: norm,
				line: lineOf(exposedDesktops[0].op.getStart(sf)),
				element: `span[${bp}]`,
				snippet: `${dEl.getText(sf).replace(/\s+/g, " ").trim().slice(0, 60)} || ${mEl.getText(sf).replace(/\s+/g, " ").trim().slice(0, 60)}`,
				message:
					`Удвоенный DOM/скринридер-текст в соседних responsive \`<span>\` (\`hidden ${bp}:*\` и \`${bp}:hidden\`) без \`aria-hidden="true"\` и без \`aria-label\` на родителе! Оставь одну короткую подпись либо поставь \`aria-label\` на кнопку и \`aria-hidden="true"\` на дублирующие \`<span>\`.`,
			});
		}
	};

	const walk = (node, labeled) => {
		let curLabeled = labeled;
		if (ts.isJsxElement(node)) {
			const op = node.openingElement;
			const tag = op.tagName.getText(sf);
			const hasLabel = Boolean(
				(getJsxAttrRaw(op, "aria-label", sf) || getJsxAttrRaw(op, "aria-labelledby", sf) || "").trim(),
			);
			if (hasLabel) curLabeled = true;
			checkChildren(node.children, curLabeled);
			const passLabel = /^(?:span|div|p|strong|em|b|small|button|DenteButton|a|Link|label|h[1-6])$/.test(tag)
				? curLabeled
				: false;
			for (const ch of node.children) walk(ch, passLabel);
			return;
		}
		if (ts.isJsxFragment(node)) {
			checkChildren(node.children, labeled);
			for (const ch of node.children) walk(ch, labeled);
			return;
		}
		ts.forEachChild(node, (ch) => walk(ch, labeled));
	};

	walk(sf, false);
	return findings;
}

const LEGACY_FALLBACK_STATUS_RE = /\b(?:404|405|501)\b/;

function isFetchCallNode(node) {
	if (!ts.isCallExpression(node)) return false;
	if (ts.isIdentifier(node.expression) && node.expression.text === "fetch") return true;
	return (
		ts.isPropertyAccessExpression(node.expression) &&
		ts.isIdentifier(node.expression.expression) &&
		(node.expression.expression.text === "globalThis" || node.expression.expression.text === "window") &&
		node.expression.name.text === "fetch"
	);
}

function collectSameFnFetchCalls(rootNode, out = []) {
	if (!rootNode) return out;
	if (isFetchCallNode(rootNode)) out.push(rootNode);
	ts.forEachChild(rootNode, (child) => {
		if (
			ts.isFunctionDeclaration(child) ||
			ts.isFunctionExpression(child) ||
			ts.isArrowFunction(child) ||
			ts.isMethodDeclaration(child)
		) {
			return;
		}
		collectSameFnFetchCalls(child, out);
	});
	return out;
}

function hasLegacyStatusCheck(text, varName) {
	if (!text) return false;
	const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`\\b${escaped}\\.status\\b`).test(text) && LEGACY_FALLBACK_STATUS_RE.test(text);
}

/**
 * Guard-Hardener V26 (`non_404_legacy_fetch_fallback`):
 * Catches primary `fetch()` falling back to a second `fetch()` on ANY `!res.ok`
 * (including 401/403/429/500) without explicitly checking `res.status === 404 || 405 || 501`
 * (lesson: `visitApi.ts:146-160`, `patientsApi.ts:941-956`, `useBookingDoctorsQuery.ts:46-66`).
 * Covers:
 *   1. `if (!res.ok) { ... fetch(alt) }` / `if (res.ok) ... else { ... fetch(alt) }`
 *   2. Early return `if (res.ok) return ...; ... fetch(alt)` without status gate before `fetch(alt)`
 *   3. Loop candidate fallback `for (const url of urls) { const res = await fetch(url); if (res.ok) return ...; }`
 * Zero FP on network-only `try { fetch(a) } catch { fetch(b) }`, explicit 404/405/501 gates, and tests.
 */
export function scanNon404LegacyFetchFallback(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!/\.(?:tsx?|jsx?|mjs)$/.test(norm) ||
		/(?:^|\/)(?:__tests__|tests)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(norm) ||
		!content.includes("fetch(")
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const findings = [];
	const seen = new Set();
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const pushHit = (node, snippetText, reason) => {
		const line = lineOf(node.getStart(sf));
		if (seen.has(line)) return;
		seen.add(line);
		findings.push({
			rule: "non_404_legacy_fetch_fallback",
			file: norm,
			line,
			snippet: snippetText.replace(/\s+/g, " ").trim().slice(0, 140),
			message:
				`${reason} ` +
				`Ограничь fallback-запрос строгой проверкой \`status === 404 || status === 405 || status === 501\`, иначе ошибки 401/403/429/500 удваиваются на сервере и затирают исходный HTTP-статус.`,
		});
	};

	const inspectFunctionBody = (body) => {
		const ownFetches = collectSameFnFetchCalls(body);
		if (ownFetches.length === 0) return;

		const walkBody = (node) => {
			if (
				node !== body &&
				(ts.isFunctionDeclaration(node) ||
					ts.isFunctionExpression(node) ||
					ts.isArrowFunction(node) ||
					ts.isMethodDeclaration(node))
			) {
				return;
			}

			// Form 1: if (!res.ok) { fetch(...) } or if (res.ok) { ... } else { fetch(...) }
			if (ts.isIfStatement(node) && ownFetches.length >= 2) {
				const condText = node.expression.getText(sf);
				const notOkMatch = condText.match(/!\s*([A-Za-z_$][\w$]*)\.ok\b/);
				if (notOkMatch) {
					const varName = notOkMatch[1];
					const thenFetches = collectSameFnFetchCalls(node.thenStatement);
					if (thenFetches.length > 0 && !hasLegacyStatusCheck(condText, varName)) {
						const thenText = node.thenStatement.getText(sf);
						const prefix = thenText.slice(0, Math.max(0, thenText.indexOf("fetch(")));
						if (!hasLegacyStatusCheck(prefix, varName)) {
							pushHit(
								thenFetches[0],
								`if (${condText}) -> ${thenFetches[0].getText(sf)}`,
								`Второй \`fetch()\` вызывается на любой \`!${varName}.ok\` без проверки \`${varName}.status === 404 || 405 || 501\`.`,
							);
						}
					}
				} else if (node.elseStatement) {
					const okMatch = condText.match(/^\s*([A-Za-z_$][\w$]*)\.ok\s*$/);
					if (okMatch) {
						const varName = okMatch[1];
						const elseFetches = collectSameFnFetchCalls(node.elseStatement);
						if (elseFetches.length > 0) {
							let guarded = false;
							if (ts.isIfStatement(node.elseStatement)) {
								guarded = hasLegacyStatusCheck(node.elseStatement.expression.getText(sf), varName);
							}
							if (!guarded) {
								const elseText = node.elseStatement.getText(sf);
								const beforeFetch = elseText.slice(0, Math.max(0, elseText.indexOf("fetch(")));
								guarded = hasLegacyStatusCheck(beforeFetch, varName);
							}
							if (!guarded) {
								pushHit(
									elseFetches[0],
									`else -> ${elseFetches[0].getText(sf)}`,
									`Ветка \`else\` после \`if (${varName}.ok)\` вызывает второй \`fetch()\` без проверки \`${varName}.status === 404 || 405 || 501\`.`,
								);
							}
						}
					}
				}
			}

			// Form 3: for/for-of loop retrying candidate URLs whenever `!res.ok` (returns on `res.ok`, otherwise continues silently)
			if (ts.isForOfStatement(node) || ts.isForStatement(node)) {
				const loopFetches = collectSameFnFetchCalls(node.statement);
				if (loopFetches.length > 0) {
					const loopText = node.statement.getText(sf);
					let foundLoopFallback = null;
					const findOkReturnIf = (n) => {
						if (foundLoopFallback) return;
						if (
							n !== node.statement &&
							(ts.isFunctionDeclaration(n) ||
								ts.isFunctionExpression(n) ||
								ts.isArrowFunction(n) ||
								ts.isMethodDeclaration(n))
						) {
							return;
						}
						if (ts.isIfStatement(n)) {
							const cond = n.expression.getText(sf);
							const okMatch = cond.match(/^\s*([A-Za-z_$][\w$]*)\.ok\b/);
							if (okMatch && !/!\s*[A-Za-z_$][\w$]*\.ok\b/.test(cond)) {
								let hasReturn = false;
								const checkRet = (inner) => {
									if (hasReturn) return;
									if (
										ts.isFunctionDeclaration(inner) ||
										ts.isFunctionExpression(inner) ||
										ts.isArrowFunction(inner) ||
										ts.isMethodDeclaration(inner)
									) {
										return;
									}
									if (ts.isReturnStatement(inner)) {
										hasReturn = true;
										return;
									}
									ts.forEachChild(inner, checkRet);
								};
								checkRet(n.thenStatement);
								if (hasReturn) {
									const varName = okMatch[1];
									const hasStatusGate =
										hasLegacyStatusCheck(loopText, varName) ||
										new RegExp(`\\b${varName}\\.status\\s*(?:===|!==|>=|<=)`).test(loopText);
									if (!hasStatusGate) foundLoopFallback = varName;
								}
							}
						}
						ts.forEachChild(n, findOkReturnIf);
					};
					findOkReturnIf(node.statement);
					if (foundLoopFallback) {
						pushHit(
							loopFetches[0],
							`for (...) { ${foundLoopFallback} = await ${loopFetches[0].getText(sf)}; if (${foundLoopFallback}.ok) return ... }`,
							`Цикл перебора URL-кандидатов продолжает штурмовать следующий URL при любой ошибке \`!${foundLoopFallback}.ok\` (вкл. 401/403/429/500) без проверки \`${foundLoopFallback}.status === 404 || 405 || 501\`.`,
						);
					}
				}
			}

			ts.forEachChild(node, walkBody);
		};

		walkBody(body);

		// Form 2: early-return `if (res.ok) return ...; ... fetch(alt)` without status gate before fetch(alt)
		if (ts.isBlock(body) && ownFetches.length >= 2) {
			const stmts = body.statements;
			for (let i = 0; i < stmts.length; i++) {
				const st = stmts[i];
				if (!ts.isIfStatement(st) || st.elseStatement) continue;
				const okMatch = st.expression.getText(sf).match(/^\s*([A-Za-z_$][\w$]*)\.ok\s*$/);
				if (!okMatch) continue;
				if (!/\breturn\b/.test(st.thenStatement.getText(sf))) continue;
				const varName = okMatch[1];
				const after = stmts.slice(i + 1);
				const afterFetches = after.flatMap((s) => collectSameFnFetchCalls(s));
				if (afterFetches.length === 0) continue;
				const afterText = after.map((s) => s.getText(sf)).join("\n");
				const beforeFetch = afterText.slice(0, Math.max(0, afterText.indexOf("fetch(")));
				if (!hasLegacyStatusCheck(beforeFetch, varName)) {
					pushHit(
						afterFetches[0],
						`if (${varName}.ok) return ...; ${afterFetches[0].getText(sf)}`,
						`После раннего \`return\` в \`if (${varName}.ok)\` вызывается второй \`fetch()\` без проверки \`${varName}.status === 404 || 405 || 501\`.`,
					);
				}
			}
		}
	};

	const walk = (node) => {
		if (
			(ts.isFunctionDeclaration(node) ||
				ts.isFunctionExpression(node) ||
				ts.isArrowFunction(node) ||
				ts.isMethodDeclaration(node)) &&
			node.body
		) {
			inspectFunctionBody(node.body);
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const DOGMA_RU_PACK_EXEMPT_PATH_RE =
	/(?:jurisdiction|countryPack|taxCertificate|ukep|egisz|dictionaries|demo|tests|__tests__)/i;
const CLINIC_DOGMA_UI_EXEMPT_PATH_RE =
	/(?:^|\/)(?:__tests__|tests|demo|demoModeModules|dictionaries)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$|humanizeRussianError|dentalSpeech|dentalGrammar|clinicTime\.ts$/i;
const CLINIC_DOGMA_UI_PATTERNS = [
	{ re: /FDI\s*11\.\.48/i, label: "жёсткий ярлык «FDI 11..48» в карточке профиля" },
	{ re: /без\s+ИНН\s+физлиц/iu, label: "жёсткий РФ-ярлык «без ИНН физлиц» в карточке масштаба" },
	{ re: /Без\s+(?:жёсткого\s+)?(?:партионного\s+учёта|склада\s+и\s+списаний)\s+МДЛП/iu, label: "вшитая МДЛП-догма в карточке профиля" },
	{ re: /3\s+кресла\s*\(Терапия,\s*Хирургия,\s*Ортопедия\)/iu, label: "вшитое «3 кресла (Терапия, Хирургия, Ортопедия)»" },
	{ re: /крафт[- ]пакет/iu, label: "жёсткий ярлык «крафт-пакет»" },
	{ re: /(?<![\p{L}\p{N}_])Инстаграм(?![\p{L}\p{N}_])/iu, label: "вшитый канал «Инстаграм» по умолчанию" },
	{
		re: /(?<![\p{L}\p{N}_])(?:УСН|ОСНО|ПСН|НПД)(?![\p{L}\p{N}_])/u,
		label: "вшитый РФ-налоговый режим (УСН/ОСНО/ПСН/НПД) вне jurisdiction-pack",
		exemptPathRe: DOGMA_RU_PACK_EXEMPT_PATH_RE,
	},
	{
		re: /(?<!calendar\.|caldav\.)yandex\.ru/i,
		label: "вшитый домен yandex.ru вне RU-пака/интеграции календаря",
		exemptPathRe: DOGMA_RU_PACK_EXEMPT_PATH_RE,
	},
	{
		re: /(?<![\p{L}\p{N}_])субаренд\p{L}*/iu,
		label: "вшитый РФ-ярлык «Субаренда» вне jurisdiction-pack/настроек площадки",
		exemptPathRe: DOGMA_RU_PACK_EXEMPT_PATH_RE,
	},
];
const DOGMA_UI_ALLOW_TZ_RE = /\/\/\s*dente-allow-tz-default:\s*\S.{3,}/;
const DENTE_BTN_ALLOW_MAX_MD_RE = /(?:\/\/|\/\*)\s*dente-allow-dente-btn-max-md:\s*\S.{3,}/;
const DOGMA_UI_PROP_RE =
	/^(?:label|title|subtitle|description|heading|badge|badges|features|keyFeatures|excludedFeatures|targetAudience|chairsCount|modeDescription|recommendationText|message|tooltip|hint|emptyText|text|placeholder|name)$/i;

function unwrapDogmaUiExpr(node) {
	let cur = node;
	while (
		cur &&
		(ts.isParenthesizedExpression(cur) ||
			ts.isAsExpression(cur) ||
			ts.isTypeAssertionExpression(cur) ||
			ts.isSatisfiesExpression(cur) ||
			ts.isNonNullExpression(cur))
	) {
		cur = cur.expression;
	}
	return cur;
}

function isMoscowTzUiLiteral(node) {
	const inner = unwrapDogmaUiExpr(node);
	return (
		Boolean(inner) &&
		(ts.isStringLiteralLike(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) &&
		inner.text === "Europe/Moscow"
	);
}

function hasTzAllowComment(lineIdx, sourceLines) {
	return (
		DOGMA_UI_ALLOW_TZ_RE.test(sourceLines[lineIdx] || "") ||
		(lineIdx > 0 && DOGMA_UI_ALLOW_TZ_RE.test(sourceLines[lineIdx - 1] || ""))
	);
}

function buildDogmaUiMessage(why, fix, antiHack) {
	return (
		`[ПРАВИЛО clinic_dogma_rigid_preset_ui | 08U / Часть 22] ` +
		`[ПОЧЕМУ] ${why} ` +
		`[КАК ЧИНИТЬ] ${fix} ` +
		`[НЕ ЛЕЧИТЬ КОСТЫЛЁМ] ${antiHack}`
	);
}

/**
 * Zero Baked-In Dogma UI Guard (08U / Audit37-RO + Audit41-RO, diff-scoped in check-staged-safety):
 * Catches rigid clinic-profile labels, RF defaults (`Инстаграм`, `без ИНН физлиц`, `МДЛП`, `УСН/ОСНО/ПСН/НПД`,
 * `yandex.ru`, `Субаренда` outside RU-pack files), `крафт-пакет`, `services804nCount`, and raw
 * `||/?? "Europe/Moscow"`, `resolveValidIanaTimeZone(tz, "Europe/Moscow")`,
 * and `Intl.DateTimeFormat(..., { timeZone: "Europe/Moscow" })` fallbacks in UI code.
 */
export function scanClinicDogmaPresetUi(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (!content || CLINIC_DOGMA_UI_EXEMPT_PATH_RE.test(norm)) return [];
	if (!/\.(?:tsx?|jsx?)$/.test(norm)) return [];
	const isClinicTimeSsot = /(?:^|\/)(?:clinicTime|clinicTimezone)\.ts$/i.test(norm);

	const scriptKind = norm.endsWith(".jsx")
		? ts.ScriptKind.JSX
		: norm.endsWith(".tsx")
			? ts.ScriptKind.TSX
			: ts.ScriptKind.TS;
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, scriptKind);
	const sourceLines = sf.text.split(/\r?\n/);
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const findings = [];
	const seen = new Set();

	const checkVisibleText = (text, node) => {
		if (!text) return;
		for (const p of CLINIC_DOGMA_UI_PATTERNS) {
			if (p.exemptPathRe && p.exemptPathRe.test(norm)) continue;
			if (p.re.test(text)) {
				const line = lineOf(node.getStart(sf));
				const key = `${p.label}:${line}`;
				if (seen.has(key)) continue;
				seen.add(key);
				findings.push({
					rule: "clinic_dogma_rigid_preset_ui",
					file: norm,
					line,
					snippet: text.replace(/\s+/g, " ").trim().slice(0, 140),
					message: buildDogmaUiMessage(
						`В видимом UI найден запрещённый вшитый ярлык/РФ-догма (${p.label}) — ломает не-РФ клиники и превращает стартовый шаблон в клетку!`,
						"Пресет = шаблон из 6 ортогональных осей (08U); РФ-термины и налоговые ярлыки выноси строго в opt-in `jurisdiction: \"RU\"` / `countryPack` / словарь локали.",
						"Не скрывай текст разбиением строк, не глуши через `// eslint-disable` / `as any` и не ослабляй тест.",
					),
				});
			}
		}
	};

	const emitTzHit = (node, snippetText, sourceLabel, fallbackParentNode) => {
		const lineIdx = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
		const parentLineIdx = fallbackParentNode
			? sf.getLineAndCharacterOfPosition(fallbackParentNode.getStart(sf)).line
			: lineIdx;
		if (hasTzAllowComment(lineIdx, sourceLines) || hasTzAllowComment(parentLineIdx, sourceLines)) return;
		const line = lineIdx + 1;
		const key = `moscow:${line}`;
		if (seen.has(key)) return;
		seen.add(key);
		findings.push({
			rule: "clinic_dogma_rigid_preset_ui",
			file: norm,
			line,
			snippet: snippetText.replace(/\s+/g, " ").trim().slice(0, 140),
			message: buildDogmaUiMessage(
				`Сырой fallback ${sourceLabel} сдвигает даты, смены и расписание не-МСК клиник на часовой пояс Москвы!`,
				"Используй `clinicTimezone` через `resolveValidIanaTimeZone(clinicTimezone)` (без 2-го аргумента!) или `DEFAULT_CLINIC_TIMEZONE` из `@dental/shared` (исключение — `// dente-allow-tz-default: <реальная причина>`).",
				"Не заменяй `|| \"Europe/Moscow\"` на 2-й аргумент, локальную константу `DEFAULT_TZ` или `toLocaleString(\"ru-RU\")` без `timeZone`.",
			),
		});
	};

	const walk = (node, insideDogmaProp) => {
		if (ts.isJsxText(node)) {
			checkVisibleText(node.getText(sf), node);
		}
		if (
			(ts.isPropertyAssignment(node) || ts.isJsxAttribute(node)) &&
			ts.isIdentifier(node.name) &&
			DOGMA_UI_PROP_RE.test(node.name.text)
		) {
			if (node.initializer) walk(node.initializer, true);
			return;
		}
		if (insideDogmaProp && (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
			checkVisibleText(node.text, node);
		}
		if (ts.isIdentifier(node) && node.text === "services804nCount") {
			const line = lineOf(node.getStart(sf));
			const key = `services804nCount:${line}`;
			if (!seen.has(key)) {
				seen.add(key);
				findings.push({
					rule: "clinic_dogma_rigid_preset_ui",
					file: norm,
					line,
					snippet: "services804nCount",
					message: buildDogmaUiMessage(
						"Ведомственное имя поля `services804nCount` привязывает UI-контракт к российскому приказу 804н!",
						"Используй нейтральное имя `servicesCount` из API-контракта.",
						"Не глуши через `as any`, не прокидывай временный алиас мимо SSOT и не ослабляй тест.",
					),
				});
			}
		}
		if (
			!isClinicTimeSsot &&
			ts.isBinaryExpression(node) &&
			(node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
				node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) &&
			isMoscowTzUiLiteral(node.right)
		) {
			emitTzHit(node, node.getText(sf), "`|| / ?? \"Europe/Moscow\"`");
		}
		if (
			!isClinicTimeSsot &&
			(ts.isParameter(node) || ts.isBindingElement(node)) &&
			node.initializer &&
			isMoscowTzUiLiteral(node.initializer)
		) {
			emitTzHit(node.initializer, node.getText(sf), "default parameter `= \"Europe/Moscow\"`", node);
		}
		if (
			!isClinicTimeSsot &&
			ts.isConditionalExpression(node) &&
			(isMoscowTzUiLiteral(node.whenTrue) || isMoscowTzUiLiteral(node.whenFalse))
		) {
			const litNode = isMoscowTzUiLiteral(node.whenTrue) ? node.whenTrue : node.whenFalse;
			emitTzHit(litNode, node.getText(sf), "ternary fallback `\"Europe/Moscow\"`", node);
		}
		if (
			!isClinicTimeSsot &&
			ts.isCallExpression(node) &&
			/(?:^|\.)resolveValidIanaTimeZone$/.test(node.expression.getText(sf)) &&
			node.arguments.length >= 2 &&
			isMoscowTzUiLiteral(node.arguments[1])
		) {
			emitTzHit(node.arguments[1], node.getText(sf), "`resolveValidIanaTimeZone(..., \"Europe/Moscow\")`", node);
		}
		if (
			!isClinicTimeSsot &&
			(ts.isNewExpression(node) || ts.isCallExpression(node)) &&
			node.arguments &&
			node.arguments.length >= 2 &&
			/(?:^|\.)DateTimeFormat$/.test(node.expression.getText(sf))
		) {
			const optsArg = unwrapDogmaUiExpr(node.arguments[1]);
			if (optsArg && ts.isObjectLiteralExpression(optsArg)) {
				for (const prop of optsArg.properties) {
					if (
						ts.isPropertyAssignment(prop) &&
						ts.isIdentifier(prop.name) &&
						prop.name.text === "timeZone" &&
						isMoscowTzUiLiteral(prop.initializer)
					) {
						emitTzHit(
							prop.initializer,
							node.getText(sf),
							"`Intl.DateTimeFormat(..., { timeZone: \"Europe/Moscow\" })`",
							node,
						);
					}
				}
			}
		}
		ts.forEachChild(node, (child) => walk(child, insideDogmaProp));
	};

	walk(sf, false);
	return findings;
}

const MAX_MD_PX_LOSES_TO_SM_RE = /^max-md:px-(?:0|0\.5|1|1\.5|2|2\.5|3)$/;
const MAX_MD_PX_LOSES_TO_MD_RE = /^max-md:px-(?:0|0\.5|1|1\.5|2|2\.5|3|3\.5)$/;
const MAX_MD_ROUNDED_LOSES_TO_XL_RE = /^max-md:rounded-(?:none|sm|md|lg)$/;
const MAX_MD_H_LOSES_TO_44_RE = /^max-md:h-(?:0|0\.5|1|1\.5|2|2\.5|3|3\.5|4|5|6|7|8|9|10|px)$/;
const MAX_MD_H_LOSES_TO_52_RE = /^max-md:h-(?:0|0\.5|1|1\.5|2|2\.5|3|3\.5|4|5|6|7|8|9|10|11|12|px)$/;
const MAX_MD_MIN_H_PX_RE = /^max-md:min-h-\[(\d+(?:\.\d+)?)px\]$/;

function getDenteButtonLiteralAttr(opening, attrName, sf) {
	for (const attr of opening.attributes?.properties || []) {
		if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name) || attr.name.text !== attrName) continue;
		if (!attr.initializer) return { present: true, value: true };
		if (ts.isStringLiteral(attr.initializer)) return { present: true, value: attr.initializer.text };
		if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
			const e = rotUnwrap(attr.initializer.expression);
			if (e?.kind === ts.SyntaxKind.TrueKeyword) return { present: true, value: true };
			if (e?.kind === ts.SyntaxKind.FalseKeyword) return { present: true, value: false };
			if (e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e))) {
				return { present: true, value: e.text };
			}
			return { present: true, value: "dynamic" };
		}
		return { present: true, value: "dynamic" };
	}
	return { present: false, value: undefined };
}

function isDenteButtonIconOnly(node) {
	if (ts.isJsxSelfClosingElement(node)) return true;
	if (!ts.isJsxElement(node)) return false;
	return node.children.every((ch) => {
		if (ts.isJsxText(ch)) return ch.text.trim().length === 0;
		if (ts.isJsxExpression(ch)) {
			if (!ch.expression) return true;
			const e = rotUnwrap(ch.expression);
			return Boolean(
				e &&
					(e.kind === ts.SyntaxKind.NullKeyword ||
						e.kind === ts.SyntaxKind.FalseKeyword ||
						(ts.isIdentifier(e) && e.text === "undefined")),
			);
		}
		return false;
	});
}

function extractDenteButtonMaxMdTokens(opening) {
	const tokens = [];
	for (const attr of opening.attributes?.properties || []) {
		if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name) || attr.name.text !== "className") continue;
		if (!attr.initializer) continue;
		const strs = [];
		if (ts.isStringLiteral(attr.initializer)) strs.push(attr.initializer.text);
		else if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
			extractStaticStringsFromExpr(attr.initializer.expression, strs);
		}
		for (const s of strs) {
			for (const tok of s.split(/\s+/)) {
				if (tok && tok.includes("max-md:")) tokens.push(tok);
			}
		}
	}
	return tokens;
}

function findLosingDenteBtnMaxMdOverride(tok, { size, isIconOnly, isMultiline }) {
	if (tok.includes("[&.dente-ui-btn]:") || tok.startsWith("!") || tok.includes(":!")) return null;
	if (!isIconOnly) {
		if (size === "sm" && MAX_MD_PX_LOSES_TO_SM_RE.test(tok)) return { builtin: "max-md:px-3.5" };
		if (size === "md" && MAX_MD_PX_LOSES_TO_MD_RE.test(tok)) return { builtin: "max-md:px-4" };
	}
	if (size === "sm" && tok === "max-md:text-base") return { builtin: "max-md:text-sm" };
	if ((size === "sm" || size === "md") && MAX_MD_ROUNDED_LOSES_TO_XL_RE.test(tok)) return { builtin: "max-md:rounded-xl" };
	if (!isMultiline) {
		if ((size === "sm" || size === "md") && MAX_MD_H_LOSES_TO_44_RE.test(tok)) return { builtin: "max-md:h-11" };
		if (size === "lg" && MAX_MD_H_LOSES_TO_52_RE.test(tok)) return { builtin: "max-md:h-[52px]" };
	}
	if (tok === "max-md:min-h-0") {
		return { builtin: size === "lg" ? "max-md:min-h-[52px]" : "max-md:min-h-[44px]" };
	}
	const minHm = MAX_MD_MIN_H_PX_RE.exec(tok);
	if (minHm) {
		const px = Number(minHm[1]);
		const target = size === "lg" ? 52 : 44;
		if (px < target) return { builtin: `max-md:min-h-[${target}px]` };
	}
	return null;
}

/**
 * Guard-Hardener Batch568 (`dente_button_max_md_override_trap`, diff-scoped in check-staged-safety):
 * Catches `<DenteButton size="sm|md|lg">` classes whose unprefixed `max-md:*` utility mathematically
 * LOSES to `DenteButton.tsx` built-ins in Tailwind v4 `@layer utilities` declaration order
 * (verified via live Vite compile: `px-0..3.5 < px-4`, `h-8 < h-11`, `min-h-[36px] < min-h-[44px]`,
 * `rounded-lg < rounded-xl`, `text-base < text-sm`).
 * Supports multiline template literals, ternaries, and `cn(...)`; skips `max-md:[&.dente-ui-btn]:*`,
 * `[&.dente-ui-btn]:*`, `!`, `shape="pin"`, `iconOnly` `px-*`, `multiline` `h-*`, and winning overrides
 * (`max-md:h-12`, `max-md:min-h-[48px]`, `max-md:text-xs`, `max-md:text-sm` on `md`).
 */
export function scanDenteButtonMaxMdOverrideTrap(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!/\.(?:tsx|jsx)$/.test(norm) ||
		V20_TW_EXEMPT_PATH_RE.test(norm) ||
		/(?:^|\/)components\/ui\/DenteButton\.tsx$/i.test(norm) ||
		!content.includes("DenteButton") ||
		!content.includes("max-md:")
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, rotScriptKindFor(norm));
	const sourceLines = sf.text.split(/\r?\n/);
	const findings = [];

	const walk = (node) => {
		if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
			const op = ts.isJsxElement(node) ? node.openingElement : node;
			if (op.tagName.getText(sf) === "DenteButton") {
				const shapeAttr = getDenteButtonLiteralAttr(op, "shape", sf);
				const sizeAttr = getDenteButtonLiteralAttr(op, "size", sf);
				const size = sizeAttr.present ? sizeAttr.value : "md";
				if (shapeAttr.value !== "pin" && (size === "sm" || size === "md" || size === "lg")) {
					const multilineAttr = getDenteButtonLiteralAttr(op, "multiline", sf);
					const isMultiline = multilineAttr.present && multilineAttr.value !== false;
					const isIconOnly = isDenteButtonIconOnly(node);
					const lineIdx = sf.getLineAndCharacterOfPosition(op.getStart(sf)).line;
					const hasAllow =
						DENTE_BTN_ALLOW_MAX_MD_RE.test(sourceLines[lineIdx] || "") ||
						(lineIdx > 0 && DENTE_BTN_ALLOW_MAX_MD_RE.test(sourceLines[lineIdx - 1] || ""));
					if (!hasAllow) {
						const bad = [];
						const seenTok = new Set();
						for (const tok of extractDenteButtonMaxMdTokens(op)) {
							if (seenTok.has(tok)) continue;
							const hit = findLosingDenteBtnMaxMdOverride(tok, { size, isIconOnly, isMultiline });
							if (hit) {
								seenTok.add(tok);
								bad.push({ tok, builtin: hit.builtin });
							}
						}
						if (bad.length > 0) {
							const pairs = bad.map((b) => `\`${b.tok}\` проигрывает \`${b.builtin}\``).join(", ");
							const fixSample = bad[0].tok.replace(/^max-md:/, "max-md:[&.dente-ui-btn]:");
							findings.push({
								rule: "dente_button_max_md_override_trap",
								file: norm,
								line: lineIdx + 1,
								element: `<DenteButton size="${size}">`,
								snippet: bad.map((b) => b.tok).join(" ").slice(0, 140),
								message:
									`[ПРАВИЛО dente_button_max_md_override_trap | Tailwind v4 @layer utilities / Часть 23.6 #45] ` +
									`[ПОЧЕМУ] На \`<DenteButton size="${size}">\` класс ${pairs}: в Tailwind v4 порядок в \`@layer utilities\` (не порядок в \`className\`) молча перебивает твой мобильный стиль! ` +
									`[КАК ЧИНИТЬ] Повысь специфичность без \`!important\`: замени на \`${fixSample}\` (эталон: \`HygieneStudioFooter.tsx:36\`). ` +
									`[НЕ ЛЕЧИТЬ КОСТЫЛЁМ] Не переставляй классы в конце \`className\`, не лепи inline \`style={{ ... }}\` и не ставь глобальный \`!important\` в CSS.`,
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
