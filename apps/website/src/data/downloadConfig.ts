import { toSafeHttpsUrl } from "../lib/checkoutClient";
import { buildLiveDemoUrl } from "../lib/demoLinks";

export const DESKTOP_RELEASE_VERSION = "0.1.0";

export type DesktopDownloadOptionId = "setup" | "portable" | "web";

export interface DesktopDownloadOptionDef {
	readonly id: DesktopDownloadOptionId;
	readonly anchorId: DesktopDownloadOptionId;
	readonly badge: string;
	readonly title: string;
	readonly fileName: string | null;
	readonly summary: string;
	readonly bestFor: string;
	readonly highlights: readonly string[];
	/**
	 * Прямой HTTPS-адрес подписанного файла сборки.
	 * Пока открытый релиз не опубликован, значение строго остаётся null —
	 * выдуманные ссылки, пустые «#» и фейковые контрольные суммы запрещены.
	 */
	readonly releaseUrl: string | null;
	readonly sha256: string | null;
	readonly sizeLabel: string | null;
	/** Заполняется только для мгновенной браузерной версии */
	readonly liveDemoUrl?: string | undefined;
}

export interface OtherPlatformStatusDef {
	readonly id: "macos" | "linux" | "android";
	readonly title: string;
	readonly packageHint: string;
	readonly status: string;
	readonly detail: string;
}

export interface InstallGuideStepDef {
	readonly number: number;
	readonly title: string;
	readonly detail: string;
}

export interface DownloadFaqItemDef {
	readonly q: string;
	readonly a: string;
}

export type ResolvedDesktopDownloadState =
	| {
			readonly kind: "published";
			readonly safeUrl: string;
			readonly verifiedSha256: string | null;
			readonly sizeLabel: string | null;
	  }
	| {
			readonly kind: "pending_release";
			readonly label: string;
	  };

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export function resolveDesktopDownloadState(
	option: Pick<DesktopDownloadOptionDef, "releaseUrl" | "sha256" | "sizeLabel">,
): ResolvedDesktopDownloadState {
	const safeUrl = toSafeHttpsUrl(option.releaseUrl);
	if (!safeUrl) {
		return {
			kind: "pending_release",
			label: "Публикуется перед открытым релизом",
		};
	}
	const trimmedSha = option.sha256?.trim() ?? "";
	const verifiedSha256 = SHA256_HEX_RE.test(trimmedSha) ? trimmedSha.toLowerCase() : null;
	const cleanSize = option.sizeLabel?.trim() || null;
	return {
		kind: "published",
		safeUrl,
		verifiedSha256,
		sizeLabel: cleanSize,
	};
}

export const DESKTOP_DOWNLOAD_OPTIONS: readonly DesktopDownloadOptionDef[] = [
	{
		id: "setup",
		anchorId: "setup",
		badge: "Windows 10 / 11 · Основной вариант",
		title: "Установщик Windows",
		fileName: `DENTE-Setup-${DESKTOP_RELEASE_VERSION}.exe`,
		summary:
			"Ставит программу с выбором папки, ярлыками на рабочем столе и в меню «Пуск». Подходит для главного компьютера клиники и рабочих мест врачей.",
		bestFor: "Для постоянной работы в клинике без интернета или в гибридном режиме.",
		highlights: [
			"Выбор папки установки и русскоязычный мастер",
			"Открывает снимки .dcm, .dicom и архивы .dentalbackup прямо из проводника",
			"При удалении папка с базой клиники (pgdata) не стирается",
		],
		releaseUrl: null,
		sha256: null,
		sizeLabel: null,
	},
	{
		id: "portable",
		anchorId: "portable",
		badge: "Windows 10 / 11 · Без установки",
		title: "Переносная версия",
		fileName: `DENTE-Portable-${DESKTOP_RELEASE_VERSION}.exe`,
		summary:
			"Запускается из любой папки или с флешки без изменения системных разделов Windows. Удобно, когда нужно быстро проверить локальный запуск на ноутбуке.",
		bestFor: "Для тестового запуска или временного рабочего места без прав на установку.",
		highlights: [
			"Не меняет системные папки Windows",
			"Тот же интерфейс, 2.5D-формула, касса и просмотр КЛКТ",
			"Перед обновлением сохраняет копию базы в backups/pre-update/",
		],
		releaseUrl: null,
		sha256: null,
		sizeLabel: null,
	},
	{
		id: "web",
		anchorId: "web",
		badge: "Открывается сейчас · Без регистрации",
		title: "Мгновенная веб-версия",
		fileName: null,
		summary:
			"Рабочая программа открывается сразу в браузере на 30 вымышленных пациентах — без телефона, почты, скачивания файлов и звонка менеджера.",
		bestFor: "Чтобы проверить 2.5D-формулу, КЛКТ, сметы и кассу за пару минут на любом устройстве.",
		highlights: [
			"Работает на Windows, macOS, планшете и смартфоне",
			"Масштаб «Личная практика» и «Небольшая клиника» в верхней полосе",
			"Изолированная песочница с автоматическим сбросом каждые 2 часа",
		],
		releaseUrl: null,
		sha256: null,
		sizeLabel: null,
		liveDemoUrl: buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "implant" }),
	},
] as const;

