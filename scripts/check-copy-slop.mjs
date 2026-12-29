#!/usr/bin/env node
/**
 * scripts/check-copy-slop.mjs
 *
 * AST-линтер русского UX-текста, инструкций, памяток и документов Dental CRM
 * (дополняет `check-ui-purity.mjs`, не дублируя его правила).
 *
 * Проверяет реальные нарушения из `.agents/skills/dente-editorial-copy` в:
 *   - JsxText, JSX-атрибутах (строки, `{...}`, тернарники)
 *   - `toast`/`showToast`/`notify`/`alert`/`confirm`/`setError`/`reply.send` (вкл. template literals `${...}`)
 *   - Пользовательских полях объектов (`label`, `title`, `message`, `errorMessage`, `patientFriendlyExplanation`, ...)
 *   - Прозе Markdown-документов (исключая код-блоки, inline-код и строки примеров «плохо/было»)
 *
 * Режимы:
 *   node scripts/check-copy-slop.mjs <file...>        # проверка указанных файлов (Exit 1 на error)
 *   node scripts/check-copy-slop.mjs --staged         # проверка staged-файлов (для pre-commit)
 *   node scripts/check-copy-slop.mjs --diff           # проверка изменённых файлов (git diff HEAD)
 *   node scripts/check-copy-slop.mjs --all            # отчёт по apps/web/src + apps/api/src/ai (Exit 0 без --strict)
 *   node scripts/check-copy-slop.mjs --all --strict   # строгий режим (Exit 1 на error и warn)
 *   node scripts/check-copy-slop.mjs --list <rule>    # показать все попадания по конкретному правилу
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");
export const CYRILLIC_MKB_K_RATCHET_CEILING = 0;
const repoRoot = resolve(__dirname, "..");

const ALLOWED_EXTS = new Set([".tsx", ".jsx", ".ts", ".js", ".mjs", ".md", ".html", ".svg", ".json"]);
const SKIP_DIRS = new Set(["node_modules", "dist", ".vite", ".git", "__tests__", "tests", "scratch", "_archive", "competitive-audit"]);
const SKIP_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const DOC_ALLOW_BAD_EXAMPLES_RE = /(?:dente-editorial-copy|AI_ASSISTANT_RULES|PROMT_DOLBEZHKI|SYSTEMIC_ROT_RATCHET|COMMANDS_AND_TESTS|MANDATE\.md|dente_doc_radar\.md|check-copy-slop)/i;
const LEGAL_CONTRACT_FILE_RE = /(?:ContractSheet|contractLegalClauses|contractTextGenerator|contractSheet|ActWarrantyBox|PersonalDataSheet|TaxCertificate|ConsentSheet|PublicConsentSignPage|TreatmentPlanContract|InformedConsent|ConsentModal)/i;
const SYSTEM_PROMPT_META_FILE_RE = /(?:systemPromptBuilder|toolDispatcher|clinicalCognitiveCore|compactStaticPrefix)\.ts$/i;
const AI_EVAL_META_FILE_RE = /\/ai\/eval\//i;
const AI_HARDCODED_COUNT_FILE_RE = /^apps\/(?:api\/src\/ai|web\/src\/components\/copilot)\//;
const AI_HARDCODED_DOMAIN_COUNT_RE =
	/(?:(?:(?<![A-Za-zА-Яа-яЁё])(?:в|по|из|всех|все|через)\s+(?:[2-9]|\d{2,})|(?<![\dA-Za-zА-Яа-яЁё])(?:[2-9]|\d{2,}))\s+домен(?:ах|ов|ам|а|ы)?(?![А-Яа-яЁё])|(?:(?<![A-Za-zА-Яа-яЁё])(?:из|всех|все|доступн\p{L}*)\s+(?:[5-9]|\d{2,})|(?<![\dA-Za-zА-Яа-яЁё])(?:1\d|[2-9]\d|\d{3,}))\s+(?:базов\p{L}*\s+)?(?:веб-)?(?:инструмент(?:ов|ах|ам|а|ы)?|тул(?:ов|ах|ам|а|ы)?)(?![А-Яа-яЁё]))/iu;
const API_ROUTE_FILE_RE = /^apps\/api\/src\/routes\//i;
const SHOWCASE_TECH_DOC_RE = /^(?:docs\/index\.html|assets\/(?:banner|readme-[a-z0-9-]+)\.svg|docs\/assets\/readme-[a-z0-9-]+\.svg)$/i;
const SPEECH_DICT_FILE_RE = /(?:dentalSpeechPostProcessor|dentalStylesAndPhonetics|dentalVocabulary)\.ts$/i;
const ACCOUNTING_EXPORT_FILE_RE = /(?:CsvExport|PrintForms|printForms|torg16|inv3|warehouseAuditCsv|warehouseInventoryPrint)/i;
const BARCODE_MARKING_FILE_RE = /(?:usbBarcodeScanner|gs1Scanner|markingValidation|scannerProtocol|mdlp\/parser|gs1DataMatrixParser|implantPassport|MdlpDisposalService|mcpRegistry|mcpSensorHandlers|mobileBridge|usbHidScannerBridge|chairsideClipboardAndBarcode|clinicalImplantsPassportApi|desktop\/index|consumables|ffd12Types|omniPlatformAdapter|routes\/mdlp)/i;
const BOT_SETUP_FILE_RE = /(?:BotTokenStep|TelegramStudioModal|Telegram.*Settings|BotSetup|telegramBotSetup|services\/bots\/BotSourceExporter\.ts$)/i;
const BOT_GUIDE_FILE_RE = /(?:^|\/)apps\/api\/src\/services\/telegram\/presets\/clinicalFaqPresets\.ts$/i;

const HIDDEN_CHARS_RE = /[\u200B-\u200F\u202A-\u202E\u2060\u00AD\uFEFF]/g;
const MIXED_SCRIPT_WORD_RE = /(?:[А-Яа-яЁё][A-Za-z]|[A-Za-z][А-Яа-яЁё])/;
const CYRILLIC_LOOKALIKE_RE = /[aeopcxymkhbtAEOPCXMKHBT]/;

function normalizeHiddenChars(text) {
	return text.replace(HIDDEN_CHARS_RE, "");
}

function hasScriptHomoglyphBypass(text) {
	const words = text.split(/[\s.,;:!?()[\]{}«»"'/—–-]+/);
	for (const w of words) {
		if (w.length < 3 || !MIXED_SCRIPT_WORD_RE.test(w)) continue;
		// Allow math/clinical variable subscripts like Kср, Iотд (1 uppercase Latin var + 1-3 lowercase Cyrillic chars)
		if (/^[A-Z][а-яё]{1,3}$/.test(w)) continue;
		const cyrCount = (w.match(/[А-Яа-яЁё]/g) || []).length;
		const latMatches = w.match(/[A-Za-z]/g) || [];
		if (cyrCount >= 2 && latMatches.length >= 1 && latMatches.every((ch) => CYRILLIC_LOOKALIKE_RE.test(ch))) {
			return true;
		}
	}
	return false;
}

export const COPY_RULES = [
	{
		id: "ai_sycophancy",
		severity: "error",
		re: /(?:^|[\s«"(])(?:конечно!|рад\s+помочь|с\s+радостью\s+помогу|отличный\s+вопрос!|надеюсь,\s*это\s+помогло|всегда\s+к\s+вашим\s+услугам|я\s+всего\s+лишь\s+(?:ии|нейросеть)|интеллектуальн(?:ый|ые|ого|ому|ым)\s+алгоритм|умный\s+помощник\s+ии)/i,
		fix: "Убери заискивающую слизь и маркетинговые ИИ-штампы — начинай сразу с факта, решения или действия («Ассистент», «Проверка снимка»).",
	},
	{
		id: "bureaucratic_chancery",
		severity: "error",
		re: /(?:настоящим\s+уведомляем|в\s+связи\s+с\s+производственной\s+необходимостью|во\s+избежание\s+[а-яё]+|на\s+основании\s+вышеизложенного|в\s+рамках\s+провед[её]нной|в\s+установленном\s+порядке|подлежит\s+обязательному|необходимо\s+(?:осуществить|произвести)|запрещается\s+осуществлять|(?<![а-яё])осуществ(?:ить|ление|лять|ляется)\s+(?:запись|оплату|расч[её]т|списание|отправку|при[её]м|полоскание|уход|контроль|лечение)|(?<![а-яё])произв(?:ести|одство|одится|одить)\s+(?:оплату|запись|списание|возврат|расч[её]т|замену|проверку|удаление|отправку)|выполнить\s+операцию\s+(?:возврата|оплаты|записи)|(?:вы\s+(?:уверены|точно|действительно),\s*что\s+хотите|вы\s+(?:точно|действительно)\s+хотите|подтвердите\s+выполнение)|приносим\s+извинения\s+за\s+доставленн|(?:кликните|нажмите)\s+(?:здесь|сюда)|обратите\s+внимание,\s*что|пожалуйста,\s*убедитесь|в\s+случае\s+возникновения\s+вопросов|для\s+вашего\s+удобства)/i,
		fix: "Замени канцелярит и ИИ-вводные («Обратите внимание, что», «Для вашего удобства», «Пожалуйста, убедитесь») на прямой живой глагол и факт.",
	},
	{
		id: "passive_bureaucracy",
		severity: "error",
		re: /(?<![а-яё])был[аои]?\s+(?:выполнен|произведен|осуществлен|отправлен|завершен|удален|обновлен|создан)[аоы]?/i,
		fix: "Замени страдательный залог на действительный: «мы отправили / клиника обновила / врач завершил».",
	},
	{
		id: "hostile_patient_tone",
		severity: "error",
		// Use (?![а-яё]) because JS \b does not treat Cyrillic letters as word chars!
		re: /(?:уважаемый\s+(?:клиент|пациент|пользователь)(?![а-яё])|вы\s+не\s+явились\s+на\s+назначенный\s+при[её]м|вы\s+допустили\s+ошибку\s+при\s+заполнении|просроченная\s+задолженность,\s*просим\s+срочно)/i,
		fix: "Говори спокойно и уважительно на равных, без угроз, упрёков, штампа «Уважаемый пациент» и надменного тона.",
	},
	{
		id: "raw_tech_error_leak",
		severity: "error",
		scope: "ui",
		re: /(?:failed\s+to\s+fetch|internal\s+server\s+error|403\s+forbidden|409\s+conflict|404\s+not\s+found|\bHTTP\s+[45]\d{2}\b|\bError\s+[45]\d{2}\b|\bSQLSTATE\b|\bETIMEDOUT\b|\bENOTFOUND\b|validation\s+error:|idempotency\s+key\s+already\s+used|speech\s+api\s+error:\s*not-allowed|\[object\s+Object\]|\bECONNREFUSED\b|\bTypeError:|\bSyntaxError:|\bNaN\s*₽)/i,
		fix: "Пиши ошибку по формуле: что не вышло + что с данными + что сделать дальше (+ кнопка «Повторить»).",
	},
	{
		id: "extra_ui_jargon_or_code",
		severity: "error",
		scope: "ui",
		allowAscii: true,
		// Case-sensitive for ReAct/BiDi/SOAP/LLM/RAG/UUID so "React Query" and identifiers never false-positive!
		// Bare "API" is intentionally NOT matched so Meta Cloud API / Telegram HTTP API setup screens stay clean.
		re: /(?:[Фф][Фф][Дд]\s*1\.2|\bReAct\b|\bBiDi\b|\bSOAP\b|\b3-[Tt]ier\b|\bmodeFit\b|\bCeleron-Ready\b|\bAPI-выпуск\b|\bLLM\b|\bRAG\b|\bWebSocket\b|\bindexeddb\b|\bUUID\b|mcp_config\.json|\bslug\s*\(a-z|<\s*(?:50|300)\s*(?:мс|ms)\b|(?:^|[\s«"(])(?:ПСО|ЦСО)(?:$|[\s»").,:;])|043-1\/[уУ]|003\/[уУ]|(?<![а-яё\d])1\s+(?:клик|тап)(?![а-яё])|Lazy\s*\(\s*по\s+требов|\(Тег\s+\d{3,4}\)|\(FDI\)|\bHoneypot\b|\[Автозавершение:\s*таймаут|(?<![а-яё])в\s+завтра(?![а-яё])|(?<![а-яё])до\s+бессрочно(?![а-яё])|(?:127\.0\.0\.1|localhost):5173|ответственн(?:ая|ый)\s+(?:медсестра|врач|сотрудник)\s*:\s*(?:один\s+кабинет|малая\s+клиника|сеть\s+клиник))/i,
		fix: "Убери шифр/техно-тег/дев-жаргон/битый падеж/dev-URL из видимого UI («Зубы» вместо «Зубы (FDI)», «на завтра» вместо «в завтра», «Бессрочно» вместо «до Бессрочно», без `127.0.0.1:5173`, без «Honeypot», без «(Тег 1055)», «Стерилизационная» вместо «ЦСО»).",
	},
	{
		id: "dead_end_error_cliche",
		severity: "error",
		scope: "ui",
		re: /(?:невозможно\s+выполнить\s+операцию|произошла\s+непредвиденная\s+ошибка)/i,
		fix: "Убери тупиковую отписку — напиши что именно не вышло, сохранились ли данные и какое действие сделать дальше (+ кнопка «Повторить»).",
	},
	{
		id: "ai_medical_diagnosis_claim",
		severity: "error",
		scope: "ui",
		re: /(?:(?<![а-яё])(?:ии|нейросеть)\s+(?:поставил[ао]?|выявил[ао]?|диагностировал[ао]?)\s+(?:диагноз|кариес|пульпит|периодонтит|кист)|клиническое\s+заключение\s+ии)/i,
		fix: "По красной линии медизделий (MINE-10) пиши нейтрально: «Наблюдение по снимку — требует оценки врача».",
	},
	{
		id: "raw_english_ui_leak",
		severity: "error",
		scope: "ui",
		allowAscii: true,
		re: /^(?:Loading\.\.\.|Something went wrong|Unknown error|No data available|Network error|Internal error)[.!]*$/i,
		fix: "Переведи сообщение на понятный русский: что случилось, что с данными и что делать дальше.",
	},
	{
		id: "verbal_noun_chain",
		severity: "warn",
		re: /(?:(?<![а-яё])(?:провести|выполнить)\s+(?:осмотр|списание|запись|оплату|замену|проверку|удаление|отправку|расч[её]т)|(?<![а-яё])(?:осуществляется|производится|выполняется)\s+(?:расч[её]т|запись|оплата|списание|отправка|поиск|загрузка|выгрузка|проверка|обработка|автоматически)|принять\s+решение\s+о\s+|находиться\s+в\s+ожидании|оптимизация\s+процесса\s+|обеспечение\s+выполнения\s+|формирование\s+отч[её]та\s+движения)/i,
		fix: "Замени отглагольную связку или пассив прямым глаголом («осмотреть», «списать», «записать», «считаем НДС», «переподключаемся»).",
	},
	{
		id: "double_negation_toggle",
		severity: "warn",
		scope: "ui",
		re: /(?:(?<![а-яё])не\s+(?:отправлять|показывать|разрешать|включать|списывать|сохранять)\s+[^.!?]{0,50}\s+без\s+)/i,
		fix: "Переформулируй переключатель позитивно в настоящем времени — без двойного отрицания.",
	},
	{
		id: "demon_word_and_filler",
		severity: "warn",
		// Skip noun "данным" ("к данным клиники" / "по данным КЛКТ" / "адресным данным пациентов" / "персональных данных")
		re: /(?:(?<![а-яё])(?:данн(?:ый|ая|ое|ого|ому|ой)|(?<!(?:к|по|адресным|персональным|контактным|медицинским|уч[её]тным|плат[её]жным|финансовым|служебным|биометрическим|налоговым|паспортным)\s)данным(?!\s+(?:клиники|КЛКТ|пациента|пациентов|снимк|рентген|анализ|осмотр|отч[её]т|баз[ые]|таблиц)))\s+[а-яё]+|следует\s+отметить|важно\s+понимать|стоит\s+отметить|в\s+наши\s+дни|в\s+современном\s+мире|на\s+сегодняшний\s+день|в\s+настоящее\s+время|как\s+известно|мягко\s+говоря|честно\s+говоря|представляет\s+собой|служит\s+для|(?<![а-яё])(?:мониторит|эскалиру|нивелиру|имплементиру|коммунициру)[а-яё]*)/i,
		fix: "Убери «данный/вводный мусор/паразиты времени/заумь» — скажи проще и точнее.",
	},
	{
		id: "weak_button_or_empty_state",
		severity: "warn",
		scope: "ui",
		re: /^(?:ок|окей|выполнить|применить\s+действие|нет\s+данных|данных\s+нет|ничего\s+не\s+найдено|список\s+пуст)[.!]*$/i,
		fix: "Назови конкретное действие на кнопке («Записать пациента») или объясни пустой экран и дай кнопку действия.",
	},
	{
		id: "empty_superlative_or_cliche",
		severity: "warn",
		// Note: "под ключ" intentionally ALLOWED in dental pricing bundles ("Имплантат под ключ" = honest all-inclusive price)
		re: /(?:динамично\s+развивающ(?:аяся|ейся)|высококвалифицированн(?:ые|ых)\s+специалист|индивидуальный\s+подход(?:\s+к\s+каждому)?|уникальн(?:ое|ый|ые)\s+(?:предложение|решение|оборудование)|передов(?:ое|ым|ых)\s+оборудовани|команда\s+профессионалов|широкий\s+спектр|высококачественн[а-яё]+|максимально\s+эффективн[а-яё]+|целиком\s+и\s+полностью|сплошь\s+и\s+рядом|на\s+любой\s+вкус|верой\s+и\s+правдой|(?<![а-яё])успешно\s+(?!прошл|прижив|справил|леч|заверш[а-яё]+\s+курс|перенос|работает|поддержива)[а-яё]{2,}(?:ен|ён|ан|ян|ыт|ит|ат|ят|ут|ют|т|л)(?:а|о|ы|и|ый|ая|ое|ые)?(?![а-яё]))/i,
		fix: "Замени пустую оценку или «успешно» конкретным фактом, числом, материалом или результатом («Сохранили карту»).",
	},
	{
		id: "dishonest_medical_promise",
		severity: "error",
		scope: "ui",
		// Exclude legitimate 100% warranty *discount* accounting labels ("100% Гарантия врача" = 0 ₽ rework discount, "по 100% гарантии (0 ₽)")
		re: /(?:абсолютно\s+безболезнен[а-яё]*|100\s*%\s*гаранти[яию](?!\s*(?:врача|\/|\s*\(0\s*₽\)))|гарантируем\s+100\s*%|100\s*%\s*норм[аы]|полностью\s+безопасн[а-яё]+\s+для\s+всех|без\s+противопоказаний)/i,
		fix: "Не обещай «100% гарантию»/«безболезненность» и не рисуй фальшивую презумпцию «100% норма» до факта проверки — показывай честный статус.",
	},
	{
		id: "smarty_jargon",
		severity: "warn",
		// Note: legal medical term "информированное согласие" (ИДС) is excluded via negative lookahead
		re: /(?<![а-яё])(?:верифициров[а-яё]+|иницииров[а-яё]+|инновационн[а-яё]+|функционир(?:ует|уют|овать|ование)|пролонгир[а-яё]+|минимизир[а-яё]+|редуцир[а-яё]+|ликвидир[а-яё]+|модифицир[а-яё]+|делегир[а-яё]+|генерир(?:ует|овать)|информирова(?:ть|л[аи]?|ни[еяю]|в)(?![а-яё])|детализированн[а-яё]+|перманентн[а-яё]+|демонстрир[а-яё]+|сигнализир[а-яё]+|фигурир[а-яё]+|эскалаци[яиюе]|нивелиров[а-яё]+)(?![а-яё])/i,
		fix: "Замени заумное слово простым русским («проверить», «начать», «новый», «работать», «продлить», «снизить», «удалить», «изменить», «создать», «сообщить», «подробный»).",
	},
	{
		id: "filler_intro",
		severity: "warn",
		re: /(?<![а-яё])(?:честно\s+говоря|по\s+правде\s+сказать|если\s+честно|признаться,|мягко\s+говоря|грубо\s+говоря|собственно\s+говоря|строго\s+говоря|проще\s+говоря|другими\s+словами|иначе\s+говоря|к\s+слову,|между\s+прочим|как\s+говорится|как\s+водится|по\s+определению|без\s+сомнения|несомненно|бесспорно|разумеется|само\s+собой|ясное\s+дело|к\s+сожалению|к\s+несчастью|к\s+огорчению|по\s+сути,|в\s+сущности|в\s+принципе|на\s+самом\s+деле|так\s+вот|что\s+называется)(?![а-яё])/i,
		fix: "Удали вводную конструкцию-паразит или фальшивую оговорку («честно говоря», «к сожалению», «в принципе») — говори сразу по делу.",
	},
	{
		id: "reason_before_essence",
		severity: "warn",
		scope: "ui",
		re: /^\s*(?:на\s+основании\s+|в\s+соответствии\s+с\s+|в\s+целях\s+|с\s+целью\s+|в\s+связи\s+с\s+)/i,
		fix: "По «Пиши, сокращай» начинай с сути («Осмотр перенесли» / «Нужно согласие»), а причину или норму ставь в конец предложения.",
	},
	{
		id: "vague_error_or_dead_end",
		severity: "warn",
		scope: "ui",
		re: /(?:^что-то\s+пошло\s+не\s+так[.!]*$|^произошла\s+ошибка[.!]*$|^неизвестная\s+ошибка[.!]*$|^ошибка\s+сервера[.!]*$|(?<![а-яё])попробуйте\s+позже(?![а-яё])|^обратитесь\s+к\s+администратору[.!]*$)/i,
		fix: "Пиши по «деятельной заботе»: что не вышло, сохранились ли данные и какое конкретное действие сделать (или добавь кнопку «Повторить»).",
	},
	{
		id: "booster_and_hype_ad",
		severity: "warn",
		scope: "ui",
		// From Ilyakhov pp. 72-75, 82-84: boosters (усилители) & hollow hype adjectives (навязанные оценки / рекламные штампы)
		re: /(?:(?<![а-яё])(?:абсолютно\s+(?:бесплатн|кажд|нов|точн|уверен|любо|вс[её])|совершенно\s+(?:бесплатн|секретн|нов|очевидн)|максимально\s+(?:выгодн|качественн|удобн|быстр|прост|точн|комфортн|полн)|очень\s+(?:качественн|выгодн|быстр|удобн)|крайне\s+(?:важн|внимательн|выгодн|удобн)|гарантированно\s+(?:высок|низк|экономит|быстр)|невероятно\s+(?:низк|высок|прост|удобн)|с\s+полной\s+уверенностью|настоящи[ей]\s+профессионал|по\s+цене\s+чашки\s+кофе|воплотим\s+мечту|на\s+(?:самый\s+)?взыскательн\w+\s+вкус|профессионал\w*\s+своего\s+дела|команда\s+единомышленников|дружн\w+\s+коллектив|амбициозн\w+\s+цел|ключ\s+к\s+успеху|не\s+останавливаться\s+на\s+достигнутом|нацелен\w*\s+на\s+результат|решаем\s+задачи\s+вашего\s+бизнеса|новейш\w+\s+(?:технологи|оборудован|методи|аппарат|систем)|передов\w+\s+(?:технологи|методи|аппарат|систем)|безупречн[а-яё]*|беспрецедентн[а-яё]*|сногсшибательн[а-яё]*|фееричн[а-яё]*|феноменальн[а-яё]*|потрясающ[а-яё]*|фантастическ[а-яё]*|эксклюзивн\w+\s+(?:предложен|услови|подход|сервис|пакет|цен)|прорывн\w+\s+(?:технологи|решени|метод|подход)|революционн\w+\s+(?:технологи|решени|метод|подход)|ультрасовременн[а-яё]*|идеальн\w+\s+(?:решени|улыбк|результат|вариант|сочетани))(?![а-яё]))/i,
		fix: "Убери усилитель и пустую оценку («абсолютно бесплатно», «максимально удобно», «новейшее оборудование», «безупречный» ) — дай факт, число, марку или срок.",
	},
	{
		id: "chancery_cliche_extended",
		severity: "warn",
		// From Ilyakhov pp. 176-177 (канцелярит & отглагольные костыли)
		re: /(?:(?<![а-яё])(?:вышеуказанн[а-яё]*|вышесказанн[а-яё]*|нижесказанн[а-яё]*|ниженазванн[а-яё]*|за\s+неимением|имеет\s+место|мероприяти[яй]\s+по\s+[а-яё]+|наложить\s+запрет|незамедлительно|доводи[мт]\s+до\s+сведения|оказыва(?:ть|ет|ют|ем)\s+(?:помощь|поддержку|содействие|воздействие)|по\s+истечении\s+[а-яё]+|по\s+прибытии|принима(?:ть|ет|ют|ем)\s+(?:участие|меры)|принять\s+к\s+исполнению|проведена\s+работа\s+по|просьба\s+обеспечить|предоставля(?:ет|ют|ем|ть)\s+возможность|да[её]т\s+возможность|имеется\s+возможность|позволяет\s+осуществлять|в\s+наличии\s+имеются|в\s+надлежащем\s+порядке|в\s+указанный\s+срок|в\s+целях\s+[а-яё]+|равно\s+как\s+и|так\s+сказать|как\s+показывает\s+практика|в\s+конечном\s+итоге|в\s+последнее\s+время|в\s+общих\s+чертах|явля(?:ется|ются)\s+(?:обязательным|необходимым|основным|важным|ключевым|основанием|частью|гарантией)|следует\s+учитывать|важно\s+помнить|стоит\s+подчеркнуть|как\s+правило,\s|настоящим\s+[а-яё]+)(?![а-яё]))/i,
		fix: "Убери канцелярский костыль («предоставляет возможность» → «помогает/можно», «является обязательным» → «обязателен», «незамедлительно» → «сразу», «в целях» → «чтобы»).",
	},
	{
		id: "smarty_jargon_extended",
		severity: "warn",
		// From Ilyakhov pp. 52-53 (заумь вместо простых русских слов)
		re: /(?:(?<![а-яё])(?:апеллир(?:овать|ует|уют)|девиаци[яию]|дестабилизир(?:овать|ует)|дискутир(?:овать|ует)|конкретизир(?:овать|ует|уйте)|комфортабельн[а-яё]+|незамедлительн[а-яё]+|паритетн[а-яё]+|полемизир(?:овать|ует)|превалир(?:ует|уют|овать)|систематизир(?:овать|ует)|тривиальн[а-яё]+|эксплицитн[а-яё]+|информировани[еяю]|удостоверять|ликвидаци[яию]\s+(?:проблем|ошиб|задолж|сбо)|трансформаци[яию]\s+(?:бизнес|процесс|клиник)|авансировани[еяю]|завуалированн[а-яё]+|конъюнктур[аые]|имплементаци[яию])(?![а-яё]))/i,
		fix: "Замени заумное слово простым русским («уточнить», «удобный», «сразу», «преобладать», «упорядочить», «простой», «предоплата», «скрытый», «внедрение»).",
	},
	{
		id: "cartoon_emoji_in_ui",
		severity: "error",
		scope: "ui",
		allowAscii: true,
		re: /[🚀🎉🔥🥳🤩💯🦄🚨]/u,
		fix: "Убери мультяшный эмодзи из боевого медицинского UI — используй монохромную Lucide-иконку `w-4 h-4 currentColor`.",
	},
	{
		id: "r1r2_showcase_jargon",
		severity: "error",
		allowAscii: true,
		re: /(?:локально-первичн[а-яё]*|прайс-переопределени[а-яё]*|(?<![а-яё])автовозврат[а-яё]*|рекуррентн[а-яё]*|сервер\s+биллинга|\bWhite-Label\b|(?<![а-яё])тулов(?![а-яё])|ленивый\s+доступ|SSG-витрин[а-яё]*)/i,
		fix: "Убери техно-жаргон витрины/UI («Работает в клинике», «Индивидуальная цена», «Автоматический возврат», «Повторяющийся платёж», «Платёжный сервис», «Под брендом клиники», «Инструментов», «Загрузка по запросу», «Сайт клиники»).",
	},
	{
		id: "editorial_copy_slop_warn",
		severity: "warn",
		scope: "ui",
		allowAscii: true,
		// Preserve case for uppercase "ЕСЛИ:" so normal Russian "если:" never false-positives.
		// Note: "успешно <причастие>" is already covered by empty_superlative_or_cliche above (zero duplicate warns).
		re: /(?:[Зз]елен(?:ая|ой|ую)\s+зон[аыеу]|[Мм]ягк(?:ий|ого|ому|им|ом|ая|ой|ую|ие|их|ими)\s+овердрафт[а-яё]*|(?:[Оо]братил(?:ся|ась)\s*\(\s*(?:лась|ась)\s*\)|[Пп]ациент\s*\(\s*ка\s*\)|[Вв]рач\s*\(\s*а\s*\)|[Уу]важаем(?:ый|ая)\s*\(\s*(?:ая|ый)\s*\))|[Сс]\s+уважением,\s*[Кк]оманда|[Зз]доровье\s+каналов|[Зз]а\s+5\s+секунд(?![а-яё])|[Сс]тудия\s+кассы|(?<![А-Яа-яЁёA-Za-z])ЕСЛИ:|→\s*ТО:|Osstem\s+TS\s+III|\bAir-?Flow\b)/,
		fix: "Убери жаргон/гендерный слэш/капс-инструкцию/бренд имплантата или гигиены («Зелёная зона», «Списание в минус», «Здравствуйте, имя», «Статус каналов», «Если…», «Имплантат», «Воздушно-абразивная чистка»).",
	},
	{
		id: "emk_acronym_in_button",
		severity: "error",
		scope: "ui",
		re: /(?!)/,
		fix: "Замени ведомственный акроним «ЭМК» на кнопке на понятное «Медкарта» / «Открыть карту».",
	},
	{
		id: "rot062_editorial_ui_block",
		severity: "error",
		scope: "ui",
		allowAscii: true,
		re: /(?:(?<![А-Яа-яЁё])откатыва(?:ет|ют|ть|ем|ешь)(?![А-Яа-яЁё])|(?<![А-Яа-яЁё])шифр-копи[яиюей](?![А-Яа-яЁё])|~\s*(?:\d+|…)\s*виз\.|(?<![А-Яа-яЁё])д-ра\s+[А-ЯЁ]|ВНИМАНИЕ!|(?<![А-Яа-яЁё])(?:СЕГОДНЯ|ЗАВТРА)(?![А-Яа-яЁё])|токен\s+бота|@BotFather)/i,
		fix: "Убери технарский/канцелярский/кричащий текст из UI: «отменяет / возвращает в неоплаченные» вместо «откатывает», «Резервная копия» вместо «Шифр-копия», полные слова вместо «~N виз.» и «Д-ра …», спокойный тон без «ВНИМАНИЕ!» / «СЕГОДНЯ» / «ЗАВТРА», без «Токен бота» / `@BotFather` вне настройки бота.",
	},
	{
		id: "rot062_editorial_tech_jargon_warn",
		severity: "warn",
		scope: "ui",
		re: /(?:(?<![А-Яа-яЁё])хэш(?:а|у|ем|е|ей)?(?![А-Яа-яЁё])|(?<![А-Яа-яЁё])в\s+целых\s+копейках(?![А-Яа-яЁё]))/i,
		fix: "Убери технарский жаргон из видимого текста: «цифровой отпечаток / контрольная сумма» вместо «хэш», «с точностью до копейки / без округлений» вместо «в целых копейках».",
	},
	{
		id: "rot067_editorial_slop_warn",
		severity: "warn",
		scope: "ui",
		allowAscii: true,
		re: /(?:(?<![А-Яа-яЁё])за\s+секунды(?![а-яё])|(?<![А-Яа-яЁё])современн(?:ый|ого|ому|ым|ом)\s+интерфейс[а-яё]*|(?<![А-Яа-яЁё])нос(?:ит|ят)\s+справочн(?:ый|ого)\s+характер|Android\s*·\s*Прямой\s+пакет|(?<![А-Яа-яЁё])зачтен[аоы]?\s+флагом|(?<![А-Яа-яЁё])фотодинамик[аиуео](?![а-яё])|(?<![А-Яа-яЁё])клиринг[а-яё]*(?![а-яё])|(?<![А-Яа-яЁё])вручную\s+в\s+базе(?![а-яё])|(?<![А-Яа-яЁё])данные\s+отсутствуют(?![а-яё])|(?<![А-Яа-яЁё])попробуйте\s+повторить\s+позже(?![а-яё])|(?<![А-Яа-яЁё])ошибка\s+сервера(?![а-яё])|(?<![А-Яа-яЁё])кликните(?!\s+(?:здесь|сюда))(?![а-яё])|(?<![А-Яа-яЁё])тапните(?![а-яё]))/i,
		fix: "Убери маркетинговый/технарский штамп (ROT-067): дай конкретное число вместо «за секунды»/«современный интерфейс», простое пояснение вместо «носят справочный характер»/«зачтены флагом», «APK для Android» вместо «Android · Прямой пакет», «фотодинамическая терапия» вместо «фотодинамика», «взаимозачёт» вместо «клиринг», «нажмите» вместо «кликните/тапните», объясни причину и действие вместо «данные отсутствуют» / «ошибка сервера» / «попробуйте повторить позже» / «вручную в базе».",
	},
	{
		id: "cyrillic_x_in_dimension",
		severity: "warn",
		scope: "ui",
		re: /(?<!\d[.,])\d+\s*\u0445\s*\d+(?!\s*раз(?:а)?(?![а-яё]))/i,
		fix: "Замени кириллическую букву «х» в размере на знак умножения «×» (например `5×5 см`, `8×8`, `12×9 см`, `100×200 мм`).",
	},
	{
		id: "cyrillic_mkb_k",
		severity: "warn",
		scope: "ui",
		re: /(?<![A-Za-zА-Яа-яЁё])\u041A(?:0[0-9]|1[0-4])\.[0-9]+/,
		fix: "Замени кириллическую букву «К» в коде МКБ-10 на латинскую «K» (например `K02.1`, `K04.0`, `K08.1`, `K12.0` вместо `К02.1`).",
	},
	{
		id: "detox_e_audio_dev_jargon",
		severity: "warn",
		scope: "ui",
		allowAscii: true,
		re: /(?:\bADSR\b|0\s*(?:ms|мс)\s*задержк|Готов\s+к\s+синтезу|в\s+памяти\s+браузера|GS1\s+DataMatrix)/i,
		fix: "Убери техно-жаргон из UI-карточек (ADSR, 0 ms задержки, «Готов к синтезу», «в памяти браузера», GS1 DataMatrix вне экрана сканера маркировки).",
	},
	{
		id: "bureaucratic_tmc_ui",
		severity: "warn",
		scope: "ui",
		re: /(?<![А-Яа-яЁё])ТМЦ(?![А-Яа-яЁё])/,
		fix: "В рабочем интерфейсе замени бухгалтерское «ТМЦ» на живое «материалы» / «расходники» (аббревиатура допустима только в CSV/печатных актах).",
	},
	{
		id: "script_homoglyph_bypass",
		severity: "error",
		allowAscii: true,
		re: /(?!)/,
		fix: "Обнаружена подмена кириллических букв латинскими двойниками (a/e/o/p/c/x/...) — верни чистую кириллицу.",
	},
	{
		id: "ai_hardcoded_domain_count",
		severity: "error",
		re: /(?!)/,
		fix: "Убери зашитый счётчик доменов/инструментов из AI-промпта или описания тула («по доменам CRM» вместо «в 18 доменах», Часть 20 — серверный манифест и crm_discover).",
	},
];

const VISIBLE_ATTRS = new Set([
	"title", "aria-label", "placeholder", "label", "subtitle",
	"description", "helperText", "error", "errorMessage", "message",
	"emptyText", "emptyDescription", "confirmLabel", "actionLabel",
	"cancelLabel", "tooltip", "hint", "caption", "warning", "fallbackMessage",
]);

const VISIBLE_PROP_KEYS = new Set([
	"title", "subtitle", "label", "description", "helperText", "error",
	"errorMessage", "successMessage", "message", "emptyText", "emptyDescription",
	"emptyTitle", "emptySubtitle", "confirmLabel", "actionLabel", "cancelLabel",
	"ctaLabel", "buttonLabel", "placeholder", "tooltip", "hint", "caption",
	"warning", "fallbackMessage", "patientFriendlyExplanation", "explanationRu",
	"clinicalRationale", "patientExplanation", "welcomeMessage", "greeting",
	"greetingText", "statusMessage", "statusText", "confirmationText",
	"toastMessage", "notificationText", "advice", "recommendation", "text",
	"body", "heading", "summary", "details", "note", "tip", "tagline",
	"headline", "subheadline", "promoText", "ctaText", "instructions", "memoText",
	"titleRu", "subtitleRu", "labelRu", "nameRu", "shortNameRu", "descriptionRu", "summaryRu", "messageRu",
	"warningRu", "errorRu", "headingRu", "remediationHintRu", "shortLabelRu",
	"noteRu", "reasonRu", "hintRu", "tipRu", "actionRu", "tooltipRu",
	"code", "full",
]);

const USER_CALL_RE = /(?:toast|showToast|showError|showWarning|showInfo|notify|alert|confirm|setError|setErrorMsg|setMessage|setStatusMsg|setNoticeMessage|setActionError|setBanner|setWarning|setHint|setSagaError|setMarkingError|reply(?:\.[a-z]+\([^)]*\))?\.send)/i;
const USER_CONST_NAME_RE = /(?:TITLE|LABEL|MESSAGE|MSG|ERROR_TEXT|EMPTY_TEXT|SUBTITLE|PLACEHOLDER|TOOLTIP|HINT|WARNING|CTA|CAPTION|RU|TEXT|PROMPT|COPY|NOTICE|BANNER|DESC|DESCRIPTION)$/i;
const LOGGER_CALL_RE = /(?:console\.(?:log|warn|error|info|debug)|logger\.|clientLogger\.|request\.log\.|fastify\.log\.)/i;
const RAW_TECH_RE = /(?:failed\s+to\s+fetch|internal\s+server\s+error|403\s+forbidden|409\s+conflict|404\s+not\s+found|\bHTTP\s+[45]\d{2}\b|\bError\s+[45]\d{2}\b|\bSQLSTATE\b|\bETIMEDOUT\b|\bENOTFOUND\b|validation\s+error:|idempotency\s+key|speech\s+api\s+error|\[object\s+Object\]|ECONNREFUSED|TypeError:|SyntaxError:|NaN\s*₽|\bSOAP\b|\b3-[Tt]ier\b|\bmodeFit\b|\bCeleron-Ready\b|\bLLM\b|\bRAG\b|\bWebSocket\b|\bindexeddb\b|\bUUID\b|\bReAct\b|\bBiDi\b|\bWhite-Label\b|\bAir-?Flow\b|\bADSR\b|0\s*(?:ms|мс)\s*задержк|GS1\s+DataMatrix|Osstem\s+TS\s+III|Loading\.\.\.|Something went wrong|Unknown error|No data available|Network error|Internal error|\(FDI\)|\(Тег\s+\d{3,4}\)|Lazy\s*\(\s*по\s+требов|\bHoneypot\b|\[Автозавершение:\s*таймаут|(?:127\.0\.0\.1|localhost):5173|@BotFather|[🚀🎉🔥🥳🤩💯🦄🚨])/u;

const EXTRA_UI_JARGON_CASE_SENSITIVE_RE =
	/(?:[Фф][Фф][Дд]\s*1\.2|\bReAct\b|\bBiDi\b|\bSOAP\b|\b3-[Tt]ier\b|\bmodeFit\b|\bCeleron-Ready\b|\bAPI-выпуск\b|\bLLM\b|\bRAG\b|\bWebSocket\b|\bindexeddb\b|\bUUID\b|mcp_config\.json|\bslug\s*\(a-z|<\s*(?:50|300)\s*(?:мс|ms)\b|(?:^|[\s«"(])(?:ПСО|ЦСО)(?:$|[\s»").,:;])|043-1\/[уУ]|003\/[уУ]|(?<![а-яё\d])1\s+(?:клик|тап)(?![а-яё])|Lazy\s*\(\s*по\s+требов|\(Тег\s+\d{3,4}\)|\(FDI\)|\bHoneypot\b|\[Автозавершение:\s*таймаут|(?<![А-Яа-яЁё])[Вв]\s+завтра(?![а-яё])|(?<![А-Яа-яЁё])[Дд]о\s+[Бб]ессрочно(?![а-яё])|(?:127\.0\.0\.1|localhost):5173|[Оо]тветственн(?:ая|ый)\s+(?:медсестра|врач|сотрудник)\s*:\s*(?:[Оо]дин\s+кабинет|[Мм]алая\s+клиника|[Сс]еть\s+клиник))/;
const ROT062_UI_BLOCK_CS_RE =
	/(?:(?<![А-Яа-яЁё])[Оо]ткатыва(?:ет|ют|ть|ем|ешь)(?![А-Яа-яЁё])|(?<![А-Яа-яЁё])[Шш]ифр-копи[яиюей](?![А-Яа-яЁё])|~\s*(?:\d+|…)\s*виз\.|(?<![А-Яа-яЁё])Д-ра\s+[А-ЯЁ]|ВНИМАНИЕ!|(?<![А-Яа-яЁё])(?:СЕГОДНЯ|ЗАВТРА)(?![А-Яа-яЁё])|[Тт]окен\s+бота|@BotFather)/;
const EMK_BUTTON_RE = /(?<![А-Яа-яЁё])ЭМК(?![А-Яа-яЁё])/;

function isInsideLoggerOrNewError(node) {
	let cur = node.parent;
	let depth = 0;
	while (cur && depth < 5) {
		if (ts.isCallExpression(cur)) {
			const callee = cur.expression.getText();
			if (LOGGER_CALL_RE.test(callee)) return true;
			if (USER_CALL_RE.test(callee)) return false;
		}
		if (ts.isNewExpression(cur) && /\bError$/.test(cur.expression.getText())) {
			return true;
		}
		cur = cur.parent;
		depth++;
	}
	return false;
}

function collectExprStrings(node, out = []) {
	if (!node) return out;
	if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
		out.push({ text: node.text, pos: node.getStart() });
	} else if (ts.isTemplateExpression(node)) {
		const joined = [node.head.text, ...node.templateSpans.map((s) => ` … ${s.literal.text}`)].join("");
		out.push({ text: joined, pos: node.getStart() });
	} else if (ts.isConditionalExpression(node)) {
		collectExprStrings(node.whenTrue, out);
		collectExprStrings(node.whenFalse, out);
	} else if (ts.isBinaryExpression(node) || ts.isParenthesizedExpression(node)) {
		ts.forEachChild(node, (c) => collectExprStrings(c, out));
	}
	return out;
}

export function scanUiAst(relPath, content) {
	const norm = relPath.replace(/\\/g, "/");
	const isScriptTool = /^scripts\//.test(norm);
	const isLegal = LEGAL_CONTRACT_FILE_RE.test(norm);
	const isMetaPrompt = SYSTEM_PROMPT_META_FILE_RE.test(norm);
	const isApiRoute = API_ROUTE_FILE_RE.test(norm);
	const isSharedSchemaOrStorage = /^packages\/shared\/src\/(?:clinical|storage)\//.test(norm);
	const isAiCountScope =
		AI_HARDCODED_COUNT_FILE_RE.test(norm) &&
		!/(?:^|\/)(?:__tests__|tests)(?:\/|$)/i.test(norm) &&
		!SKIP_FILE_RE.test(norm);
	if (AI_EVAL_META_FILE_RE.test(norm)) return [];
	const isJsx = norm.endsWith(".tsx") || norm.endsWith(".jsx");
	const kind = norm.endsWith(".jsx")
		? ts.ScriptKind.JSX
		: norm.endsWith(".tsx")
			? ts.ScriptKind.TSX
			: norm.endsWith(".js") || norm.endsWith(".mjs")
				? ts.ScriptKind.JS
				: ts.ScriptKind.TS;
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, kind);
	const botFatherGuideRanges = [];
	if (BOT_GUIDE_FILE_RE.test(norm)) {
		const collectGuideRanges = (node) => {
			if (ts.isFunctionDeclaration(node) && node.name?.text === "getBotFatherGuideMarkdown" && node.body) {
				botFatherGuideRanges.push([node.body.pos, node.body.end]);
				return;
			}
			ts.forEachChild(node, collectGuideRanges);
		};
		collectGuideRanges(sf);
	}
	const isInBotFatherGuide = (pos) =>
		botFatherGuideRanges.some(([start, end]) => pos >= start && pos <= end);
	const findings = [];
	const seen = new Set();
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const checkText = (text, pos, allowExactShort = false) => {
		const rawClean = text.replace(/\s+/g, " ").trim();
		const clean = normalizeHiddenChars(rawClean);
		if (clean.length < 2) return;
		if (!allowExactShort && clean.length < 4) return;
		if (hasScriptHomoglyphBypass(clean)) {
			const line = lineOf(pos);
			const key = `${norm}:${line}:script_homoglyph_bypass`;
			if (!seen.has(key)) {
				seen.add(key);
				findings.push({
					file: norm,
					line,
					rule: "script_homoglyph_bypass",
					severity: "error",
					snippet: clean.slice(0, 140),
					fix: "Обнаружена подмена кириллических букв латинскими двойниками — верни чистую кириллицу.",
				});
			}
		}
		if (!/[А-Яа-яЁё]/.test(clean) && !RAW_TECH_RE.test(clean)) return;
		for (const rule of COPY_RULES) {
			if (!/[А-Яа-яЁё]/.test(clean) && !rule.allowAscii && rule.id !== "raw_tech_error_leak") continue;
			if (isScriptTool && rule.scope === "ui") continue;
			if (isLegal && (rule.id === "bureaucratic_chancery" || rule.id === "demon_word_and_filler" || rule.id === "passive_bureaucracy" || rule.id === "verbal_noun_chain")) {
				continue;
			}
			if (isMetaPrompt && (rule.id === "hostile_patient_tone" || rule.id === "ai_sycophancy" || rule.id === "r1r2_showcase_jargon")) continue;
			// API routes and shared Zod/storage helpers legitimately mention UUID / indexeddb as technical keys; still enforce real UI leaks and Russian prose slop.
			if ((isApiRoute || isSharedSchemaOrStorage) && rule.id === "extra_ui_jargon_or_code" && !/(?:1\s+(?:клик|тап)|SOAP|3-[Tt]ier|Celeron-Ready|modeFit|ПСО|043-1\/[уУ]|003\/[уУ])/.test(clean)) continue;
			if (rule.id === "editorial_copy_slop_warn") {
				// Avoid flagging speech-recognition phonetic/post-processor dictionaries
				if (SPEECH_DICT_FILE_RE.test(norm)) continue;
				// Avoid flagging legal contract boilerplate for gender-slash nouns like "пациент(ка)"
				if (isLegal && /(?:пациент\s*\(\s*ка\s*\)|врач\s*\(\s*а\s*\))/i.test(clean)) {
					const withoutLegalGender = clean.replace(/(?:пациент\s*\(\s*ка\s*\)|врач\s*\(\s*а\s*\))/gi, "");
					if (!rule.re.test(withoutLegalGender)) continue;
				}
			}
			if (rule.id === "rot062_editorial_ui_block") {
				if (SPEECH_DICT_FILE_RE.test(norm)) continue;
				if (!ROT062_UI_BLOCK_CS_RE.test(clean)) continue;
				if (BOT_SETUP_FILE_RE.test(norm) && /(?:[Тт]окен\s+бота|@BotFather)/.test(clean)) {
					const withoutBotTerms = clean.replace(/(?:[Тт]окен\s+бота|@BotFather)/g, "");
					if (!ROT062_UI_BLOCK_CS_RE.test(withoutBotTerms)) continue;
				}
				if (isInBotFatherGuide(pos) && /@BotFather/.test(clean)) {
					const withoutBotFather = clean.replace(/@BotFather/g, "");
					if (!ROT062_UI_BLOCK_CS_RE.test(withoutBotFather)) continue;
				}
			}
			if (rule.id === "rot062_editorial_tech_jargon_warn") {
				if (SPEECH_DICT_FILE_RE.test(norm) || isLegal) continue;
				if (!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/"))) continue;
			}
			if (rule.id === "rot067_editorial_slop_warn") {
				if (SPEECH_DICT_FILE_RE.test(norm) || isLegal) continue;
				if (!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/"))) continue;
				// Legitimate banking/inter-branch clearing terminology in billing/network/cashShift accounting screens
				if (
					/клиринг/i.test(clean) &&
					/(?:межфилиальн[а-яё]*\s+клиринг|задержк[аи]\s+клиринг|клиринг\s+филиал|клиринг\s+сбп|межбанковск[а-яё]*\s+клиринг)/i.test(clean)
				) {
					const withoutLegalClearing = clean.replace(/клиринг[а-яё]*/gi, "");
					if (!rule.re.test(withoutLegalClearing)) continue;
				}
			}
			if (rule.id === "cyrillic_x_in_dimension") {
				if (SPEECH_DICT_FILE_RE.test(norm)) continue;
			}
			if (rule.id === "cyrillic_mkb_k") {
				if (SPEECH_DICT_FILE_RE.test(norm)) continue;
			}
			if (rule.id === "detox_e_audio_dev_jargon") {
				if (SPEECH_DICT_FILE_RE.test(norm)) continue;
				if (!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/"))) continue;
				if (BARCODE_MARKING_FILE_RE.test(norm) && /GS1\s+DataMatrix/i.test(clean)) {
					const withoutGs1 = clean.replace(/GS1\s+DataMatrix/gi, "");
					if (!rule.re.test(withoutGs1)) continue;
				}
			}
			if (rule.id === "bureaucratic_tmc_ui") {
				if (SPEECH_DICT_FILE_RE.test(norm) || isLegal || ACCOUNTING_EXPORT_FILE_RE.test(norm)) continue;
				if (!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/website/src/"))) continue;
			}
			if (rule.id === "extra_ui_jargon_or_code") {
				// Preserve case-sensitivity for React Query / technical English tokens while keeping Cyrillic/tag rules matched cleanly
				if (!EXTRA_UI_JARGON_CASE_SENSITIVE_RE.test(clean)) continue;
				// Limit dev-URL 127.0.0.1:5173 / localhost:5173 ban strictly to apps/web/src/components/**
				if (/(?:127\.0\.0\.1|localhost):5173/.test(clean) && !/^apps\/web\/src\/components\//.test(norm)) {
					const withoutDevUrl = clean.replace(/(?:127\.0\.0\.1|localhost):5173/g, "");
					if (!EXTRA_UI_JARGON_CASE_SENSITIVE_RE.test(withoutDevUrl)) continue;
				}
			}
			if (rule.id === "dead_end_error_cliche" && /произошла\s+непредвиденная\s+ошибка/i.test(clean) && !/невозможно\s+выполнить\s+операцию/i.test(clean)) {
				const explainsData = /(?:данные\s+сохран|черновик\s+сохран|ничего\s+не\s+потер|изменения\s+сохран)/i.test(clean);
				const explainsAction = /(?:повтор|обнов|проверь|свяжит)/i.test(clean);
				if (explainsData && explainsAction) continue;
			}
			if (rule.id === "dishonest_medical_promise" && /\(0\s*₽\)/.test(clean)) continue;
			if (rule.id === "smarty_jargon") {
				const residual = clean
					.replace(/нивелировани[еяюем]/gi, (m) => (/(?:дуг[аиу]|деротаци|выравнивани|NiTi)/i.test(clean) ? "" : m))
					.replace(/(?:стеклоиономер[а-яё]*\s+модифицированн[а-яё]*|модифицированн[а-яё]*\s+полимерами\s+стеклоиономер[а-яё]*)/gi, "")
					.replace(/информирова(?:ть|ни[еяю])/gi, (m) => (isLegal || /(?:информирование\s+пациента|информирование:\s*родители|фиксации\s+и\s+информирования|информировать\s+врача)/i.test(clean) ? "" : m))
					.replace(/\s+/g, " ")
					.trim();
				if (!rule.re.test(residual)) continue;
			}
			if (rule.id === "smarty_jargon_extended") {
				const residualExt = clean
					.replace(/информировани[еяю]/gi, (m) => (isLegal || /(?:информирование\s+пациента|информирование:\s*родители|фиксации\s+и\s+информирования)/i.test(clean) ? "" : m))
					.replace(/девиаци[яию]/gi, (m) => (/(?:сустав|открывание\s+рта|влево|вправо|внчс|крепитаци)/i.test(clean) ? "" : m))
					.replace(/\s+/g, " ")
					.trim();
				if (!rule.re.test(residualExt)) continue;
			}
			if (rule.id === "chancery_cliche_extended" && (isLegal || /PublicConsentSignPage|TreatmentPlanContract/i.test(norm))) continue;
			if (rule.id === "smarty_jargon_extended" && isLegal) continue;
			if (rule.id === "weak_button_or_empty_state" && !allowExactShort) continue;
			if (rule.re.test(clean)) {
				const line = lineOf(pos);
				const key = `${norm}:${line}:${rule.id}`;
				if (seen.has(key)) continue;
				seen.add(key);
				findings.push({
					file: norm,
					line,
					rule: rule.id,
					severity: rule.severity,
					snippet: clean.slice(0, 140),
					fix: rule.fix,
				});
			}
		}
	};

	function checkButtonEmkAcronym(text, pos) {
		if (isScriptTool || !text) return;
		const clean = normalizeHiddenChars(text.replace(/\s+/g, " ").trim());
		if (!EMK_BUTTON_RE.test(clean)) return;
		const line = lineOf(pos);
		const key = `${norm}:${line}:emk_acronym_in_button`;
		if (seen.has(key)) return;
		seen.add(key);
		findings.push({
			file: norm,
			line,
			rule: "emk_acronym_in_button",
			severity: "error",
			snippet: clean.slice(0, 140),
			fix: "Замени ведомственный акроним «ЭМК» на кнопке на понятное «Медкарта» / «Открыть карту».",
		});
	}

	function checkAiHardcodedDomainCount(text, pos) {
		if (!isAiCountScope || !text) return;
		const clean = normalizeHiddenChars(text.replace(/\s+/g, " ").trim());
		if (!AI_HARDCODED_DOMAIN_COUNT_RE.test(clean)) return;
		const line = lineOf(pos);
		const key = `${norm}:${line}:ai_hardcoded_domain_count`;
		if (seen.has(key)) return;
		seen.add(key);
		findings.push({
			file: norm,
			line,
			rule: "ai_hardcoded_domain_count",
			severity: "error",
			snippet: clean.slice(0, 140),
			fix: "Убери зашитый счётчик доменов/инструментов из AI-промпта или описания тула («по доменам CRM» вместо «в 18 доменах», Часть 20 — серверный манифест и crm_discover).",
		});
	}

	function walk(node) {
		if (isAiCountScope) {
			const p = node.parent;
			const isSkipLit =
				!p ||
				ts.isImportDeclaration(p) ||
				ts.isExportDeclaration(p) ||
				(ts.isPropertyAssignment(p) && p.name === node) ||
				isInsideLoggerOrNewError(node);
			if (!isSkipLit) {
				if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
					checkAiHardcodedDomainCount(node.text, node.getStart());
				} else if (ts.isTemplateExpression(node)) {
					const joined = [node.head.text, ...node.templateSpans.map((s) => ` … ${s.literal.text}`)].join("");
					checkAiHardcodedDomainCount(joined, node.getStart());
				} else if (isJsx && ts.isJsxText(node)) {
					checkAiHardcodedDomainCount(node.getText(), node.getStart());
				}
			}
		}
		// Red-Team closure #2a: reconstruct `["Уважаемый", "клиент"].join(" ")` array literals
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === "join" &&
			ts.isArrayLiteralExpression(node.expression.expression) &&
			!isInsideLoggerOrNewError(node)
		) {
			const sepArg = node.arguments[0];
			const sep = sepArg && (ts.isStringLiteralLike(sepArg) || ts.isNoSubstitutionTemplateLiteral(sepArg)) ? sepArg.text : ",";
			const parts = [];
			for (const el of node.expression.expression.elements) {
				const strs = collectExprStrings(el);
				if (strs.length > 0) parts.push(strs.map((s) => s.text).join(""));
			}
			if (parts.length >= 2) {
				checkText(parts.join(sep), node.getStart(), false);
			}
		}

		// Red-Team closure #2b: combined adjacent JSX children (`<p>Уважаемый {"клиент"}!</p>`, `<button>Открыть ЭМК</button>`)
		if (isJsx && ts.isJsxElement(node)) {
			const tagName = node.openingElement.tagName.getText();
			const isBtnTag = /^(?:button|DenteButton)$/i.test(tagName);
			const inlineParts = [];
			for (const ch of node.children) {
				if (ts.isJsxText(ch)) {
					const t = ch.getText().replace(/\s+/g, " ");
					if (t.trim()) inlineParts.push(t);
				} else if (ts.isJsxExpression(ch) && ch.expression) {
					const strs = collectExprStrings(ch.expression);
					if (strs.length === 1) inlineParts.push(strs[0].text);
				}
			}
			if (inlineParts.length > 0) {
				const combined = inlineParts.join("").replace(/\s+/g, " ").trim();
				if (inlineParts.length >= 2) checkText(combined, node.openingElement.getStart(), false);
				if (isBtnTag) checkButtonEmkAcronym(combined, node.openingElement.getStart());
			}
		}

		if (isJsx && ts.isJsxText(node)) {
			const parentTag = node.parent && ts.isJsxElement(node.parent)
				? node.parent.openingElement.tagName.getText()
				: "";
			const exactShort = /^(?:button|a|span|p|div|h[1-6]|DenteButton|EmptyState)$/i.test(parentTag);
			checkText(node.getText(), node.getStart(), exactShort);
		} else if (isJsx && ts.isJsxAttribute(node) && node.initializer) {
			const name = node.name?.getText?.() || "";
			if (VISIBLE_ATTRS.has(name)) {
				const isBtnAttr = name === "actionLabel" || name === "confirmLabel" || name === "ctaLabel" || name === "buttonLabel";
				if (ts.isStringLiteral(node.initializer)) {
					checkText(node.initializer.text, node.initializer.getStart(), true);
					if (isBtnAttr) checkButtonEmkAcronym(node.initializer.text, node.initializer.getStart());
				} else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
					for (const item of collectExprStrings(node.initializer.expression)) {
						checkText(item.text, item.pos, true);
						if (isBtnAttr) checkButtonEmkAcronym(item.text, item.pos);
					}
				}
			}
		} else if (ts.isTemplateExpression(node)) {
			const p = node.parent;
			if (p && !isInsideLoggerOrNewError(node)) {
				const isUserCall = ts.isCallExpression(p) && USER_CALL_RE.test(p.expression.getText());
				const isVisProp = ts.isPropertyAssignment(p) && VISIBLE_PROP_KEYS.has(p.name.getText().replace(/['"]/g, ""));
				const isUserConst = ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && USER_CONST_NAME_RE.test(p.name.text);
				const isConditionalOrFallback =
					ts.isConditionalExpression(p) ||
					(ts.isBinaryExpression(p) &&
						(p.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
							p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken));
				const isJsxExpr = isJsx && (ts.isJsxExpression(p) || ts.isReturnStatement(p));
				const isJoinMessage = ts.isArrayLiteralExpression(p) && p.parent && ts.isPropertyAccessExpression(p.parent) && p.parent.name.text === "join";
				if (isUserCall || isVisProp || isUserConst || isConditionalOrFallback || isJsxExpr || isJoinMessage) {
					const joined = [node.head.text, ...node.templateSpans.map((s) => ` … ${s.literal.text}`)].join("");
					checkText(joined, node.getStart(), false);
				}
			}
		} else if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			const p = node.parent;
			if (!p || ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) {
				// skip
			} else if (ts.isPropertyAssignment(p) && p.name === node) {
				// skip object keys
			} else if (ts.isPropertyAssignment(p)) {
				const key = p.name.getText().replace(/['"]/g, "");
				if (VISIBLE_PROP_KEYS.has(key) && !isInsideLoggerOrNewError(node)) {
					checkText(node.text, node.getStart(), true);
				}
			} else if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && USER_CONST_NAME_RE.test(p.name.text)) {
				checkText(node.text, node.getStart(), true);
			} else if (ts.isParameter(p) && p.initializer === node) {
				// Catch default parameter strings like badgeText = "Кликните сюда"
				checkText(node.text, node.getStart(), true);
			} else if (ts.isBinaryExpression(p) && (p.operatorToken.kind === ts.SyntaxKind.BarBarToken || p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) {
				// Catch fallbacks like: const firstName = x || "Уважаемый пациент" or x ?? "Нет данных"
				checkText(node.text, node.getStart(), true);
			} else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken) {
				// Catch split string concatenation like "Провести" + " оплату"
				let expr = p;
				while (expr.parent && ts.isBinaryExpression(expr.parent) && expr.parent.operatorToken.kind === ts.SyntaxKind.PlusToken) {
					expr = expr.parent;
				}
				if (expr === p) {
					const parts = collectExprStrings(expr).map((item) => item.text);
					if (parts.length > 1) checkText(parts.join(""), expr.getStart(), false);
				}
			} else if (ts.isArrayLiteralExpression(p) && p.parent && ts.isPropertyAccessExpression(p.parent) && p.parent.name.text === "join") {
				// Catch message arrays like [`Здравствуйте!`, `в 1 тап:`].join("\n")
				checkText(node.text, node.getStart(), false);
			} else if (isInsideLoggerOrNewError(node)) {
				// skip console.* / logger / new Error developer messages
			} else if (ts.isCallExpression(p)) {
				if (USER_CALL_RE.test(p.expression.getText())) {
					checkText(node.text, node.getStart(), true);
				}
			} else if (isJsx && (ts.isJsxExpression(p) || ts.isConditionalExpression(p) || ts.isReturnStatement(p))) {
				checkText(node.text, node.getStart(), true);
			}
		}
		ts.forEachChild(node, walk);
	}
	walk(sf);
	return findings;
}

export function scanMarkdown(relPath, content) {
	const norm = relPath.replace(/\\/g, "/");
	if (DOC_ALLOW_BAD_EXAMPLES_RE.test(norm)) return [];
	const findings = [];
	const lines = content.split(/\r?\n/);
	let inFence = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (line.trimStart().startsWith("```")) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		const prose = normalizeHiddenChars(line.replace(/`[^`]*`/g, ""));
		if (/(?:плохо|было|запрещен|не\s+пиши|пример\s+брака)/i.test(prose)) continue;
		for (const rule of COPY_RULES) {
			if (rule.scope === "ui") continue;
			if (rule.re.test(prose)) {
				findings.push({
					file: norm,
					line: i + 1,
					rule: rule.id,
					severity: rule.severity,
					snippet: line.trim().slice(0, 140),
					fix: rule.fix,
				});
			}
		}
	}
	return findings;
}

function decodeHtmlEntities(s) {
	return s
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'");
}

function checkShowcaseChunks(norm, chunks, isTechShowcase) {
	const findings = [];
	const seen = new Set();
	for (const chunk of chunks) {
		const clean = normalizeHiddenChars(chunk.text.replace(/\s+/g, " ").trim());
		if (clean.length < 3) continue;
		if (hasScriptHomoglyphBypass(clean)) {
			const key = `${norm}:${chunk.line}:script_homoglyph_bypass`;
			if (!seen.has(key)) {
				seen.add(key);
				findings.push({
					file: norm,
					line: chunk.line,
					rule: "script_homoglyph_bypass",
					severity: "error",
					snippet: clean.slice(0, 140),
					fix: "Обнаружена подмена кириллических букв латинскими двойниками — верни чистую кириллицу.",
				});
			}
		}
		if (chunk.isButton && EMK_BUTTON_RE.test(clean)) {
			const key = `${norm}:${chunk.line}:emk_acronym_in_button`;
			if (!seen.has(key)) {
				seen.add(key);
				findings.push({
					file: norm,
					line: chunk.line,
					rule: "emk_acronym_in_button",
					severity: "error",
					snippet: clean.slice(0, 140),
					fix: "Замени ведомственный акроним «ЭМК» на кнопке на понятное «Медкарта».",
				});
			}
		}
		if (!/[А-Яа-яЁё]/.test(clean) && !RAW_TECH_RE.test(clean)) continue;
		for (const rule of COPY_RULES) {
			if (!/[А-Яа-яЁё]/.test(clean) && !rule.allowAscii && rule.id !== "raw_tech_error_leak") continue;
			if (rule.id === "weak_button_or_empty_state" && !chunk.isButton) continue;
			if (rule.id === "rot062_editorial_ui_block" && !ROT062_UI_BLOCK_CS_RE.test(clean)) continue;
			if (rule.id === "extra_ui_jargon_or_code") {
				if (!EXTRA_UI_JARGON_CASE_SENSITIVE_RE.test(clean)) continue;
				// Technical architecture diagrams & GitHub showcase HTML legitimately describe WebSocket/BiDi/UUID/LLM/RAG/localhost quickstart
				if (isTechShowcase) {
					const strippedTech = clean.replace(
						/(?:\b(?:BiDi|WebSocket|UUID|LLM|RAG|indexeddb)\b|(?:127\.0\.0\.1|localhost):5173)/g,
						"",
					);
					if (!EXTRA_UI_JARGON_CASE_SENSITIVE_RE.test(strippedTech)) continue;
				}
			}
			if (rule.re.test(clean)) {
				const key = `${norm}:${chunk.line}:${rule.id}`;
				if (seen.has(key)) continue;
				seen.add(key);
				findings.push({
					file: norm,
					line: chunk.line,
					rule: rule.id,
					severity: rule.severity,
					snippet: clean.slice(0, 140),
					fix: rule.fix,
				});
			}
		}
	}
	return findings;
}

/**
 * Extracts visible text and `alt`/`title`/`aria-label`/`placeholder` attributes from `.html`
 * (ignoring `<script>`, `<style>`, `<code>`, `<pre>`, and `<!-- -->` comments) and runs `COPY_RULES`.
 */
export function scanHtml(relPath, content) {
	const norm = relPath.replace(/\\/g, "/");
	if (DOC_ALLOW_BAD_EXAMPLES_RE.test(norm)) return [];
	const stripped = content
		.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "))
		.replace(/<(script|style|pre|code)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => m.replace(/[^\n]/g, " "));
	const chunks = [];
	const attrRe = /\b(?:alt|title|aria-label|placeholder)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
	let m;
	while ((m = attrRe.exec(stripped)) !== null) {
		const val = decodeHtmlEntities(m[1] ?? m[2] ?? "").trim();
		if (val) {
			chunks.push({ line: stripped.slice(0, m.index).split("\n").length, text: val, isButton: false });
		}
	}
	const btnRe = /<button\b[^>]*>([\s\S]*?)<\/button>/gi;
	while ((m = btnRe.exec(stripped)) !== null) {
		const val = decodeHtmlEntities(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
		if (val) {
			chunks.push({ line: stripped.slice(0, m.index).split("\n").length, text: val, isButton: true });
		}
	}
	const textRe = />([^<]+)</g;
	while ((m = textRe.exec(stripped)) !== null) {
		const val = decodeHtmlEntities(m[1]).replace(/\s+/g, " ").trim();
		if (val) {
			chunks.push({ line: stripped.slice(0, m.index).split("\n").length, text: val, isButton: false });
		}
	}
	return checkShowcaseChunks(norm, chunks, SHOWCASE_TECH_DOC_RE.test(norm));
}

/**
 * Extracts visible `<text>`, `<tspan>`, `<title>`, `<desc>` copy from `.svg` assets and runs `COPY_RULES`.
 */
export function scanSvg(relPath, content) {
	const norm = relPath.replace(/\\/g, "/");
	const stripped = content.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
	const chunks = [];
	const elRe = /<(?:text|title|desc)\b[^>]*>([\s\S]*?)<\/(?:text|title|desc)>/gi;
	let m;
	while ((m = elRe.exec(stripped)) !== null) {
		const val = decodeHtmlEntities(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
		if (val) {
			chunks.push({ line: stripped.slice(0, m.index).split("\n").length, text: val, isButton: false });
		}
	}
	return checkShowcaseChunks(norm, chunks, SHOWCASE_TECH_DOC_RE.test(norm));
}

/**
 * Verifies GitHub showcase synchronization invariants:
 *  1. `assets/readme-architecture.svg` and `docs/assets/readme-architecture.svg` are byte-identical.
 *  2. `docs/index.html` links favicon relatively (`./favicon.svg`, never root-absolute `/favicon.svg`).
 */
export function checkShowcaseSync(root = repoRoot) {
	const findings = [];
	const rootSvg = join(root, "assets", "readme-architecture.svg");
	const docsSvg = join(root, "docs", "assets", "readme-architecture.svg");
	if (existsSync(rootSvg) && existsSync(docsSvg)) {
		const bufA = readFileSync(rootSvg);
		const bufB = readFileSync(docsSvg);
		if (Buffer.compare(bufA, bufB) !== 0) {
			findings.push({
				file: "docs/assets/readme-architecture.svg",
				line: 1,
				rule: "showcase_svg_sync_mismatch",
				severity: "error",
				snippet: `assets/readme-architecture.svg (${bufA.length}B) !== docs/assets/readme-architecture.svg (${bufB.length}B)`,
				fix: "Синхронизируй побайтово `assets/readme-architecture.svg` и `docs/assets/readme-architecture.svg`.",
			});
		}
	}
	const docsIndex = join(root, "docs", "index.html");
	if (existsSync(docsIndex)) {
		const html = readFileSync(docsIndex, "utf8");
		const badFaviconRe = /<link\b[^>]*rel\s*=\s*["'][^"']*icon[^"']*["'][^>]*href\s*=\s*["']\/favicon\.svg["']|<link\b[^>]*href\s*=\s*["']\/favicon\.svg["'][^>]*rel\s*=\s*["'][^"']*icon[^"']*["']/i;
		const match = badFaviconRe.exec(html);
		if (match) {
			const line = html.slice(0, match.index).split("\n").length;
			findings.push({
				file: "docs/index.html",
				line,
				rule: "showcase_favicon_not_relative",
				severity: "error",
				snippet: match[0].slice(0, 120),
				fix: "В `docs/index.html` используй относительную ссылку `href=\"./favicon.svg\"`, чтобы иконка не ломалась на GitHub Pages (`/dental-crm/`).",
			});
		}
	}
	return findings;
}

