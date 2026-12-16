/**
 * install-git-hooks.mjs — автоматическая установка «Железного гейта» (pre-commit).
 *
 * ПОЧЕМУ ЭТОТ ФАЙЛ ЕСТЬ.
 * До 2026-12-16 хук `scripts/hooks/pre-commit` существовал только как
 * отслеживаемая копия, а включение (`git config core.hooksPath scripts/hooks`)
 * было ручным актом, который никто не выполнял: в свежем клоне `core.hooksPath`
 * пуст, `.git/hooks/pre-commit` не существует. Гейт, который нельзя включить,
 * не защищает ничего — та же ошибка, что была у `check:encoding` до 2026-07-28.
 *
 * ЧТО ДЕЛАЕТ: ставит `core.hooksPath = scripts/hooks` в текущем репозитории
 * (идемпотентно, кроссплатформенно — через node, без shell). Вызывается из
 * npm-скрипта `prepare` и выполняется автоматически при `npm install`.
 *
 * ОТКАЗ ОТ СИЛЫ: если у разработчика уже настроен СВОЙ hooksPath (например,
 * глобальный каталог с его собственными хуками), скрипт его не трогает и
 * печатает инструкцию. Ошибка (exit 1) только если репозиторий не найден.
 *
 * ЗАПУСК: автоматически при `npm install` (prepare) или вручную:
 *   node scripts/install-git-hooks.mjs
 */
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptsDir, "..");
const hookSource = join(repoRoot, "scripts", "hooks", "pre-commit");

function git(args) {
	return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
}

function main() {
	if (!existsSync(join(repoRoot, ".git"))) {
		console.error(
			"[install-git-hooks] .git не найден в " + repoRoot + " — хук не ставится (не репозиторий?).",
		);
		process.exit(1);
	}
	if (!existsSync(hookSource)) {
		console.error(
			"[install-git-hooks] scripts/hooks/pre-commit отсутствует — гейту нечего устанавливать.",
		);
		process.exit(1);
	}

	const current = (() => {
		try {
			return git(["config", "--local", "core.hooksPath"]);
		} catch {
			return "";
		}
	})();

	const target = "scripts/hooks";
	if (current === target) {
		console.log(`[install-git-hooks] core.hooksPath уже = ${target}. Гейт активен.`);
		process.exit(0);
	}

	if (current !== "" && current !== target) {
		console.warn(
			`[install-git-hooks] У вас уже настроен СВОЙ core.hooksPath: "${current}".\n` +
				"  Он НЕ перезаписан. Чтобы включить Железный гейт вручную:\n" +
				`    git config core.hooksPath ${target}\n` +
				"  (или перенесите нужные вызовы в scripts/hooks/pre-commit).",
		);
		process.exit(0);
	}

	git(["config", "--local", "core.hooksPath", target]);
	const check = git(["config", "--local", "core.hooksPath"]);
	if (check !== target) {
		console.error("[install-git-hooks] git config не применился — хук НЕ активен.");
		process.exit(1);
	}

	console.log(
		`[install-git-hooks] Железный гейт установлен: core.hooksPath = ${target}.\n` +
			"  Проверка: git config core.hooksPath. Каждый коммит теперь проходит\n" +
			"  gitleaks + check:encoding/diff/stub-overrides/fetch-response/dynamic-imports.\n" +
			"  gitleaks должен быть в PATH: https://github.com/gitleaks/gitleaks#installing",
	);
	process.exit(0);
}

// Один и тот же файл работает и как CLI, и как импортируемый модуль (для тестов).
export function runInstaller(options = {}) {
	const cwd = options.cwd ?? repoRoot;
	if (!existsSync(join(cwd, ".git"))) {
		return { ok: false, reason: "no-git-dir", cwd };
	}
	const before = (() => {
		try {
			return execFileSync("git", ["config", "--local", "core.hooksPath"], { cwd, encoding: "utf8" }).trim();
		} catch {
			return "";
		}
	})();
	if (before === "scripts/hooks") {
		return { ok: true, changed: false, hooksPath: before, cwd };
	}
	if (before !== "" && options.force !== true) {
		return { ok: true, changed: false, keptExisting: before, cwd };
	}
	execFileSync("git", ["config", "--local", "core.hooksPath", "scripts/hooks"], { cwd, encoding: "utf8" });
	const after = execFileSync("git", ["config", "--local", "core.hooksPath"], { cwd, encoding: "utf8" }).trim();
	return { ok: after === "scripts/hooks", changed: true, hooksPath: after, cwd };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	main();
}
