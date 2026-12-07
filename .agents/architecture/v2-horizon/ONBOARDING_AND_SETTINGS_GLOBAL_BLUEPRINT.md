# ГЛОБАЛЬНЫЙ АРХИТЕКТУРНЫЙ АУДИТ И МАСТЕР-ПЛАН ОНБОРДИНГА, КОНФИГУРАЦИОННОГО ЯДРА, RBAC UX И IT-ADMIN КОНСОЛИ DENTE CRM (V2 HORIZON)

> **Статус документа:** Канонический архитектурный мастер-план уровня Principal Product Systems Architect (Onboarding, Configuration Engine, RBAC UX & IT-Admin Experience) для горизонта DENTE CRM v2.0.
> **Дата инструментального среза:** `01.12.2026` (базовый срез 652 файлов `components/settings/**`).
> **⚡ LIVE-DELTA СИНХРОНИЗАЦИЯ (`04.12.2026`, `HEAD` + worktree):** Полный инструментальный аудит `S1–S6` & `M5` вынесен в [`03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md). Краткий факт на диске: **в `HEAD`** — `S1-A/B ✅`, `S2-A ✅`, `S2-B` (`92%`, `f824d1eb86`: `ClinicLaunchWizard` + `14` ролевых треков; остался реликт `RapidLaunchWizard` `316L`), `S3-A` (`88%`, `1df3f00c5e`: `SettingsWorkspaceShell` + поиск `Ctrl+K`), `S5-A ✅` (`6af0e80ccd`, `useHardwareSettings.ts` `830L`), **`S4-B` Backend `10/10` тестеров ✅ (`2a1fc4585d`)**; **в worktree построены** — `S4-A ✅` (Домены 1–5 + снос `deepClinicalSettingsStore` и `DoctorAnesthesiaToxicityCalculator`), `M5 ✅` (`MigrationWizard 2.0`, `SettingsImportsTab` уже удалён с диска!) и **каркас `S4-B` UI** (`AiAndVoiceSection`, `IntegrationsSection`, `DataBackupAuditSection`, `HardwareAndWorkstationSection`, `ConnectionTesterCard`, `ConnectionTestersOverviewCard`, `ClinicSecretVaultInput`, тест `waveS4bTestersAiIntegrationsData.test.tsx`); **открыты и требуют дожима** — (1) в `AiAndVoiceSection.tsx:130-166` навыки и автозадания ещё висят на локальном `useState()` (подключить к PG18 `agent_skills`/`agent_scheduled_tasks` из `C1–C4`, жёстко отделив `Zero-Config Auto-Wiring` врача от `MCP Hub` в `IT-Admin`!), (2) физическая консолидация остатков `components/settings/` (`650+ → ~105` файлов), (3) `S5-B` (100% Mobile Apple HIG 9/9 разделов + фикс `.mobile-tab-bar` safe-area), и (4) **`S6` (`IT-Admin & Pro Console`, сейчас в `SettingsSectionContent.tsx:198-218` заглушка — нужны Branch Clone Git-style Diff, `mcp_config.json`, `Anti-Exfiltration DLP`, монитор `Nightly Restore Drill`, 7 очередей/DLQ и 6 E2E)**.
> **Методология (T.A.R.S. 100% честность / 80% скепсис):** Каждый диагноз, баг и метрика подтверждены прямым чтением живого исходного кода `[ФАЙЛ:СТРОКА]`. Зрелые узлы честно отмечены `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`; гнилые и потёмкинские слои приговорены к системной перестройке по Первым Принципам (Мандат 8ak).
> **Синхронизация с соседними v2-horizon документами:** Согласован без единого противоречия с [`FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md) (Волны `F1–F8`, в частности §4.2 про снос 8-шагового мастера и §7 про дефрагментацию `components/settings/`), [`BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) (Волны `B1–B8`, в частности §5.1 `AiPrivacyFirewall`, §6.1 Electron `safeStorage`, §7.2 `KeyRing` и `diagnostics-bundle`) и [`UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md) (Волны `M1–M6` Omni-Migrator 2.0).

---

## ОГЛАВЛЕНИЕ

- **Раздел 0.** Executive Summary & Философия «3 Скоростей Настройки» (Автопилот ↔ Полуавтомат ↔ Ручной/ИТ-режим Power-User)
- **Раздел 1.** Тотальный инструментальный рентген текущего кода Онбординга и Настроек (652 файла фронта, бэкенд-роуты, таблицы PG18, ИИ-провижинер `configureClinicSetupTool`, Electron IPC, реестр доказанных разрывов `[ФАЙЛ:СТРОКА]`)
- **Раздел 2.** Архитектура Онбординга нового поколения («От 0 до первого приёма за 3 минуты»): Auto / Semi-Auto / Manual + Ветвление по масштабу + ИНН / Железо / Omni-Migrator / ИИ DENTA + Персональный 60-секундный онбординг 12 ролей + «Учебная карточка»
- **Раздел 3.** Единая архитектура Настроек: `Declarative Settings Registry`, 4-уровневая Иерархия Скоупов (`Org → Branch → Workstation → User`), 9 чистых разделов вместо 652 разбросанных файлов и мгновенный поиск из `Ctrl+K`
- **Раздел 4.** Матрица «Настраивается абсолютно ВСЁ» — полный сквозной каталог всех настраиваемых сущностей, RBAC-конструктор 12 ролей и живые тестеры подключений «Проверить связь»
- **Раздел 5.** Режим ИТ-Специалиста и Power-User (`IT-Admin & Pro Console`, скрыт по умолчанию — 0px шума для врача): JSON/YAML Diff & Клонирование филиала, Аудит-лог с быстрым Undo/Rollback, Шифрованный сейф секретов без `.env`, Самодиагностика, Feature Flags & Safe Mode
- **Раздел 6.** Точные TypeScript / Zod / SQL контракты ядра (`clinic_settings_v2`, `clinic_encrypted_secrets`, `workstation_profiles`, `settings_audit_log`, `user_onboarding_progress`, `SettingDefinition<T>`) + Mermaid-диаграммы потоков
- **Раздел 7.** Мастер-Дорожная Карта Реализации (`Waves S1 → S6`) с готовыми атомарными ТЗ-пакетами для будущих агентов-работников, планом консолидации 652 файлов `components/settings/` и блоками «Защита от дурака»

---

## РАЗДЕЛ 0. EXECUTIVE SUMMARY & ФИЛОСОФИЯ «3 СКОРОСТЕЙ НАСТРОЙКИ»

### 0.1. Почему настройки и онбординг — главная точка победы (или смерти) медицинской CRM

В реальной стоматологической практике РФ софт проваливается в двух диаметрально противоположных точках:
1. **Первые 10 минут («Стена бюрократии»):** врач-одиночка или администратор открывает новую программу и упирается в 8-шаговый анкетный монстр с 10 кнопками, ИНН, токенами Telegram, пустым расписанием и страхом «сейчас я что-то испорчу в живой базе». Он закрывает программу и возвращается в старую CRM или тетрадь.
2. **Второй месяц эксплуатации («Стена бессилия или свалка галочек»):**
   - Владельцу/главврачу нужно поменять формулу зарплаты врачей, длительность слота, логотип на бланке ИДС, часовой пояс нового филиала, текст напоминания или переключиться с `Соло` на `Клинику 3 кресла` — но настройка либо зарыта в 18-пунктный спойлер среди 23 вкладок без поиска, либо вообще сохраняется только в `localStorage` и пропадает на соседнем компьютере!
   - Техническому специалисту/сисадмину клиники нужно подключить ККТ АТОЛ на конкретном ПК регистратуры, визиограф Vatech в Кабинете 2, ввести собственный API-ключ Gemini/Yandex SpeechKit/СБП без ковыряния `.env` на сервере, клонировать настройки эталонного филиала на новый филиал и увидеть, кто вчера сломал права доступа администраторов — а система либо прячет это в `.env` (40+ переменных окружения!), либо смешивает локальные пути Windows `C:\Vatech` для всех компьютеров клиники в одной таблице.

### 0.2. Продуктовая доктрина DENTE: «Три Скорости Настройки» (Auto ↔ Semi-Auto ↔ Pro/IT)

Каждый узел онбординга и конфигурации DENTE проектируется одновременно для **трёх психотипов пользователей**, не мешая им друг другу:

| Скорость / Уровень | Кто пользователь | Как работает система | Принцип визуального шума |
|---|---|---|---|
| **Скорость 1: АВТОПИЛОТ (Automatic)** | Соло-врач на аренде, обычная медсестра, новичок-администратор | Всё работает **из коробки** за счёт умных клинических дефолтов, автоподтяжки реквизитов юрлица по ИНН (`DaData/ФНС`), автообнаружения ККТ/принтеров/визиографов/LAN/старой CRM (Electron), стартового прайса по специализации и настройки всей клиники **одной фразой голосом или текстом через ИИ DENTA** (`configureClinicSetupTool` v2). | **0px технического шума**: никаких токенов, JSON, портов, `.env` и 23 вкладок на первом экране. |
| **Скорость 2: ПОЛУАВТОМАТ (Guided / Semi-Auto)** | Владелец, главврач, старший администратор, бухгалтер | Понятные короткие мини-мастера с пресетами («Соло», «Клиника 2–5 кресел», «Сеть»), визуальные карточки интеграций с **живой кнопкой «Проверить связь»** (и человеческим объяснением ошибки: не `ECONNREFUSED 192.168.1.50:5555`, а «Касса не отвечает по адресу 192.168.1.50 — проверьте питание и кабель сети»), ненавязчивый **Progressive Setup Checklist** для вторичных задач и **персональный 60-секундный онбординг** для каждой из 12 ролей. | Только релевантные текущему масштабу и роли разделы; **1 Primary CTA** на экран; автосохранение или явная плавающая полоса сохранения с индикатором «Сохранено в БД». |
| **Скорость 3: РУЧНОЙ КОНТРОЛЬ & IT-ADMIN POWER MODE** | Сисадмин клиники, ИТ-директор сети, технически подкованный главврач / power-user | Ощущение **Linear + macOS System Settings + VS Code Settings**: мгновенный поиск по **каждой** отдельной настройке (внутри Настроек и прямо из `Ctrl+K`), прозрачная **4-уровневая иерархия скоупов** (`Организация → Филиал → Конкретный ПК/Кабинет → Личный профиль`) с индикатором «Унаследовано / Переопределено», выделенный **IT / Power-User режим** (переключатель скрыт по умолчанию и доступен только `owner`/`system_admin`/`head_doctor`!), экспорт/импорт **JSON/YAML-конфига** с превью diff для клонирования филиала, **журнал изменений настроек с быстрым Undo/Rollback**, шифрованный сейф секретов без ручного `.env`, живая диагностика БД/пула/HDD/DLQ/вебхуков/ККТ/LAN/LLM-квот и сбор **обезличенного отчёта поддержки (`Support Bundle`)**. | **Скрыт по умолчанию** (`0px` шума для врача и регистратора); включается 1 тумблером или хоткеем `Ctrl+Shift+I` в Настройках для ролей с правами. |

### 0.3. Пять железных инвариантов стыковки с глобальной архитектурой DENTE v2

1. **Никакой «локальной амнезии» (`Zero localStorage-Only Settings`):** любая организационная, филиальная, ролевая или клиническая настройка ОБЯЗАНА персистироваться в PostgreSQL 18 (через `clinic_settings_v2` / профильные таблицы), а настройки конкретного физического ПК — в `workstation_profiles` (+ локальный кэш Electron `workstation.json`). Потёмкинские сторы вроде `deepClinicalSettingsStore.ts` (шлёт `{}` и хранит всё в `localStorage`) ликвидируются полностью.
2. **Единый источник правды (`Declarative Settings Registry`):** метаданные каждой настройки (ключ, Zod-схема, дефолт, допустимый скоуп, уровень сложности, требуемое право RBAC, видимость по `ClinicMode`, синонимы для русского поиска, обработчик живого теста) объявляются **один раз** в `@dental/shared`. Из одного реестра автоматически строятся: поиск в Настройках, поиск в `Ctrl+K`, валидация API, аудит-лог, JSON-экспорт/импорт филиала и подсказки ИИ DENTA.
3. **Строгая привязка к UI Kit (`components/ui/`) и Data Layer v2 (`FRONTEND` F1–F2):** новые экраны онбординга и 9 консолидированных разделов Настроек строятся строго на `ResponsiveModalSurface`, `DenteButton`, `DenteInput`, `DenteSegmented`, `@tanstack/react-query` (`useClinicQuery` / `useClinicMutation`) — без `useSettingsStore()` без селекторов, без `framer-motion` в корне настроек и без 89 разрозненных неслойных CSS-файлов.
4. **Безопасность 152-ФЗ и отказ от `.env`-зависимости (`BACKEND` B5–B7):** секреты интеграций клиники хранятся в БД в таблице `clinic_encrypted_secrets` (AES-256-GCM с версионируемым `KeyRing` `v1:<kid>:...`, на локальном Electron `.exe` мастер-ключ защищён Windows DPAPI `electron.safeStorage`), никогда не отдаются на фронт в открытом виде (только маска `••••1234` + `configuredAt` + кнопка `Проверить связь`), а браузерный ввод `x-dente-admin-secret` выжигается навсегда.
5. **Бесшовный стык с Omni-Migrator 2.0 (`M1–M6`):** переезд из старой CRM (IDENT, Dental4Windows, StomX, 1С, Excel) встроен прямо в стартовый онбординг как равноправный путь «У меня уже есть база» и в Раздел 8 Настроек («Импорт, Бэкапы и Данные») вместо 4 конкурирующих legacy-панелей импорта.

---

## РАЗДЕЛ 1. ТОТАЛЬНЫЙ ИНСТРУМЕНТАЛЬНЫЙ РЕНТГЕН ТЕКУЩЕГО КОДА ОНБОРДИНГА И НАСТРОЕК (AS-IS)

### 1.1. Количественная перепись всей подсистемы на диске (`01.12.2026`)

| Слой / Директория | Файлов всего (Прод / Тесты) | CSS-файлов / Строк CSS | Всего строк | Главный структурный диагноз |
|---|---:|---:|---:|---|
| `apps/web/src/components/settings/**` | **652** (617 / 35) | **89** (8 916L) | **~70 400** | **Экстремальный микро-шредер + дубли:** 461 из 617 прод-файлов (74.7%) имеют размер `<= 120L` (`72` файла `<= 40L`, `389` файлов `41–120L`), плюс 111 файлов на один только `telegram/` и 64 файла на разрозненные импорты! |
| `apps/web/src/views/settingsView/**` + `SettingsView.tsx` | **20** (19 / 1) | 0 | **~1 580** | **4 параллельных UI-навигатора** (`doctor` / `admin` / `owner` / `all` + отдельный `MobileSettingsRootView`), 23 вкладки (18 свалены в `<details>`), 0 поиска на ПК, сломанная фильтрация по 12 ролям. |
| `apps/web/src/components/onboarding/**` + `store/onboardingStore.ts` + `hooks/domains/useOnboardingLogic.ts` + `TopBarOnboardingStrips.tsx` | **33** (25 / 8) | 10+ | **~5 900** | **Два конкурирующих мастера и два стора:** 8-шаговый `OnboardingWizardModal` (10+ кнопок на экране!) прячет внутри себя 3-шаговый `RapidLaunchWizard`; `Step3` игнорирует выбранные галочки услуг и врёт про успех при сбое. |
| `components/workspace/trainingTour*` + `tutorial/` + `guidance/` + `help/` | **42** (41 / 1) | 0 | **~7 350** | Сильный движок прожектора (`SpotlightOverlay`) и 13 иллюстрированных гайдов, но только **3 трека** (из 12 ролей), хранение в `localStorage`, отключено на `<= 768px`, нет «Учебной карточки». |
| `apps/api/src/routes/settings/**`, `onboarding/`, `staff/`, `workspaceProfileRoutes/`, `hardware.ts`, `lanNetwork.ts`, `systemRoutes/` | **45+** | — | **~7 800** | Бэкенд-роуты переведены на `routeFactories` (`tenantTxSelfManaged`), но `clinicProfileRoutes` имеет 8 дублей-алиасов, секреты размазаны по `.env` (40+ vars) и открытым `text`-колонкам, нет таблицы `clinic_settings_v2` и `workstation_profiles`. |
| `apps/api/src/ai/dentalTools/databaseModules/` (`configureClinicSetupTool.ts` + `clinicSetupProvisioner.ts`) | **4** (+ тесты) | — | **~278** | **Рабочий прототип с 5 критическими багами:** перезатирает `workspaceFeatureFlags` чужими ключами (ломая `onboardingCompleted`!), пишет legacy `*Rub` без `*Kopecks`, не привязан к стартовому мастеру. |
| `electron/` (`preload.cjs`, `ipcHandlers.cjs`, `src/*.cjs`) | **27** (23 / 4) | — | **~5 100** | Зрелая 16-модульная архитектура, но **12 IPC-каналов автодетекта железа** из `ipcHandlers.cjs:79-90` не проброшены в `preload.cjs`; нет `safeStorage` и локального `workstation.json`. |

### 1.2. Разложение 652 файлов `apps/web/src/components/settings/**` по подпапкам (почему их 652?)

| Кластер / Подпапки | Файлов | Строк | В чём причина раздувания (инструментальный факт) |
|---|---:|---:|---|
| **Мессенджеры и боты:** `telegram/` (111, 39 CSS!), `whatsapp/` (13), `messengers/` (3), `messengersStyles/` (10 CSS), `messageTemplatesStyles/` (10 CSS), `templates/` (6) + 5 корневых файлов (`VkIntegrationHub` 627L, `MaxSettingsPanel` 474L, `SettingsMessengersTab` 323L, `SettingsTelegramTab` 109L, `MessengerRoutingRules` 193L) | **163** | **~21 200** | Один только Telegram-конструктор нарезан на **111 файлов** (включая 39 отдельных CSS-файлов и собственный 530L `useBotOnboardingState.ts`), плюс дублирующие фасады `SettingsTelegramTab` / `SettingsMessengersTab` и 3 разных стиля для VK/WA/Max. |
| **Корень `components/settings/`** (84 файла, 11 CSS) | **84** | **15 839** | Свалка фасадов, хелперов, CSS и крупных вкладок (`SettingsRulesTab` 663L, `VkIntegrationHub` 627L, `SettingsProtocolsTab` 516L, `OwnerSettingsSection` 479L, `MaxSettingsPanel` 474L, `SettingsImportsTab` 460L, `SettingsAiTab` 386L, `OfflineBackupVaultPanel` 384L). |
| **Импорт и Миграция:** `imports/` (38), `migration/` (6), `migrationModules/` (4), `migrationStyles/` (10 CSS), `pricesAiImport/` (6) + `SettingsImportsTab` + `MigrationWizard` | **66** | **~12 700** | **Три конкурирующие системы миграции** на одном экране (подтверждено в `UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md`), 58+ legacy-файлов подлежат замене единым Omni-Migrator 2.0. |
| **Клиника, Филиалы, Кресла, Прайс:** `clinic/` (46), `clinicTabModules/` (3), `pricesTab/` (19, 9 CSS), `sources/` (18), `booking/` (4), `owner/` (10), `admin/` (7) | **107** | **~12 600** | `clinic/` раздроблен на 46 микро-файлов; `OwnerSettingsSection` (479L) и `AdminSettingsSection` дублируют обёртки вокруг тех же вкладок, что и `SettingsTabRenderer`. |
| **Оборудование и КЛКТ:** `hardware/` (42), `cbct/` (12) | **54** | **~3 903** | Чрезмерное дробление карточек оборудования (средний размер файла — 72 строки); при этом на бэкенде нет привязки к `workstationId`. |
| **Клинические пресеты врача и «Автономия»:** `doctor/` (26), `doctorClinical/` (9), `doctorClinicalConstants/` (8), `deepClinicalModules/` (3) | **46** | **~3 620** | 4 пересекающиеся папки для настроек врача; внутри `doctor/` лежит запрещённый Мандатом 8y файл-сирота `DoctorAnesthesiaToxicityCalculator.tsx`; `deepClinicalModules/` подключён к потёмкинскому `localStorage`-стору! |
| **Персонал, Роли, Права, ЗП:** `staff/` (18), `roleMatrix/` (10), `access/` (5), `commissionsModules/` (5), `snils/` (5), `profile/` (6) + 5 корневых файлов | **54** | **~5 700** | Разделены на 4 вкладки (`staff`, `access`, `commissions`, `profile`), при этом в `roleMatrix` на UI описано только 4 базовых роли (9 в справочнике, 0 для `marketer`/`lab_technician`/`system_admin`). |
| **Мобильные настройки:** `mobile/` (29) | **29** | **2 227** | Полноценный Apple HIG реализован только для `root`, `prices` и `staff`; остальные 20 вкладок падают в десктопный `<SettingsTabRenderer />`. |
| **Бэкапы, Аудит, ДМС, ИИ, Прочее:** `backup/` (6), `backupVaultModules/` (9), `audit/` (1), `auditModules/` (6), `insurance/` (1), `insuranceModules/` (7), `ai/` (8), `workflows/` (2), `integrations/` (1), `helpers/` (5), `__tests__/` (20) | **66** | **~11 700** | Бэкапы разнесены по 2 папкам (`backup/` + `backupVaultModules/`) и монтируются в **3 разных вкладках** (`imports`, `backup`, `access`); аудит рендерится дважды подряд (`AuditLogsPanel` + `SettingsAuditTab`). |

### 1.3. Честный триаж: что `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`