function collectFiles(dir, out = []) {
	if (!existsSync(dir)) return out;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (!SKIP_DIRS.has(entry.name)) collectFiles(join(dir, entry.name), out);
		} else if (entry.isFile()) {
			const ext = extname(entry.name).toLowerCase();
			if (ALLOWED_EXTS.has(ext) && !SKIP_FILE_RE.test(entry.name)) {
				out.push(join(dir, entry.name));
			}
		}
	}
	return out;
}

function getGitFiles(args) {
	try {
		const out = execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" });
		return out
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter(Boolean)
			.map((rel) => resolve(repoRoot, rel))
			.filter((p) => existsSync(p) && ALLOWED_EXTS.has(extname(p).toLowerCase()) && !SKIP_FILE_RE.test(p));
	} catch {
		return [];
	}
}

/**
 * Guard-Hardener V25 — Unified Class A vs Class B Commercial Brand Governance (SSOT).
 *
 * Class A = legitimate files that MUST know commercial brands (surgeon implant SKU catalogs,
 * inbound pricelist classifiers/normalizers, STT/NLP speech dictionaries, hardware autoclave log
 * parsers, legacy DB rename migration maps, tests, migrations, and i18n/config files).
 * Class B = user-facing defaults, presets, clinical catalogs (*.json), seeds/demos, and print
 * templates that must stay brand-neutral (Mandate 8x / 8ap).
 */
