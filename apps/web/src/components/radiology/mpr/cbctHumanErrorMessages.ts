/**
 * cbctHumanErrorMessages.ts — Человеческие русские сообщения об ошибках чтения папок, архивов, дисков и сети.
 *
 * Чистый модуль без зависимостей:
 * - Переводит системные и браузерные сбои (доступ/антивирус, пропавшая флешка, BitLocker,
 *   повреждённый архив, нехватка места, отмена, обрыв сети, мало срезов) в спокойный русский текст.
 * - Гарантирует 0% технического жаргона в `titleRu` и `hintRu`.
 */

export type ImagingIoErrorCode =
	| "ABORTED"
	| "BITLOCKER_LOCKED"
	| "ACCESS_DENIED"
	| "FILE_BUSY"
	| "NOT_FOUND_OR_DISCONNECTED"
	| "NO_SPACE"
	| "READ_ONLY_MEDIA"
	| "CORRUPT_ARCHIVE"
	| "PASSWORD_PROTECTED"
	| "TIMEOUT"
	| "NETWORK_ERROR"
	| "UNREADABLE_MEDIA"
	| "WRONG_PATH_TYPE"
	| "OUT_OF_MEMORY"
	| "SIZE_LIMIT_EXCEEDED"
	| "INSUFFICIENT_SLICES"
	| "UNKNOWN_IO_ERROR";

export interface ImagingIoErrorDescription {
	readonly code: ImagingIoErrorCode;
	readonly titleRu: string;
	readonly hintRu: string;
}

interface ExtractedErrorFields {
	readonly code: string;
	readonly name: string;
	readonly message: string;
}

function readStringProperty(target: object, key: string): string {
	if (!(key in target)) return "";
	const descriptor = Object.getOwnPropertyDescriptor(target, key);
	const val: unknown = descriptor ? descriptor.value : undefined;
	return typeof val === "string" ? val : "";
}

function extractErrorChain(err: unknown): ExtractedErrorFields {
	const codes: string[] = [];
	const names: string[] = [];
	const messages: string[] = [];

	let current: unknown = err;
	for (let depth = 0; depth < 4; depth++) {
		if (current === null || current === undefined) break;
		if (typeof current === "string") {
			messages.push(current);
			break;
		}
		if (typeof current !== "object") {
			messages.push(String(current));
			break;
		}

		const code = readStringProperty(current, "code");
		const name = readStringProperty(current, "name");
		const message = readStringProperty(current, "message");
		if (code) codes.push(code);
		if (name) names.push(name);
		if (message) messages.push(message);

		if ("cause" in current) {
			const descriptor = Object.getOwnPropertyDescriptor(current, "cause");
			current = descriptor ? descriptor.value : undefined;
		} else {
			break;
		}
	}

	return {
		code: codes.join(" "),
		name: names.join(" "),
		message: messages.join(" "),
	};
}

/**
 * Formats a clean human-readable Russian message when a DICOM/CBCT series has too few valid slices.
 */
export function describeInsufficientSlicesRu(
	validSliceCount: number,
	minRequired = 2,
): ImagingIoErrorDescription {
	const safeMin = Number.isFinite(minRequired) && minRequired >= 2 ? Math.floor(minRequired) : 2;
	const safeCount = Number.isFinite(validSliceCount) && validSliceCount > 0 ? Math.floor(validSliceCount) : 0;

	const titleRu =
		safeMin === 2
			? "В серии меньше 2 пригодных срезов."
			: `В серии недостаточно пригодных срезов: нужно минимум ${safeMin}.`;
	const hintRu =
		safeCount === 0
			? "Выберите папку с исследованием, где лежат файлы срезов."
			: `Найдено ${safeCount}. Проверьте, что выбрана вся папка с серией, а не отдельный файл.`;

	return {
		code: "INSUFFICIENT_SLICES",
		titleRu,
		hintRu,
	};
}

function findResponseSizeLimitError(err: unknown): Error | null {
	let current: unknown = err;
	for (let depth = 0; depth < 4; depth++) {
		if (current === null || current === undefined || typeof current !== "object") {
			return null;
		}
		if (current instanceof Error && current.name === "ResponseSizeLimitError") {
			return current;
		}
		if ("cause" in current) {
			const descriptor = Object.getOwnPropertyDescriptor(current, "cause");
			current = descriptor ? descriptor.value : undefined;
		} else {
			return null;
		}
	}
	return null;
}