По доктрине T.A.R.S. и Мандату 8ak запрещено сносить зрелую работающую логику. Инструментально верифицированы и сохраняются как фундамент v2:
1. **`apps/web/src/components/onboarding/RapidLaunchWizard.tsx` + `Step1ClinicProfile.tsx` + `Step2ChairsSchedule.tsx` + `Step3StarterPricelist.tsx`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: правильный 3-шаговый скелет, авто-подбор названия кабинета по фамилии соло-врача (`getDoctorDefaultClinicName`), нормализация телефона, выбор режима и кресел. Требует лечения 4 конкретных багов (см. §1.4) и вывода на первый уровень вместо 8-шагового монстра.
2. **`apps/web/src/lib/clinicCapabilities.ts` + `apps/api/src/routes/workspaceProfileRoutes/*`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: строгий вывод `ClinicMode` из Zod-схемы `@dental/shared`, реальное чтение/запись `organizations.workspace_feature_flags` через `defineTenantQuery`/`defineTenantMutation` в PG18 (устаревшие комментарии в `clinicCapabilities.ts:68-71` и `useWorkspaceProfile.ts:170-177` о «захардкоженном GET» нужно просто актуализировать).
3. **`apps/api/src/services/imports/smartImportsClinicLookup.ts` (`POST /api/imports/smart/clinic-public-lookup`)** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: готовый серверный поиск и санитизация реквизитов клиники по ИНН/ОГРН/публичным источникам. Нужно подключить прямо в Шаг 1 онбординга!
4. **`apps/api/src/routes/settings/staff/commissionAndAuthorityRoutes.ts:270-354` (`GET/PUT /api/settings/role-matrix`) + `GranularRoleMatrixView.tsx`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: реальное сохранение `roleMatrixOverrides` в PG18 с `invalidateRoleMatrixCache(orgId)`. Нужно расширить с 4/9 ролей до всех **12 ролей** и интегрировать в `unifiedAuthPerimeter` с `PG NOTIFY` между репликами.
5. **`apps/api/src/routes/hardware.ts` + `apps/api/src/services/hardwareDiscoveryService.ts` + `apps/api/src/db/schema/hardware.ts`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: реальные TCP-пробы принтеров, проверка датчиков визиографов, персистентность в PG18 `clinic_hardware_devices`. Нужно добавить скоуп `workstation_id` + `clinic_id`.
6. **`apps/web/src/components/tutorial/SpotlightOverlay.tsx` + `PulsingHaloAnchor.tsx` + `components/workspace/trainingTour*` + `components/help/clinicalHelpCatalog.ts`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: зрелый движок интерактивных подсказок и 13 иллюстрированных гайдов. Нужно перенести прогресс в БД (`user_onboarding_progress`), расширить с 3 до 12 ролевых треков и включить на мобильных/планшетах.
7. **`electron/src/*.cjs` (16 модулей)** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: чистый loopback HTTP, честный TCP-фрейминг ККТ АТОЛ/Штрих-М, TWAIN/WIA/HotFolder, LAN UDP/mDNS, `dentalHardwareCatalog.cjs`. Нужно пробросить 12 уже написанных IPC-каналов в `preload.cjs`, добавить `safeStorage` и `workstation.json`.

### 1.4. Реестр 16 доказанных архитектурных разрывов и дефектов (`[ФАЙЛ:СТРОКА]`)