export const CLASS_A_BRAND_ALLOWLIST = [
	{
		id: "tests_specs_and_fixtures",
		category: "infra",
		pattern: /(?:^|\/)(?:__tests__|tests)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i,
		reason: "Юнит/интеграционные тесты и фикстуры — не попадают в пользовательский интерфейс.",
	},
	{
		id: "migrations_and_drizzle",
		category: "infra",
		pattern: /(?:^|\/)(?:migrations|drizzle)(?:\/|$)|(?:^|\/)meta\/_journal\.json$/i,
		reason: "Исторические миграции схемы БД и журнал Drizzle — нельзя переписывать задним числом.",
	},
	{
		id: "implant_surgeon_catalog",
		category: "implant_catalog",
		pattern: /(?:implantSafetyEngine|implantLibrary|implantBrandTypes|implantCatalogData|implantClinicalGeometry|implantTorqueSpecs|canonicalSurgicalKits|implantScrewSeeds(?:Korean|Premium)?|deductImplantScrew|canonicalCatalogFixtures[A-Z]?)\.ts$/i,
		reason: "База реальных систем имплантов (размеры, торки, хирургические наборы, списание винта) — хирург фиксирует фактически установленный имплант.",
	},
	{
		id: "pricelist_inbound_parser",
		category: "inbound_parser",
		pattern: /(?:^|\/)pricelist\/analyzer\/|(?:^|\/)(?:categoryClassifiers|textNormalizers|patientFriendlyBilling|hygieneRegistry)\.ts$/i,
		reason: "Входные парсеры и нормализаторы прайса клиники — обязаны распознавать коммерческие термины во входных файлах и приводить к нейтральным названиям.",
	},
	{
		id: "speech_and_nlp_dictionaries",
		category: "speech_nlp",
		pattern: /(?:^|\/)(?:speech|grammar|dentalGrammar)(?:\/|$)|(?:dentalSpeechPostProcessor|dentalStylesAndPhonetics|anesthesiaAndProceduresParser|dentalPrompt|dentalSpeechPhrasesSchemas|dentalVocabulary|prostheticsDictionary|icd10RulesRestoration|clinicalSynonyms|clinicalRuleParserEngine|diagnosisSpeechParser)\.ts$/i,
		reason: "Словари распознавания речи, фонетики и NLP-парсеры — корректируют диктовку врача, не задают видимые дефолты UI.",
	},
	{
		id: "autoclave_hardware_log_parser",
		category: "hardware_parser",
		pattern: /(?:^|\/)autoclaveLogParser\.ts$/i,
		reason: "Парсер логов автоклавов — обязан распознавать заголовки выгрузок реальных устройств при пакетном импорте.",
	},
	{
		id: "mdlp_drugs_registry",
		category: "regulatory_catalog",
		pattern: /(?:^|\/)packages\/shared\/src\/mdlp\/catalog\.ts$/i,
		reason: "Законный справочник ЛС МДЛП (`tradeName`/`inn`/`atxCode`, помечен `gtinSource: \"synthetic_fixture\"` до сверки с реестром).",
	},
	{
		id: "marking_gtin_lookup",
		category: "regulatory_catalog",
		pattern: /(?:^|\/)packages\/shared\/src\/fiscal\/markingValidation\.ts$/i,
		reason: "Законный `GTIN -> tradeName` справочник для `parseChestnyZnakDataMatrix()` (Честный ЗНАК / МДЛП).",
	},
	{
		id: "implant_tibase_compatibility",
		category: "implant_catalog",
		pattern: /(?:^|\/)apps\/web\/src\/components\/implants\/implantTiBaseCatalog\.ts$/i,
		reason: "Инженерный справочник совместимости Ti-Base / скан-боди / отвёрток / торков имплантационных систем.",
	},
	{
		id: "clinical_market_materials_selector",
		category: "implant_catalog",
		pattern: /(?:^|\/)packages\/shared\/src\/clinical\/materials\/(?:therapyMaterialsData|implantAndBoneMaterialsData|endoAndOrthoMaterialsData|surgerySutureAndHemostaticsData)\.ts$/i,
		reason: "Рыночный каталог выбора реальных материалов для `ClinicMaterialStack` / `MaterialBomsQuickCatalogModal` (не дефолтный UI-спам).",
	},
	{
		id: "implant_quick_presets_selector",
		category: "implant_catalog",
		pattern: /(?:^|\/)apps\/web\/src\/components\/implants\/implantQuickPresets\.ts$/i,
		reason: "Хирургический селектор систем и `parseStockDimensions` (`DEMO_CANONICAL_IMPLANT_STOCK` изолирован за `isDemoShowcaseMode()`).",
	},
	{
		id: "clinical_voice_material_matcher",
		category: "speech_nlp",
		pattern: /(?:^|\/)packages\/shared\/src\/clinical\/stenographer\/clinicalVoiceSpeechFormatter\.ts$/i,
		reason: "STT-матчер голосовой диктовки врача (`KNOWN_MATERIALS[].patterns`).",
	},
];