export const OTHER_PLATFORMS_STATUS: readonly OtherPlatformStatusDef[] = [
	{
		id: "macos",
		title: "macOS",
		packageHint: "Образы .dmg и .zip (Apple Silicon и Intel)",
		status: "Сборка перед открытым релизом",
		detail: "В текущей версии веб-интерфейс полностью работает в Safari и Chrome на Mac.",
	},
	{
		id: "linux",
		title: "Linux",
		packageHint: "Пакеты .AppImage и .deb",
		status: "Сборка перед открытым релизом",
		detail: "Для рабочих мест на Linux сейчас доступен полный браузерный режим.",
	},
	{
		id: "android",
		title: "Android и планшет",
		packageHint: "Мобильное рабочее место и браузер",
		status: "В браузере клиники",
		detail: "Подключается к главному компьютеру клиники по локальной сети https://dente.local:4443.",
	},
] as const;

export const WINDOWS_INSTALL_GUIDE_STEPS: readonly InstallGuideStepDef[] = [
	{
		number: 1,
		title: "Подтвердите запуск в браузере и Windows SmartScreen",
		detail:
			"После публикации открытой сборки скачайте нужный файл со страницы выше. В Edge, Chrome или Яндекс Браузере подтвердите сохранение редкого файла. Если появится окно SmartScreen «Система Windows защитила ваш компьютер», нажмите «Подробнее» → «Выполнить в любом случае».",
	},
	{
		number: 2,
		title: "Если Windows 11 блокирует файл до окна SmartScreen",
		detail:
			"На свежих системах Windows 11 встроенная защита Smart App Control может останавливать неподписанный файл. Проверьте раздел «Безопасность Windows → Управление приложениями и браузером → Параметры интеллектуального управления приложениями» или обратитесь к администратору сети клиники.",
	},
	{
		number: 3,
		title: "Компьютер с 4 ГБ ОЗУ, резервные копии и сохранность базы",
		detail:
			"На компьютерах до 4,5 ГБ оперативной памяти программа сама включает экономичный режим, а при свободной памяти меньше 400 МБ отключает фоновые задачи, чтобы касса работала без задержек. Перед обновлением сохраняется снимок папки с базой клиники (pgdata) в backups/pre-update/: если после запуска сервер не ответил за 60 секунд, база возвращается к этой копии. При удалении программы папка pgdata не стирается.",
	},
	{
		number: 4,
		title: "Другие кресла в сети клиники и пакет диагностики",
		detail:
			"Остальные компьютеры и планшеты подключаются к главному ПК по локальному адресу https://dente.local:4443. Если понадобится помощь поддержки, откройте «Настройки → Диагностика» и нажмите «Скачать пакет диагностики» — в архив попадают только технические журналы без данных пациентов и ключей.",
	},
] as const;

export const DOWNLOAD_FAQ_ITEMS: readonly DownloadFaqItemDef[] = [
	{
		q: "Почему файлы для Windows нельзя скачать прямо сейчас?",
		a: "Мы не публикуем фиктивные ссылки, неработающие заглушки и выдуманные контрольные суммы. Прямые ссылки на подписанные файлы DENTE-Setup-0.1.0.exe и DENTE-Portable-0.1.0.exe появятся на этой странице после публикации открытой сборки. Проверить всю программу можно прямо сейчас в живом демо в браузере без телефона.",
	},
	{
		q: "Что лучше выбрать клинике: установщик или переносную версию?",
		a: "Для ежедневной работы выбирайте установщик DENTE-Setup-0.1.0.exe: он создаёт ярлыки, позволяет выбрать папку и настраивает открытие снимков .dcm, .dicom и архивов .dentalbackup. Переносная версия DENTE-Portable-0.1.0.exe нужна для быстрого запуска из папки без установки.",
	},
	{
		q: "Пропадёт ли база пациентов, если удалить или обновить программу?",
		a: "Нет. В настройках установщика удаление данных клиники отключено — папка pgdata остаётся на диске. Перед обновлением программа сама сохраняет резервную копию в backups/pre-update/.",
	},
	{
		q: "Потянет ли программа компьютер регистратуры с 4 ГБ оперативной памяти?",
		a: "Да. При объёме памяти до 4,5 ГБ автоматически включается облегчённый режим: уменьшается нагрузка на интерфейс, а касса сохраняет приоритет при нехватке свободной памяти.",
	},
] as const;