| ID | Приоритет | Класс проблемы | Доказательство в живом коде `[ФАЙЛ:СТРОКА]` | Реальное влияние на клинику |
|---|---|---|---|---|
| **GAP-01** | **P0** | Потёмкинское сохранение настроек в `localStorage` (не доходит до PG18!) | `apps/web/src/store/deepClinicalSettingsStore.ts:199-247` — `saveToServer()` шлёт `PUT /api/settings/clinic/profile` с **`body: JSON.stringify({})`** и запрещённым `denteAdminSecretRequestHeaders`, а затем рисует зелёный тост `"Расширенные клинические настройки сохранены"`. | 20 критических правил клиники (скидка врача, автосписание, софт-овердрафт, интерком, шаблон ИДС) исчезают на другом ПК или при очистке браузера. В `NETWORK_CLINIC_DEEP_SETTINGS:143-148` к тому же зашиты блокировки (`allowSoftNegativeStock: false`), нарушающие Мандаты 8e/8v. |
| **GAP-02** | **P0** | Баг ИИ-провижинера: затирание `workspaceFeatureFlags` и 0 копеек | `apps/api/src/ai/dentalTools/databaseModules/configureClinicSetupTool.ts:55` перезаписывает `organizations.workspaceFeatureFlags` объектом `{ schedule: true, emr: true, ... }` — уничтожая реальные ключи `onboardingCompleted`, `hasPayrollModule` и др.! `clinicSetupProvisioner.ts:70,82` пишет только legacy `priceRub`/`basePriceRub` без `*Kopecks`, генерит фейковый `ATOL-...`, дублирует кресла при повторе и создаёт врачей без PIN/пароля. | После «настройки клиники через ИИ» пользователя снова выкидывает в мастер онбординга, у услуг в копеечной кассе риск нулевой цены, а созданные врачи не могут войти в систему. |
| **GAP-03** | **P0** | Раздвоение мастеров онбординга + обман на Шаге 3 прайса | `OnboardingWizardModal.tsx:109-239` (8 шагов, 10+ кнопок на 1 экране) прячет внутри себя `RapidLaunchWizard.tsx:1-297`. В `onboardingStore.ts:306-361` `seedStarterPricelist()` игнорирует галочки `selectedServiceCodes` (шлёт `{ replace: false }`) и при отказе API **врёт** `seedStatus: "seeded" / success: true`! `Step3StarterPricelist.tsx:203` светит `(150 000 коп)` и коды `804н`; `RapidLaunchWizard.tsx:99-102` по `Escape` навсегда шлёт `/api/onboarding/skip`. | Новичок в первые 60 секунд видит кнопочную свалку; снятые галочки услуг всё равно грузятся; случайный `Esc` отменяет настройку навсегда; телефон по умолчанию — фейк `+7 (999) 000-00-00` (`onboardingStore.ts:77`). |
| **GAP-04** | **P0** | 40+ секретов и параметров клиники зашиты в `.env` или лежат в открытом `text` в БД | `process.env` скан `apps/api/src`: `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `SBERBANK_SECRET_KEY`, `MANGO_API_KEY`, `UIS_API_KEY`, `ZADARMA_API_KEY`, `ASTERISK_AMI_SECRET`, `VK_CONFIRMATION_TOKEN`, `CRPT_API_KEY`, `MDLP_CLIENT_TOKEN`, `S3_ACCESS_KEY_ID`, `KKT_FN_SERIAL`, `PROXY_URL`. В `apps/api/src/db/schema/auth.ts:65-67,157` секреты `sberbankWebhookSecret`, `sbpWebhookSecret`, `sberPosWebhookSecret`, `yandexCalendarToken` лежат в БД открытым текстом без AES-256-GCM + `kid`. | Владелец/сисадмин не может подключить АТС, ИИ-ключи, эквайринг, S3 или прокси из UI без доступа к файлу `.env` и рестарта сервера; при утечке дампа БД секреты скомпрометированы. |
| **GAP-05** | **P0** | Отсутствие скоупа «Конкретный ПК / Кабинет» (`workstation_id`) для железа | `apps/api/src/db/schema/hardware.ts:20-54` (`clinic_hardware_devices`) имеет только `organizationId` — нет `clinicId` и `workstationId`. `apps/web/src/hooks/useHardwareSettings.ts:87-111` втихую шлёт весь массив `devices` целиком в `/api/hardware/devices/sync`. | Настройка COM-порта ККТ на ресепшене перетирает или утекает на ПК врача в Кабинете 2; путь `C:\Vatech\EzDent` Кабинета 1 мешает Кабинету 3 и MacBook владельца. |
| **GAP-06** | **P0** | Контрактный разрыв Electron IPC: 12 готовых каналов не проброшены в `preload.cjs` | `electron/src/ipcHandlers.cjs:79-90` регистрирует `dente:detect-dental-hardware`, `dente:get-dental-hardware-presets`, `dente:launch-slida-export`, `dente:launch-vdds-export`, `dente:launch-cli-bridge`, `dente:parse-slida-response`, `dente:parse-vdds-response` и др., но в `electron/preload.cjs:26-80` их нет! Нет и нативного диалога выбора папки (`showOpenDialog`) и IPC для `workstation.json` / `safeStorage`. | Автообнаружение визиографов/КТ-вьюеров и протоколов SLIDA/VDDS в Electron фактически отрезано от UI настроек и онбординга. |
| **GAP-07** | **P1** | Отсутствие поиска по настройкам на ПК + 4 параллельные навигации + 18 вкладок в одном спойлере | `SettingsDesktopLayout.tsx:76-90` (0 поиска, `framer-motion` в корне, 4 режима `doctor/admin/owner/all`), `SettingsNavigationSidebar.tsx:66-104` (5 вкладок + свалка `Дополнительные параметры (18)`), дубль массива `settingsTabs` в `uiPreferencesConstants.ts:139` и `routeUtils.ts:218`. | На ПК невозможно найти нужную настройку (даже «Мой профиль», «ИИ» и «Бэкап» спрятаны внутри 18-пунктного спойлера), а `Ctrl+K` не индексирует отдельные параметры. |
| **GAP-08** | **P1** | Сломанная RBAC-фильтрация вкладок Настроек и 4/9 ролей вместо 12 | `views/settingsView/index.tsx:33,40-45` открывает режим `"all"` всем подряд и фильтрует только `role === "doctor"` (скрывая лишь `telegram`!); `SettingsNavigationMenu.tsx:52-105` показывает переключатель `[Врач | Администратор | Владелец | Все]` любому сотруднику! `roleMatrixConstants.ts:12-32` не содержит `marketer`, `lab_technician`, `system_admin` и содержит `&` (`Расписание & Касса`). | Ассистент, регистратор или маркетолог видит все вкладки владельца (аудит, комиссии, бэкап, ДМС) до получения 403 при клике; матрица прав не покрывает 3 из 12 канонических ролей. |
| **GAP-09** | **P1** | Вкладка «ИИ» без настроек ИИ + раздвоение с `CopilotStudioModal` | `SettingsAiTab.tsx:110-384` показывает только read-only статус речи и тестовую песочницу. Нет переключателя 152-ФЗ (`disabled/rf_only/anonymized_cloud`), нет BYOK-ключей, нет выбора приоритета STT, нет настройки уровня доверия и квот (часть настроек ИИ зарыта в `components/copilot/settings/CopilotSettingsMemoryTab.tsx`). | Клиника не может настроить приватность 152-ФЗ, подключить собственный ключ Gemini/YandexGPT/SpeechKit или ограничить расход ИИ из Настроек. |
| **GAP-10** | **P1** | Хаос вкладок: бэкапы в 3 местах, аудит дважды, `SettingsSecurityAndBackupTab` с ручным `adminSecret` | `SettingsOperationsTabContent.tsx:62,84,92-93` кладёт `OfflineBackupVaultPanel` в `imports`, `SettingsAuditTab` в `backup` и `AuditLogsPanel + SettingsAuditTab` в `audit`; `SettingsAdminTabContent.tsx:54` кладёт `SettingsSecurityAndBackupTab` (ручной ввод `x-dente-admin-secret`!) в `access`; строка `(legacy)` (`:68`) торчит в боевом UI. | Администратор не понимает, где настраиваются резервные копии, видит два разных аудита на одной странице и пугается запроса «секрета администратора». |
| **GAP-11** | **P1** | Нет персонального онбординга для новых сотрудников и нет «Учебной карточки» | `routes/onboarding/index.ts:118` хранит один флаг `onboardingCompleted` на всю `organization`; `trainingTourModules/questCatalogTracks.ts:2-36` имеет только 3 трека, хранится в `localStorage` и выключен на `<= 768px` (`DoctorClinicalTrainingTourView.tsx:12`). | Новый врач или регистратор, пришедший через месяц работы клиники, не получает никакого 60-секундного ввода и боится тренироваться на реальных пациентах. |
| **GAP-12** | **P1** | Отсутствует управление филиалами, брендингом бланков и реквизитами обособленных подразделений в UI | `apps/api/src/db/schema/auth.ts:76-96` и `branchesRoutes.ts:19-35`: у филиала `clinics` только 4 поля (`name`, `address`, `phone`, `timezone` с дефолтом `"Europe/Samara"`). В `SettingsClinicTab.tsx` вообще нет CRUD филиалов, загрузки логотипа/печати/подписи, нет `KPP`/`license_annex` филиала, а `hideScalePresets` по умолчанию `true` (`:153`)! | Сетевая клиника не может задать разный КПП/адрес лицензии/телефон/шапку бланков для разных филиалов и не может клонировать настройки филиала. |
| **GAP-13** | **P1** | Несогласованные паттерны сохранения и 0 истории/отката настроек | Часть вкладок — автосейв без обратной связи (`useHardwareSettings.ts`), часть — кнопка «Сохранить» (`SettingsClinicTab`), часть — `localStorage` (`artSettings` в `SettingsClinicTab.tsx:104-120` с пустым `catch {}`!), часть — `uiPreferences` с 409 optimistic lock (`uiPreferencesRoutes.ts:96`). Нет `settings_audit_log` со старым/новым значением и кнопкой Undo. | Если кто-то случайно сломал график, права доступа или ставки комиссий — невозможно увидеть, что именно изменилось, и быстро откатить. |
| **GAP-14** | **P2** | Мобильный UX Настроек (`390×844`) поломан для 20 из 23 вкладок | `MobileSettingsViewWrapper.tsx:49-99` имеет нативный Apple HIG только для `root`, `prices`, `staff`; остальные 20 вкладок (клиника, оборудование, права, мессенджеры, протоколы, ИИ) пробрасываются в десктопный `<SettingsTabRenderer />` с широкими таблицами и `text-[var(--teal)]` (`:74`). | Владелец или врач со смартфона/планшета получает разъехавшиеся формы почти в каждом разделе настроек. |
| **GAP-15** | **P2** | Микро-шредер `components/settings/` (652 файла, 89 CSS) и 8 дублей API-алиасов | `clinicProfileRoutes.ts:240-247` регистрирует 8 алиасов одного хэндлера (`PUT/PATCH/POST` × 3 пути); `components/settings/telegram/` = 111 файлов (39 CSS); `doctor/` хранит запрещённый `DoctorAnesthesiaToxicityCalculator.tsx`; `SettingsView/index.tsx:29` подписывается на весь `useSettingsStore()` без селектора. | Чанк `SettingsView-*.js` весит **`1.3 МБ`** (`FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md` §3.1.2), любая правка настроек превращается в квест по 652 файлам. |
| **GAP-16** | **P2** | Отсутствие IT-Admin / Power-User консоли и живой самодиагностики | `systemRoutes/` отдаёт только `/api/system/local-bridges/*` и `/api/system/persistence/*` (под сломанным `requireSuperadmin`, где любой `owner` может пройти при отсутствии секрета). Нет UI для диагностики БД/пула/HDD/DLQ всех 7 очередей, вебхуков Replay, JSON-клонирования филиала, Feature Flags и быстрого экспорта Support Bundle. ИТ-специалист клиники не имеет нормальной консоли управления и диагностики, вынужден лезть в консоль сервера и логи руками. |

---

## РАЗДЕЛ 2. АРХИТЕКТУРА ОНБОРДИНГА НОВОГО ПОКОЛЕНИЯ («ОТ 0 ДО ПЕРВОГО ПРИЁМА ЗА 3 МИНУТЫ»)

### 2.1. Целевая воронка: три скорости старта без единой стены бюрократии

Мы полностью сносим 8-шаговый `OnboardingWizardModal.tsx` (10+ кнопок на одном экране) и дублирующий `useOnboardingLogic.ts` (464L), оставляя **ровно один** адаптивный мастер `ClinicLaunchWizard` (эволюция здорового ядра `RapidLaunchWizard.tsx` поверх примитива `ResponsiveModalSurface` из `FRONTEND` F2-B).

```mermaid
flowchart TD
    START["Первый вход владельца / первого пользователя"] --> FORK{"Экран 0: Умная развилка (5 сек)"}
    FORK -->|"Автопилот / Быстрый запуск"| SCALE["Шаг 1: Масштаб + ИНН-автоподбор + Специализация<br/>(или 1 фраза голосом/текстом для ИИ DENTA)"]
    FORK -->|"У меня уже есть база (IDENT / StomX / Excel)"| MIG["Omni-Migrator 2.0<br/>(Electron автодетект локальных БД или дропзона)"]
    FORK -->|"Начать сразу без настройки"| INSTANT["Мгновенный вход с умными дефолтами<br/>(Кабинет доктора · 1 кресло · 20 услуг)"]

    SCALE -->|"Ветка AI-Setup"| AI_PREV["configureClinicSetupTool v2:<br/>Живое превью плана настройки + кнопка 'Применить'"]
    SCALE -->|"Ветка Solo (1 кресло)"| SOLO_S2["Шаг 2 (свёрнут в 1 карточку):<br/>Кресло 1 · 09:00–20:00 · 30 мин<br/>+ тихий скан ККТ/принтера/визиографа в Electron"]
    SCALE -->|"Ветка Small (2–5) / Network (6+)"| CLINIC_S2["Шаг 2: Кресла, График, Быстрое добавление команды<br/>(ФИО + роль + PIN/ссылка) + Electron скан железа/LAN"]

    SOLO_S2 --> S3["Шаг 3: Модульный стартовый прайс по специализации<br/>(цены редактируются inline · честно сохраняются в PG18)"]
    CLINIC_S2 --> S3
    AI_PREV --> DONE
    MIG --> DONE
    S3 --> DONE["Готово! 1 Primary CTA: 'Записать первого пациента'<br/>+ Secondary: 'Потренироваться на учебной карточке'"]
    INSTANT --> CHECKLIST
    DONE --> CHECKLIST["Тихий Progressive Setup Checklist в Настройках<br/>(0px шума в Расписании и Приёме)"]
```

### 2.2. Детальная спецификация каждого этапа стартового онбординга клиники

#### Экран 0 — Умная развилка «Как вы хотите начать?» (0 перегрузки)
- **Не модалка-капкан:** клавиша `Escape` или `[X]` **сворачивает** мастер в режим «Продолжить позже» (выставляя локальное сворачивание, НЕ отправляя необратимый `POST /api/onboarding/skip`, пока пользователь явно не нажмёт «Больше не показывать мастер»!).
- **Три ясных равноправных пути** (карточки без градиентов и светофоров, ровно 1 Primary CTA):
  1. **«Настроить новую клинику (1–3 мин)»** (Primary) — переход к Шагу 1. Внизу карточки — компактная строка **«Настроить по фото двери / прайсу / голосом через ИИ DENTA»** (открывает встроенное поле, микрофон и дропзону прямо внутри мастера → вызывает `setup_clinic_from_artifacts` из Контура `C1`, прогоняя через `ModelManifestV2` + `Sealed AI Gateway Relay` и EXIF-зачистку; в офлайне умеет принимать готовые локальные On-Demand STT веса `GigaAM v3` / `sherpa-onnx` / `Apple Speech`, а при полном обрыве сети честно предлагает выбор готового пресета прайса без зависания!).
  2. **«Перенести базу из другой CRM или Excel»** (Secondary) — прямой вход в Omni-Migrator 2.0 (`UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md`). В Electron `.exe` фоновый `detectLocalLegacyCrms()` заранее проверяет типичные пути IDENT, Dental4Windows, StomX, 1С и, если база найдена, подсвечивает чип: `Найдена база IDENT на этом ПК`.
  3. **«Пропустить и открыть расписание сразу»** (Ghost) — мгновенно инициализирует безопасные дефолты (пустой телефон `""`, а не фейк `+7 (999) 000-00-00`, название `Кабинет доктора <Фамилия>`, 1 кресло, `09:00–20:00`) и открывает расписание.
- **Тихое поле партнёрского промокода / реферала (`Есть код от коллеги или дилера?`):** свёрнутая в 1 строку ссылка под карточками Screen 0 (без визуального шума); при вводе привязывает регистрацию к `b2b_clinic_referrals` (`GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md`) и автоматически активирует стартовую скидку `-20%` на первый год / бонусный месяц клинике-рекомендателю.

#### Автопилот одной фразой: апгрейд `configureClinicSetupTool` v2
Чтобы нетехнический владелец мог буквально продиктовать параметры своей клиники:
> *«Клиника ДентЛайн в Самаре, ИНН 6316000001, 3 кресла — терапия, хирургия и ортопедия, работаем с 9 до 21 без выходных, врачи Иванов терапевт и Петрова хирург, администратор Ольга, подключи средний прайс»*
- **Обязательные архитектурные правки `configureClinicSetupTool.ts` + `clinicSetupProvisioner.ts` (закрытие GAP-02):**
  1. **Двухфазный Preview-and-Apply в UI мастера:** ИИ возвращает структурированный `ClinicSetupPlanPreview` (карточка: профиль + реквизиты из ИНН, список кресел, список сотрудников с автогенерацией одноразовых PIN/ссылок-приглашений, график, выбранные пакеты прайса, настройки кассы). Пользователь может поправить любое поле прямо в превью и нажать **1 Primary CTA «Применить настройку»**.
  2. **Запрет перезатирания `workspaceFeatureFlags`:** вместо разрушительного `{ schedule: true, emr: true, ... }` (`configureClinicSetupTool.ts:55`) делать merge канонического `WorkspaceFeatureFlags` + `onboardingCompleted: true` + `clinicMode` через единый сервис `ClinicSettingsEngine`.
  3. **Только `*Kopecks` `BIGINT`:** `provisionInitialServices` пишет `basePriceKopecks` / `priceKopecks` / `salaryPriceKopecks` (никаких `priceRub` и `balanceRub: 0`!).
  4. **Идемпотентность без дублей:** кресла, врачи, смены (генерация на 30 дней вперёд, а не на 7) и услуги вставляются через `ON CONFLICT DO NOTHING` / проверку по имени, без фейкового `ATOL-${Date.now()}` (если ККТ не обнаружена физически, `kkmActive: false`, `kkmSerialNumber: null`).
  5. **Реальный вход для созданных сотрудников:** для каждого созданного врача/админа генерируется одноразовая ссылка-приглашение (`user_invitations`) или временный 4-значный PIN, который сразу показывается владельцу карточкой «Передать сотрудникам (Копировать / WhatsApp / Печать памятки)».

#### Шаг 1 (30 сек) — Масштаб + ИНН-автоподбор + Специализация
- **Выбор масштаба (`radio` из 3 чётких карточек вместо 4 запутанных):**
  - `Соло-врач (1 кресло)` (`solo_doctor`) — сам себе врач, регистратор и кассир; скрыты лиды, расчёт ЗП штата, филиалы, ассистенты, кураторы.
  - `Клиника (2–5 кресел)` (`small_clinic`) — врачи + ресепшен + касса + расчёт ЗП + склад.
  - `Центр / Сеть (6+ кресел)` (`network_clinic`) — филиалы, ЗТЛ, кураторы, ДМС, маркетинг, ЕГИСЗ/МДЛП.
  *(Режим `one_chair` остаётся в БД для обратной совместимости, но в мастере не плодит четвёртую дублирующую карточку — при 1 кресле с ассистентом включается 1 тумблером «Работаю с ассистентом / администратором».)*
- **Умное поле «Название или ИНН клиники» (Автозаполнение через готовый `POST /api/imports/smart/clinic-public-lookup`):**
  - Если пользователь ввёл 10 или 12 цифр ИНН (или нажал «Найти по ИНН» рядом с полем) — в фоне за 300–600 мс подтягиваются официальное название, ОГРН, КПП, юридический адрес, ФИО руководителя и **автоматически определяется часовой пояс** по региону!
  - Поле ИНН **строго необязательно**: если врач ввёл просто «Кабинет доктора Смирновой», мастер пускает дальше без единого предупреждения.
- **Чипы специализаций** (влияют на стартовый прайс Шага 3 и набор шаблонов ЭМК): `Терапия` (вкл. по умолчанию), `Гигиена` (вкл.), `Хирургия и имплантация`, `Ортопедия`, `Ортодонтия`, `Детская стоматология`, `Пародонтология`.

#### Шаг 2 (45 сек) — Оснащение, График, Команда и Автодетект Железа (адаптивно по масштабу!)
- **Ветка `Соло-врач`:** 1 компактная строка без лишней возни — `Кресло 1 · Пн–Сб 09:00–20:00 · стандартный приём 30 мин` с кнопкой «Изменить график».
- **Ветка `Клиника / Сеть`:**
  - Список кресел (быстрый `+ Добавить кресло` с выбором специализации).
  - Быстрый блок «Кто работает в клинике?» (опционально, 0 блокировок): 1 строка добавления `ФИО + Роль + [Добавить]` → сразу формирует приглашение/PIN.
- **Автообнаружение железа и сети (только внутри Electron Desktop `.exe`, `0px` в браузере):**
  - При открытии Шага 2 параллельно и неблокирующе вызываются IPC `detectDentalHardware()`, `listPrinters()`, `listSerialPorts()`, `discoverLanServers()`:
    - Если найдена другая работающая станция DENTE в локальной сети → мягкая карточка: *«В сети Wi-Fi найден главный компьютер клиники „Улыбка“ (`dente.local` / `192.168.1.10`). Подключиться к нему как рабочее место вместо создания новой базы?»* (мгновенное спаривание по PIN/QR со стабильным `dente.local` Origin против потери офлайн-черновиков при смене DHCP IP!).
    - Если найдены локальные устройства (принтер, ККТ АТОЛ/Штрих-М, папка визиографа Vatech/Sirona/Planmeca/Carestream) → карточка с чекбоксами *«Подключить найденное оборудование на этом ПК»* и сохранением в `workstation_profiles` + `clinic_hardware_devices(workstationId)`.

#### Шаг 3 (45 сек) — Живой стартовый прайс-лист (лечение GAP-03)
- **Честный контракт:** выбранные галочки `selectedServices` (включая **отредактированные пользователем прямо в таблице цены в рублях**!) передаются массивом в атомарный `POST /api/onboarding/complete` и пишутся в `service_catalog_items` строго в `BIGINT` `price_kopecks` / `base_price_kopecks`.
- **Чистый клинический UI (Мандаты 8x/8am):** полностью вырезаются строки `(150 000 коп)` (`Step3StarterPricelist.tsx:203`) и сырые коды `A01.07.001` в основном списке (код хранится в БД скрыто для 1С/ЕГИСЗ, но не мусорит перед глазами на старте).
- **Альтернатива с файлом:** кнопка «Загрузить свой прайс из Excel / Word / Фото» (открывает inline-дропзону Omni-Migrator 2.0 без потери прогресса Шагов 1–2).
- **Честная обработка сбоя:** при ошибке API запрещено ставить `seedStatus: "seeded"` — показывается честный баннер с кнопкой «Повторить сохранение».

### 2.3. Ненавязчивый Progressive Setup Checklist (вместо назойливой `TopBarOnboardingStrips`)

- **Удаляем** `TopBarOnboardingStrips.tsx` из верхней шапки рабочего места (экономим 56–72px вертикального бюджета по Мандату 8p!).
- Вместо баннеров — компактный виджет **«Запуск клиники: 3 из 8»** внутри Настроек (и скромная свёрнутая пилюля в самом низу сайдбара **только** для `owner` / `head_doctor` / `senior_admin` / `system_admin`, с кнопкой `Скрыть навсегда`).
- Статус каждого пункта вычисляется **автоматически из реальной БД** (`GET /api/onboarding/checklist`):

| Пункт чеклиста | Авто-критерий выполнения в PG18 | Скрыт в `solo_doctor`? | Прямая ссылка |
|---|---|:-:|---|
| 1. Профиль и прайс-лист клиники | `service_catalog_items.count > 0` и `clinics.name != ''` | Нет | Раздел 4 (Прайс) |
| 2. Юридические реквизиты и логотип для бланков | `organizations.inn IS NOT NULL` и `medical_license_number IS NOT NULL` | Нет | Раздел 2 (Клиника) |
| 3. Касса ККТ / СБП и чеки | `cash_boxes.kkm_active = true` или настроен СБП/Сбер | Нет | Раздел 5 (Финансы) |
| 4. Уведомления пациентам (Telegram / WhatsApp / SMS) | хотя бы 1 активный канал в `dente_*_bot_configs` / `communication_settings` | Нет | Раздел 7 (Связь) |
| 5. Команда, роли и ставки ЗП | `users.count > 1` и заданы ставки в `doctor_commissions` | **Да** (скрыт) | Раздел 3 (Команда) |
| 6. Автоматическое резервное копирование | настроен локальный сейф или облако в `clinic_settings_v2` | Нет | Раздел 9 (Бэкапы) |
| 7. Оборудование кабинета (визиограф / принтер) | `clinic_hardware_devices.count > 0` для текущего `workstationId` | Нет | Раздел 6 (Железо) |
| 8. Брендированное приложение (PWA/APK) и Онлайн-запись | активен `clinic_mobile_apps` или включён `OnlineBookingWidget` для сайта/Яндекс.Карт | Нет | Раздел 7 (Витрина/PWA) |

### 2.4. Персональный 60-секундный онбординг для всех 12 ролей + «Учебная карточка»

Когда **любой новый сотрудник** впервые входит в DENTE (неважно, в первый день работы клиники или через год), проверяется таблица `user_onboarding_progress(user_id)`. Он **никогда** не видит мастер настройки клиники — он видит персональную приветственную шторку своей роли («3 действия за 60 секунд») с двумя кнопками: **`Пройти на учебной карточке (60 сек)`** и `Я уже знаком с DENTE`.

#### Матрица первого входа, стартового экрана и 60-секундного тура всех 12 ролей

| № | Роль (`StaffRole`) | Стартовый экран по умолчанию | Что видит при первом входе (60-сек ролевой тур) | Что может настраивать сам |
|---|---|---|---|---|
| 1 | `owner` / `director` | Сводка клиники / Расписание | 1) Выбор масштаба + ИНН/прайс (`ClinicLaunchWizard`); 2) Проверка кассы и ставок ЗП; 3) Где включаются бэкапы и IT-режим. | **Абсолютно всё** (Разделы 1–9 + IT-Консоль). |
| 2 | `head_doctor` | Расписание / Клинический контроль | 1) Зубная формула + протоколы ЭМК; 2) Контроль планов лечения и качества карт; 3) Настройка клинических шаблонов и прайса. | Разделы 1, 2 (кроме реквизитов юрлица/ЭП), 3 (врачи/ассистенты), 4, 6, 8, 9 (аудит карт). |
| 3 | `senior_admin` | Расписание + Очередь стойки | 1) Быстрая запись за 5 сек (`Ctrl+K` / клик по слоту); 2) Касса, сплит-оплата, смена; 3) Лист ожидания, обзвон, расписание смен. | Разделы 1, 3 (стойка/график смен), 5 (только касса/смены, без P&L и чужих ЗП), 6 (стойка), 7 (связь/запись). |
| 4 | `admin` / `registrar` | Расписание (стойка) | 1) Запись пациента в 2 поля без ассистента; 2) Приём оплаты (нал/карта/СБП/депозит) и печать договора; 3) Тихий софтфон и лист ожидания. | Раздел 1 (свой профиль, звук, тема) + локальный принтер/ККТ стойки (только тест). **0 доступа к P&L, ЗП и RBAC!** |
| 5 | `doctor` | Мои приёмы сегодня (`Shift` / `Schedule`) | 1) Батч-выбор зубов на Wheeler 2.5D; 2) «Физиологическая норма» + голосовая диктовка Ассистента DENTA; 3) Смета/план, скидка врача и завершение приёма. | Раздел 1 (профиль, PIN, Яндекс.Календарь), Раздел 4 (свои макросы/пресеты `doctor_preferences`), Раздел 6 (визиограф своего кабинета), Раздел 8 (свой уровень доверия ассистента). |
| 6 | `assistant` | Расписание моего кабинета | 1) Список приёмов кабинета и подготовка; 2) Быстрая фотофиксация/загрузка снимка; 3) Пакетное закрытие стерилизации смены (за одно действие). | Только Раздел 1 (свой профиль, уведомления, интерком кабинета). |
| 7 | `senior_nurse` | Склад и Журналы ЦСО | 1) Приход накладной и контроль овердрафтов; 2) Пакетное ведение журналов автоклавирования/СанПиН; 3) Контроль нарядов ЗТЛ. | Раздел 1 + Раздел 4 (техкарты расхода BOM и пороги склада) + Раздел 7 (МДЛП, если включено). |
| 8 | `accountant` | Финансы и Кассовые смены | 1) Кассовые смены, сверка терминала и возвраты; 2) Табель ЗП врачей (IDENT-модель); 3) Выгрузка 1С CommerceML 2.09, реестры ДМС, справки НДФЛ. | Раздел 1 + Раздел 5 (СНО/ОФД, ставки ЗП, ДМС, реквизиты 1С) + Раздел 9 (финансовый аудит). |
| 9 | `curator` | Воронка планов лечения | 1) Презентация 3-х тарифов (`Эконом / Оптимум / Премиум`) пациенту; 2) Рассрочки и согласование этапов; 3) Задачи сопровождения и чаты. | Раздел 1 + Раздел 7 (шаблоны сообщений пациентам, если делегировано). |
| 10 | `marketer` | Лиды и Маркетинг | 1) Воронка обращений и источники; 2) Рассылки, реколлы и NPS; 3) Конверсия каналов *(без доступа к медкартам — ст. 13 323-ФЗ!)*. | Раздел 1 + Раздел 7 (источники лидов, UTM/коллтрекинг, отзывы, виджет онлайн-записи, шаблоны акций). |
| 11 | `lab_technician` | Наряды ЗТЛ | 1) Входящие наряды-заказы и расцветка VITA; 2) Смена этапов и прикрепление фото/STL; 3) Передача готовой работы в клинику. | Только Раздел 1 (свой профиль и уведомления по нарядам). |
| 12 | `system_admin` | Инженерная консоль / Железо | 1) Карта рабочих мест (ПК/ККТ/Визиографы/LAN Mesh); 2) Шифрованный сейф секретов и вебхуки; 3) Бэкапы `DENTETB2`, здоровье БД/очередей и Support Bundle *(без доступа к врачебной тайне!)*. | Разделы 1, 2 (тех. параметры), 3 (RBAC/сессии), 6 (все ПК), 7 (интеграции/вебхуки), 8 (ключи/152-ФЗ), 9 (бэкапы/аудит) + **IT-Admin Console**. |

#### Механика «Учебной карточки» (`Safe Training Sandbox` — 0% страха сломать живую базу)
- По нажатию «Потренироваться на учебной карточке» бэкенд (`POST /api/onboarding/training-sandbox`) идемпотентно создаёт для текущего сотрудника реальную учебную сущность в PG18 с колонкой **`is_training_sandbox = true`** на `patients`, `appointments`, `visits`, `patient_invoices`:
  - Пациент: `Учебный пациент (Пробный приём)` (телефон `+7 (000) 000-00-00` — синтетический маркер).
  - 1 слот в расписании на сегодня + открытая зубная формула + учебный счёт.
- **Жёсткие изоляционные гарантии (Compile-time & Query-level):**
  - Все финансовые отчёты, P&L, расчёт ЗП врачей, фискальная очередь ККТ (вместо реального чека ККТ — учебный превью-чек), ЕГИСЗ, МДЛП, SMS/Telegram-рассылки, справки НДФЛ, реколл, утренний аудит главврача (`0336`) и очередь дублей (`patient_duplicate_merge_queues`) **жёстко фильтруют `WHERE is_training_sandbox = false`**.
  - **Изоляция расписания и кресел:** учебный слот в расписании **виден только своему владельцу (`sandbox_owner_user_id = currentUserId`)** и **исключён из 4D GIST-блокировки кресла (`WHERE NOT is_training_sandbox`)** — тренировка нового админа никогда не заблокирует запись живого пациента в Кресло 1 на ресепшене!
  - На экране учебной карточки — спокойная тонкая полоска сверху: `Учебный режим · изменения не попадут в кассу и отчёты [Удалить учебную карточку]`.
  - Кнопка `DELETE /api/onboarding/training-sandbox` каскадно удаляет все учебные записи сотрудника за 1 транзакцию (плюс авто-очистка через 7 дней фоновой задачей).
- **Работа на Mobile & Tablet (`390×844` / `768×1024`):** снимаем жёсткий запрет `window.innerWidth <= 768` в `DoctorClinicalTrainingTourView.tsx:12` — на узком экране вместо наезжающих popper-подсказок шаги тура рендерятся компактной закреплённой карточкой внизу экрана (`BottomSheet` высотой 120px) с подсветкой целевого элемента.

---

## РАЗДЕЛ 3. ЕДИНАЯ АРХИТЕКТУРА НАСТРОЕК: `DECLARATIVE SETTINGS REGISTRY`, 4 СКОУПА, 9 РАЗДЕЛОВ И МГНОВЕННЫЙ ПОИСК

### 3.1. `Declarative Settings Registry` — сердце конфигурационного движка

Вместо 652 разбросанных компонентов с 4 разными механизмами хранения (`organizations` колонки, `workspaceFeatureFlags`, `localStorage`, `.env`), каждая настройка в DENTE описывается **один раз** в декларативном реестре `packages/shared/src/settings/registry/` (строгий TypeScript + Zod).

```mermaid
flowchart LR
    REG["Declarative Settings Registry<br/>(@dental/shared/settings/registry)<br/>~135 типизированных дескрипторов"]
    REG --> SEARCH["1. Мгновенный поиск<br/>(Settings + Ctrl+K Omnibar)"]
    REG --> API["2. Единый Settings API<br/>(Zod-валидация + RBAC + Scope Guard)"]
    REG --> CASCADE["3. 4-уровневый Каскад<br/>Org → Branch → Workstation → User"]
    REG --> AUDIT["4. settings_audit_log<br/>(old/new diff + быстрый Undo)"]
    REG --> CLONE["5. JSON/YAML Export & Diff<br/>(Клонирование филиала)"]
    REG --> AI["6. Контекст ИИ DENTA<br/>(Настройка клиники голосом)"]
```

#### Что даёт один декларативный дескриптор:
1. **Единая типизация и валидация:** невозможно записать невалидный тип, забыть дефолт или промахнуться мимо RBAC-права.
2. **Семантический поиск на живом русском:** поле `keywordsRu` содержит реальные слова врачей и админов (`["атол", "чеки", "касса", "термолента", "смена"]`, `["тормозит", "слабый компьютер", "анимации", "блюр"]`, `["процент", "сдельщина", "зарплата", "вычет лаборатории"]`).
3. **Автоматическое разделение сложности (`tier`):**
   - `basic` — видно всегда в чистом виде (например, название клиники, телефон, график, тема).
   - `guided` — раскрывается как мастер/карточка с тестером (например, подключение Telegram, СБП, ККТ, настройка ставок ЗП).
   - `power_user` — аккуратный блок «Дополнительные параметры» внутри раздела (например, тонкие правила буферов, кастомные переменные шаблонов, лимиты таймаутов).
   - `it_admin` — **0px на экране по умолчанию!** Появляется исключительно при включённом режиме `IT-Admin & Pro Console` для ролей с правом `system.it_admin`.

### 3.2. Четырёхуровневая Иерархия Скоупов (`Org → Branch → Workstation → User`)

Ключевая боль любой клиники с 2+ компьютерами или 2+ филиалами — смешивание общих правил с настройками конкретного ПК (доказано в `GAP-05`). В DENTE v2 вводится строгий детерминированный каскад:

| Уровень скоупа | Идентификатор (`scope_id`) | Где хранится в PG18 / диске | Что здесь настраивается (примеры) | Кто может менять |
|---|---|---|---|---|
| **1. Организация (`org`)** | `organization_id` | `clinic_settings_v2` (`scope_type='org'`) + `organizations` + `clinic_encrypted_secrets` | Масштаб (`solo/small/network`), юрлицо (ИНН/ОГРН/лицензия), единый прайс, матрица RBAC, правила ЗП, политика 152-ФЗ ИИ, бэкапы, шаблоны договоров. | `owner`, `head_doctor` (клиника), `system_admin` (тех. часть) |
| **2. Филиал (`branch`)** | `clinic_id` (`clinics.id`) | `clinic_settings_v2` (`scope_type='branch'`) + расширенная таблица `clinics` | КПП и адрес приложения к лицензии, телефон/шапка бланков филиала, часовой пояс, часы работы, кресла, локальный СБП/эквайринг, филиальный бот/онлайн-запись. **При 1 филиале селектор филиала скрыт (`0px`).** | `owner`, `head_doctor`, `senior_admin` (в рамках своего филиала) |
| **3. Рабочее место / ПК (`workstation`)** | `workstation_id` (UUIDv7 из Electron `workstation.json` или привязанного браузерного профиля) | `workstation_profiles` + `clinic_hardware_devices.workstation_id` + локальный кэш Electron | Роль узла (`server_host` / `client` / `kiosk` / `lounge_tv`), привязка к кабинету/креслу, локальный COM/USB/TCP ККТ, принтер чеков и принтер A4, путь HotFolder визиографа и КТ-вьюера, режим производительности (`auto` / `low_spec` / `ultra`), выбранный микрофон. | `owner`, `system_admin`, `head_doctor`, `senior_admin` (стойка), `doctor` (только визиограф/микрофон своего кабинета) |
| **4. Пользователь (`user`)** | `user_id` (`users.id`) | `clinic_settings_v2` (`scope_type='user'`) + `doctor_preferences` + `users` | Тема оформления (`light`/`dark`), звуки и «Не беспокоить», личные клинические макросы и пресеты материалов врача, уровень доверия и память ИИ DENTA, Яндекс.Календарь, смена пароля/PIN, список активных сессий. | Сам сотрудник (100% автономия своего профиля) |

**UX прозрачности наследования (как в VS Code / Linear):**
- Если пользователь выбрал в шапке Настроек скоуп `Филиал: На Ленина` и видит настройку `Время работы`, у которой нет филиального переопределения — справа показан тихий нейтральный бейдж `Как в организации (09:00–20:00)`.
- Как только он изменил значение для этого филиала — появляется аккуратный индикатор `Изменено для филиала` и ghost-кнопка `Сбросить к общему` (удаляет override-строку из `clinic_settings_v2` и возвращает наследование!).

### 3.3. Новая информационная архитектура: 9 чистых разделов вместо 23 вкладок и 4 навигаторов

**Что безжалостно сносится (ликвидация GAP-07, GAP-08, GAP-10, GAP-15):**
- Сносится 4-кнопочный свитчер `[ Врач | Администратор | Владелец | Все ]` в `SettingsNavigationMenu.tsx`.
- Сносятся дублирующие обёртки `DoctorSettingsSection.tsx`, `AdminSettingsSection.tsx`, `OwnerSettingsSection.tsx` (479L) и дублирующий массив `settingsTabs` в `routeUtils.ts:218`.
- Сносится свалка `<details>Дополнительные параметры (18)</details>` в `SettingsNavigationSidebar.tsx`.
- Сносится браузерный блок ручного ввода `x-dente-admin-secret` (`SettingsSecurityAndBackupTab.tsx`).

**Что приходит взамен — Единый macOS/Linear Split-View (`SettingsWorkspaceShell`):**
- **Левый сайдбар (`248px`, `sticky` на ПК; корневой Apple HIG Grouped List на `<= 768px`):**
  1. **Поле мгновенного поиска (`Поиск по настройкам...`, хоткей `/` внутри раздела):** фильтрует не только 9 разделов, но и **все ~135 индивидуальных параметров** с подсветкой совпадения и мгновенным переходом + мягким скроллом и 2-секундным бирюзовым хайлайтом нужного поля!
  2. **Селектор скоупа** (показывается только если у организации `>= 2` филиалов или пользователь перешёл в раздел «Оборудование и сеть»): `[ Вся клиника ▾ ]` / `[ Этот ПК: Кабинет 1 ▾ ]`.
  3. **9 логических разделов** (отфильтрованы по RBAC роли и `ClinicMode` — врач видит 3–4 пункта, соло-врач видит 7, владелец видит 9, а 10-й `IT-Admin` включается тихим тумблером внизу сайдбара только для `owner`/`system_admin`/`head_doctor`!):

| № | ID раздела | Название в UI (чистый русский) | Что объединяет (вместо старых 23 вкладок) | Видимость в `solo_doctor` | Кто имеет доступ (RBAC) |
|---|---|---|---|---|---|
| **1** | `profile` | **Мой профиль** | Личные данные, пароль/PIN, активные сессии, тема Light/Dark, звуки, горячие клавиши, личный Яндекс.Календарь, перезапуск моего 60-сек тура. | Да | **Все 12 ролей** |
| **2** | `clinic` | **Клиника и филиалы** | Масштаб (`Соло ↔ Клиника ↔ Сеть` — с честным подтверждением!), название, ИНН-автоподбор, юр. реквизиты, брендинг (логотип/печать/подпись), филиалы CRUD, кресла и часы работы, переключатели модулей. | Да (блок «Филиалы» свёрнут в `+ Добавить 2-й филиал`) | `owner`, `head_doctor`, `senior_admin` (read+график), `system_admin` |
| **3** | `team` | **Команда и права** | Список сотрудников, быстрые приглашения (ссылка/QR/PIN), график смен, **гибкий RBAC-конструктор 12 ролей** с пресетами и предупреждениями о супер-правах. | Скрыт (1 строка «Добавить ассистента / коллегу» в Разделе 2) | `owner`, `head_doctor` (клинич.), `senior_admin` (стойка/график), `system_admin` |
| **4** | `clinical` | **Прайс и приём** | Прайс-лист услуг (с поиском, категориями и импортом), личные и общие клинические пресеты/макросы ЭМК, шаблоны протоколов, правила автономии врача (реальное сохранение в PG18!), бланки договоров/ИДС/гарантий, техкарты расхода BOM. | Да (техкарты компактно в 1 вкладке) | `owner`, `head_doctor`, `doctor` (пресеты/макросы + свой прайс), `senior_nurse` (техкарты) |
| **5** | `finance` | **Финансы и касса** | СНО/ОФД/кассы, терминалы эквайринга и СБП (с кнопкой «Проверить»), ставки и формулы ЗП врачей (IDENT), ДМС и страховые договоры, выгрузка 1С, правила скидок и семейных депозитов. | Да (скрыты ЗП штата, ДМС и 1С по умолчанию) | `owner`, `accountant`, `senior_admin` (только касса/смены) |
| **6** | `hardware` | **Оборудование и этот ПК** | Профиль текущего ПК (`workstation_profiles`), ККТ АТОЛ/Штрих-М, принтеры чеков/A4, визиографы/TWAIN/HotFolder/КЛКТ, LAN Mesh и QR для планшетов, 2-й монитор / Kiosk, режим производительности (`.low-spec-mode`). | Да | `owner`, `system_admin`, `head_doctor`, `senior_admin` (стойка), `doctor` (только визиограф/микрофон) |
| **7** | `integrations` | **Связь и интеграции** | Каденции напоминаний и шаблоны сообщений, Telegram / WhatsApp / VK / Max, телефония АТС (UIS/Mango/Zadarma/Asterisk), онлайн-запись и виджет, ПроДокторов/МедФлекс, источники лидов и отзывы, госсистемы ЕГИСЗ/МДЛП. | Да (скрыты лиды/АТС-коллцентр/ЕГИСЗ до ручного включения) | `owner`, `senior_admin`, `marketer` (лиды/отзывы/рассылки), `system_admin` |
| **8** | `ai` | **ИИ DENTA и голос** | **Единый центр ИИ** (слияние `SettingsAiTab` + `CopilotSettings`): политика 152-ФЗ (`Отключён / Только РФ / Обезличенное облако`), провайдеры LLM и STT + BYOK ключи с кнопкой «Проверить», уровень доверия, память протоколов, авто-диктовка, расход квот. | Да | `owner`, `head_doctor`, `doctor` (личный уровень доверия и диктовка), `system_admin` (ключи/152-ФЗ) |
| **9** | `data` | **Данные, бэкапы и аудит** | **Omni-Migrator 2.0** (перенос из другой CRM/Excel), **Единый центр бэкапов `DENTETB2`** (расписание, локальный сейф, S3/Яндекс.Диск, тест восстановления, бумажный Recovery-лист), единый аудит действий + **журнал изменений настроек с быстрым откатом (Undo)**. | Да | `owner`, `head_doctor` (аудит карт), `accountant` (фин. аудит), `system_admin` |
| **10** | `it_admin` | **Инженерная консоль** *(скрыта по умолчанию)* | Включается тумблером «Режим ИТ-специалиста» внизу сайдбара. JSON/YAML экспорт/дифф/клонирование филиала, Сейф секретов, Живая диагностика БД/HDD/Очередей/DLQ/Вебхуков, Feature Flags, быстрый экспорт Support Bundle. | Скрыт (`0px`, включается вручную) | Строго `owner`, `system_admin`, `head_doctor` (read-only diag) |

### 3.4. Интеграция Настроек в `Ctrl+K` (`Omnibar`) и единый контракт сохранения

1. **Глубокий поиск из `Ctrl+K` (`Omnibar.tsx`):**
   - `Omnibar` индексирует все видимые текущей роли элементы `SETTINGS_REGISTRY`.
   - Пользователь нажимает `Ctrl+K` из любого экрана (даже из расписания или карты пациента), набирает:
     - `атол` → `⚙ Настройки · Оборудование → Касса ККТ (АТОЛ / Штрих-М)`
     - `процент врача` → `⚙ Настройки · Финансы → Ставки и формулы зарплаты врачей`
     - `тёмная тема` → мгновенное действие прямо в `Omnibar`: `Переключить тему на Тёмную` (без ухода со страницы!)
     - `тормозит` → `⚙ Настройки · Этот ПК → Режим слабого ПК (отключить размытие и анимации)`
   - Переход по диплинку `#settings/<section>?focus=<settingKey>&scope=<scopeType>:<scopeId>` открывает нужный раздел, плавно скроллит к полю и на 2 секунды подсвечивает карточку рамкой `var(--primary)`.
2. **Единый UX сохранения (ликвидация GAP-13):**
   - **Класс A (Мгновенные переключатели):** тумблеры, тема, выбор режима, включение модуля — используют `useClinicMutation` с оптимистическим откликом, тихим бейджем `Сохранено · 14:22` в шапке секции и честным откатом + красным тостом «Не удалось сохранить — [Повторить]» при ошибке сети/БД.
   - **Класс B (Составные формы):** реквизиты, матрица прав, формулы ЗП, конфиг интеграции — используют единую плавающую снизу **`SettingsDirtySaveBar`** (высота `56px` ПК / `64px` Mobile sticky с `safe-area-inset-bottom`): `Есть несохранённые изменения (3)` + `[Отменить]` (Secondary) + **`[Сохранить изменения]`** (1 Primary CTA, хоткей `Ctrl+S`). Никаких `disabled` на главной кнопке сохранения при заполненном валидном драфте; при ошибке валидации — мягкий скролл и фокус на первое ошибочное поле.
   - **Optimistic Locking и защита от перезаписи двумя админами (`expectedRevision`):** каждая составная секция передаёт `expectedRevision` (`updatedAt` версии настройки) — если другой руководитель уже обновил ставки ЗП или СНО, сервер возвращает `409 Conflict` и UI показывает живой диалог *«Настройки были изменены другим сотрудником — [Обновить и сравнить]»* без тихой перезаписи! При смене масштаба `network → solo_doctor` срабатывает мягкий чек (`ScaleDowngradeGuard`: нельзя скрыть активный 2-й филиал с незакрытой кассовой сменой).
   - **Обратная совместимость диплинков (`settingsDeepLink.ts`):** все 23 старых хэша (`#settings/telegram`, `#settings/commissions`, `#settings/backup`, `#settings/deep-clinical`, `#settings/imports`, `#settings/access`) автоматически и прозрачно резолвятся в новые 9 разделов + нужную подвкладку (`#settings/integrations?tab=messengers&channel=telegram`, `#settings/data?tab=backups` и т.д.) — **0 битых ссылок и 0 сломанных E2E-тестов!**

---

## РАЗДЕЛ 4. МАТРИЦА «НАСТРАИВАЕТСЯ АБСОЛЮТНО ВСЁ» — ПОЛНЫЙ СКВОЗНОЙ КАТАЛОГ СУЩНОСТЕЙ, RBAC 12 РОЛЕЙ И ЖИВЫЕ ТЕСТЕРЫ ПОДКЛЮЧЕНИЙ

Главная цель этого раздела — **убрать раз и навсегда ситуацию «эту мелочь нельзя поменять в программе — надо лезть в `.env` / базу / звонить программисту»**, при этом не превратив UI в свалку из 500 чекбоксов (благодаря 3 уровням раскрытия `basic` → `guided` → `power_user`/`it_admin` и фильтрации по `ClinicMode` + RBAC).

### 4.1. Полный сквозной каталог всех настраиваемых сущностей клиники (9 доменов)

| Домен / Раздел UI | Что именно настраивается прямо из UI (полный охват) | Уровень скоупа | Текущий статус (AS-IS → TO-BE) |
|---|---|---|---|
| **1. Мой профиль** (`profile`) | ФИО, фото/аватар, специализация, телефон/email; смена пароля и 4-значного PIN-кода для планшета; список активных сессий (с кнопкой «Завершить все остальные сессии»); тема (`Светлая` / `Тёмная` / `Системная`), плотность таблиц (`Компактная` / `Обычная`); звуки уведомлений + тест звука + режим «Не беспокоить»; личные горячие клавиши; синхронизация личного Яндекс.Календаря; повторный запуск своего 60-сек тура обучения. | `user` | Размазано по `profile`, `preferences`, `SettingsClinicTab` (`artSettings` в `localStorage`) → **единый чистый профиль в PG18 + `users.ui_preferences`**. |
| **2. Клиника, филиалы и график** (`clinic`) | **Масштаб клиники** (`Соло ↔ Клиника 2–5 ↔ Сеть` с честным окном предпросмотра последствий — лечение бага `SovereignScalePresetsCard.tsx:81`!); **Реквизиты юрлица** + кнопка **«Заполнить по ИНН»** (ИНН, КПП, ОГРН, юр. адрес, медлицензия №/дата/орган, банк/БИК/р/с, подписант, директор); **Брендинг бланков и портала** (загрузка логотипа PNG/SVG, скан печати и подписи для PDF, шапка/подвал договоров, акцентный цвет портала пациента); **Филиалы CRUD** (название, адрес, телефон, КПП и номер приложения к лицензии филиала, часовой пояс IANA без хардкода `Europe/Samara`, свой график, кнопка «Клонировать настройки с эталонного филиала»); **Кресла/кабинеты** (название, специализация, привязка к филиалу, оснащение: визиограф/микроскоп/хирургия, индивидуальный график работы); **График и слоты** (часы работы, рабочие дни, длительность стандартного визита 15–90 мин, буфер, шаг сетки расписания 15/30 мин, разрешить/запретить запись поверх); **Переключатели модулей** (`hasOrthodontics`, `hasPediatricMode`, `hasDentalLab`, `hasInsuranceCoPay`, `hasInstallments`, `hasInventoryModule`, `hasLeadsKanban`, `hasMarketingModule`, `hasBpmWorkflows`). | `org` → `branch` | Нет филиалов в UI, нет брендинга/логотипа/КПП филиала, `hideScalePresets=true` → **полный CRUD филиалов, брендинг, честные пресеты масштаба**. |
| **3. Команда и гибкий RBAC** (`team`) | **Реестр сотрудников** (12 ролей, статус активен/уволен с мгновенным отзывом `current_session_id` + `PG NOTIFY`, привязка к филиалам `allowedClinicIds`, специализации, СНИЛС для ЕГИСЗ, график смен по дням); **Бесшовные приглашения** (одноразовая ссылка/QR/WhatsApp + 4-значный PIN); **Гибкий RBAC-конструктор 12 ролей** (подробно в §4.2: базовые пресеты «Доверительная малая клиника» / «Строгий контроль сети» + гранулярные тумблеры 25+ прав + индивидуальные исключения на конкретного сотрудника — как добавление, так и снятие права!). | `org` → `branch` | В `roleMatrix` 4/9 ролей из 12, `users` хранит только 3 флага-надбавки → **все 12 ролей, пресеты, индивидуальные allow/deny overrides**. |
| **4. Прайс, протоколы и приём** (`clinical`) | **Прайс-лист услуг** (дерево категорий, цены строго в `*Kopecks`, `salary_price_kopecks`, длительность, код 804н скрыто в карточке услуги, код налогового вычета 1/2, массовая индексация цен на ±X% в одном окне, импорт/экспорт Excel/PDF через Omni-Migrator 2.0); **Шаблоны и макросы ЭМК** (общие клинические и личные макросы врача по 6 специализациям, авто-норма по умолчанию, настройка табов приёма); **Зубная формула** (взрослая/детская/сменная по умолчанию, любимые диагнозы и материалы в быстром меню); **Бланки документов** (редактор шаблонов Договора, ИДС, Акта, Гарантийного паспорта, Справки НДФЛ с переменными и живым PDF-превью); **Техкарты расхода материалов (BOM)** и правила тихого склада (`allowSoftNegativeStock` всегда `true` по умолчанию, пороги предупреждений в бэк-офисе); **Правила автономии врача** (перенос всех 20 параметров из потёмкинского `deepClinicalSettingsStore` в PG18 `clinic_settings_v2` — без единого блокирующего поля!). | `org` → `user` | `deepClinicalSettingsStore` не пишется в БД (`GAP-01`), в `doctor/` мусор `DoctorAnesthesiaToxicityCalculator.tsx` → **100% персистентность в PG18, снос калькулятора токсичности**. |
| **5. Финансы, касса и зарплаты** (`finance`) | **Налоги и кассы** (СНО: УСН 6% / УСН 15% / ОСНО / Патент, оператор ОФД, версия ФФД, список 6 кассовых счетов по филиалам, 12+ статей расходов с возможностью добавить свои); **Эквайринг и СБП** (Сбербанк, СБП QR, ЮKassa, Тинькофф — ключи/секреты в `clinic_encrypted_secrets`, автогенерация webhook URL через Cloud Relay/домен + кнопка «Тест платежа на 1 ₽»); **Зарплата врачей (модель IDENT)** (персональные ставки % по категориям/услугам/врачам, выбор 1 из 3 моделей распределения скидки, 1 из 3 политик частичных авансов, фиксированная/процентная аренда кресла `chairRentalKop`, правила вычета лаборатории ЗТЛ и материалов, автоперенос отрицательного сальдо `priorDebtCarryOverKop`, оклады и KPI администраторов); **Политика скидок и лояльности** (свобода скидки врача до 100% по умолчанию, бонусная программа %, сертификаты, рассрочки 0%, семейный кошелёк); **Страховые компании ДМС** (договоры, тарифы, шаблоны реестров); **1С Бухгалтерия** (CommerceML 2.09 расписание и маппинг). | `org` → `branch` | Секреты Сбера/СБП открытым текстом или в `.env`, комиссии дублируются в `staff` и `commissions` → **единый финансовый раздел + шифрованный сейф + IDENT-конструктор**. |
| **6. Оборудование и сеть (Этот ПК)** (`hardware`) | **Паспорт текущего ПК (`workstation_profiles`)** (человеческое имя: «Ресепшен · Моноблок 1» / «Кабинет 2 · Терапия», привязка к филиалу и креслу, роль узла `Главный сервер клиники` / `Клиент` / `Киоск` / `ТВ-табло`); **Фискальный регистратор ККТ** (АТОЛ / Штрих-М, подключение USB/COM/LAN TCP с автопоиском портов, ширина ленты 58/80 мм, автопечать чека, автономная буферизация + кнопка **«Проверить ККТ и печать тестового чека»**); **Принтеры** (отдельно принтер A4 для договоров/ИДС и термопринтер этикеток/чеков, тихая печать без диалога Windows); **Рентген, визиографы и КЛКТ** (автопоиск установленного ПО Vatech, Sirona, Planmeca, Carestream, Owandy, Gendex через Electron IPC `detectDentalHardware`, нативный выбор папки HotFolder, авто-привязка снимка к открытому визиту, внешний 3D-вьюер + локальный DICOM-мост); **LAN Mesh и Wi-Fi** (автопоиск серверов клиники, QR-код для мгновенного подключения планшета/Android `.apk` врача, чанковая синк-политика); **Производительность ПК** (`Автодетект` / `Обычный` / `Слабый ПК .low-spec-mode` — явный ручной переключатель для старых моноблоков 4 ГБ ОЗУ + показ обнаруженного GPU/RAM). | `workstation` → `branch` | Нет `workstation_id` (`GAP-05`), 12 IPC Electron не проброшены (`GAP-06`) → **изолированный паспорт каждого ПК, нативный диалог папок, честные тесты железа**. |
| **7. Связь, запись и интеграции** (`integrations`) | **Умные напоминания и каденции** (за 24ч, за 2ч с адресом/картой, через 24ч после хирургии, запрос отзыва, реколл на профгигиену через 6 мес — вкл/выкл + визуальный редактор шаблонов с переменными `{Имя}`, `{Дата}`, `{Врач}`, `{Адрес}`); **Мессенджеры и SMS** (единая карточка каналов: Telegram-бот, WhatsApp Business, VK, Max, SMS-провайдеры — выбор режима «Свой бот» или «Облачный шлюз», ввод токена в сейф, автогенерация вебхука, 1 кнопка «Отправить тестовое сообщение себе»); **IP-телефония АТС** (UIS/CoMagic, Mango Office, Zadarma, Asterisk AMI — API-ключи в сейфе, маппинг внутренних номеров на рабочие места, тишина у кресла врача, включение транскрипции звонков); **Онлайн-запись и площадки** (настройка публичной ссылки/виджета, слоты, бренд-шапка, интеграция с ПроДокторов / МедФлекс / 2ГИС / Яндекс.Карты + маппинг врачей); **Источники лидов и автоматизация** (справочник источников, правила авто-задач администратору); **Госсистемы** (ЕГИСЗ/РЭМД, МДЛП «Честный Знак», КриптоПро ЭЦП — **скрыты в свёрнутом блоке для Соло**, настраиваются без `.env`!). | `org` → `branch` | 163 файла мессенджеров, АТС-ключи в `.env`, `serverBaseUrl=undefined` → **единый каталог интеграций с живыми тестерами и Cloud Relay URL**. |
| **8. ИИ DENTA и голос** (`ai`) | **Политика приватности 152-ФЗ** (`Выключен` / `Только РФ-провайдеры и локальные модели` / `Обезличенное облако с AiPrivacyFirewall` — понятное человеческое объяснение каждой опции!); **Контур ключей и динамический реестр моделей (`ModelManifestV2`)** (`Шлюз DENTE в РФ — ключи защищены на сервере, 0 ключей на ПК` vs `Свой ключ BYOK в серверном сейфе`; **живой статус каждой модели из подписанного Ed25519 манифеста**: активна / резерв / временно недоступна с честной причиной + время последней автосинхронизации при появлении сети и кнопка «Обновить/Проверить»); **Офлайн-пакеты голоса уровня Telegram** (`0 МБ iOS Apple Speech` · на Android/Desktop опциональная On-Demand докачка `sherpa-onnx 40–75 МБ` / `Whisper base` / `GigaAM v3 ~240 МБ` с контролем RAM/диска и быстрым удалением); **Фоновый анализ загружаемых снимков и КЛКТ** (политика уверенности для фотопротокола `>= 0.85` авто-подпись / `0.55..0.84` чип вопроса, авто-подготовка `4–6` ОПТГ-вариантов и 2-ступенчатый фоновый реслайсер имплантации); **Поведение у кресла, Память и Квоты** (уровень доверия, выбор микрофона, словарь клиники, расход в ₽ без сюрпризов). | `org` → `user` | `SettingsAiTab` не содержит ни одной настройки ИИ (`GAP-09`), ключи в `.env`, статический список моделей в `clinicalModelRouter.ts` → **единый центр ИИ + 152-ФЗ + Sealed Relay/BYOK + динамический манифест + офлайн STT-менеджер + квоты**. |
| **9. Данные, миграция и безопасность** (`data`) | **Переезд и импорт (Omni-Migrator 2.0)** (единая точка импорта из IDENT, Dental4Windows, StomX, 1С, Excel/CSV/ZIP, история миграций и быстрый откат); **Резервное копирование (`DENTETB2`)** (расписание автобэкапа: ежедневно/после смены, локальная папка сейфа, облако Яндекс.Диск / S3-совместимое хранилище в РФ, политика хранения N копий, кнопка **«Создать бэкап сейчас»**, кнопка **«Проверить целостность архива (Dry-Run)»**, печать/сохранение **Бумажного Recovery-ключа** для расшифровки на новом ПК, пошаговое восстановление); **Единый аудит и история изменений** (вкладка 1: журнал действий персонала в клинике; вкладка 2: **Журнал изменений настроек с Diff и быстрым откатом (Undo)**); **Политика безопасности** (таймаут автоблокировки экрана по PIN, запрет одновременного входа под одним логином, политика просмотра диагнозов для владельца-немедика `strictOwnerSecrecyMode`, выгрузка данных пациента по запросу 152-ФЗ). | `org` | Бэкапы в 3 разных вкладках (`GAP-10`), аудит дважды, нет S3/Я.Диск из UI, нет Undo настроек → **1 чистый центр данных и безопасности**. |

### 4.2. Гибкий RBAC-конструктор для всех 12 ролей (без боли и без 403-ловушек)

Развиваем здоровое ядро `GranularRoleMatrixView.tsx` + `GET/PUT /api/settings/role-matrix` (`commissionAndAuthorityRoutes.ts:270-354`):
1. **Полные 12 ролей** (закрываем дыру отсутствующих `marketer`, `lab_technician`, `system_admin` в `roleMatrixConstants.ts:12-22`), сгруппированные на 3 понятные полосы в селекторе:
   - *Клинические:* Врач-стоматолог (`doctor`), Главврач (`head_doctor`), Ассистент (`assistant`), Старшая медсестра (`senior_nurse`), Зубной техник (`lab_technician`).
   - *Стойка и сервис:* Администратор/Ресепшен (`registrar`), Старший администратор (`senior_admin`), Куратор (`curator`), Маркетолог (`marketer`).
   - *Управление и ИТ:* Владелец (`owner`), Бухгалтер (`accountant`), ИТ-администратор (`system_admin`).
2. **3 готовых пресета политики клиники** (для нетехнического владельца):
   - *«Доверительная клиника (1–5 кресел)»* — максимум врачебной автономии (скидки до 100%, свободная правка дневников, без лишних согласований), закрыты только P&L и чужие ЗП.
   - *«Строгий сетевой контроль»* — маскирование телефонов для регистраторов, запрет экспорта базы, строгий запрет возвратов без старшего админа, врачебная тайна скрыта от маркетолога/сисадмина/владельца-немедика.
   - *«Соло-врач»* — полный суверенитет владельца-врача без лишних ролей.
3. **Индивидуальные исключения на сотрудника (`user_permission_overrides`):** в карточке конкретного сотрудника можно не только добавить право, но и **явно отозвать** отдельное право роли (`allow` | `deny`), с отображением итоговой эффективной матрицы («Как от роли + 1 добавлено, 0 снято»).
4. **Защита от выстрела в ногу и эскалации прав:**
   - Нельзя отозвать `settings.staff_authority` у последнего активного `owner` в организации (сервер вернёт `409 LastOwnerProtected`) и **запрещено выдавать права выше собственного уровня** (никто, кроме `owner`, не может назначить роль `owner` или добавить `allow`-оверрайд на право, которым сам не обладает — `403 PrivilegeEscalationDenied`).
   - На опасных «супер-правах» (`finance.reports_pnl`, `payroll.view_all_staff`, `patients.pii_export`, `finance.refunds`, `system.it_admin`) — понятная человеческая подсказка последствий.
   - При сохранении прав срабатывает мгновенная инвалидация кэша `invalidateRoleMatrixCache(orgId)` + `PG NOTIFY dente_security_invalidate` на все реплики API (синхрон с `BACKEND` §7.2 SEC-1!).

### 4.3. Единый стандарт живых тестеров подключений («Проверить связь» — 0 слепых конфигов)

Каждая внешняя интеграция и единица железа в DENTE обязана иметь унифицированную кнопку **`Проверить связь`** (`POST /api/settings/test-connection/:provider`), возвращающую структурированный результат `ConnectionTestResult`:

```ts
export interface ConnectionTestResult {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly checkedAt: string; // ISO
  /** Человеческий диагноз без стектрейсов и английского кода ошибки */
  readonly summaryRu: string;
  /** Конкретный пошаговый совет, что проверить человеку (1-2 предложения) */
  readonly remediationHintRu?: string | undefined;
  /** Сырой технический код/деталь (виден только под спойлером 'Технические детали' / в IT-режиме) */
  readonly technicalDetail?: {
    readonly code: string;
    readonly httpStatus?: number;
    readonly endpointRedacted?: string;
  } | undefined;
  /** Проверенные факты: например { botUsername: "@smile_bot", paperOk: true, fnExpiresAt: "2027-04-01" } */
  readonly metadata?: Record<string, string | number | boolean> | undefined;
}
```

**Обязательные 10 живых тестеров (все с `AbortSignal.timeout(5000)`, 0 фейковых `ok: true`!):**
1. **ККТ АТОЛ / Штрих-М:** реальный бинарный `Get Short Status` (TCP/COM через Electron `kktHardwareDriver.cjs`) → показывает модель, серийник ФН, срок ФН, статус бумаги, крышки, открытой смены + кнопка «Печать тестового нефискального чека».
2. **Принтер A4 / этикеток:** системный статус очереди Windows/CUPS + печать 1 пробной страницы/этикетки.
3. **Визиограф / HotFolder / КЛКТ-мост:** проверка существования и прав чтения/записи папки, обнаружение установленного ПО (`SLIDA/VDDS/TWAIN`), проверка `/health` локального DICOM-моста.
4. **Telegram / WhatsApp / VK / Max:** вызов `getMe` / проверка токена + проверка статуса webhook + кнопка «Отправить тестовое сообщение на мой номер/Telegram».
5. **IP-телефония АТС (UIS / Mango / Zadarma / Asterisk):** ping API + проверка валидности ключа + верификация подписи тестового webhook-пакета.
6. **СБП / Сбербанк / ЮKassa:** auth-handshake терминала/шлюза, проверка срока сертификата и валидности секрета вебхука.
7. **ИИ-ассистент, `ModelManifestV2` и Голос:** проба подключения к `Sealed AI Gateway Relay` (`relay.dentecrm.ru/ai-gateway`, проверка `ModelManifestV2` с валидацией подписи `Ed25519` и честного статуса моделей) + проверка BYOK (если включён) + статус локального STT-пакета (`SFSpeechRecognizer` / `GigaAM v3` / `sherpa-onnx` загружен или готов к догрузке) + тест микрофона (`AnalyserNode`), в видимом UI — строго человеческий статус без дев-жаргона (`8zg`).
8. **DaData / ИНН-поиск:** проверка квоты и тестовый lookup по ИНН клиники.
9. **Бэкап-хранилище (Локальная папка / S3 / Яндекс.Диск):** пробная запись и удаление 1 КБ файла + проверка свободного места на диске (`fs.statfs`) + кнопка `Проверить последний бэкап` (верификация `AES-256-GCM AuthTag` без записи в боевую БД!).
10. **Hybrid Cloud Relay / LAN Mesh:** проверка mTLS-туннеля к `relay.dentecrm.ru`, замер RTT, тест доставки входящего webhook до локального ПК.

---

## РАЗДЕЛ 5. РЕЖИМ ИТ-СПЕЦИАЛИСТА И POWER-USER (`IT-ADMIN & PRO CONSOLE`)

> **Принцип нулевого шума:** По умолчанию этот режим **ВЫКЛЮЧЕН** и занимает **`0px`** в интерфейсе врачей, ассистентов и администраторов. Он включается единственным аккуратным переключателем «Режим ИТ-специалиста» в самом низу сайдбара Настроек (или хоткеем `Ctrl+Shift+I` в Настройках) и физически доступен **только** ролям с правом `system.it_admin` (`owner`, `system_admin`; `head_doctor` — read-only диагностика).

Когда ИТ-специалист, сисадмин сети клиник или технически подкованный владелец включает этот режим, DENTE раскрывается на уровне лучших инженерных консолей (**Linear + VS Code + Supabase Studio**):

### 5.1. Семь инженерных инструментов в `IT-Admin & Pro Console`

#### 1. Шифрованный Сейф Секретов без ручного `.env` (`ClinicSecretVault`)
- Единый экран управления всеми ключами и токенами клиники (`clinic_encrypted_secrets`, AES-256-GCM с версионируемым `KeyRing` `v1:<kid>:<iv>:<tag>:<ct>` и мультитенантным AAD = `orgId:scopeId:secretKey`).
- **Как выглядит для сисадмина:** таблица секретов по категориям (ИИ/Голос, Мессенджеры, Телефония, Эквайринг/СБП, Облачный бэкап S3/Я.Диск, ЕГИСЗ/МДЛП, DaData, Прокси).
  - Значение **НИКОГДА** не возвращается обратно в браузер после сохранения — показывается только статус (`Настроен в БД` / `Унаследован из .env` / `Не задан`), последние 4 символа (`••••9a4f`), `kid` версии ключа, дата обновления, кто обновил, кнопка **`Обновить ключ`**, кнопка **`Проверить`** и кнопка **`Очистить`**.
  - **Приоритет резолвинга на бэкенде:** `clinic_encrypted_secrets (branch)` → `clinic_encrypted_secrets (org)` → `process.env` (fallback для Docker/SaaS). Сисадмин клиники больше никогда не лезет в `.env` на сервере и не перезапускает службу ради замены токена Telegram или ключа Gemini!
  - **Ротация мастер-ключа (`KeyRing`):** кнопка «Перешифровать сейф на новый `kid`» запускает фоновую батчевую ротацию (по 200 строк) без простоя клиники. В Electron `.exe` мастер-ключ защищён Windows DPAPI (`electron.safeStorage`) с одноразовой печатью бумажного Recovery-листа.

#### 2. Конфиг как код: JSON/YAML Экспорт, Diff-превью и Клонирование филиала
- **Экспорт конфигурации клиники/филиала (`GET /api/settings/config-bundle/export`):**
  - Выгружает чистый, человекочитаемый **JSON или YAML** с версией схемы (`schemaVersion: 2`), содержащий: выбранные настройки из `clinic_settings_v2`, структуру кресел, график, матрицу RBAC, категории и прайс-лист (опционально), шаблоны уведомлений и протоколов, правила ЗП.
  - **Жёсткая санитизация по умолчанию:** секреты (`isSecret: true`), ПДн пациентов, пароли/хэши и финансовые остатки **НИКОГДА** не попадают в экспорт-шаблон (на месте секретов — маркер `"<REDACT_SET_IN_VAULT>"`).
- **Импорт и Клонирование филиала (`POST /api/settings/config-bundle/preview-diff` → `apply`):**
  - Сисадмин открывает новый филиал #2 → нажимает **«Клонировать настройки из Филиала #1»** (или загружает JSON/YAML) → видит **визуальный Diff как в Git/GitHub** (`было → станет`, разделено на *Безопасные изменения* и *Критические изменения: права, прайс, касса*), снимает галочки с лишнего и применяет **в одной ACID-транзакции PG18** с записью одной атомарной группы `batch_id` в `settings_audit_log` (откатывается обратно мгновенным Undo!).

#### 3. Журнал изменений настроек с быстрым Undo / Rollback (`settings_audit_log`)
- Каждая мутация через `ClinicSettingsEngine` атомарно (в той же транзакции PG18!) пишет строку в `settings_audit_log`: кто изменил (`actor_user_id`), откуда (`ui | ai_copilot | json_import | api | rollback`), `scope_type`, `scope_id`, `setting_key`, `old_value_json`, `new_value_json` (для секретов — только `[REDACTED]`, никогда открытый текст!), `batch_id`, `created_at`.
- **UX в консоли (и в Разделе 9):** лента изменений с фильтрами по разделу, сотруднику и дате + кнопка **`Откатить (Undo)`** напротив любого изменения или целого `batch_id` (например, неудачного импорта шаблона или случайного сброса прав!).

#### 4. Панель живой самодиагностики клиники (`Live System Health & Ops`)
Единый экран реальной телеметрии (опирается на `ServerHealthWatchdog` из `BACKEND` §7.2 SEC-5, без тяжёлой инфры на 4 ГБ ОЗУ!):
- **PostgreSQL 18 & Пул соединений:** версия PG18, активные/свободные/ожидающие слоты `pg.Pool` (`3/10`, `waiting: 0`), размер `PGDATA`, свободное место на диске (`fs.statfs` с жёлтым предупреждением при `< 15%` и красным при `< 5%`), версия последней применённой миграции (`_dente_migrations`), число медленных SQL за 24ч (`> 500 мс`).
- **Все 7 очередей и Dead-Letter Queues (DLQ) на одном экране:** единая сводка по `system_background_jobs`, `fiscal_receipt_queue`, `egisz_outbox`, `mdlp_outbox`, `communication_outbox`, `telegram_outbox`, `sync_dlq` — для каждой: `В очереди / В работе / Ошибки (DLQ)` + кнопки **`Повторить ошибку (Retry)`** и **`Повторить все DLQ`** (`POST /api/system/ops/queues/:domain/:id/retry`)!
- **Карта всех рабочих мест (Workstations & LAN Mesh):** таблица всех ПК, планшетов и киосков клиники (`workstation_profiles`), последний heartbeat, IP в локальной сети, роль узла, привязанная ККТ и визиограф, активный профиль железа (`potato/low/balanced/ultra`), статус Cloud Relay.
- **Локальные мосты и прокси (`Local Bridges`):** настройка URL и live-статус мостов (`GigaAM v3 / sherpa-onnx / Whisper.cpp` On-Demand STT, `DICOM/CBCT`, `OCR/Tesseract`, `Legacy DB Bridge`) + HTTP/HTTPS прокси (со строгой проверкой SSRF `isPrivateBridgeHost` и валидацией).
- **Диагностика ИИ-шлюза (`Sealed AI Gateway Relay`), `ModelManifestV2` и Офлайн STT (`[USER-DIRECTIVE]`):** статус TLS-пинга до `relay.dentecrm.ru/ai-gateway`, текущий подписанный `manifestSeq` и время автообновления при появлении интернета, таблица доступности всех ролей (`opg_vision_critic`, `implant_collage_reasoner`, `photo_triage_vision`, `chairside_agent`, `voice_bidi`) с **честной причиной недоступности каждой упавшей модели** (404/429/offline) + кнопка форс-обновления, а также статус On-Demand офлайн-STT пакета (`GigaAM v3 ~240 МБ` / `sherpa-onnx` / `whisper.cpp`), свободная RAM для 4 ГБ ПК и 3-сек тест микрофона с замером RTF.
- **Инспектор вебхуков с Replay:** последние 100 входящих и исходящих вебхуков (Telegram, WhatsApp, СБП, Сбербанк, АТС, ПроДокторов) со статусом HTTP, проверкой подписи, временем ответа и кнопкой **`Повторить обработку (Replay)`** на упавших вебхуках.
- **Быстрый экспорт Sanitized Support Diagnostics Bundle (`POST /api/system/diagnostics-bundle`):** скачивает ZIP-архив для техподдержки, на 100% очищенный через `sanitizePayload` + `stripDiagnosisPayload(..., { strict: true })` (0 ПДн пациентов, 0 диагнозов, 0 секретов!).

#### 5. Мастер-контроль локальной производительности, Кэшей и Safe Mode
- Просмотр состояния `HardwareDetector` и принудительное переопределение `.low-spec-mode` для текущего ПК (или всей сети слабых ПК клиники).
- Безопасные инженерные кнопки обслуживания: сброс локального кэша каталогов React Query, очистка кэша прав (`invalidateRoleMatrixCache`), проверка консистентности IndexedDB Outbox, принудительная синхронизация LAN Mesh.
- **Safe Mode (Аварийный режим клиники):** 1 тумблер «Только базовый приём (отключить ИИ, аналитику, боты и фоновую индексацию)» — мгновенно разгружает сервер с 4 ГБ ОЗУ / HDD в случае пиковой нагрузки или аварии, оставляя 100% скорости расписанию, приёму и кассе!

#### 6. Управляемые Feature Flags клиники
- Чистая таблица экспериментальных и опциональных модулей (Ambient Voice Bar, КЛКТ AI-разметка, 2-й монитор пациента, Kiosk, Hybrid Cloud Relay, Расширенная аналитика ЗТЛ) с пояснением влияния на RAM/CPU и возможностью включить только для одного пилотного кабинета (`scope: workstation` / `branch`) перед раскаткой на всю клинику!

#### 7. Технические подсказки прямо на обычных настройках (Power-User Overlay)
Когда режим `IT-Admin` включён, на **каждой** обычной карточке в Разделах 1–9 появляются ненавязчивые инженерные метаданные (как в DevTools / Linear):
- Моноширинный ключ настройки (например, `clinical.autonomy.max_doctor_discount_percent`) с кнопкой копирования;
- Источник значения (`org` / `branch` / `workstation` / `user` / `default` / `env`);
- Ссылка «История (3 правки)» прямо на фильтр этой настройки в `settings_audit_log`.
При выключении режима `IT-Admin` все эти технические метки мгновенно исчезают (`0px` шума для врача!).

---

### 5.2. Жёсткая архитектурная граница: «Врач / Администратор (`Zero-Config Auto-Wiring`)» vs «IT-Admin & Pro Console (`S6`)»

Чтобы не превратить клиническую CRM в пульт космического корабля и железно выполнить Мандат **`8zg` (Универсальный бан дев-понтов/внутрянки в UI)** вместе с `[USER-DIRECTIVE]` по ИИ-конфигуратору (`C1–C4`), DLP (`SEC-6`) и DR, проводится **непроницаемая стена между двумя интерфейсами**:

| Контур / Аудитория | Что ВИДИТ пользователь | Что СТРОГО ЗАПРЕЩЕНО показывать (`0px`!) |
|---|---|---|
| **Рабочий контур: Врач, Администратор, Главврач, Владелец** *(Разделы 1–9 Настроек)* | • **`Zero-Config Auto-Wiring`:** включил модуль в клинике (Склад, ЗТЛ, Телефония, Онлайн-запись, Рентген, Telegram) — ассистент **сам, бесшовно и тихо** получает нужные инструменты согласно RBAC-роли. В Разделе 8 (`AiAndVoiceSection.tsx:453-485`) отображаются только понятные человеческие карточки подключённых разделов («Медкарта», «Расписание», «Смета» — *«Подключается автоматически»*).<br>• Спокойный клинический язык: приватность 152-ФЗ, выбор микрофона, уровень доверия, память формулировок врача, человеческие навыки и регулярные поручения («Утренняя сводка в 08:30» — **строго с персистенцией в PG18 `agent_skills` / `agent_scheduled_tasks`, убрать локальный `useState` из `AiAndVoiceSection.tsx:130-166`!**).<br>• Кнопка `Проверить связь` с человеческим советом без стектрейсов. | • **0 тумблеров MCP-хаба, 0 `mcp_config.json`, 0 `stdio`/`SSE`/`JSON-RPC`!**<br>• **0 dev-жаргона и таймингов (`8zg`):** никаких `LLM`, `RAG`, `ReAct`, `BiDi`, `API`, `WebSocket`, `indexeddb`, `UUID`, `Gemini • <300мс`, `Vision <50мс`, `DLP`, `AuthTag`, `DLQ`, `SQL`.<br>• 0 JSON/YAML-диффов и моноширинных ключей настроек. |
| **Инженерный контур: `IT-Admin & Pro Console` (`S6`)** *(Скрыт по умолчанию `0px`; только `owner` / `system_admin` с правом `system.it_admin`)* | 1. **Branch Clone & Git-style Diff:** выбор эталонного филиала или JSON/YAML → 2-панельный Diff (`Безопасные` vs `Критические: RBAC/Касса/Прайс`) → 1 ACID TX с `batch_id` + быстрый `Undo`.<br>2. **MCP Hub & `mcp_config.json` (Контур `C3`):** реестр локальных (`desktop_stdio`) и удалённых (`cloud_remote`) MCP-серверов, валидируемый Zod-редактор `mcp_config.json`, список экспортируемых Tools/Resources/Prompts, проверка SSRF (`isPrivateBridgeHost`), статус соединения и перезапуск коннектора.<br>3. **`Anti-Exfiltration DLP Shield` (Контур `SEC-6`):** управление политиками защиты базы пациентов от увода персоналом:<br>&nbsp;&nbsp;• *Маскировка телефонов* (`+7 (916) •••-••-67` с кнопкой «Показать на 15 сек» и обязательной записью `actorUserId + patientId` в аудит);<br>&nbsp;&nbsp;• *Почасовые лимиты раскрытия карточек/телефонов по ролям* (например, `registrar <= 40/ч`, `doctor` — только пациенты своей смены, `marketer` — обезличенные агрегаты без телефонов);<br>&nbsp;&nbsp;• *Запрет массового экспорта Excel/CSV* без одобрения `owner` + одноразового кода;<br>&nbsp;&nbsp;• *Живая лента аномалий DLP* («Регистратор X открыл 38 телефонов за 10 мин — доступ к просмотру телефонов приостановлен · [Разблокировать / Завершить сессию]»).<br>4. **`Nightly Restore Drill` & Монитор бэкапов (`DENTETB2`):** статус последней автоматической ночной проверки восстановления во временную схему PG18 (дата, время развёртывания, проверено таблиц `213/213`, верификация `AES-256-GCM AuthTag`, статус облачной копии S3/Я.Диск, свободное место диска `fs.statfs`, кнопка **`Запустить Restore Drill сейчас`** и печать бумажного Recovery-ключа).<br>5. **Сейф секретов (`KeyRing` + ротация `kid`), 7 очередей + DLQ Retry, Вебхуки Replay, Карта рабочих мест и быстрый экспорт Sanitized Support Diagnostics ZIP.** | • **0 открытых секретов в GET-ответах и UI** (только `maskedHint` `••••9a4f`);<br>• **0 ПДн/диагнозов** в `diagnostics-bundle` ZIP и `config-bundle` JSON/YAML экспорте;<br>• **0 рекламных таймингов `<50мс`** даже в IT-консоли — только честные замеренные `latencyMs` последнего probe! |

---

## РАЗДЕЛ 6. ТОЧНЫЕ TYPESCRIPT / ZOD / SQL КОНТРАКТЫ ЯДРА И АРХИТЕКТУРНЫЕ ДИАГРАММЫ

### 6.1. Схема PostgreSQL 18 (DDL-миграции + Drizzle Schema + `FORCE RLS`)

> **Обязательные инварианты PG18 (Мандаты 8bg, 8bm, 8bo):**
> 1. Все первичные ключи — `uuid PRIMARY KEY DEFAULT uuidv7()`.
> 2. На **каждой** новой таблице включается `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` с политикой `organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid OR current_setting('app.superuser_bypass', true) = 'on'`.
> 3. Все 5 новых таблиц автоматически подхватываются динамическим DR-реестром `DENTETB2` (Волна 1-A); при добавлении миграции прогнать `npm run check:migration-drift` (обязательно `0`) и тест паритета `backupSchemaParity.test.ts`.
> 4. Все денежные значения внутри `value_json` хранятся строго в целых копейках (`*Kopecks`), никаких float-рублей.

```sql
-- ============================================================================
-- 1. ЕДИНОЕ 4-УРОВНЕВОЕ ХРАНИЛИЩЕ НАСТРОЕК (Org -> Branch -> Workstation -> User)
-- ============================================================================
CREATE TABLE clinic_settings_v2 (
  id                  UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  scope_type          TEXT NOT NULL CHECK (scope_type IN ('org', 'branch', 'workstation', 'user')),
  -- Для 'org' = organization_id; для 'branch' = clinics.id; для 'workstation' = workstation_profiles.id; для 'user' = users.id
  scope_id            UUID NOT NULL,
  setting_key         TEXT NOT NULL,
  value_json          JSONB NOT NULL,
  value_version       INTEGER NOT NULL DEFAULT 1,
  updated_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_clinic_settings_v2_scope_key
    UNIQUE (organization_id, scope_type, scope_id, setting_key)
);