export const LEGACY_INVENTORY_MIGRATION_FILE_RE = /(?:^|\/)crmWarehouseLabSeederModule\.ts$/i;

export const COMMERCIAL_BRAND_CLASS_B_RE =
	/(?<![\p{L}\p{N}_.])(?:Osstem(?:\s+TS\s+(?:III|IV)(?:\s+SA)?)?|Straumann|Nobel(?:\s+(?:Biocare|Active|Parallel|Replace))?|Dentium|Implantium|MegaGen|AnyRidge|Ankylos|Alpha-?Bio|Bicon|Zimmer(?:\s+Dental)?|BioHorizons|Astra\s+Tech|MIS\s+(?:Implants|SEVEN|C1|V3|MGuide)|Bio-?Oss|Bio-?Gide|Geistlich|Filtek|Estelite|Ceram\.x|Spectra\s+ST|Prettau|Katana(?:\s*ML)?|IPS\s+e[.\-]?max|e[.\-]max|Variolink|Protemp|Fuji\s*IX|Twinky\s+Star|Ketac(?:\s+Molar)?|OptiBond|Biodentine|Pulpotec|Fissurit|Helioseal|Clinpro|головк[аи]\s+Enhance|Enhance\s+(?:Finishing|System|Cup|Disc|Point)|Charisma|Gradia|Tetric|Clearfil|AH\s*Plus|Prolene|Vicryl|Air-?Flow|Philips\s+ZOOM|Zoom\s*4|Spark\s+Aligners|Элайнеры\s+Spark|Damon(?:\s+(?:Q|Q2|Clear|3MX))?|Invisalign|Ultracain|Septanest|Ультракаин|Септанест|Септонест|Убистезин|Скандонест|Melag(?:\s+Vacuklav)?|Vacuklav|Euronda|W&H\s+Lisa|Дезар-?\d*|Pozis(?:\s+ХФ)?|Винар\s+МедИС|ИнТест|TS3S3510S|Articaini)(?![\p{L}\p{N}_])/iu;