/**
 * Converts an arbitrary filesystem, archive, media, or network error into calm Russian clinical guidance.
 * Never leaks raw error codes, stack traces, or developer jargon into `titleRu` or `hintRu`.
 */
export function describeImagingIoErrorRu(err: unknown): ImagingIoErrorDescription {
	const sizeLimitErr = findResponseSizeLimitError(err);
	if (sizeLimitErr) {
		const messageRu = sizeLimitErr.message.trim();
		return {
			code: "SIZE_LIMIT_EXCEEDED",
			titleRu: messageRu || "Файл исследования превышает допустимый размер.",
			hintRu: messageRu
				? ""
				: "Выберите серию из отдельных срезов или архив меньшего размера.",
		};
	}

	const { code, name, message } = extractErrorChain(err);
	const codeUpper = code.toUpperCase();
	const nameLower = name.toLowerCase();
	const msgLower = message.toLowerCase();
	const combined = `${codeUpper} ${name} ${message}`.toLowerCase();

	if (
		codeUpper.includes("ABORT_ERR") ||
		nameLower.includes("aborterror") ||
		/(?<![\p{L}\p{N}_])(?:aborted|cancelled|canceled|отменено|отменена)(?![\p{L}\p{N}_])/u.test(combined)
	) {
		return {
			code: "ABORTED",
			titleRu: "Загрузка отменена.",
			hintRu: "Нажмите «Открыть исследование», если хотите загрузить файлы снова.",
		};
	}

	if (
		codeUpper.includes("FVE_E_LOCKED_VOLUME") ||
		codeUpper.includes("ERROR_LOCKED") ||
		combined.includes("bitlocker") ||
		combined.includes("drive is locked") ||
		combined.includes("volume is locked") ||
		combined.includes("закрыт паролем bitlocker")
	) {
		return {
			code: "BITLOCKER_LOCKED",
			titleRu: "Диск закрыт паролем BitLocker.",
			hintRu: "Разблокируйте диск или флешку в системе и выберите папку заново.",
		};
	}

	if (
		codeUpper.includes("EBUSY") ||
		codeUpper.includes("ETXTBSY") ||
		codeUpper.includes("ERROR_SHARING_VIOLATION") ||
		combined.includes("resource busy") ||
		combined.includes("used by another process")
	) {
		return {
			code: "FILE_BUSY",
			titleRu: "Файл сейчас занят другой программой.",
			hintRu: "Закройте программу просмотра снимков или архиватор и попробуйте снова.",
		};
	}

	if (
		codeUpper.includes("EACCES") ||
		codeUpper.includes("EPERM") ||
		nameLower.includes("notallowederror") ||
		nameLower.includes("securityerror") ||
		combined.includes("permission denied") ||
		combined.includes("access is denied") ||
		combined.includes("operation not permitted") ||
		combined.includes("антивирус")
	) {
		return {
			code: "ACCESS_DENIED",
			titleRu: "Антивирус или права доступа не дали открыть файл.",
			hintRu: "Разрешите доступ к папке или скопируйте снимки на рабочий диск и повторите попытку.",
		};
	}

	if (
		codeUpper.includes("ENOENT") ||
		codeUpper.includes("ENODEV") ||
		codeUpper.includes("ENXIO") ||
		nameLower.includes("notfounderror") ||
		combined.includes("no such file or directory") ||
		combined.includes("cannot find the path") ||
		combined.includes("device disconnected") ||
		combined.includes("no such device") ||
		combined.includes("перенесли или отключили флешку")
	) {
		return {
			code: "NOT_FOUND_OR_DISCONNECTED",
			titleRu: "Папку перенесли или отключили флешку.",
			hintRu: "Проверьте, что диск или флешка подключены, и выберите папку заново.",
		};
	}

	if (
		codeUpper.includes("ENOSPC") ||
		codeUpper.includes("EDQUOT") ||
		nameLower.includes("quotaexceedederror") ||
		combined.includes("no space left") ||
		combined.includes("not enough space") ||
		combined.includes("disk full")
	) {
		return {
			code: "NO_SPACE",
			titleRu: "На диске недостаточно свободного места.",
			hintRu: "Освободите место на диске и повторите загрузку исследования.",
		};
	}

	if (
		codeUpper.includes("EROFS") ||
		combined.includes("read-only file system") ||
		combined.includes("write-protected")
	) {
		return {
			code: "READ_ONLY_MEDIA",
			titleRu: "Носитель открыт только для чтения.",
			hintRu: "Скопируйте папку со снимками на компьютер и откройте её оттуда.",
		};
	}

	if (
		combined.includes("password") ||
		combined.includes("encrypted") ||
		combined.includes("защищён паролем") ||
		combined.includes("запаролен")
	) {
		return {
			code: "PASSWORD_PROTECTED",
			titleRu: "Файл защищён паролем.",
			hintRu: "Снимите пароль с архива или документа и попробуйте открыть его снова.",
		};
	}

	if (
		codeUpper.includes("Z_DATA_ERROR") ||
		codeUpper.includes("ERR_INVALID_ARCHIVE") ||
		combined.includes("crc") ||
		combined.includes("bad archive") ||
		combined.includes("corrupt zip") ||
		combined.includes("invalid zip") ||
		combined.includes("end of central directory") ||
		combined.includes("unexpected end") ||
		combined.includes("zip slip") ||
		combined.includes("архив повреждён") ||
		combined.includes("недокачан")
	) {
		return {
			code: "CORRUPT_ARCHIVE",
			titleRu: "Архив повреждён или скачан не до конца.",
			hintRu: "Скачайте или скопируйте архив заново и повторите загрузку.",
		};
	}

	if (
		codeUpper.includes("ETIMEDOUT") ||
		codeUpper.includes("ESOCKETTIMEDOUT") ||
		nameLower.includes("timeouterror") ||
		combined.includes("timed out") ||
		combined.includes("timeout")
	) {
		return {
			code: "TIMEOUT",
			titleRu: "Время ожидания ответа вышло.",
			hintRu: "Проверьте соединение и попробуйте повторить загрузку.",
		};
	}

	if (
		codeUpper.includes("ECONNREFUSED") ||
		codeUpper.includes("ECONNRESET") ||
		codeUpper.includes("ENOTFOUND") ||
		codeUpper.includes("EHOSTUNREACH") ||
		codeUpper.includes("ENETDOWN") ||
		codeUpper.includes("ENETUNREACH") ||
		combined.includes("failed to fetch") ||
		combined.includes("networkerror") ||
		combined.includes("network error") ||
		combined.includes("offline")
	) {
		return {
			code: "NETWORK_ERROR",
			titleRu: "Пропала связь с сервером.",
			hintRu: "Проверьте подключение к сети и нажмите «Повторить».",
		};
	}

	if (codeUpper.includes("EISDIR") || combined.includes("is a directory")) {
		return {
			code: "WRONG_PATH_TYPE",
			titleRu: "Выбрана папка вместо отдельного файла.",
			hintRu: "Выберите нужный файл снимка или воспользуйтесь загрузкой папки.",
		};
	}

	if (codeUpper.includes("ENOTDIR") || combined.includes("not a directory")) {
		return {
			code: "WRONG_PATH_TYPE",
			titleRu: "Выбран файл вместо папки со снимками.",
			hintRu: "Укажите папку, в которой лежат файлы исследования.",
		};
	}

	if (
		codeUpper.includes("EIO") ||
		nameLower.includes("notreadableerror") ||
		combined.includes("input/output error") ||
		combined.includes("media error") ||
		combined.includes("cyclic redundancy")
	) {
		return {
			code: "UNREADABLE_MEDIA",
			titleRu: "Файл не удалось прочитать с носителя.",
			hintRu: "Скопируйте папку со снимками на компьютер и попробуйте открыть её оттуда.",
		};
	}

	if (
		codeUpper.includes("ENOMEM") ||
		nameLower.includes("rangeerror") ||
		combined.includes("out of memory") ||
		combined.includes("allocation failed")
	) {
		return {
			code: "OUT_OF_MEMORY",
			titleRu: "Не хватает свободной памяти для открытия исследования.",
			hintRu: "Закройте лишние вкладки или программы и попробуйте снова.",
		};
	}

	if (
		combined.includes("меньше двух пригодных срезов") ||
		combined.includes("меньше 2 пригодных срезов") ||
		combined.includes("too few slices") ||
		combined.includes("insufficient slices")
	) {
		return describeInsufficientSlicesRu(1, 2);
	}

	return {
		code: "UNKNOWN_IO_ERROR",
		titleRu: "Не удалось открыть файл исследования.",
		hintRu: "Проверьте файл и попробуйте ещё раз. Если ошибка повторится, выберите другую папку или скопируйте снимки на компьютер.",
	};
}