CREATE INDEX idx_clinic_settings_v2_org_scope
  ON clinic_settings_v2 (organization_id, scope_type, scope_id);
CREATE INDEX idx_clinic_settings_v2_org_key
  ON clinic_settings_v2 (organization_id, setting_key);

ALTER TABLE clinic_settings_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_settings_v2 FORCE ROW LEVEL SECURITY;

-- ============================================================================
-- 2. ШИФРОВАННЫЙ СЕЙФ СЕКРЕТОВ КЛИНИКИ (AES-256-GCM + KeyRing kid + AAD)
-- ============================================================================
CREATE TABLE clinic_encrypted_secrets (
  id                  UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  scope_type          TEXT NOT NULL CHECK (scope_type IN ('org', 'branch', 'workstation', 'user')),
  scope_id            UUID NOT NULL,
  secret_key          TEXT NOT NULL,        -- e.g. 'ai.gemini.api_key', 'acquiring.sber.webhook_secret', 'telephony.uis.api_key'
  provider_group      TEXT NOT NULL,        -- 'ai' | 'messengers' | 'telephony' | 'acquiring' | 'backup' | 'gov' | 'lookup' | 'network'
  -- Формат: v1:<kid>:<base64url_iv>:<base64url_tag>:<base64url_ciphertext>
  -- AAD при шифровании = `${organization_id}:${scope_type}:${scope_id}:${secret_key}`
  encrypted_payload   TEXT NOT NULL,
  encryption_kid      TEXT NOT NULL,        -- Версия ключа из KeyRing ('k1', 'k2', 'org-dek-v1', переносимый DEK вместо привязанного к ПК dpapi-v1 для сохранности при переезде с Recovery Key!)
  masked_hint         TEXT NOT NULL,        -- Строго безопасный суффикс, например '••••9a4f' (никогда > 4 символов!)
  last_verified_at    TIMESTAMPTZ,
  last_verify_ok      BOOLEAN,
  last_verify_message TEXT,
  updated_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_clinic_encrypted_secrets_scope_key
    UNIQUE (organization_id, scope_type, scope_id, secret_key)
);