const BRAND_CLASS_B_SCOPE_RE = /^(?:apps\/web\/src|apps\/api\/src|packages\/shared\/src)\//;
const BRAND_CLASS_B_SKIP_JSON_RE = /(?:^|\/)(?:i18n|__tests__|tests|migrations|drizzle)(?:\/|$)|(?:^|\/)meta\/_journal\.json$|(?:^|\/)(?:package(?:-lock)?|tsconfig[^/]*)\.json$|\.(?:test|spec)\.json$/i;
const BRAND_CLASS_B_PROP_RE =
	/^(?:commercialTitle|label|name|title|subtitle|description|summary|template|legacyName|canonicalName|heading|placeholder|text|body|note|notes|clinicalNotes|nameRu|titleRu|subtitleRu|descriptionRu|shortNameRu|summaryRu|labelRu|textRu|procedureName|procedureNameRu|procedureTitle|humanTitleRu|categoryName|materialsHeadline|defaultMaterialsHeadlineRu|materialsAndSystems|materialsOrSystems|materialsRu|material|materialName|serviceTitle|serviceNameRu|categoryNameRu|customTitle|badge|badgeRu|desc|cta|actionLabel|tooltip|hint|caption|clinicalDescription|clinicalStateRu|treatmentProtocol|doctorNotes|doctorNotesRu|recommendedAnesthesiaNotes|recommendedAction|nextAppointmentTitleRu|educationRu|specialtyRu|reason|reasonRu|message|messageRu|stageName|kitName)$/i;
