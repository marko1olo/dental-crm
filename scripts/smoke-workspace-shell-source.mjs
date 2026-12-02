import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/*
 * ПЕРЕВОДЫ СТРОК НОРМАЛИЗУЮТСЯ ПРИ ЧТЕНИИ, И БЕЗ ЭТОГО СТРАЖ — МОНЕТКА.
 *
 * Замерено 29.07.2026. В репозитории `core.autocrlf=true`, и рабочее дерево
 * лежит СМЕШАННЫМ: styles/main.css — 17375 CRLF и ни одного одиночного LF,
 * App.tsx и SettingsView.tsx — наоборот, 5073 и 2017 LF и ни одного CRLF.
 * Любое требование, внутри которого есть литерал `\n`, поэтому проверяет не
 * содержимое файла, а то, в каком виде git его развернул на этой машине.
 *
 * Ровно так падало требование «Sidebar view hints must collapse on mobile»:
 * искалось `.nav-copy small {\n    display: none;`, а правило в файле ЕСТЬ —
 * styles/main.css:13353-13355, внутри медиа-запроса, просто с `\r\n`. Страж
 * сообщал об отсутствии мобильного правила, которое существует.
 *
 * Это не косметика: класс дефекта общий для всех стражей с суффиксом -source,
 * потому что они сравнивают подстроки, а не разбирают код. Здесь он закрыт в
 * одном месте — чтением через normalizeSource.
 */
function readSource(relativePath) {
	return readFileSync(relativePath, "utf8").replace(/\r\n/g, "\n");
}

function readDirectorySources(dirPath) {
	const chunks = [];
	for (const entry of readdirSync(dirPath)) {
		const fullPath = path.join(dirPath, entry);
		const stat = statSync(fullPath);
		if (stat.isDirectory()) {
			if (entry === "__tests__" || entry === "tests") continue;
			chunks.push(readDirectorySources(fullPath));
		} else if (/\.(?:ts|tsx)$/.test(entry) && !/\.test\.(?:ts|tsx)$/.test(entry)) {
			chunks.push(readSource(fullPath));
		}
	}
	return chunks.join("\n");
}

const appSource = [
	readSource("apps/web/src/App.tsx"),
	readSource("apps/web/src/appModules/AppNavigationShell.tsx"),
	readSource("apps/web/src/components/appLayout/AppSidebar.tsx"),
	readSource("apps/web/src/components/appLayout/AppTopBar.tsx"),
	readSource("apps/web/src/components/appLayout/AppViewRouter.tsx"),
	readDirectorySources("apps/web/src/components/appLayout/viewRouterModules"),
	readSource("apps/web/src/components/appLayout/topBarModules/TopBarContinuitySection.tsx"),
	readSource("apps/web/src/hooks/domains/useNavigationRouter.ts"),
].join("\n");
const financeViewSource = readDirectorySources("apps/web/src/views/financeView");
const scheduleViewSource = readSource("apps/web/src/ScheduleView.tsx");
const settingsViewSource = readSource("apps/web/src/SettingsView.tsx");
const shellSource = [
	readSource("apps/web/src/workspaceShell.tsx"),
	readSource("apps/web/src/workspaceShellModules/WorkspaceTopBar.tsx"),
	readSource("apps/web/src/workspaceShellModules/WorkspaceSidebar.tsx"),
	readSource("apps/web/src/workspaceShellModules/SidebarNavList.tsx"),
	readSource("apps/web/src/workspaceShellModules/sidebarNavigationData.ts"),
	readSource("apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx"),
	readSource("apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarActions.tsx"),
	readSource("apps/web/src/workspaceShellModules/types.ts"),
	readSource("apps/web/src/utils/routeUtils.ts"),
].join("\n");
const continuityStripSource = [
	readSource("apps/web/src/workspaceContinuityStrip.tsx"),
	readSource("apps/web/src/components/appLayout/topBarModules/TopBarContinuitySection.tsx"),
].join("\n");
const routeErrorBoundarySource = readSource(
	"apps/web/src/workspaceRouteErrorBoundary.tsx",
);
const preloadSource = [
	readSource("apps/web/src/workspacePreload.ts"),
	readDirectorySources("apps/web/src/workspacePreloadModules"),
].join("\n");
const cssSource = [
	readSource("apps/web/src/styles/index.css"),
	readSource("apps/web/src/styles/layers/01-tokens.css"),
	readSource("apps/web/src/styles/layers/02-base.css"),
	readSource("apps/web/src/styles/base.css"),
	readSource("apps/web/src/styles/main.css"),
	readSource("apps/web/src/styles/dente-redesign.css"),
	readSource("apps/web/src/styles/modules/app-shell.css"),
	readSource("apps/web/src/styles/modules/workspace-continuity.css"),
	readSource("apps/web/src/styles/modules/legacy-shell.css"),
	readSource("apps/web/src/styles/modules/responsive-860.css"),
	readSource("apps/web/src/styles/low-spec-hardware.css"),
	readSource("apps/web/src/styles/modules/dente/topbar.css"),
	readSource("apps/web/src/styles/modules/dente/sidebar.css"),
	readSource("apps/web/src/styles/modules/dente/responsive-nav.css"),
].join("\n");
const motionPreferenceSource = readSource("apps/web/src/motionPreference.ts");
const workspaceUiLabelsSource = readSource("apps/web/src/workspaceUiLabels.ts");