CREATE INDEX idx_clinic_encrypted_secrets_org_group
  ON clinic_encrypted_secrets (organization_id, provider_group);
CREATE INDEX idx_clinic_encrypted_secrets_kid
  ON clinic_encrypted_secrets (encryption_kid);

ALTER TABLE clinic_encrypted_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_encrypted_secrets FORCE ROW LEVEL SECURITY;

-- ============================================================================
-- 3. ПАСПОРТА КОНКРЕТНЫХ ПК / КАБИНЕТОВ / ПЛАНШЕТОВ (Scope: workstation)
-- ============================================================================
CREATE TABLE workstation_profiles (
  id                  UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  clinic_id           UUID REFERENCES clinics(id) ON DELETE SET NULL,
  chair_id            UUID REFERENCES chairs(id) ON DELETE SET NULL,
  -- Стабильный идентификатор машины (Electron userData/workstation.json или браузерный device token hash)
  device_fingerprint  TEXT NOT NULL,
  display_name        TEXT NOT NULL,        -- e.g. 'Ресепшен · Моноблок 1', 'Кабинет 2 · Терапия'
  platform            TEXT NOT NULL CHECK (platform IN ('electron_win', 'electron_mac', 'electron_linux', 'web_desktop', 'android_apk', 'ios_web')),
  node_role           TEXT NOT NULL DEFAULT 'client_workstation'
                        CHECK (node_role IN ('server_host', 'client_workstation', 'kiosk', 'lounge_display', 'second_monitor')),
  hardware_tier       TEXT NOT NULL DEFAULT 'balanced'
                        CHECK (hardware_tier IN ('potato', 'low', 'balanced', 'ultra')),
  low_spec_override   TEXT NOT NULL DEFAULT 'auto'
                        CHECK (low_spec_override IN ('auto', 'force_low_spec', 'force_full')),
  -- Локальные параметры принтеров, COM-портов, HotFolder, URL локальных мостов (Whisper/DICOM/OHIF)
  peripherals_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  local_bridges_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  lan_ip              TEXT,
  app_version         TEXT,
  is_active           BOOLEAN NOT NULL DEFAULT true,
  last_seen_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_workstation_org_fingerprint UNIQUE (organization_id, device_fingerprint)
);