const BRAND_CLASS_B_NON_VISIBLE_PROP_RE =
	/^(?:id|key|slug|code|code804n|icd10|category|specialty|aliases|keywords|patterns|synonyms|matchTokens|searchTerms|tags|tradeNames|brandKey|systemKey|url|href|path|icon|className)$/i;
const BRAND_CLASS_B_PRESET_DECL_RE =
	/(?:PRESETS?|TEMPLATES?|CATALOG|SEEDS?|FIXTURES?|DEFAULTS|DEFAULT_(?:ITEMS|OPTIONS|SERVICES|MATERIALS|LIST|VALUES|PROTOCOLS|PROCEDURES|PLANS|CARDS|ENTRIES|ROWS|DATA))$/i;
const BRAND_CLASS_B_ATTR_SET = new Set([
	"title", "aria-label", "placeholder", "label", "subtitle",
	"description", "helperText", "error", "errorMessage", "message",
	"emptyText", "emptyDescription", "confirmLabel", "actionLabel",
	"cancelLabel", "tooltip", "hint", "caption", "warning", "fallbackMessage",
	"alt", "commercialTitle", "summary", "template",
]);
const BRAND_CLASS_B_SKIP_CALL_RE =
	/(?:^|\.)(?:includes|startsWith|endsWith|test|match|search|replace|replaceAll|ilike|like)$|^(?:console|logger|clientLogger|request\.log|fastify\.log)\./;

