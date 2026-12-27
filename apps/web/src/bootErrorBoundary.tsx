import { Component, type ErrorInfo, type ReactNode } from "react";
import { DenteButton } from "./components/ui/DenteButton";
import { recordBootCrashAndCheckRollback } from "./lib/otaCrashGuard";

/**
 * ГРАНИЦА ОШИБОК ТОЧКИ ВХОДА. Одна на оба контура, которые монтирует main.tsx.
 *
 * ЧТО БЫЛО СЛОМАНО. Этот класс жил внутри AppShell.tsx и оборачивал только
 * рабочее место клиники. Второй контур того же main.tsx — онлайн-запись пациента
 * (pages/PublicBookingWidget.tsx) и портал зуботехника (GuestLabPortal.tsx) —
 * рендерился вообще без границы ошибок: любое исключение при рендере оставляло
 * неаутентифицированному посетителю пустую страницу без единого объяснения и без
 * действия. Хуже, чем у сотрудника: сотрудник хотя бы знает, куда написать.
 *
 * ПОЧЕМУ ПЕРЕЕЗД, А НЕ ЧЕТВЁРТАЯ ГРАНИЦА. В apps/web/src уже три реализации
 * (эта, workspaceRouteErrorBoundary.tsx и components/ErrorBoundary.tsx), и
 * заводить четвёртую ради публичного контура значило бы гарантировать, что
 * поведение разъедется. Ни одна из двух других для публичного контура не годится:
 * WorkspaceRouteErrorBoundary требует раздел рабочего места (`view: AppView`) и
 * говорит с сотрудником про «раздел» и «рабочее место», а components/ErrorBoundary
 * печатает `error.message` прямо на экран — на публичной странице это выдача
 * внутренностей системы постороннему человеку. Поэтому класс вынесен сюда и
 * параметризован только ТЕКСТОМ, а поведение у обоих контуров общее.
 *
 * ТЕКСТ ОШИБКИ НА ЭКРАН НЕ ПОПАДАЕТ НИ В ОДНОЙ ВЕТКЕ. Ни `error.message`, ни
 * стек, ни имена модулей бандла: посетитель публичной страницы — постороннее лицо,
 * а сотруднику эта строка всё равно ничего не объясняет.
 */

/** Кому показываем отказ: сотруднику клиники или постороннему посетителю. */
export type BootAudience = "clinic" | "public";

type BootErrorCopy = {
	readonly lead: string;
	/** Сбой сети при подгрузке чанка — единственный случай, где обновление реально помогает. */
	readonly chunkDetail: string;
	readonly otherDetail: string;
	readonly actionLabel: string;
};

const bootErrorCopy: Record<BootAudience, BootErrorCopy> = {
	clinic: {
		lead: "Не удалось открыть рабочее место клиники.",
		chunkDetail:
			"Файлы интерфейса не загрузились. Обычно помогает обновление страницы после восстановления сети.",
		otherDetail:
			"Интерфейс остановлен до перезагрузки, чтобы не показывать неполное рабочее место.",
		actionLabel: "Обновить рабочее место",
	},
	public: {
		lead: "Страница не открылась.",
		chunkDetail:
			"Часть файлов страницы не загрузилась. Обычно помогает обновление, когда вернётся связь.",
		otherDetail:
			"Страница остановлена до обновления, чтобы не показывать неполную форму.",
		actionLabel: "Обновить страницу",
	},
};

export function bootErrorDetail(
	audience: BootAudience,
	error: unknown,
): string {
	const copy = bootErrorCopy[audience];
	if (error instanceof Error && /chunk|import|loading/i.test(error.message)) {
		return copy.chunkDetail;
	}

	return copy.otherDetail;
}

export const SHELL_CACHE_CLEAR_TIMEOUT_MS = 500;

/**
 * Service worker кэширует оболочку рабочего места, и после неудачной выкладки
 * простая перезагрузка вернула бы тот же испорченный кэш. Ждём подтверждение
 * `DENTE_SHELL_CACHE_CLEARED` от SW (с безопасным таймаутом 500 мс), чтобы
 * reload гарантированно шёл после очистки старых чанков. На публичном контуре
 * service worker сознательно не регистрируется (main.tsx).
 */