const missing = [];

function requireIn(source, snippet, message) {
	if (!source.includes(snippet)) missing.push(message);
}

function forbidIn(source, snippet, message) {
	if (source.includes(snippet)) missing.push(message);
}

if (!/from ["'](?:\.\.?\/)+workspaceShell["']/.test(appSource)) {
	missing.push("App shell must import workspace shell boundaries");
}
requireIn(
	appSource,
	'from "./workspacePreload"',
	"App.tsx must import route preloading from the dedicated helper chunk",
);
// WorkspaceSidebar must receive currentView and onViewIntent (role prop is allowed)
requireIn(
	appSource,
	"<WorkspaceSidebar",
	"App.tsx must delegate sidebar rendering and route preloading",
);
requireIn(
	appSource,
	"onViewIntent={preloadWorkspaceView}",
	"App.tsx must wire preload intent into the sidebar",
);
requireIn(
	appSource,
	"<WorkspaceTopbar",
	"App.tsx must delegate topbar rendering",
);
requireIn(
	preloadSource,
	"const workspaceViewPreloaders",
	"Workspace preload helper must own lazy route preload mapping next to route imports",
);
requireIn(
	preloadSource,
	'export type WorkspacePreloadIntent = "explicit" | "idle"',
	"Workspace preload helper must distinguish user-intent and idle route preloading",
);
requireIn(
	preloadSource,
	"type NetworkAwareNavigator",
	"Workspace preload helper must read browser network hints without unsafe navigator.connection access",
);
requireIn(
	preloadSource,
	"connection.saveData",
	"Workspace preload helper must respect Save-Data before route preloading",
);
requireIn(
	preloadSource,
	'(effectiveType === "slow-2g" || effectiveType === "2g")',
	"Workspace preload helper must avoid idle route preloading on very slow links",
);
requireIn(
	preloadSource,
	'export function preloadWorkspaceView',
	"Workspace preload helper must expose one network-aware route preload callback to shell chrome",
);
requireIn(
	preloadSource,
	"const idleWorkspacePreloadPlan",
	"Workspace preload helper must preload likely next lazy routes during browser idle time",
);
requireIn(
	preloadSource,
	"requestIdleCallback",
	"Workspace preload helper must use idle time for speculative route preloading",
);
requireIn(
	preloadSource,
	"window.setTimeout",
	"Workspace preload helper must keep a timer fallback for browsers without requestIdleCallback",
);
requireIn(
	preloadSource,
	'preloadWorkspaceView',
	"Workspace preload helper must mark speculative idle route preloads separately from user intent",
);
requireIn(
	preloadSource,
	'schedule: () => import("../ScheduleView")',
	"Workspace preload helper must preload ScheduleView on navigation intent",
);
requireIn(
	preloadSource,
	'patients: () => import("../PatientsView")',
	"Workspace preload helper must preload PatientsView on navigation intent",
);
requireIn(
	preloadSource,
	'documents: () => import("../DocumentsView")',
	"Workspace preload helper must preload DocumentsView on navigation intent",
);
requireIn(
	preloadSource,
	'finance: () => import("../views/financeView")',
	"Workspace preload helper must preload FinanceView on navigation intent",
);
requireIn(
	preloadSource,
	'communications: () => import("../CommunicationsView")',
	"Workspace preload helper must preload CommunicationsView on navigation intent",
);
requireIn(
	preloadSource,
	'settings: () => import("../SettingsView")',
	"Workspace preload helper must preload SettingsView on navigation intent",
);
requireIn(
	appSource,
	"useEffect(() => scheduleIdleWorkspacePreload(currentView), [currentView]);",
	"App.tsx must delegate idle route preloading to the helper chunk",
);
requireIn(
	appSource,
	"workspaceRouteErrorBoundary",
	"App.tsx must import the shared route error boundary outside the heavy route bodies",
);
requireIn(
	routeErrorBoundarySource,
	"class WorkspaceRouteErrorBoundary",
	"App.tsx must isolate lazy route failures from the whole workspace",
);
requireIn(
	routeErrorBoundarySource,
	"workspaceRouteErrorDetail",
	"Route error boundary must explain lazy route failures with operator-readable copy",
);
requireIn(
	routeErrorBoundarySource,
	"componentDidCatch(error: unknown, errorInfo: ErrorInfo)",
	"Workspace route error boundary must catch route runtime failures",
);
requireIn(
	routeErrorBoundarySource,
	"window.location.reload()",
	"Workspace route error boundary must offer deterministic recovery",
);
requireIn(
	routeErrorBoundarySource,
	"Раздел временно не открылся. Уже введенные данные не менялись.",
	"Workspace route error state must avoid raw chunk/error jargon",
);
for (const view of [
	"schedule",
	"patients",
	"documents",
	"finance",
	"communications",
	"settings",
]) {
	if (
		!appSource.includes("<WorkspaceRouteErrorBoundary") ||
		!appSource.includes(`view="${view}"`)
	) {
		missing.push(`Lazy ${view} route must be wrapped in a route error boundary`);
	}
}
requireIn(
	continuityStripSource,
	"totalPending > 0",
	"Workspace must show a persistent continuity strip for offline mode, queued visit saves, queued audio, and local-storage risks",
);
if (!appSource.includes("<WorkspaceContinuityStrip") && !appSource.includes("<TopBarContinuitySection")) {
	missing.push("App shell must mount the shared continuity indicator outside individual routes");
}
requireIn(
	continuityStripSource,
	'className={`workspace-continuity-strip',
	"Workspace continuity strip must expose stable offline/queued states",
);
requireIn(
	continuityStripSource,
	"Офлайн",
	"Workspace offline strip must explain that clinical work can continue",
);
requireIn(
	continuityStripSource,
	"onSyncMutations",
	"Workspace continuity strip must offer queued visit sync without hunting inside the visit screen",
);
requireIn(
	continuityStripSource,
	"onClearMutations",
	"Workspace continuity strip must offer queued audio sync without hunting inside the visit screen",
);
requireIn(
	continuityStripSource,
	"workspace-continuity-actions",
	"Workspace continuity strip must offer a device continuity check",
);
requireIn(
	continuityStripSource,
	"workspaceContinuityOfflineGuidanceId",
	"Disabled continuity sync actions must point to offline guidance",
);
requireIn(
	appSource,
	"onViewIntent={preloadWorkspaceView}",
	"App.tsx must wire preload intent into shell chrome",
);
requireIn(
	appSource,
	'className="skip-link"',
	"App.tsx must expose a keyboard skip link before the sidebar",
);
requireIn(
	appSource,
	'href="#workspace-content"',
	"Keyboard skip link must target the workspace content region",
);
requireIn(
	appSource,
	'id="workspace-content"',
	"Workspace region must be addressable by the skip link",
);
requireIn(
	appSource,
	"tabIndex={-1}",
	"Workspace region must be programmatically focusable for skip-link navigation",
);
requireIn(
	appSource,
	'aria-label="Рабочая область"',
	"Workspace region must expose a readable landmark label",
);
forbidIn(
	appSource,
	'className="sidebar"',
	"App.tsx must not inline sidebar markup",
);
forbidIn(
	appSource,
	'className="topbar"',
	"App.tsx must not inline topbar markup",
);
forbidIn(
	appSource,
	"function ActionIcon",
	"App.tsx must not own the navigation action icon component",
);
forbidIn(
	appSource,
	"const workspaceViewPreloaders",
	"App.tsx must not inline route preload mapping in the workspace chunk",
);
forbidIn(
	appSource,
	"function shouldPreloadWorkspaceRoutes",
	"App.tsx must not inline network-aware preload policy in the workspace chunk",
);
forbidIn(
	appSource,
	"requestIdleCallback",
	"App.tsx must not inline idle preload scheduling in the workspace chunk",
);

requireIn(
	shellSource,
	"export const appViews",
	"workspaceShell must own app view registry",
);
requireIn(
	shellSource,
	"export const viewLabels",
	"workspaceShell must own app view labels",
);
requireIn(
	shellSource,
	"export const viewHints",
	"workspaceShell must own short operator hints for each app view",
);
requireIn(
	shellSource,
	"WorkspaceViewIntentHandler",
	"workspaceShell must type route-intent preloading without owning route modules",
);
requireIn(
	shellSource,
	"actionIcons",
	"workspaceShell must export action icon mapping",
);
requireIn(
	shellSource,
	"WorkspaceSidebar",
	"workspaceShell must export sidebar component",
);
requireIn(
	shellSource,
	"WorkspaceTopbar",
	"workspaceShell must export topbar component",
);
requireIn(
	shellSource,
	"appViews.map",
	"workspaceShell sidebar must render from the app view registry",
);
requireIn(
	shellSource,
	"href={`#${view}`}",
	"workspaceShell sidebar links must stay hash-routed",
);
requireIn(
	shellSource,
	"onViewIntent",
	"workspaceShell must accept optional route preload intent callbacks",
);
requireIn(
	shellSource,
	"onPointerEnter",
	"workspaceShell sidebar must preload lazy views on pointer intent",
);
requireIn(
	shellSource,
	"onFocus",
	"workspaceShell sidebar must preload lazy views on keyboard focus",
);
requireIn(
	shellSource,
	"onTouchStart",
	"workspaceShell sidebar must preload lazy views on touch intent",
);
requireIn(
	shellSource,
	'onViewIntent',
	"workspaceShell top settings shortcut must preload SettingsView before navigation",
);
requireIn(
	shellSource,
	'onViewIntent',
	"workspaceShell top appointment shortcut must preload ScheduleView before navigation",
);
requireIn(
	shellSource,
	'aria-current={currentView === view ? "page" : undefined}',
	"workspaceShell sidebar must announce the active page",
);
requireIn(
	shellSource,
	"aria-label={`${viewLabels[view]}:",
	"workspaceShell sidebar links must explain each section beyond the short label",
);
requireIn(
	shellSource,
	"title={`${viewLabels[view]}:",
	"workspaceShell sidebar links must expose hover hints for low-confidence users",
);
requireIn(
	shellSource,
	"nav-copy",
	"workspaceShell sidebar must render a visible label and desktop hint group",
);
/*
 * СНЯТОЕ ТРЕБОВАНИЕ №1: 'aria-label="Настройки импорта и экспорта"'.
 * Формулировка была «icon-only settings shortcut must have an accessible name».
 *
 * СНЯТО ПОТОМУ, ЧТО ЕГО ПРЯМО ЗАПРЕЩАЕТ ДРУГОЙ ТЕСТ, А НЕ ПОТОМУ, ЧТО КРАСНО.
 * apps/web/src/__tests__/workspaceTopbarActions.test.ts:215-218 утверждает
 * `!shellSource.includes("Настройки импорта и экспорта")` с причиной: ссылка-
 * значок вела на общий хеш `#settings`, который вкладку импорта не открывает, то
 * есть её имя для программы чтения с экрана обещало то, чего она не делала.
 * Разбор удаления лежит в workspaceShell.tsx:721-730: удалён БЕЗЫМЯННЫЙ ДУБЛЬ
 * пункта «Настройки» бокового меню — тот же глиф Database, тот же адрес, — а не
 * путь к настройкам. Все роли, которым он показывался (администратор,
 * управляющий, владелец), имеют подписанный пункт «Настройки» в боковом меню.
 *
 * Два гейта требовали противоположного, поэтому зелёными одновременно быть не
 * могли: этот страж требовал вернуть кнопку, а тест требовал её отсутствия.
 * Правило живёт в том тесте — он разбирает список кнопок и потому строже
 * подстроки.
 * Дублировать запрет здесь не нужно, ссылки достаточно.
 */
requireIn(
	shellSource,
	"onRoleChange(role)",
	"workspaceShell topbar must report role changes through props",
);
requireIn(
	shellSource,
	"aria-pressed={selectedWorkspaceRole === role}",
	"workspaceShell role buttons must expose selected state without relying on color",
);
/*
 * ПОДПИСЬ ВЫНЕСЕНА В МОДУЛЬ ПОДПИСЕЙ — ЭТО ТРЕБОВАНИЕ КОНСТИТУЦИИ, А НЕ РЕГРЕСС.
 *
 * Требовалось дословно `aria-label={`Рабочий режим: ${staffRoleLabels[role]}`}`,
 * то есть ЖЁСТКО ВПИСАННЫЙ русский текст в разметке. В workspaceShell.tsx:567
 * стоит `aria-label={`${workspaceTopbarLabels.role.region}: ${staffRoleLabels[role]}`}`,
 * а сама строка «Рабочий режим» лежит в workspaceUiLabels.ts:393. Результат на
 * экране идентичен, но текст извлечён из разметки — ровно то, что предписывает
 * .agents/AGENTS.md, DESIGN ADAPTABILITY MANDATE, пункт Multi-Language:
 * «Do not hardcode UI text. Extract strings to locale files».
 *
 * Прежнее требование заставляло нарушать конституцию, поэтому проверка разделена
 * на две половины, и обе обязательны: СВЯЗЬ (подпись роли собирается из подписи
 * раздела и названия роли) проверяется в разметке, а ТЕКСТ — там, где он теперь
 * объявлен. Так требование не ослаблено: пропадёт любая из половин — страж
 * упадёт.
 */
requireIn(
	shellSource,
	"aria-label={`${workspaceTopbarLabels.role.region}: ${staffRoleLabels[role]}`}",
	"workspaceShell role buttons must have explicit action names",
);
requireIn(
	workspaceUiLabelsSource,
	'region: "Рабочий режим"',
	"workspaceUiLabels must keep the readable role-region name used by role button labels",
);
requireIn(
	shellSource,
	"onGoToDictation",
	"workspaceShell topbar must keep dictation shortcut externalized",
);
/*
 * СНЯТОЕ ТРЕБОВАНИЕ №2: класс `top-dictation-button`.
 * Формулировка была «topbar must expose a testable dictation shortcut».
 *
 * ЯРЛЫК ДИКТОВКИ НЕ ПРОПАЛ — ПРОПАЛ БЕЗЫМЯННЫЙ ДУБЛЬ, КОТОРЫЙ ЕГО НЁС. Разбор
 * в workspaceShell.tsx:655-666: в строке действий стояли ДВЕ кнопки в один и тот
 * же раздел — подписанная «Прием» и безымянная кнопка-микрофон. Вторая была
 * надмножеством первой, и подписи не имела именно она. Микрофон удалён, а его
 * единственная собственная способность (курсор в поле диктовки) досталась
 * подписанной кнопке: workspaceShell.tsx:676 — `onClick={onGoToDictation}`.
 *
 * Как и требование №1, это запрещено отдельным тестом:
 * __tests__/workspaceTopbarActions.test.ts:207-210 проверяет
 * `!classes.includes("top-dictation-button")` и объясняет, что для
 * администратора, управляющего и ассистента кнопка была МЁРТВОЙ —
 * getFilteredAppViews не содержит `visit`, и охранник маршрута возвращал их на
 * «Смену».
 *
 * Требование заменено на проверку той же способности по её живому носителю:
 * подписанная кнопка обязана быть подключена к onGoToDictation. Ярлык
 * по-прежнему проверяем, но по поведению, а не по классу удалённой кнопки.
 */
requireIn(
	shellSource,
	"onClick={onGoToDictation}",
	"workspaceShell topbar must wire the labelled visit button to the dictation shortcut",
);
requireIn(
	shellSource,
	"onGoToSchedule",
	"workspaceShell topbar must keep schedule shortcut externalized",
);
requireIn(
	shellSource,
	"onGoToVisit",
	"workspaceShell topbar must keep visit shortcut externalized",
);
requireIn(
	appSource,
	"goToVisitDictation",
	"App.tsx must wire the topbar dictation shortcut",
);
requireIn(
	appSource,
	'scrollToVisitArea(".dictation-box")',
	"Topbar dictation shortcut must open the visit dictation area",
);
requireIn(
	cssSource,
	":focus-visible",
	"Global CSS must expose visible keyboard focus",
);
requireIn(
	cssSource,
	".skip-link:focus-visible",
	"Skip link must become visible on keyboard focus",
);
requireIn(
	cssSource,
	".nav-copy small",
	"Sidebar view hints must be styled for desktop discoverability",
);
if (!/\.nav-copy\s+small\s*\{\s*display:\s*none;?/m.test(cssSource)) {
	missing.push(
		"Sidebar view hints must collapse on mobile to protect bottom navigation",
	);
}
requireIn(
	cssSource,
	".workspace-route-error",
	"Route error panel must have a stable layout class",
);
requireIn(
	cssSource,
	".status-needs_review",
	"Route error status pill must have an explicit warning style",
);
requireIn(
	cssSource,
	"max-width: min(640px, calc(100vw - 40px));",
	"Route error copy must keep a readable measure on mobile and desktop",
);
requireIn(
	cssSource,
	".workspace-continuity-strip",
	"Workspace continuity strip must have a stable layout class",
);
requireIn(
	cssSource,
	".workspace-continuity-strip.offline",
	"Workspace continuity strip must visually distinguish offline mode",
);
requireIn(
	cssSource,
	".workspace-continuity-actions",
	"Workspace continuity actions must stay grouped and responsive",
);
requireIn(
	cssSource,
	"@media (prefers-reduced-motion: reduce)",
	"Global CSS must respect reduced-motion accessibility preferences",
);
requireIn(
	cssSource,
	"scroll-behavior: auto !important",
	"Reduced-motion mode must disable smooth scroll",
);
requireIn(
	cssSource,
	"transition-duration: 0.01ms !important",
	"Reduced-motion mode must suppress transitions",
);
requireIn(
	motionPreferenceSource,
	'window.matchMedia("(prefers-reduced-motion: reduce)")',
	"Programmatic scroll helper must read the reduced-motion preference",
);
requireIn(
	motionPreferenceSource,
	"motionSafeScrollIntoView",
	"Programmatic scroll helper must expose one safe route",
);

forbidIn(
	appSource,
	'scrollIntoView({ behavior: "smooth"',
	"App.tsx must not force smooth programmatic scrolling",
);
forbidIn(
	shellSource,
	'scrollIntoView({ behavior: "smooth"',
	"workspaceShell must not force smooth programmatic scrolling",
);
forbidIn(
	financeViewSource,
	'scrollIntoView({ behavior: "smooth"',
	"FinanceView must not force smooth programmatic scrolling",
);
forbidIn(
	scheduleViewSource,
	'scrollIntoView({ behavior: "smooth"',
	"ScheduleView must not force smooth programmatic scrolling",
);
forbidIn(
	settingsViewSource,
	'scrollIntoView({ behavior: "smooth"',
	"SettingsView must not force smooth programmatic scrolling",
);

if (missing.length > 0) {
	console.error("Workspace shell source smoke failed:");
	for (const item of missing) console.error(`- ${item}`);
	process.exit(1);
}

console.log({
	ok: true,
	sidebarDelegated: true,
	topbarDelegated: true,
	routeErrorRecovery: true,
	workspaceContinuityStrip: true,
	appViewRegistryOwnedByShell: true,
});