CREATE INDEX idx_workstation_profiles_org_clinic
  ON workstation_profiles (organization_id, clinic_id);

ALTER TABLE workstation_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE workstation_profiles FORCE ROW LEVEL SECURITY;

-- ============================================================================
-- 4. ВЕРСИОННЫЙ ЖУРНАЛ ИЗМЕНЕНИЙ НАСТРОЕК С МГНОВЕННЫМ UNDO / ROLLBACK
-- ============================================================================
CREATE TABLE settings_audit_log (
  id                  UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  batch_id            UUID NOT NULL,        -- Группирует атомарное сохранение формы / JSON-импорт / пресет
  scope_type          TEXT NOT NULL CHECK (scope_type IN ('org', 'branch', 'workstation', 'user')),
  scope_id            UUID NOT NULL,
  setting_key         TEXT NOT NULL,
  is_secret           BOOLEAN NOT NULL DEFAULT false,
  -- Для секретов строго NULL (никогда не писать открытые токены в аудит!)
  old_value_json      JSONB,
  new_value_json      JSONB,
  change_source       TEXT NOT NULL CHECK (change_source IN ('ui', 'onboarding', 'ai_copilot', 'json_import', 'branch_clone', 'rollback', 'api')),
  actor_user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_display_name  TEXT,
  reason              TEXT,
  reverted_at         TIMESTAMPTZ,
  reverted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  revert_batch_id     UUID,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_settings_audit_log_org_time
  ON settings_audit_log (organization_id, created_at DESC, id DESC);
CREATE INDEX idx_settings_audit_log_org_key
  ON settings_audit_log (organization_id, setting_key, created_at DESC);
CREATE INDEX idx_settings_audit_log_batch
  ON settings_audit_log (organization_id, batch_id);

ALTER TABLE settings_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings_audit_log FORCE ROW LEVEL SECURITY;

ALTER TABLE settings_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings_audit_log FORCE ROW LEVEL SECURITY;

-- ============================================================================
-- 5. ПЕРСОНАЛЬНЫЙ ПРОГРЕСС ОНБОРДИНГА СОТРУДНИКА (12 РОЛЕЙ + УЧЕБНАЯ КАРТОЧКА)
-- ============================================================================
CREATE TABLE user_onboarding_progress (
  id                          UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id             UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id                     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_track_id               TEXT NOT NULL,      -- 'owner' | 'head_doctor' | 'doctor' | 'registrar' | ... (12 ролей)
  status                      TEXT NOT NULL DEFAULT 'not_started'
                                CHECK (status IN ('not_started', 'in_progress', 'completed', 'dismissed')),
  completed_steps_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
  checklist_dismissed_keys    JSONB NOT NULL DEFAULT '[]'::jsonb,
  training_sandbox_patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
  training_sandbox_expires_at TIMESTAMPTZ,
  started_at                  TIMESTAMPTZ,
  completed_at                TIMESTAMPTZ,
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_onboarding_org_user UNIQUE (organization_id, user_id)
);

ALTER TABLE user_onboarding_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_onboarding_progress FORCE ROW LEVEL SECURITY;

-- ============================================================================
-- 6. ТОЧЕЧНЫЕ РАСШИРЕНИЯ СУЩЕСТВУЮЩИХ ТАБЛИЦ (БЕЗ ЛОМАЮЩИХ МИГРАЦИЙ)
-- ============================================================================
ALTER TABLE clinics
  ADD COLUMN IF NOT EXISTS kpp TEXT,
  ADD COLUMN IF NOT EXISTS medical_license_annex TEXT,
  ADD COLUMN IF NOT EXISTS brand_logo_url TEXT,
  ADD COLUMN IF NOT EXISTS stamp_image_url TEXT,
  ADD COLUMN IF NOT EXISTS signature_image_url TEXT,
  ADD COLUMN IF NOT EXISTS portal_accent_hex TEXT,
  ADD COLUMN IF NOT EXISTS working_hours_json JSONB;

ALTER TABLE clinic_hardware_devices
  ADD COLUMN IF NOT EXISTS clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS workstation_id UUID REFERENCES workstation_profiles(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS chair_id UUID REFERENCES chairs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_hardware_devices_workstation
  ON clinic_hardware_devices (organization_id, workstation_id);

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS permission_overrides_json JSONB NOT NULL DEFAULT '{"allow":[],"deny":[]}'::jsonb,
  ADD COLUMN IF NOT EXISTS is_medical_worker BOOLEAN NOT NULL DEFAULT true;

-- Изоляция «Учебной карточки» (Safe Training Sandbox) от реальной кассы, ЗП, ККТ и отчётов
ALTER TABLE patients         ADD COLUMN IF NOT EXISTS is_training_sandbox BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE appointments     ADD COLUMN IF NOT EXISTS is_training_sandbox BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE visits           ADD COLUMN IF NOT EXISTS is_training_sandbox BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE patient_invoices ADD COLUMN IF NOT EXISTS is_training_sandbox BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_patients_training_sandbox
  ON patients (organization_id) WHERE is_training_sandbox = true;
```

### 6.2. Точные TypeScript и Zod контракты (`packages/shared/src/settings/`)

```ts
// packages/shared/src/settings/registryTypes.ts
import { z } from "zod";
import type { ClinicMode, StaffRole } from "../index.js";

export const settingScopeTypeSchema = z.enum(["org", "branch", "workstation", "user"]);
export type SettingScopeType = z.infer<typeof settingScopeTypeSchema>;

export const settingTierSchema = z.enum(["basic", "guided", "power_user", "it_admin"]);
export type SettingTier = z.infer<typeof settingTierSchema>;

export const settingsSectionIdSchema = z.enum([
  "profile",
  "clinic",
  "team",
  "clinical",
  "finance",
  "hardware",
  "integrations",
  "ai",
  "data",
  "it_admin",
]);
export type SettingsSectionId = z.infer<typeof settingsSectionIdSchema>;

export const settingsSaveModeSchema = z.enum(["instant_optimistic", "dirty_save_bar"]);
export type SettingsSaveMode = z.infer<typeof settingsSaveModeSchema>;

export interface SettingDefinition<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  /** Стабильный ключ в dot-notation, например "clinical.autonomy.max_doctor_discount_percent" */
  readonly key: string;
  readonly section: SettingsSectionId;
  readonly subsection: string;
  readonly titleRu: string;
  readonly descriptionRu: string;
  /** Живые русские синонимы для поиска в Настройках и Ctrl+K Omnibar */
  readonly keywordsRu: readonly string[];
  readonly schema: TSchema;
  readonly defaultValue: z.infer<TSchema>;
  /** Разрешённые скоупы в порядке приоритета (от общего к частному) */
  readonly allowedScopes: readonly SettingScopeType[];
  readonly tier: SettingTier;
  readonly saveMode: SettingsSaveMode;
  readonly readPermission: string;
  readonly writePermission: string;
  /** Если задано — настройка скрыта в перечисленных режимах масштаба (0px шума в solo_doctor!) */
  readonly hiddenInModes?: readonly ClinicMode[] | undefined;
  readonly isSecret?: boolean | undefined;
  /** ID живого тестера POST /api/settings/test-connection/:testerId */
  readonly connectionTesterId?: string | undefined;
  /** Текст предупреждения при опасном изменении (например, смена СНО или сброс прав) */
  readonly impactWarningRu?: string | undefined;
  /** Можно ли включать в JSON/YAML клон филиала */
  readonly exportableInBranchClone: boolean;
}

export interface ResolvedSettingValue<T = unknown> {
  readonly key: string;
  readonly effectiveValue: T;
  readonly sourceScope: SettingScopeType | "default" | "env_fallback";
  readonly sourceScopeId: string | null;
  readonly isOverriddenAtRequestedScope: boolean;
  readonly inheritedValue?: T | undefined;
  readonly updatedAt: string | null;
  readonly updatedByDisplayName: string | null;
}

// Контракт пакетного сохранения (1 ACID TX + 1 batch_id в settings_audit_log)
export const settingsBatchUpdateSchema = z
  .object({
    scopeType: settingScopeTypeSchema,
    scopeId: z.string().uuid(),
    reason: z.string().trim().max(300).optional(),
    source: z.enum(["ui", "onboarding", "ai_copilot", "json_import", "branch_clone", "api"]).default("ui"),
    changes: z
      .array(
        z
          .object({
            key: z.string().min(3).max(160),
            /** null при action='reset_to_inherited' удаляет override текущего скоупа */
            action: z.enum(["set", "reset_to_inherited"]).default("set"),
            value: z.unknown().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

// Контракт JSON/YAML конфиг-бандла для клонирования филиала / IaC
export const clinicConfigBundleV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    exportedAt: z.string().datetime(),
    sourceOrganizationName: z.string(),
    sourceBranchName: z.string().nullable(),
    scope: z.enum(["org", "branch"]),
    settings: z.record(z.string(), z.unknown()),
    roleMatrixOverrides: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    chairs: z
      .array(
        z.object({
          name: z.string(),
          specialty: z.string().optional(),
          workingHours: z.unknown().optional(),
        }),
      )
      .optional(),
    /** Строго список имён секретов без значений: сисадмин видит, какие ключи нужно задать в Сейфе */
    requiredSecretKeys: z.array(z.string()),
    /** Уникальные поля целевого филиала (КПП, лицензия, адрес, ФН, часовой пояс) НЕ перезаписываются при клонировании! */
    excludedBranchUniqueKeys: z.array(z.string()).default(["clinic.kpp", "clinic.license_number", "clinic.address", "clinic.timezone", "fiscal.fn_serial"]),
  })
  .strict();

// Контракт атомарного завершения Онбординга v2 (заменяет разрыв Step3 / complete)
export const onboardingCompleteV2Schema = z
  .object({
    profile: z
      .object({
        clinicName: z.string().trim().min(1).max(160),
        phone: z.string().trim().max(40).default(""),
        timezone: z.string().trim().min(3).max(80).default("Europe/Moscow"),
        mode: z.enum(["solo_doctor", "one_chair", "small_clinic", "network_clinic"]),
        specialties: z.array(z.string()).default(["therapy", "hygiene"]),
        inn: z.string().trim().max(12).optional(),
        kpp: z.string().trim().max(9).optional(),
        ogrn: z.string().trim().max(15).optional(),
        legalAddress: z.string().trim().max(500).optional(),
        signatoryName: z.string().trim().max(200).optional(),
      })
      .strict(),
    chairs: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(120),
            specialty: z.string().trim().max(64).default("therapist"),
            isDefault: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    schedule: z
      .object({
        workdayStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        workdayEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        workingDays: z.array(z.number().int().min(0).max(6)).min(1),
        defaultVisitMinutes: z.number().int().min(10).max(180).default(30),
        appointmentBufferMinutes: z.number().int().min(0).max(60).default(5),
      })
      .strict(),
    /** Честная передача выбранных и отредактированных стартовых услуг в копейках BIGINT (для >200 услуг — Omni-Migrator) */
    starterServices: z
      .array(
        z
          .object({
            code: z.string().trim().min(1).max(64),
            title: z.string().trim().min(1).max(240),
            category: z.string().trim().min(1).max(80),
            specialty: z.string().trim().max(80).optional(),
            priceKopecks: z.number().int().nonnegative(),
            durationMinutes: z.number().int().positive().max(360).default(30),
            taxDeductible: z.boolean().default(true),
          })
          .strict(),
      )
      .max(500)
      .optional(),
    /** Опциональное быстрое добавление команды на Шаге 2 с автогенерацией PIN/инвайта */
    initialTeam: z
      .array(
        z
          .object({
            fullName: z.string().trim().min(2).max(160),
            role: z.enum(STAFF_ROLES), // Честный Zod enum всех 12 ролей вместо слепого `as z.ZodType<StaffRole>`!
            generatePin: z.boolean().default(true),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    /** Найденное Electron-оборудование для привязки к текущему workstationId */
    detectedWorkstation: z
      .object({
        deviceFingerprint: z.string().min(8).max(128),
        displayName: z.string().min(1).max(120),
        selectedDevicePresets: z.array(z.string()).default([]),
      })
      .strict()
      .optional(),
  })
  .strict();

// Обязательное расширение electron/preload.cjs (закрытие GAP-06)
export interface DesktopNativeSettingsExtension {
  detectDentalHardware: () => Promise<Array<{ presetId: string; name: string; vendor: string; detectedPath: string; protocol: string }>>;
  getDentalHardwarePresets: () => Promise<unknown[]>;
  pickDirectoryDialog: (options?: { title?: string; defaultPath?: string }) => Promise<{ canceled: boolean; path: string | null }>;
  getWorkstationIdentity: () => Promise<{ deviceFingerprint: string; hostname: string; displayName: string; nodeRole: string }>;
  saveWorkstationLocalConfig: (patch: Record<string, unknown>) => Promise<{ ok: boolean }>;
  detectLocalLegacyCrms: () => Promise<Array<{ vendor: string; detectedPath: string; estimatedSizeMb: number }>>;
  exportRecoveryKeySheet: () => Promise<{ recoveryPhraseMasked: string; printableHtmlReady: boolean }>;
}
```

### 6.3. Каноническая карта REST API v2 (100% на `routeFactories.ts` + `unifiedAuthPerimeter`)

Никаких `permission: "public"` на защищённых роутах, никаких 8 дублей-алиасов, никакого `x-dente-admin-secret` в браузере:

| Метод и путь | Фабрика маршрута | Право RBAC | Назначение |
|---|---|---|---|
| `GET /api/settings/v2/resolved` | `defineTenantQuery` | `anyOf(authenticated)` | Возвращает каскадно-вычисленные настройки (`Org → Branch → Workstation → User`) для запрошенного скоупа с метаданными источника (`sourceScope`) и фильтрацией по правам роли. |
| `PATCH /api/settings/v2/batch` | `defineTenantMutation` | per-key из Registry | Атомарно валидирует по Zod-схемам реестра, проверяет RBAC по каждому ключу, обновляет `clinic_settings_v2`, пишет `settings_audit_log` (`batch_id`), шлёт `PG NOTIFY dente_settings_changed`. |
| `GET /api/settings/v2/audit` | `defineTenantQuery` | `settings.read` | Keyset-лента `settings_audit_log` с фильтрами по `settingKey`, `actorUserId`, `scopeType`, `batchId`. |
| `POST /api/settings/v2/audit/:batchId/rollback` | `defineTenantMutation` | `settings.write` | Атомарно откатывает не-секретные ключи из `batchId` к `old_value_json` (`is_secret = true` пропускаются с предупреждением, чтобы не затереть токены!), помечает `reverted_at` и пишет `change_source='rollback'`. |
| `GET /api/settings/v2/secrets` | `defineTenantQuery` | `system.secrets.read` | Список метаданных секретов (`maskedHint`, `encryptionKid`, `lastVerifyOk`) — **0 открытых значений!** |
| `PUT /api/settings/v2/secrets/:secretKey` | `defineTenantMutation` | `system.secrets.write` | Шифрует секрет AES-256-GCM с активным `kid` и AAD, обновляет `clinic_encrypted_secrets`, пишет `[REDACTED]` в `settings_audit_log`. |
| `DELETE /api/settings/v2/secrets/:secretKey` | `defineTenantMutation` | `system.secrets.write` | Удаляет секрет из БД (возврат к `env_fallback` или «не задан»). |
| `POST /api/settings/v2/secrets/rotate-key` | `defineStreamRoute` (micro-TX) | `system.it_admin` | Фоновая батчевая перешифровка по 200 строк на новый `kid` из `KeyRing` (прежний `kid` сохраняется в `decrypt-only`). |
| `POST /api/settings/v2/test-connection/:provider` | `defineStreamRoute` (0 PG TX при сетевом I/O!) | `settings.write` | Единый живой тестер для всех 10 типов подключений (`AbortSignal.timeout(5000)`) + сохранение `last_verified_at`. |
| `GET /api/settings/v2/workstations` | `defineTenantQuery` | `settings.read` | Карта всех рабочих мест клиники (`workstation_profiles`) с привязанными ККТ/визиографами и статусом online. |
| `PUT /api/settings/v2/workstations/register` | `defineTenantMutation` | `authenticated` | Регистрация/heartbeat текущего ПК, сохранение его `hardware_tier`, `low_spec_override`, `peripherals_json`, `local_bridges_json`. |
| `GET /api/settings/v2/config-bundle/export` | `defineTenantQuery` | `system.it_admin` | Санитизированный JSON/YAML экспорт конфигурации организации или филиала (0 секретов, 0 ПДн). |
| `POST /api/settings/v2/config-bundle/preview-diff` | `defineTenantQuery` | `system.it_admin` | Возвращает безопасный и критический Diff относительно целевого филиала (dry-run без записи!). |
| `POST /api/settings/v2/config-bundle/apply` | `defineTenantMutation` | `system.it_admin` | Применяет выбранные пункты Diff в одной ACID-транзакции с единым `batch_id` (мгновенный Undo). |
| `POST /api/onboarding/v2/complete` | `defineTenantMutation` | `settings.write` | Атомарно сохраняет профиль, реквизиты, кресла, график, **выбранный прайс в `*Kopecks`**, начальную команду (PIN/инвайты) и оборудование первого ПК. |
| `GET /api/onboarding/v2/checklist` | `defineTenantQuery` | `authenticated` | Вычисленный из живой БД статус 7 пунктов запуска клиники + персональный `user_onboarding_progress` текущего сотрудника. |
| `POST /api/onboarding/v2/ai-preview` | `defineStreamRoute` (0 PG TX при LLM!) | `settings.write` | Принимает 1 фразу/голос владельца → прогоняет `AiPrivacyFirewall` + `configureClinicSetupTool v2` в режиме `dryRun: true` → отдаёт редактируемое превью. |
| `POST /api/onboarding/v2/training-sandbox` / `DELETE` | `defineTenantMutation` | `authenticated` | Идемпотентное создание и атомарное удаление «Учебной карточки» (`is_training_sandbox = true`) текущего сотрудника. |
| `GET /api/system/ops/health-overview` | `defineStreamRoute` | `system.it_admin` | Живая телеметрия PG18/пула/диска, все 7 очередей + DLQ, Cloud Relay, медленные SQL. |
| `POST /api/system/ops/queues/:domain/:id/retry` | `defineTenantMutation` | `system.it_admin` | Повторная отправка зависшей задачи/чека/сообщения из любой из 7 очередей. |
| `POST /api/system/diagnostics-bundle` | `defineStreamRoute` | `system.it_admin` | Быстрое скачивание очищенного ZIP Support Bundle (проходит через `sanitizePayload` + `stripDiagnosisPayload`). |

### 6.4. Диаграммы потоков ядра

#### Диаграмма 1: Сквозной жизненный цикл изменения настройки, 4-скоуповый каскад и мгновенный Undo
```mermaid
sequenceDiagram
    participant UI as Settings UI / Ctrl+K / AI DENTA
    participant API as Fastify routeFactories + unifiedAuthPerimeter
    participant REG as Declarative Settings Registry (Zod)
    participant PG as PostgreSQL 18 (FORCE RLS)
    participant BUS as PG NOTIFY + React Query

    UI->>API: PATCH /api/settings/v2/batch (Idempotency-Key UUIDv7)
    API->>REG: Validate key, scopeType, Zod schema & RBAC permission
    REG-->>API: Validated + isSecret flag
    API->>PG: BEGIN READ WRITE TX (SET LOCAL app.current_tenant)
    alt isSecret == true
        API->>PG: AES-256-GCM encrypt(kid, AAD) -> UPSERT clinic_encrypted_secrets
        API->>PG: INSERT settings_audit_log (old/new = NULL, is_secret = true)
    else regular setting
        API->>PG: SELECT old_value -> UPSERT clinic_settings_v2
        API->>PG: INSERT settings_audit_log (batch_id, old_value_json, new_value_json)
    end
    PG-->>API: COMMIT OK
    API->>BUS: PG NOTIFY dente_settings_changed (orgId, scope, keys)
    API-->>UI: 200 OK { batchId, resolvedDelta }
    UI->>UI: Invalidate clinicQueryKeys.settings + show toast "Сохранено [Отменить]"
```

#### Диаграмма 2: Клонирование настроек филиала (Config-as-Code)
```mermaid
flowchart LR
    B1["Эталонный Филиал #1<br/>(или JSON/YAML файл)"] --> EXP["GET /config-bundle/export<br/>(0 секретов, 0 ПДн)"]
    EXP --> DIFF["POST /config-bundle/preview-diff<br/>Сравнение с Филиалом #2"]
    DIFF --> UI_D["Визуальный Git-style Diff в IT-Консоли:<br/>• Безопасные правки (график, шаблоны, прайс)<br/>• Критические правки (RBAC, касса)<br/>• Список секретов к ручному вводу в Сейф"]
    UI_D -->|"Выбрать галочками + Применить"| APP["POST /config-bundle/apply<br/>1 ACID TX + 1 batch_id"]
    APP --> AUD["settings_audit_log<br/>(Мгновенный Undo всего клона)"]
```

---

## РАЗДЕЛ 7. МАСТЕР-ДОРОЖНАЯ КАРТА РЕАЛИЗАЦИИ (`WAVES S1 → S6`), ПЛАН КОНСОЛИДАЦИИ 652 ФАЙЛОВ И «ЗАЩИТА ОТ ДУРАКА»

### 7.1. Граф зависимостей волн `S1 → S6` и стыковка с глобальными дорожными картами (`F`, `B`, `M`)

```mermaid
flowchart LR
    S1["S1: Ядро БД, Registry, Secret Vault & Audit/Undo<br/>(Tier 1 · Фундамент · Стык с B2/B7)"] --> S2["S2: Онбординг 2.0, AI-Setup v2, ИНН, 12 Ролей & Sandbox<br/>(Tier 1 · Time-to-Value < 3 мин · Стык с F4/M5)"]
    S1 --> S3["S3: Новая оболочка Настроек (9 разделов + Поиск Ctrl+K)<br/>(Tier 1 · Снос 4 навигаторов · Стык с F1/F2)"]
    S3 --> S4["S4: Консолидация 652 файлов + Все 9 доменов + RBAC 12<br/>(Tier 2 · «Настраивается ВСЁ» + 10 живых тестеров)"]
    S1 --> S5["S5: Electron IPC Bridge, Workstation Profiles & Hardware<br/>(Tier 2 · Стык с B6 Electron DPAPI & F6 Mobile HIG)"]
    S4 --> S5
    S4 --> S6["S6: IT-Admin Power Console, Branch Clone, Diagnostics & E2E<br/>(Tier 3 · Power-User + 4-State Proof + Ratchet Burn)"]
    S5 --> S6
```

### 7.2. Сводная таблица KPI волн `S1 → S6` (ДО → ПОСЛЕ)

| Волна | Приоритет & Факт (`03.12`) | Измеримый KPI (ДО → ПОСЛЕ) | Стык с соседними планами |
|---|---|---|---|
| **S1** | **Tier 1 · ✅ DONE (`HEAD`, `098fabbc6c` + `S1-B`)** | **Ядро конфигурации, Секреты и Аудит:** таблиц ядра `0 → 6` под `FORCE RLS` и в DR `DENTETB2`; декларативный реестр `@dental/shared/settings`: `0 → 143` ключа; `KeyRing v1:<kid>:...` и `ClinicSecretVaultService`; снос `deepClinicalSettingsStore` выполнен в worktree `S4-A` (осталось `19` `clinical_admin_secret_leak` в `components/settings/`). | `B1/B2` (`routeFactories`, `PG NOTIFY`), `S1-DDL + S1-B ✅`. |
| **S2** | **Tier 1 · ✅ `S2-A` / 🟡 `S2-B` (`92%`, `f824d1eb86`)** | **Онбординг 2.0 «За 3 минуты»:** `OnboardingWizardModal` + `useOnboardingLogic` + `TopBarOnboardingStrips` снесены; `ClinicLaunchWizard` (`688L`), **`14` ролевых треков**, `RoleWelcomeSheet`, `TrainingSandboxBanner` в `HEAD`. **Минор-остаток:** `git rm` неиспользуемого `RapidLaunchWizard.tsx` (`316L`). | `F4`, `M5` (Omni-Migrator 2.0 на Экране 0), `F5`. |
| **S3** | **Tier 1 · 🟡 `S3-A` (`88%`, `1df3f00c5e`)** | **Новая оболочка Настроек (9 разделов + Поиск):** `SettingsWorkspaceShell` (`472L`), `SettingsSearchBar`, `SettingsScopeSelector`, `SettingsDirtySaveBar`, `useSettingsV2` (`useClinicQuery`), поиск в `Ctrl+K` `Omnibar`, снос 9 legacy-файлов в `HEAD`. **Остаток (`S3-B`/чистка):** убрать дубли бэкапа и аудита в `SettingsSectionContent.tsx:216-229`, `SettingsImportsTab` (`:248-257`) и 0-caller сирот в `components/settings/` (`AdminSubTabContent`, `StaffSecurityTab` и др.). | `F1`, `F2`, `F4` (`HotkeyScopeRegistry`). |
| **S4** | **Tier 2 · ✅ `S4-A` (`1232b5b473`) & ✅ `S4-B` (`VisualQA R2 16/16 ACCEPT`, 108 `git rm`)** | **«Настраивается ВСЁ» + 10 Живых Тестеров + `Zero-Config Auto-Wiring` + Консолидация:** в `HEAD` готовы `S4-A` (Домены 1–5, 12 ролей RBAC, снос `deepClinicalSettingsStore` и `DoctorAnesthesiaToxicityCalculator`) и **`S4-B`** (`AiAndVoiceSection`, `IntegrationsSection`, `DataBackupAuditSection`, `HardwareAndWorkstationSection`, `ConnectionTesterCard`, `ClinicSecretVaultInput`, `10/10` тестеров, снос `108` legacy-файлов `654 → 546`, `19/19` + `139/139` PASS, `VisualQA R2 16/16 ACCEPT`). **Хвост до полной чистоты (ожидает `C1–C4` `DDL 0328`):** (1) перевести `enabledSkills`/`enabledTasks` в `AiAndVoiceSection.tsx` с локального состояния на PG18 `agent_skills`/`agent_scheduled_tasks`; (2) дожать снос оставшихся 52 совместимых `telegram/` файлов в `components/settings/` после отвязки тестов `documents/`/`schedule/`. | `B5`, `C1–C4`, `F2`, `M5`, `2a1fc4585d` (`connectionTestersRoutes`). |
| **S5** | **Tier 2 · ✅ `S5-A` (`6af0e80ccd`) / ✅ `S5-B` (`HEAD`, `VisualQA R2 ACCEPT`)** | **Workstation Scope, Electron IPC & Apple HIG 9/9:** `S5-A ✅` (`12+5` IPC в `preload.cjs`, `workstationId` в `hardware.ts`, снос заглушек визиографа; техдолг: `useHardwareSettings.ts` `830L`). **`S5-B ✅ DONE` (`Horizon-S5B-S6`):** физически снесены (`git rm`) **`29`** старых файлов `components/settings/mobile/` (`546 → 517` файлов в `settings`), вычищены мобильные табы/фильтры/карточки Настроек на `390×844` (9/9 разделов без таблиц, клиппинга и `overflow-x`). | `B6`, `F6` (Mobile HIG), `MobileTabBar.css`. |
| **S6** | **Tier 3 · ✅ `DONE (HEAD — Horizon-S5B-S6 + Horizon-S6-ConfigAuditSnapshot, VisualQA-L1 ACCEPT)`** | **IT-Admin & Pro Console (`0px` для врача!):** в `SettingsSectionContent.tsx` подключена боевая `ItAdminConsoleSection.tsx` (Сейф секретов, Клонирование филиалов с 2-панельным Diff, 5 доменов очередей, Диагностика и проверка бэкапов) + `configBundleService.ts` / `configBundleRoutes.ts` (`routeFactories`) + `ConfigAuditSnapshot` (`configAuditSnapshot.ts` -> 1-строчный срез `БЫЛО→СТАЛО` в `audit_events`/`clinical_audit_logs`, `AuditLogsPanel`, `SettingsAuditHistoryPanel`), `waveS5bS6SettingsConfigBundle 5/5` + `s5bS6MobileAndItAdmin 6/6` + `VisualQA-L1 12/12 ACCEPT` `docs/proofs/s6-config-audit/`. *(Дальнейший слой поверх `0328`: `C1–C4` UI MCP Hub / Skills / Rules.)* | `B7` (`ServerHealthWatchdog`), `C1–C4` (`MCP Hub`), `SEC-6` (`DLP`), `F7/F8`. |

---

### 7.3. Готовые атомарные ТЗ-пакеты для будущих агентов-работников (`S1-A → S6-B`)

Каждый пакет спроектирован так, чтобы укладываться в правило роя (`<= 6` параллельных воркеров, ветка `main`, непересекающиеся файлы, 0 `npm run typecheck` от воркеров — только таргетные тесты по Части 6Г).

#### Волна `S1` — Фундамент БД, `Declarative Settings Registry`, `ClinicSecretVault` и `SettingsAuditService`

- **Пакет `S1-A` (Backend/Shared Core — Registry + `chairsRoutes` `tx` ✅ DONE (`098fabbc6c`, 01.12.2026); DDL-расширение `S1-DDL` идёт в слот `0310_*` после `B3-B` `0309_*` и СТРОГО ДО финального `ROT-014` сквоша в `B7`):**
  - **Выполнено (Registry + `chairsRoutes.ts` `tx`):**
    - Создан `packages/shared/src/settings/` (`registryTypes.ts`, 9 модулей в `domains/*.ts` до 297L каждый, `registryDefinitions.ts`, `registrySearch.ts`, `index.ts`, экспорт `./settings` в `packages/shared/package.json` и реэкспорт в `packages/shared/src/index.ts`; фактически `143` уникальных ключа [`profile: 14, clinic_branches: 16, schedule_chairs: 14, clinical_emr: 16, finance_cashbox: 17, hardware_lan: 16, integrations_channels: 18, ai_voice: 15, data_backup_security: 17`] с Zod-схемами `.strict()`, только `*Kopecks`, поиск с синонимами/транслитом и RBAC/`isItOnly`-фильтрацией).
    - Проброшен явный `tx` в `apps/api/src/routes/settings/chairsRoutes.ts` (`:50,84,157,241,317`) через `apps/api/src/routes/settings/chairTxOperations.ts` (`createChairWithTx`, `updateChairWorkingHoursWithTx`, `updateChairProfileWithTx`, `deactivateChairWithTx`) без повторного `withTenantCtx` / глобального `db` внутри TX (примечание: `apps/api/src/db/settings/chairQueries.ts:14,83,116,201` по-прежнему не принимает `externalTx`, а по факту `Scout-S1B` имеет `0` вызовов в кодовой базе — унифицировать/слить с `chairTxOperations.ts` в `S1-B`).
    - Тесты: `packages/shared/src/settings/__tests__/settingsRegistry.test.ts` и `apps/api/src/tests/routes/chairsTxPropagation.test.ts` PASS.
  - **Факты разведки `Scout-S1B` (обязательно учесть перед `S1-DDL + S1-B`):**
    - *Блокер 1 (`scope_type: 'user'`):* `profile.calendar.yandex_ical_token` (`packages/shared/src/settings/domains/profile.ts:181`) имеет `isSecret: true, allowedScopes: ["user"]` -> `clinic_encrypted_secrets` обязана включать `'user'` в `CHECK (scope_type IN ('org', 'branch', 'workstation', 'user'))` с проверкой `actor.userId === scopeId`!
    - *Блокер 2 (RBAC матрица):* добавить `"system.it_admin"`, `"system.secrets.read"`, `"system.secrets.write"` и роли `"marketer"`, `"lab_technician"`, `"system_admin"` в `permissionMatrix.ts:11-245`, `permissionChecks.ts:15-189` и `packages/shared/src/schemas/aiAndEgiszSchemas.ts:91-104`, а также убрать выдачу `system.it_admin`/`system.secrets.*` у роли `"admin"` в `registrySearch.ts:13-44`.
    - *Блокер 3 (`DENTETB2` паритет и санитизация):* `settings_audit_log` обновляется при rollback (`reverted_at`/`revert_batch_id`), поэтому **нельзя** включать её в `APPEND_ONLY_AUDIT_TABLES`; в `schemaBackupRegistry.ts:61-70` санитизировать `clinic_encrypted_secrets.encrypted_payload` как `'__SANITIZED__'` (т.к. `NOT NULL`!) + 3 webhook-секрета `organizations`; сохранить совместимость чтения `DENTETB2` со старым `CLINIC_ENCRYPTION_KEY`.
    - *2FP крипто-консолидация и смежный долг:* перевести `tokenVaultCrypto.ts` (`NODE_ENV` test-sniff), `OmnichannelTokenVault.ts`, `TelegramTokenVault.ts` и `TelegramTokenCrypto` на SSOT `keyRing.ts` (поддерживая чтение legacy `enc:v1:...`); убрать hardcoded fallback key из `audioEncryption.ts:28-35`, nested `withTenantCtx` из `commissionAndAuthorityRoutes.ts:94` и запись + безлимитный `Map` + `/ 100` из `clinicFiscalQueries.ts:102,130,207`.
  - **Выполнено (`S1-DDL`, `✅ DONE`):**
    - `apps/api/drizzle/0310_staff_sessions_revocation_and_keyring.sql` (накачена на живой PG18 после `0309_*`! `staff_sessions`, `clinic_settings_v2`, `clinic_encrypted_secrets` со скоупом `'user'`, `workstation_profiles`, `settings_audit_log`, `user_onboarding_progress` с `FORCE RLS` + `ALTER TABLE` на `clinics`, `clinic_hardware_devices`, `users`, `patients`, `appointments`, `visits`, `patient_invoices`).
    - `apps/api/src/db/schema/settingsV2.ts` + расширения `auth.ts`, `hardware.ts`, `patientCore.ts`, `appointmentsTable.ts`, `visitsSchema.ts`, `billingInvoicesSchema.ts`, `schemaBackupRegistry.ts`.
  - **Приёмка `S1-DDL`:** `npm run check:migration-drift` = `0` (`204 tables, 49 enums, 2940 columns, 299 SQL files`), `backupSchemaParity.test.ts` `3/3 PASS` (все новые таблицы в DR `DENTETB2`!).

- **Пакет `S1-B` (Backend Engine — `KeyRing`, `staff_sessions` Revocation, Cascade Resolver, Secret Vault, Audit/Undo, API v2 — `✅ DONE`):**
  - **Создано и переведено:**
    - `apps/api/src/security/keyRing.ts` + консолидация `authSecret.ts`, `identity.ts`, `tokenVaultCrypto.ts`, `TelegramTokenVault.ts`, `OmnichannelTokenVault.ts`, `audioEncryption.ts`, `backupCryptoUtils.ts`.
    - `apps/api/src/security/staffSessionService.ts` + `verifyActiveStaffSession` + `POST /api/auth/logout` + `GET /api/auth/sessions` + `POST /api/auth/sessions/revoke-all` + `wsBroker.disconnectUser` + автоотзыв при смене пароля/PIN/роли/деактивации + перевод `auth/*`, `systemRoutes/*`, `settings/*` на `routeFactories`.
    - `apps/api/src/services/settings/clinicSettingsEngine.ts` (4-скоуповый каскад `User ▷ Workstation ▷ Branch ▷ Org ▷ Default`, атомарный `applySettingsBatch` + `rollbackSettingsBatch` с `settings_audit_log` и `PG NOTIFY dente_settings_changed`).
    - `apps/api/src/services/settings/clinicSecretVaultService.ts` (обобщение `TelegramTokenCrypto` на `KeyRing` `v1:<kid>:...` + AAD + приоритет `DB branch → DB org → process.env` + батчевая ротация `rotateEncryptionKey`).
    - `apps/api/src/routes/settingsV2/{index,resolvedAndBatchRoutes,secretsVaultRoutes,auditRollbackRoutes,workstationsRoutes}.ts` (строго `defineTenantQuery` / `defineTenantMutation`, 100% `unifiedAuthPerimeter`, `0` `permission: "public"`, `0` `x-dente-admin-secret`!).
    - Расширена RBAC-матрица (`permissionMatrix.ts`, `permissionChecks.ts`, `packages/shared/src/settings/registrySearch.ts`): `+marketer/lab_technician/system_admin`, `+system.it_admin/secrets.*`, изоляция legacy `admin`.
    - Переведены клиенты `AuthOnboardingHelpers.ts`, `useMaxSettings.ts`, `useWhatsappSettings.ts`, `deepClinicalSettingsStore.ts` на `staffToken || clinicToken` без утечки `denteAdminSecretRequestHeaders`.
  - **Поправлено:** чтение секретов эквайринга в `apps/api/src/routes/sberbankRoutes/acquiringWebhookSecurity.ts` переведено на `clinicSecretVaultService` (с fallback на legacy-колонки `organizations` для обратной совместимости).
  - **Приёмка:** живой PG18 тест `apps/api/src/tests/security/s1bSessionRevocationKeyRingAndSettingsV2.test.ts` (`6/6 PASS`), `auth.test.ts` (`40/40 PASS`), `denteAuthHeadersPriority.test.ts` (`4/4 PASS`).

#### Волна `S2` — Онбординг 2.0, AI-Setup v2, ИНН-Автоподбор, 12 Ролевых Туров и «Учебная карточка»

- **Пакет `S2-A` (Backend Onboarding v2 + AI Provisioner v2 + Safe Training Sandbox) — ✅ DONE (`03.12.2026`):**
  - **Сделано:**
    - `packages/shared/src/settings/{onboardingContracts,index}.ts` — `.strict()` Zod-схемы Onboarding v2 и 12 ролевых треков в `*Kopecks`.
    - `apps/api/src/ai/dentalTools/databaseModules/{configureClinicSetupTool,clinicSetupProvisioner,clinicSetupServices,clinicSetupTypes}.ts` (`dryRun`, merge `workspaceFeatureFlags`, `priceKopecks`/`salaryPriceKopecks`, кресла/врачи/30-дневные смены, `pinCodeHash` + `userInvitations`, `kkmSerialNumber: null`).
    - `apps/api/src/routes/onboarding/{index,onboardingV2Routes,trainingSandboxService}.ts` → `/api/onboarding/v2/{complete,checklist,ai-preview,training-sandbox,my-progress}` на `routeFactories` + уважение `clinic.timezone || "Europe/Samara"`.
    - `apps/api/src/services/finance/trainingSandboxIsolation.ts` + фильтр `isTrainingSandbox = false` в `financialPnl`, `ledgerIntegrityReconciler`, `analytics/*`, `payrollDatasetQuery`/`payrollSettlementDbQueries` и `fiscal/receiptRoutes/*` (`403 TrainingSandboxBlocked`). *(Хвосты в бывших стоп-зонах пиров: `managerReports`, `todaySummaryQuery`, `fiscalQueueWorker`, `egisz`, `mdlp`, `commerceMl`, `cloud-relay` — дофильтровать после `B7/B8`.)*
  - **Приёмка:** живой PG18 `waveS2aOnboardingProvisionerAndSandbox.test.ts` (`3/3 PASS`) + 6 регресс-сьютов (`38/38 PASS`), `shared` build = `0`, `S2-A api tsc` `1→0`, `check:route-factories = 0`, `check:doors = 0`.

- **Пакет `S2-B` (Frontend `ClinicLaunchWizard` + 12 Role Tours + Sandbox Banner) — `✅ DONE (03.12.2026, VisualQA R2 12/12 ACCEPT, 15 git rm)`:**
  - **Создать:**
    - `apps/web/src/features/settings-onboarding/onboarding/ClinicLaunchWizard.tsx` (на `ResponsiveModalSurface`, Экран 0 развилка + ИИ-поле 1 фразы + ссылка в Omni-Migrator 2.0 + 3 чистых шага с ИНН-автоподбором через `/api/imports/smart/clinic-public-lookup` [при `M5-Cleanup` переносится в `routes/onboarding/` / `settingsV2/`], inline-редактором цен и честным сохранением, без `(150 000 коп)` и `804н`, `Esc` сворачивает без необратимого `skip`!).
    - `ProgressiveSetupChecklistWidget.tsx` (тихий виджет в Настройках + свёрнутая пилюля в подвале сайдбара только для управляющих ролей).
    - `RoleWelcomeSheet.tsx` + 9 новых треков в `trainingTourModules/tracks/` (довести с 3 до всех **12 ролей**) + мобильный `BottomSheet`-режим для `DoctorClinicalTrainingTourView.tsx` (убрать запрет `window.innerWidth <= 768`!) + `TrainingSandboxBanner.tsx`.
  - **Удалить (`git rm` по 2FP после миграции импортов и переписывания тестов 6Г):**
    - `apps/web/src/components/onboarding/OnboardingWizardModal.tsx`
    - `apps/web/src/components/onboarding/wizard/*` (все 11 файлов 8-шагового монстра)
    - `apps/web/src/hooks/domains/useOnboardingLogic.ts` (464L)
    - `apps/web/src/components/appLayout/topBarModules/TopBarOnboardingStrips.tsx` + `TopBarDraftStrips.tsx`
  - **Приёмка:** 4-State PNG (`PC/Mobile × Light/Dark`) Экрана 0, Шагов 1–3, превью ИИ-настройки, 60-сек ролевого приветствия и учебной карточки; живой замер Time-to-Value < 3 мин.

#### Волна `S3` — Единая оболочка Настроек (9 разделов + Мгновенный поиск + `Ctrl+K` + RBAC 12)

- **Пакет `S3-A` (Frontend `SettingsWorkspaceShell`, Поиск, Скоуп-бар, Dirty Save Bar) — `✅ DONE (03.12.2026, VisualQA R2 8/8 ACCEPT, 30/30 + S3 PASS, 9 git rm)`:**
  - **Создать:**
    - `apps/web/src/features/settings-onboarding/shell/SettingsWorkspaceShell.tsx` (macOS/Linear Split-View `248px` сайдбар + рабочая область на ПК, Apple HIG Grouped List → Push Sub-View на `<= 768px`, 0 `framer-motion`!).
    - `SettingsSearchBar.tsx` (мгновенный поиск по 145 ключам из `SETTINGS_REGISTRY` + подсветка найденного поля на 2 сек).
    - `SettingsScopeSelector.tsx` (переключение `Org / Branch / Workstation` с бейджами `Унаследовано` / `Изменено [Сбросить]`; `0px` при 1 филиале).
    - `SettingsDirtySaveBar.tsx` (единая нижняя полоса с `Ctrl+S` и 1 Primary CTA).
    - `useSettingsV2.ts` (строго на `@tanstack/react-query` `clinicQueryKeys.settings.*` и `useClinicMutation` — 0 `loadDashboard()`, 0 неселективных `useSettingsStore()`!).
  - **Поправить:**
    - `apps/web/src/components/Omnibar.tsx` (добавить категорию `Настройки` из `SETTINGS_REGISTRY` + мгновенные команды переключения темы/режима слабого ПК прямо из `Ctrl+K`).
    - `apps/web/src/components/settings/settingsDeepLink.ts` (обратно-совместимый маппинг всех 23 старых хэшей в новые 9 разделов).
    - Удалить дубль `settingsTabs` из `apps/web/src/utils/routeUtils.ts:218` (единый источник — `SETTINGS_SECTIONS` в `@dental/shared`).
  - **Удалить (`git rm` по 2FP):**
    - `apps/web/src/views/settingsView/SettingsSecurityAndBackupTab.tsx` (ручной `adminSecret`!)
    - `apps/web/src/components/settings/DoctorSettingsSection.tsx`, `AdminSettingsSection.tsx`, `OwnerSettingsSection.tsx` (479L)
    - `apps/web/src/views/settingsView/settingsRoleTabs.ts`, `settingsNavigationMenu.tsx` (старый 4-режимный свитчер)
  - **Приёмка:** unit-тесты на RBAC-видимость для каждой из 12 ролей и `solo_doctor`, тест поиска синонимов («атол», «тормозит», «процент врача»), тест редиректа старых 23 хэшей, 4-State PNG.

#### Волна `S4` — Тотальная консолидация 652 файлов → 9 чистых разделов + RBAC 12 + 10 Живых Тестеров

- **Пакет `S4-A` (Домены 1–5: Профиль, Клиника/Филиалы/Брендинг, Команда/RBAC 12, Прайс/Приём, Финансы/IDENT) ✅ DONE (`HEAD`, `1232b5b473`):**
  - Перевести `SettingsClinicTab` → `ClinicAndBranchesSection.tsx` (добавить CRUD филиалов, КПП/лицензию филиала, загрузку логотипа/печати/подписи, честную модалку подтверждения смены масштаба в `SovereignScalePresetsCard.tsx` вместо молчаливого `confirmResetExtraChairs: true`!).
  - Расширить `GranularRoleMatrixView` → все **12 ролей** + 3 пресета + индивидуальные allow/deny overrides + убрать `&` и `var(--teal-soft)`.
  - Ликвидировать потёмкинский `deepClinicalSettingsStore.ts` (перевести все 20 настроек на `PATCH /api/settings/v2/batch` в PG18, убрать запрещённый `allowSoftNegativeStock: false` из пресетов) и удалить `git rm` запрещённый `DoctorAnesthesiaToxicityCalculator.tsx`!
  - Убрать дубль `StaffCommissionsPanel` из `SettingsStaffTab` (оставить только в Разделе 5 «Финансы и касса» с прямой ссылкой из карточки врача) и убрать статический импорт `DoctorPayrollStudioModal` из `SettingsStaffTab.tsx:4`.
- **Пакет `S4-B` (Домены 7–9: Связь/Интеграции, Единый Центр ИИ 152-ФЗ, Данные/Бэкапы + 10 Живых Тестеров):**
  - ✅ Создать бэкенд-роутер `apps/api/src/routes/settingsV2/connectionTestersRoutes.ts` (все 10 живых тестеров с `AbortSignal.timeout(5000)`, TX-Split `defineStreamRoute`, SSRF-защитой, сохранением `lastVerifiedAt` и человеческими `summaryRu`/`remediationHintRu` — `DONE 03.12`).
  - Консолидировать 163 файла мессенджеров (`telegram/` 111 файлов + `whatsapp/` + `vk` + `max` + `templates/`) в чистый модульный `IntegrationsSection` (~18 файлов + 1 CSS в `@layer`), подключив `publicWebhookBaseUrl` (Cloud Relay / домен вместо `window.location.origin`) и `ClinicSecretVault`.
  - Перестроить `SettingsAiTab` → `AiAndVoiceSection.tsx` (слить с `CopilotSettingsMemoryTab.tsx`: 152-ФЗ политика, BYOK ключи с тестером, приоритет STT, уровень доверия, память протоколов, квоты, клинические навыки и регулярные поручения из PG18 `agent_skills`/`agent_scheduled_tasks` + **`Zero-Config Auto-Wiring`** разделов клиники — **строго 0 тумблеров MCP-хаба и 0 dev-жаргона `8zg`** в пользовательской вкладке; управление `MCP Hub` и `mcp_config.json` вынесено строго в `S6 IT-Admin Console` по §5.2!).
  - Слить 3 разбросанных бэкап-места (`imports`, `backup`, `access`) и 2 аудита (`AuditLogsPanel` + `SettingsAuditTab`) в единый `DataBackupAuditSection.tsx` (подвкладки: `Миграция (Omni-Migrator 2.0)` | `Бэкапы DENTETB2` | `Аудит действий` | `История настроек и Undo`).
  - В шапку `SettingsWorkspaceShell` рядом с `SettingsSearchBar` встроить чип **`Настроить с ИИ`** (открывает `DentaAssistantDrawer` с `ConfigDiffPreviewCard`, `SecretInputSheet` и отметкой `source: 'ai_copilot'` в `settings_audit_log` для мгновенного Undo!).

#### Волна `S5` — Electron IPC Bridge, Паспорта рабочих мест (`workstation`) и 100% Mobile Apple HIG

- **Пакет `S5-A` (Electron IPC + Workstation Scope Hardware — ✅ DONE (`03.12.2026`)):**
  - Проброшены все каналы автодетекта и мостов оборудования в `electron/preload.cjs` (1:1 паритет с `ipcHandlers.cjs`) + добавлены 5 S5-A каналов (`dente:pick-directory-dialog`, `dente:get-workstation-identity` с `userData/workstation.json`, `dente:save-workstation-local-config`, `dente:detect-local-legacy-crms`, `dente:export-recovery-key-sheet`) в `electron/src/workstationIdentityBridge.cjs` и синхронизированы типы в `apps/web/src/native/desktop/types.ts`.
  - Удалены заглушки `getAnatomicalDentalPreviewDataUri` (`dentalHardwareCatalog.cjs`/`twainWiaScannerBridge.cjs`) и симуляция `launchCliBridge` (`imagingExchangeProtocols.cjs` переведён на реальный `spawn` с честным отказом).
  - В `apps/api/src/routes/hardware.ts` и `apps/web/src/hooks/useHardwareSettings.ts` внедрён явный скоуп `workstationId` (`GAP-05` закрыт, без стирания соседних кресел при `/sync`), убрано тихое глушение ошибок синхронизации (`syncStatus`/`syncError`/`retrySync` + toast), добавлены переключатели `.low-spec-mode` (`auto | force_low_spec | force_full`) и `nodeRole`.
  - Приёмка: Electron `48/48 PASS` (`waveS5aPreloadParityAndWorkstation.test.mjs`), живой PG18 `35/35 PASS` (`hardwareWorkstationIsolation.test.ts`), Web `43/43 PASS` (`useHardwareSettingsWorkstation.test.ts`), `check:backend-rot = 0/3394`, `check:route-factories = 0`, `check:doors = 0`, `tsc` scope = `0`.
- **Пакет `S5-B` (100% Mobile Apple HIG `390×844` & Tablet `1024×768` на всех 9 разделах):**
  - Заменить костыльный `MobileSettingsViewWrapper.tsx` (который кидает 20 вкладок в десктопную вёрстку!) на единую адаптивную систему карточек `DenteCard` + `ResponsiveModalSurface` во всех 9 разделах (`>= 44×44px` на `<= 768px`, `0px` x-scroll, без `text-[var(--teal)]`, 100% работающий поиск по настройкам на телефоне и планшете).

#### Волна `S6` — `IT-Admin & Pro Console`, Config-as-Code Клонирование, Самодиагностика и 6 E2E

- **Пакет `S6-A` (Backend Ops/Clone/DLP/Restore-Drill/Diagnostics + Frontend IT-Admin Console):**
  - **Создать/расширить бэкенд:** `configBundleExportAndCloneRoutes.ts` (JSON/YAML экспорт без секретов + `preview-diff` + атомарный `apply`), `opsQueuesAndWebhooksRoutes.ts` (сводка 7 очередей + DLQ Retry + Webhooks Replay + Local Bridges UI-overrides поверх `systemHealthHandlers.ts`), `dlpPoliciesAndAlertsRoutes.ts` (`Anti-Exfiltration DLP` маскировка телефонов + почасовые лимиты просмотров + лента аномалий), `restoreDrillMonitorRoutes.ts` (читает `dr_restore_drill_runs` из `0322 V3-B5` без создания дубля таблицы!), и **расширить уже существующий из `B7` `diagnosticsBundleRoutes.ts`** (`POST /api/system/diagnostics-bundle`, не создавать клон!).
  - **Создать фронт:** `ItAdminConsoleSection.tsx` (скрыта по умолчанию `0px`, заменяет заглушку в `SettingsSectionContent.tsx:198-218`; включает 7 вкладок: `Сейф секретов`, `JSON/Клон филиала (Git Diff)`, `MCP Hub & mcp_config.json`, `DLP-защита базы`, `Бэкапы и Restore Drill`, `Здоровье и 7 очередей/DLQ`, `Вебхуки, Мосты и Safe Mode`) + Power-User Overlay (моноширинный ключ настройки и источник скоупа на карточках в Разделах 1–9 при активном IT-режиме).
- **Пакет `S6-B` (6 Золотых E2E-тестов + 4-State Visual Proof + Финальный снос хвостов):**
  - Добавить в `apps/web/tests/e2e/settings-onboarding/` 6 живых Playwright-сценариев против реального PG18 (`Desktop Light/Dark` + `Mobile Light/Dark`):
    1. `01-solo-auto-and-ai-onboarding.spec.ts` (ИНН + 3 шага + честный прайс + AI-setup preview/apply < 90 сек);
    2. `02-role-onboarding-and-sandbox-isolation.spec.ts` (вход нового врача → 60-сек тур → учебная карточка → 0 утечек в P&L/кассу → быстрое удаление);
    3. `03-settings-search-ctrlk-and-4scopes.spec.ts` (`Ctrl+K` поиск «атол»/«тормозит», переопределение на уровне филиала и сброс к организации, изоляция железа двух `workstationId`);
    4. `04-rbac-12-roles-and-solo-isolation.spec.ts` (проверка видимости вкладок Настроек для всех 12 ролей + запрет отзыва прав последнего `owner`);
    5. `05-secret-vault-and-connection-testers.spec.ts` (запись секрета, проверка отсутствия открытого значения в `GET`, тест подключения, быстрый Undo в `settings_audit_log`);
    6. `06-it-admin-branch-clone-and-diagnostics.spec.ts` (0px IT-консоли у врача; у сисадмина: экспорт JSON без секретов → diff → клон филиала → Undo → Support Bundle ZIP без ПДн).

---

### 7.4. План консолидации 652 файлов `apps/web/src/components/settings/**` → ~105 чистых модулей (`-84%` файлов!)

Консолидация идёт по закону **2FP** (сначала переносим всю живую доменную логику и тесты в канонический модуль 200–450 строк, затем `git rm` раздробленных микро-файлов и legacy-дублей — без микро-шредера и без потери ни единой рабочей функции!):

| Текущие директории (`components/settings/**`) | Было файлов (CSS) | Целевой модуль (`features/settings-onboarding/`) | Целевых файлов | Что физически сносим (`git rm`) |
|---|---:|---|---:|---|
| `views/settingsView/` + `Doctor/Admin/OwnerSettingsSection` + `mobile/` (29) + корневые роутеры | **65** (5 CSS) | `shell/` (единый `SettingsWorkspaceShell`, `SearchBar`, `ScopeSelector`, `DirtySaveBar`, адаптивные карточки для PC+Mobile) | **10** | `DoctorSettingsSection`, `AdminSettingsSection`, `OwnerSettingsSection` (479L), `SettingsSecurityAndBackupTab`, `settingsRoleTabs`, `MobileSettingsViewWrapper` + 25 дублей `mobile/*` |
| `clinic/` (46) + `clinicTabModules/` (3) + `owner/` (10) + `admin/` (7) + `booking/` (4) + `ScaleSovereigntyPresetsBar` | **71** (2 CSS) | `sections/clinic/` (Масштаб, Реквизиты+ИНН, Брендинг, Филиалы CRUD, Кресла+График, Модули) | **12** | 46 микро-файлов `clinic/*` слить в 6 логических модулей по 200–350L; удалить дубли `owner/*` и `admin/*` |
| `staff/` (18) + `roleMatrix/` (10) + `access/` (5) + `snils/` (5) + `profile/` (6) + `commissionsModules/` (5) | **54** (3 CSS) | `sections/profile/` (4) + `sections/team/` (8) + `sections/finance/` (часть ЗП IDENT) | **12** | 5 микро-файлов `snils/*` → 1 хелпер; 18 `staff/*` → 4 модуля; убрать дубль `StaffCommissionsPanel` из `staff` |
| `pricesTab/` (19) + `pricesAiImport/` (6) + `doctor/` (26) + `doctorClinical/` (9) + `doctorClinicalConstants/` (8) + `deepClinicalModules/` (3) + `SettingsProtocolsTab` + `SettingsRulesTab` | **75** (13 CSS) | `sections/clinical/` (Прайс, Пресеты врача, Шаблоны ЭМК, Правила автономии на PG18, Бланки, Техкарты BOM) | **14** | **`DoctorAnesthesiaToxicityCalculator.tsx`** (Мандат 8y!), потёмкинский `deepClinicalSettingsStore.ts`, `pricesAiImport/*` (уходит в Omni-Migrator 2.0), слияние 8 констант `doctorClinicalConstants/*` в 1 файл |
| `insurance/` (1) + `insuranceModules/` (7) + `TaxationAndFiscalizationCard` + `StaffCommissionsPanel` + `SettingsReportingTab` | **16** (1 CSS) | `sections/finance/` (СНО/Кассы, Эквайринг/СБП с тестером, ЗП IDENT, ДМС, 1С) | **8** | Слияние 8 микро-файлов ДМС в 2 модуля (`InsuranceContractsSection` + `InsuranceContractSheet`) |
| `hardware/` (42) + `cbct/` (12) + `HardwareSettingsTab` | **55** (2 CSS) | `sections/hardware/` (Паспорт ПК, ККТ, Принтеры, Визиографы/КЛКТ, LAN/QR, Производительность) | **10** | Слияние 42 микро-файлов `hardware/*` и 12 `cbct/*` в 10 модулей с `workstationId` |
| `telegram/` (111, 39 CSS!) + `whatsapp/` (13) + `messengers/` (3) + `messengersStyles/` (10 CSS) + `messageTemplatesStyles/` (10 CSS) + `templates/` (6) + `sources/` (18) + `workflows/` (2) + `integrations/` (1) + 7 корневых (`Vk`, `Max`, `Marketing`, `Bpmn`...) | **181** (61 CSS!) | `sections/integrations/` (Единый Каталог Каналов + Каденции + Шаблоны + АТС + Онлайн-запись/ПроДокторов + Источники + ЕГИСЗ/МДЛП) | **18** | **61 CSS-файл → 1 CSS в `@layer`** (на `components/ui/`); слияние 111 файлов `telegram/` в 5 чистых модулей (BotWizard + BotConfig + Routing + OutboxStatus); удалить дубль `SettingsTelegramTab` vs `SettingsMessengersTab` |
| `ai/` (8) + `SettingsAiTab` (+ слияние `copilot/settings/`) | **10** (1 CSS) | `sections/ai/` (Политика 152-ФЗ, Провайдеры + BYOK + Тестер, Голос/Микрофон, Доверие и Память, Квоты) | **6** | Убрать тестовую свалку из главного экрана ИИ (свернуть в IT-режим), убрать `SettingsAiTab.css` (353L) |
| `imports/` (38) + `migration/` (6) + `migrationModules/` (4) + `migrationStyles/` (10 CSS) + `backup/` (6) + `backupVaultModules/` (9) + `audit/` (1) + `auditModules/` (6) + `OfflineBackupVaultPanel` + `SettingsAuditTab` + `SettingsImportsTab` | **84** (11 CSS) | `sections/data/` (Точка входа Omni-Migrator 2.0 + Единый Центр Бэкапов `DENTETB2` + Аудит + История настроек и Undo) | **8** | **58 legacy-файлов `imports/` + `migrationStyles/` + `SettingsImportsTab` → `git rm` (замена Omni-Migrator 2.0 по `M5`!)**; слияние 16 файлов бэкапов в 3 модуля; убрать дубль `AuditLogsPanel` + `SettingsAuditTab` |
| Новая консоль (ранее не существовала) + `helpers/` (5) + `__tests__/` (20) | **41** | `sections/it-admin/` (7 модулей) + `__tests__/` | **7** (+ честные тесты 6Г) | Заменить source-grep/phantom тесты настроек на реальные интеграционные и SSR-тесты |
| **ИТОГО** | **652** (89 CSS) | **`features/settings-onboarding/`** | **~105** (`<= 8` CSS) | **Снос ~545 лишних/дублирующих файлов и ~81 CSS-файла** |

---

### 7.5. Блок «Защита от дурака» (20 железных запретов для будущих агентов-работников)

Любой агент-исполнитель, берущий в работу Волны `S1 → S6`, обязан соблюдать эти 20 абсолютных стоп-правил — нарушение любого пункта означает немедленный отказ приёмки L1:

1. ❌ **ЗАПРЕЩЕНО создавать 700-й файл в `apps/web/src/components/settings/`** или дробить одну карточку на 10 файлов по 30 строк + 10 CSS-файлов. Каждый новый модуль кладётся в `features/settings-onboarding/` объёмом 180–400 строк на базе примитивов `components/ui/`.
2. ❌ **ЗАПРЕЩЕНО добавлять настройку в обход `Declarative Settings Registry` (`@dental/shared/settings`).** Если параметра нет в реестре — его не найдут ни поиск в Настройках, ни `Ctrl+K`, ни JSON-клон, ни аудит-лог.
3. ❌ **ЗАПРЕЩЕНО хранить организационные, филиальные или клинические настройки только в `localStorage`** (запрет рецидива `deepClinicalSettingsStore.ts` с пустым `body: "{}"`!). В `localStorage` допустим только временный несохранённый черновик формы и `workstationId` (в браузере).
4. ❌ **ЗАПРЕЩЕНО возвращать расшифрованное значение секрета из любого GET-эндпоинта** (`clinic_encrypted_secrets`) и писать открытые токены/ключи в `settings_audit_log`, `diagnostics-bundle` или JSON/YAML экспорт филиала!
5. ❌ **ЗАПРЕЩЕНО возвращать ручной ввод `x-dente-admin-secret` в браузерный UI** или использовать `denteAdminSecretRequestHeaders` на клинических/настроечных запросах (строго `staffToken || clinicToken` + `unifiedAuthPerimeter` + `Idempotency-Key` UUIDv7!).
6. ❌ **ЗАПРЕЩЕНО открывать внешнюю сеть (тестеры подключения, DaData ИНН, LLM `ai-preview`, S3-проба) внутри открытой транзакции PG18!** Все тестеры и пробы идут строго в `defineStreamRoute` с `AbortSignal.timeout(5000)` и короткими микро-TX до/после I/O.
7. ❌ **ЗАПРЕЩЕНО использовать `permission: "public"` на защищённых роутах настроек v2** — только реальные декларативные права в `defineTenantQuery` / `defineTenantMutation`.
8. ❌ **ЗАПРЕЩЕНО забывать `FORCE ROW LEVEL SECURITY` на 5 новых таблицах** (`clinic_settings_v2`, `clinic_encrypted_secrets`, `workstation_profiles`, `settings_audit_log`, `user_onboarding_progress`) или ломать `check:migration-drift` / `backupSchemaParity.test.ts`.
9. ❌ **ЗАПРЕЩЕНО возвращать в стартовый онбординг обязательный ИНН, Telegram-токен, юр. реквизиты или 8-шаговый мастер.** Соло-врач обязан дойти до первого приёма за `<= 90–180 секунд` с правом пропустить любой шаг.
10. ❌ **ЗАПРЕЩЕНО в `ClinicLaunchWizard` по клавише `Escape` отправлять необратимый `/api/onboarding/skip`** — `Esc` только сворачивает мастер; на Шаге 3 **ЗАПРЕЩЕНО** игнорировать выбранные галочки услуг, врать `seedStatus: "seeded"` при отказе сети или писать `(150 000 коп)` / `804н` в видимом UI!
11. ❌ **ЗАПРЕЩЕНО подставлять фейковый телефон `+7 (999) 000-00-00` или фейковый серийник `ATOL-...` в БД** при быстром старте или ИИ-настройке — если данных нет, писать `""` / `null`.
12. ❌ **ЗАПРЕЩЕНО допускать утечку «Учебной карточки» (`is_training_sandbox = true`) в реальную выручку, P&L, табель ЗП врачей, очередь ККТ, ЕГИСЗ, МДЛП, НДФЛ и SMS/Telegram пациентам!**
13. ❌ **ЗАПРЕЩЕНО показывать режим `IT-Admin & Pro Console`, моноширинные ключи настроек, DLQ или JSON-диффы по умолчанию обычным врачам/администраторам.** Для них это строго `0px` визуального шума!
14. ❌ **ЗАПРЕЩЕНО смешивать настройки железа разных компьютеров клиники:** любая запись ККТ/принтера/визиографа/HotFolder/моста обязана иметь `workstation_id`.
15. ❌ **ЗАПРЕЩЕНО разрешать переключение масштаба клиники (`Сеть → Соло`) с молчаливой деактивацией кресел без явного предпросмотра последствий** (исправление бага `SovereignScalePresetsCard.tsx:81`).
16. ❌ **ЗАПРЕЩЕНО разрешать отзыв `settings.staff_authority` у последнего активного `owner`** или показывать вкладки владельца/сисадмина рядовому врачу/ассистенту/регистратору/маркетологу.
17. ❌ **ЗАПРЕЩЕНО при реализации `configureClinicSetupTool v2` перезаписывать `organizations.workspaceFeatureFlags` несовместимым объектом** или писать legacy `*Rub` вместо `*Kopecks` `BIGINT`.
18. ❌ **ЗАПРЕЩЕНО оставлять `MobileSettingsViewWrapper` с пробросом десктопных таблиц на `390×844`**, а также использовать глобальный `@media (pointer: coarse)`, кислотный `bg-[var(--teal)]`, синие `#1e293b` карточки, `&`/`>` или `1 клик` в тексте кнопок (строго Мандаты 8am/8zg/8al).
19. ❌ **ЗАПРЕЩЕНО в `IT-Admin` тестерах и локальных мостах допускать SSRF на произвольные внешние IP/облачные метаданные (`169.254.169.254`)** — локальные мосты (`Whisper`/`DICOM`/`OCR`/`OHIF`) обязаны проверяться через `isPrivateBridgeHost` (кроме явно разрешённых HTTPS-провайдеров).
20. ❌ **ЗАПРЕЩЕНО сдавать любую волну `S1–S6` с source-grep/phantom тестами (Часть 6Г) или без 4-State Visual Proof** (`1440×900` PC Light/Dark + `390×844` Mobile Light/Dark, личный `read_file` на каждый PNG для UI-волн; live PG18 интеграционные тесты + `check:migration-drift=0` для бэкенд-волн).
21. ❌ **ЗАПРЕЩЕНО тихо сохранять UTC / зашитую `"Europe/Samara"` при онбординге и ограничивать визуальную проверку Настроек только общим экраном:** Шаг 1 `ClinicLaunchWizard` обязан авто-определять IANA часовой пояс браузера (с правом правки и сохранением в `clinics.timezone`), а **ВСЕ 9 разделов Настроек, консоль `IT-Admin` и все шаги `ClinicLaunchWizard`** обязаны быть зарегистрированы в `screen-targets.mjs` и проходить `check:ui-xray` и `check:ui-purity` в 4 состояниях.