export function findClassABrandAllowlistEntry(relPath) {
	const norm = String(relPath || "").replace(/\\/g, "/");
	for (const entry of CLASS_A_BRAND_ALLOWLIST) {
		if (entry.pattern.test(norm)) return entry;
	}
	return null;
}

export function isJsonCatalogScanTarget(relPath) {
	const norm = String(relPath || "").replace(/\\/g, "/");
	if (!norm.endsWith(".json")) return false;
	if (!BRAND_CLASS_B_SCOPE_RE.test(norm)) return false;
	if (BRAND_CLASS_B_SKIP_JSON_RE.test(norm)) return false;
	return true;
}

export function classifyBrandClassBCategory(relPath) {
	const norm = String(relPath || "").replace(/\\/g, "/");
	if (norm.endsWith(".json")) return "json_catalog";
	if (/(?:^|\/)(?:seeds?|bomSeeds?|demo|demoModeModules|deepSeeder|sampleData|fixtures?)(?:\/|$)|(?:Seed|Demo|Fixture)/i.test(norm)) {
		return "seed_or_demo";
	}
	if (/(?:presets?|catalog)/i.test(norm)) return "ui_preset";
	if (/(?:print|passport|memo|consent|contract|template)/i.test(norm)) return "print_or_template";
	return "prod_code";
}

/**
 * Scans clinical catalog JSON files (`apps/web/src`, `packages/shared/src`, `apps/api/src`,
 * excluding `i18n`, `package*.json`, `tsconfig*.json`, `__tests__`, `tests`, `meta/_journal.json`)
 * via TypeScript's JSON AST (`ts.parseJsonText`) for exact line numbers and JSON paths.
 */
export function scanJsonCatalogBrands(relPath, content) {
	const norm = String(relPath || "").replace(/\\/g, "/");
	if (!content || !isJsonCatalogScanTarget(norm)) return [];
	if (findClassABrandAllowlistEntry(norm)) return [];
	if (!COMMERCIAL_BRAND_CLASS_B_RE.test(content) && !/\\u[0-9a-fA-F]{4}/.test(content)) return [];

	const sf = ts.parseJsonText(norm, content);
	const findings = [];
	const seen = new Set();
	const category = classifyBrandClassBCategory(norm);
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const checkStr = (text, pos, pathLabel) => {
		if (!text || text.length < 3) return;
		const match = text.match(COMMERCIAL_BRAND_CLASS_B_RE);
		if (!match) return;
		const line = lineOf(pos);
		const brand = match[0];
		const key = `${line}:${pathLabel}:${brand.toLowerCase()}`;
		if (seen.has(key)) return;
		seen.add(key);
		findings.push({
			file: norm,
			line,
			rule: "brand_class_b_leak",
			severity: "warn",
			category,
			element: `json:${pathLabel}`,
			brand,
			snippet: text.replace(/\s+/g, " ").trim().slice(0, 140),
			fix: `Замени коммерческий бренд "${brand}" в каталоге/дефолтах на нейтральное клиническое описание либо задокументируй файл в CLASS_A_BRAND_ALLOWLIST (если это законная база/парсер).`,
		});
	};

	const walkJson = (node, jsonPath) => {
		if (!node) return;
		if (ts.isStringLiteralLike(node)) {
			checkStr(node.text, node.getStart(sf), jsonPath || "$");
			return;
		}
		if (ts.isObjectLiteralExpression(node)) {
			for (const prop of node.properties) {
				if (!ts.isPropertyAssignment(prop)) continue;
				const propName = ts.isIdentifier(prop.name)
					? prop.name.text
					: ts.isStringLiteralLike(prop.name)
						? prop.name.text
						: prop.name.getText(sf);
				if (BRAND_CLASS_B_NON_VISIBLE_PROP_RE.test(propName)) continue;
				const nextPath = jsonPath ? `${jsonPath}.${propName}` : propName;
				walkJson(prop.initializer, nextPath);
			}
			return;
		}
		if (ts.isArrayLiteralExpression(node)) {
			for (let i = 0; i < node.elements.length; i++) {
				walkJson(node.elements[i], `${jsonPath}[${i}]`);
			}
		}
	};

	for (const stmt of sf.statements) {
		if (ts.isExpressionStatement(stmt)) {
			walkJson(stmt.expression, "");
		}
	}
	return findings;
}

/**
 * Unified Class B commercial brand AST scanner for TS/TSX/JS/JSX/MJS and JSON clinical catalogs.
 * Explicitly separates Class A allowlisted files (including surgical `LEGACY_INVENTORY_NAME_MAP.legacyName`
 * inside `crmWarehouseLabSeederModule.ts`) from Class B defaults, presets, seeds, and UI copy.
 */
export function scanBrandClassB(relPath, content) {
	const norm = String(relPath || "").replace(/\\/g, "/");
	if (!content || !BRAND_CLASS_B_SCOPE_RE.test(norm)) return [];
	if (norm.endsWith(".json")) return scanJsonCatalogBrands(norm, content);
	if (!/\.(?:tsx?|jsx?|mjs)$/.test(norm)) return [];
	if (findClassABrandAllowlistEntry(norm)) return [];
	if (!COMMERCIAL_BRAND_CLASS_B_RE.test(content)) return [];

	const isLegacyInvSeeder = LEGACY_INVENTORY_MIGRATION_FILE_RE.test(norm);
	const isJsx = norm.endsWith(".tsx") || norm.endsWith(".jsx");
	const kind = norm.endsWith(".jsx")
		? ts.ScriptKind.JSX
		: norm.endsWith(".tsx")
			? ts.ScriptKind.TSX
			: norm.endsWith(".js") || norm.endsWith(".mjs")
				? ts.ScriptKind.JS
				: ts.ScriptKind.TS;
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, kind);
	const findings = [];
	const seen = new Set();
	const category = classifyBrandClassBCategory(norm);
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const checkStr = (text, pos, element) => {
		if (!text || text.length < 3) return;
		const clean = normalizeHiddenChars(text);
		const match = clean.match(COMMERCIAL_BRAND_CLASS_B_RE);
		if (!match) return;
		const line = lineOf(pos);
		const brand = match[0];
		const dedupKey = `${line}:${brand.toLowerCase()}`;
		if (seen.has(dedupKey)) return;
		seen.add(dedupKey);
		findings.push({
			file: norm,
			line,
			rule: "brand_class_b_leak",
			severity: "warn",
			category,
			element,
			brand,
			snippet: clean.replace(/\s+/g, " ").trim().slice(0, 140),
			fix: `Замени коммерческий бренд "${brand}" (${element}) на нейтральное клиническое описание либо задокументируй файл в CLASS_A_BRAND_ALLOWLIST (если это законная база/парсер).`,
		});
	};

	const emitExprStrings = (expr, element) => {
		for (const item of collectExprStrings(expr)) {
			checkStr(item.text, item.pos, element);
		}
	};

	const walk = (node, state) => {
		if (!node) return;
		if (
			ts.isImportDeclaration(node) ||
			ts.isExportDeclaration(node) ||
			ts.isTypeNode(node) ||
			ts.isInterfaceDeclaration(node) ||
			ts.isTypeAliasDeclaration(node)
		) {
			return;
		}
		if (ts.isCallExpression(node)) {
			const calleeText = node.expression.getText(sf).replace(/\s+/g, "");
			if (BRAND_CLASS_B_SKIP_CALL_RE.test(calleeText)) return;
			if (
				ts.isPropertyAccessExpression(node.expression) &&
				node.expression.name.text === "default" &&
				node.arguments.length >= 1
			) {
				emitExprStrings(node.arguments[0], ".default()");
			}
			if (USER_CALL_RE.test(calleeText)) {
				for (const arg of node.arguments) {
					emitExprStrings(arg, "user_call");
				}
				return;
			}
		}
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
			const varName = node.name.text;
			const nextState = {
				inPresetDecl: state.inPresetDecl || BRAND_CLASS_B_PRESET_DECL_RE.test(varName),
				inLegacyMap: state.inLegacyMap || (isLegacyInvSeeder && varName === "LEGACY_INVENTORY_NAME_MAP"),
			};
			walk(node.initializer, nextState);
			return;
		}
		if (ts.isPropertyAssignment(node)) {
			const propName = ts.isIdentifier(node.name)
				? node.name.text
				: ts.isStringLiteralLike(node.name)
					? node.name.text
					: "";
			// Surgical Class A carve-out: LEGACY_INVENTORY_NAME_MAP.legacyName in crmWarehouseLabSeederModule.ts
			if (state.inLegacyMap && propName === "legacyName") return;
			if (BRAND_CLASS_B_NON_VISIBLE_PROP_RE.test(propName)) return;
			if (BRAND_CLASS_B_PROP_RE.test(propName)) {
				if (ts.isStringLiteralLike(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer) || ts.isTemplateExpression(node.initializer) || ts.isConditionalExpression(node.initializer) || ts.isBinaryExpression(node.initializer)) {
					emitExprStrings(node.initializer, `{${propName}}`);
					return;
				}
				if (ts.isArrayLiteralExpression(node.initializer)) {
					for (const el of node.initializer.elements) {
						if (ts.isStringLiteralLike(el) || ts.isNoSubstitutionTemplateLiteral(el) || ts.isTemplateExpression(el)) {
							emitExprStrings(el, `{${propName}}`);
						} else {
							walk(el, state);
						}
					}
					return;
				}
				walk(node.initializer, state);
				return;
			}
			walk(node.initializer, state);
			return;
		}
		if (isJsx && ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.initializer) {
			const attrName = node.name.text;
			if (BRAND_CLASS_B_ATTR_SET.has(attrName)) {
				if (ts.isStringLiteral(node.initializer)) {
					checkStr(node.initializer.text, node.initializer.getStart(sf), `<attr ${attrName}>`);
				} else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
					emitExprStrings(node.initializer.expression, `<attr ${attrName}>`);
				}
				return;
			}
		}
		if (isJsx && ts.isJsxText(node)) {
			const txt = node.getText(sf).replace(/\s+/g, " ").trim();
			if (txt.length >= 3) checkStr(txt, node.getStart(sf), "#text");
			return;
		}
		if (
			isJsx &&
			ts.isJsxExpression(node) &&
			node.expression &&
			node.parent &&
			(ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
		) {
			emitExprStrings(node.expression, "#jsx-expr");
		}
		if (state.inPresetDecl && (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
			checkStr(node.text, node.getStart(sf), "PRESET");
			return;
		}
		if (state.inPresetDecl && ts.isTemplateExpression(node)) {
			emitExprStrings(node, "PRESET");
			return;
		}
		ts.forEachChild(node, (child) => walk(child, state));
	};

	walk(sf, { inPresetDecl: false, inLegacyMap: false });
	return findings;
}