export function requestBootRefresh(
	audience: BootAudience,
	options: {
		readonly timeoutMs?: number;
		readonly reloadFn?: () => void;
	} = {},
): Promise<"cleared" | "timeout" | "no_sw" | "public"> {
	const doReload = options.reloadFn ?? (() => window.location.reload());
	if (audience !== "clinic") {
		doReload();
		return Promise.resolve("public");
	}

	const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
	const controller = sw?.controller;
	if (!sw || !controller || typeof controller.postMessage !== "function") {
		doReload();
		return Promise.resolve("no_sw");
	}

	const timeoutMs = options.timeoutMs ?? SHELL_CACHE_CLEAR_TIMEOUT_MS;
	return new Promise((resolve) => {
		let settled = false;
		let timerId: ReturnType<typeof setTimeout> | null = null;

		const onMessage = (event: Event) => {
			const data: unknown = "data" in event ? event.data : undefined;
			if (
				typeof data === "object" &&
				data !== null &&
				"type" in data &&
				data.type === "DENTE_SHELL_CACHE_CLEARED"
			) {
				finish("cleared");
			}
		};

		const finish = (outcome: "cleared" | "timeout") => {
			if (settled) return;
			settled = true;
			if (timerId !== null) {
				clearTimeout(timerId);
				timerId = null;
			}
			if (typeof sw.removeEventListener === "function") {
				sw.removeEventListener("message", onMessage);
			}
			doReload();
			resolve(outcome);
		};

		if (typeof sw.addEventListener === "function") {
			sw.addEventListener("message", onMessage);
		}
		timerId = setTimeout(() => finish("timeout"), timeoutMs);

		try {
			controller.postMessage({ type: "DENTE_CLEAR_SHELL_CACHE" });
		} catch (postErr: unknown) {
			console.warn("[BootErrorBoundary] Failed to request shell cache clear from SW:", postErr);
			finish("timeout");
		}
	});
}

type BootErrorBoundaryProps = {
	readonly audience: BootAudience;
	readonly children: ReactNode;
};

type BootErrorBoundaryState = {
	/*
	 * Признак отказа хранится отдельно от самого исключения СПЕЦИАЛЬНО: бросить
	 * можно и `undefined`, и тогда проверка «есть ли ошибка» по значению дала бы
	 * «нет» и вернула бы сломанное поддерево на экран.
	 */
	failed: boolean;
	error: unknown;
};

export class BootErrorBoundary extends Component<
	BootErrorBoundaryProps,
	BootErrorBoundaryState
> {
	state: BootErrorBoundaryState = { failed: false, error: null };

	static getDerivedStateFromError(error: unknown): BootErrorBoundaryState {
		// Здесь только чистое сохранение: текст для человека зависит от `audience`,
		// то есть от props, до которых у статического метода доступа нет, и потому
		// считается в render(). Подстановка текста через setState() в
		// componentDidCatch() объявлена в документации React устаревшей.
		const errorStack =
			error instanceof Error
				? error.stack
				: typeof error === "object" && error !== null && "stack" in error && typeof error.stack === "string"
					? error.stack
					: undefined;
		(
			window as Window & typeof globalThis & { LAST_BOOT_ERROR?: string }
		).LAST_BOOT_ERROR = String(errorStack || error);
		return { failed: true, error };
	}

	componentDidCatch(error: unknown, errorInfo: ErrorInfo) {
		/*
		 * Журнал ведётся в ЛЮБОМ режиме, включая production.
		 */
		// Защита от окирпичивания при сбоях OTA-бандла
		let rollbackVersionToWarn: string | null = null;
		if (this.props.audience === "clinic") {
			const rollbackResult = recordBootCrashAndCheckRollback();
			if (rollbackResult.shouldRollback) {
				rollbackVersionToWarn = rollbackResult.rollbackVersion;
				console.warn(
					`[OTA CRASH RECOVERY] Обнаружен фатальный сбой при запуске. Выполнен откат на стабильную версию ${rollbackVersionToWarn}`,
				);
			}
		}

		console.error(`DENTE boot failed (${this.props.audience})`, error);
		void import("./utils/logger")
			.then(({ logger }) => {
				logger.error(
					`DENTE boot failed (${this.props.audience})`,
					error,
					errorInfo.componentStack,
				);
				if (rollbackVersionToWarn) {
					logger.warn(
						`[OTA CRASH RECOVERY] Обнаружен фатальный сбой при запуске. Выполнен откат на стабильную версию ${rollbackVersionToWarn}`,
					);
				}
			})
			.catch((logErr: unknown) => {
				console.error("[BootErrorBoundary] Lazy logger load failed:", logErr);
			});
	}

	render() {
		if (this.state.failed) {
			const copy = bootErrorCopy[this.props.audience];

			return (
				<main
					className="boot-state boot-state-error"
					role="alert"
					aria-live="assertive"
				>
					<h1>DENTE</h1>
					<p>{copy.lead}</p>
					<p>{bootErrorDetail(this.props.audience, this.state.error)}</p>
					<DenteButton
						variant="primary"
						size="md"
						type="button"
						onClick={() => requestBootRefresh(this.props.audience)}
					>
						{copy.actionLabel}
					</DenteButton>
				</main>
			);
		}

		return this.props.children;
	}
}