export function buildBrandClassBReport(root = repoRoot) {
	const scanRoots = [
		join(root, "apps", "web", "src"),
		join(root, "packages", "shared", "src"),
		join(root, "apps", "api", "src"),
	];
	const allFiles = [];
	for (const r of scanRoots) collectFiles(r, allFiles);

	const codeOrJsonFiles = allFiles.filter((f) => {
		const ext = extname(f).toLowerCase();
		return ext === ".json" || ext === ".ts" || ext === ".tsx" || ext === ".js" || ext === ".jsx" || ext === ".mjs";
	});

	let jsonFilesScanned = 0;
	let classAExemptFiles = 0;
	const findings = [];
	const byFileMap = new Map();
	const byCategory = {};
	const byBrand = {};

	for (const absPath of codeOrJsonFiles) {
		const rel = relative(root, absPath).replace(/\\/g, "/");
		if (rel.endsWith(".json")) {
			if (!isJsonCatalogScanTarget(rel)) continue;
			jsonFilesScanned++;
		}
		if (findClassABrandAllowlistEntry(rel)) {
			classAExemptFiles++;
			continue;
		}
		const content = readFileSync(absPath, "utf8");
		const hits = scanBrandClassB(rel, content);
		if (hits.length === 0) continue;
		findings.push(...hits);
		let entry = byFileMap.get(rel);
		if (!entry) {
			entry = { file: rel, category: hits[0].category, count: 0, brands: new Set(), sampleLines: [] };
			byFileMap.set(rel, entry);
		}
		for (const h of hits) {
			entry.count++;
			entry.brands.add(h.brand);
			if (entry.sampleLines.length < 5) entry.sampleLines.push({ line: h.line, brand: h.brand, element: h.element, snippet: h.snippet });
			byCategory[h.category] = (byCategory[h.category] || 0) + 1;
			const bk = h.brand.toLowerCase();
			byBrand[bk] = (byBrand[bk] || 0) + 1;
		}
	}

	const filesList = Array.from(byFileMap.values())
		.map((e) => ({ file: e.file, category: e.category, count: e.count, brands: Array.from(e.brands).sort(), sampleLines: e.sampleLines }))
		.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));

	const isProtocols1142 = (rel) => /(?:^|\/)protocols1142Data\.json$/i.test(rel);
	const protocolsEntries = filesList.filter((e) => isProtocols1142(e.file));
	const excludingProtocols = filesList.filter((e) => !isProtocols1142(e.file));
	const protocolsFindings = findings.filter((f) => isProtocols1142(f.file));
	const protocolsByBrand = {};
	for (const f of protocolsFindings) {
		const bk = f.brand.toLowerCase();
		protocolsByBrand[bk] = (protocolsByBrand[bk] || 0) + 1;
	}

	return {
		generatedAt: new Date().toISOString(),
		scanner: "scripts/check-copy-slop.mjs --report",
		allowlist: CLASS_A_BRAND_ALLOWLIST.map((a) => ({
			id: a.id,
			category: a.category,
			pattern: a.pattern.toString(),
			reason: a.reason,
		})),
		legacyCarveOut: "crmWarehouseLabSeederModule.ts: LEGACY_INVENTORY_NAME_MAP[].legacyName",
		totals: {
			filesScanned: codeOrJsonFiles.length,
			jsonFilesScanned,
			classAExemptFiles,
			classBFiles: filesList.length,
			classBFindings: findings.length,
			classBFilesExcludingProtocols1142: excludingProtocols.length,
			classBFindingsExcludingProtocols1142: findings.length - protocolsFindings.length,
		},
		byCategory: Object.fromEntries(Object.entries(byCategory).sort((a, b) => b[1] - a[1])),
		byBrand: Object.fromEntries(Object.entries(byBrand).sort((a, b) => b[1] - a[1])),
		protocols1142Summary: {
			files: protocolsEntries.map((e) => e.file),
			count: protocolsFindings.length,
			byBrand: Object.fromEntries(Object.entries(protocolsByBrand).sort((a, b) => b[1] - a[1])),
			sample: protocolsFindings.slice(0, 10),
		},
		top15ExcludingProtocols1142: excludingProtocols.slice(0, 15),
		files: filesList,
		findings,
	};
}

export function scanFiles(files) {
	const findings = [];
	let checkSync = false;
	for (const file of files) {
		const rel = relative(repoRoot, file).replace(/\\/g, "/");
		if (
			rel === "docs/index.html" ||
			rel === "assets/readme-architecture.svg" ||
			rel === "docs/assets/readme-architecture.svg"
		) {
			checkSync = true;
		}
		if (rel.endsWith(".json")) {
			if (isJsonCatalogScanTarget(rel)) {
				const content = readFileSync(file, "utf8");
				findings.push(...scanJsonCatalogBrands(rel, content));
			}
			continue;
		}
		const content = readFileSync(file, "utf8");
		if (rel.endsWith(".md")) {
			findings.push(...scanMarkdown(rel, content));
		} else if (rel.endsWith(".html")) {
			findings.push(...scanHtml(rel, content));
		} else if (rel.endsWith(".svg")) {
			findings.push(...scanSvg(rel, content));
		} else {
			findings.push(...scanUiAst(rel, content));
			findings.push(...scanBrandClassB(rel, content));
		}
	}
	if (checkSync) {
		findings.push(...checkShowcaseSync(repoRoot));
	}
	return findings;
}

function resolveGitRoot(dir) {
	try {
		return execFileSync("git", ["rev-parse", "--show-toplevel"], {
			cwd: dir,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return null;
	}
}

function collectHeadDiffPaths(rootDir = repoRoot) {
	try {
		const out = execFileSync("git", ["-c", "core.quotepath=false", "diff", "--name-only", "HEAD", "-z"], {
			cwd: rootDir,
			encoding: "utf8",
			maxBuffer: 32 * 1024 * 1024,
		});
		return new Set(
			out
				.split("\0")
				.filter(Boolean)
				.map((p) => p.replace(/\\/g, "/").replace(/^\.\//, "")),
		);
	} catch (err) {
		process.stderr.write(
			`[check-copy-slop] warn: git diff --name-only HEAD failed: ${err instanceof Error ? err.message : String(err)}\n`,
		);
		return new Set();
	}
}

export function validateExplicitCopySlopPaths(explicitArgs, options = {}) {
	const cwd = resolve(options.cwd ?? process.cwd());
	const explicitRoot = options.rootDir !== undefined ? resolve(options.rootDir) : null;
	const headDiffCache = new Map();
	const getHeadDiff = (dir) => {
		if (options.headDiffPaths !== undefined) {
			return { gitRoot: explicitRoot ?? cwd, paths: options.headDiffPaths };
		}
		const key = explicitRoot ?? dir;
		if (headDiffCache.has(key)) return headDiffCache.get(key);
		const gitRoot = explicitRoot ?? resolveGitRoot(dir) ?? repoRoot;
		const entry = { gitRoot, paths: collectHeadDiffPaths(gitRoot) };
		headDiffCache.set(key, entry);
		return entry;
	};
	const existing = [];
	const deleted = [];
	const missing = [];
	for (const raw of explicitArgs) {
		const absPath = resolve(cwd, raw);
		if (existsSync(absPath)) {
			existing.push(absPath);
			continue;
		}
		const { gitRoot, paths } = getHeadDiff(cwd);
		const relNorm = relative(gitRoot, absPath).replace(/\\/g, "/").replace(/^\.\//, "");
		if (paths.has(relNorm)) {
			deleted.push(raw);
			continue;
		}
		missing.push({
			raw,
			hasComma: raw.includes(","),
		});
	}
	return { ok: missing.length === 0, existing, deleted, missing };
}

function main() {
	const args = process.argv.slice(2);
	const isStrict = args.includes("--strict");
	const isAll = args.includes("--all");
	const isStaged = args.includes("--staged");
	const isDiff = args.includes("--diff");
	const reportIdx = args.indexOf("--report");
	const isReport = reportIdx >= 0;
	const reportArgVal = isReport && args[reportIdx + 1] && !args[reportIdx + 1].startsWith("--") ? args[reportIdx + 1] : null;
	const listIdx = args.indexOf("--list");
	const listRule = listIdx >= 0 ? args[listIdx + 1] : null;
	const explicit = args.filter((a, i) => {
		if (a.startsWith("--")) return false;
		if (listIdx >= 0 && i === listIdx + 1) return false;
		if (reportIdx >= 0 && reportArgVal && i === reportIdx + 1) return false;
		return true;
	});

	if (isReport) {
		const outPath = resolve(repoRoot, reportArgVal ?? join("scratch", "brand_class_b_inventory.json"));
		const report = buildBrandClassBReport(repoRoot);
		mkdirSync(dirname(outPath), { recursive: true });
		writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
		console.log(
			`BRAND CLASS-B REPORT | files=${report.totals.classBFiles} | findings=${report.totals.classBFindings} | excl_protocols1142=${report.totals.classBFilesExcludingProtocols1142} files / ${report.totals.classBFindingsExcludingProtocols1142} findings | out=${relative(repoRoot, outPath).replace(/\\/g, "/")}`,
		);
		console.log("  byCategory:", Object.entries(report.byCategory).map(([k, v]) => `${k}=${v}`).join(", "));
		console.log("  topBrands:", Object.entries(report.byBrand).slice(0, 12).map(([k, v]) => `${k}=${v}`).join(", "));
		return;
	}

	let files = [];
	if (explicit.length > 0) {
		const validation = validateExplicitCopySlopPaths(explicit, { cwd: process.cwd() });
		if (!validation.ok) {
			console.error("DENTE COPY-SLOP LINT: переданы несуществующие пути (и их нет в git diff HEAD):");
			for (const entry of validation.missing) {
				const commaHint = entry.hasComma ? " (похоже, пути склеены запятой — передавайте их через пробел!)" : "";
				console.error(`  - ${entry.raw}${commaHint}`);
			}
			process.exit(2);
		}
		const collected = [];
		for (const p of validation.existing) {
			if (statSync(p).isDirectory()) {
				collected.push(...collectFiles(p));
			} else {
				collected.push(p);
			}
		}
		files = Array.from(new Set(collected));
	} else if (isStaged) {
		files = getGitFiles(["diff", "--cached", "--name-only", "--diff-filter=ACMR"]);
	} else if (isDiff) {
		files = getGitFiles(["diff", "--name-only", "HEAD", "--diff-filter=ACMR"]);
	} else if (isAll) {
		files = [
			...collectFiles(join(repoRoot, "apps", "web", "src")),
			...collectFiles(join(repoRoot, "apps", "website", "src")),
			...collectFiles(join(repoRoot, "apps", "api", "src", "ai")),
			...collectFiles(join(repoRoot, "apps", "api", "src", "routes")),
			...collectFiles(join(repoRoot, "apps", "api", "src", "services", "messaging")),
			...collectFiles(join(repoRoot, "apps", "api", "src", "services", "telegram")),
			...collectFiles(join(repoRoot, "apps", "api", "src", "documents", "templates")),
			...collectFiles(join(repoRoot, "packages", "shared", "src")),
		];
	} else {
		files = getGitFiles(["diff", "--name-only", "HEAD", "--diff-filter=ACMR"]);
	}

	const findings = scanFiles(files);
	const filtered = listRule ? findings.filter((f) => f.rule === listRule) : findings;
	const errors = filtered.filter((f) => f.severity === "error");
	const warns = filtered.filter((f) => f.severity === "warn");

	const byRule = {};
	for (const f of findings) byRule[f.rule] = (byRule[f.rule] || 0) + 1;

	console.log(`DENTE COPY-SLOP LINT | scanned=${files.length} | errors=${errors.length} | warns=${warns.length}`);
	if (Object.keys(byRule).length > 0 && !listRule) {
		console.log("  breakdown:", Object.entries(byRule).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(", "));
	}
	for (const f of filtered.slice(0, listRule ? 120 : 40)) {
		const badge = f.severity === "error" ? "❌" : "⚠️";
		console.log(`  ${badge} ${f.file}:${f.line} [${f.rule}] ${f.snippet}`);
		console.log(`     → ${f.fix}`);
	}
	if (filtered.length > (listRule ? 120 : 40)) {
		console.log(`  ... и ещё ${filtered.length - (listRule ? 120 : 40)} срабатываний. Используй --list <rule>.`);
	}

	if (byRule.cyrillic_mkb_k && byRule.cyrillic_mkb_k > CYRILLIC_MKB_K_RATCHET_CEILING) {
		console.error(`❌ cyrillic_mkb_k regression: ${byRule.cyrillic_mkb_k} > ${CYRILLIC_MKB_K_RATCHET_CEILING}`);
		process.exit(1);
	}
	if (isAll && !isStrict && errors.length === 0) return;
	if (errors.length > 0 || (isStrict && warns.length > 0)) {
		process.exit(1);
	}
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	main();
}
