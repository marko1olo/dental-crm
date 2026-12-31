# DENTE — реестр замен перед боевым запуском сайта (`apps/website`)

> **Зачем этот файл:** ни одно число, отзыв, телефон, адрес, юрлицо, ИНН, ОГРН или внешняя ссылка в `apps/website` не выдумывается. Всё, что владелец должен подставить или подтвердить до открытия приёма заявок и платежей на `dentecrm.ru`, собрано в одном списке.

---

## P0 — Обязательно до запуска приёма заявок и платежей

| № | Файл и место | Текущий маркер / состояние | Что подставить владельцу | Проверка после замены |
| :---: | :--- | :--- | :--- | :--- |
| 1 | `apps/website/src/data/legalDocuments.ts:20` | `fullName: null` (`Будет опубликовано до запуска приёма заявок и платежей`) | Полное наименование юрлица или ИП | Проверить `/legal/privacy`, `/legal/offer`, `/legal/pdn-consent`, `/legal/dpa`, `/legal/consent-comms` |
| 2 | `apps/website/src/data/legalDocuments.ts:21` | `inn: null` | ИНН организации (10 цифр) или ИП (12 цифр) | Отображается в таблице реквизитов на всех `/legal/*` |
| 3 | `apps/website/src/data/legalDocuments.ts:22` | `ogrn: null` | ОГРН (13 цифр) или ОГРНИП (15 цифр) | Отображается в паре с ИНН на всех `/legal/*` |
| 4 | `apps/website/src/data/legalDocuments.ts:23` | `legalAddress: null` | Реальный юридический адрес | Убрать устаревшие упоминания в тесте `websiteG2.test.tsx`, если появятся совпадения |
| 5 | `apps/website/src/data/legalDocuments.ts:24` | `privacyEmail: null` | Рабочий адрес почты для обращений по 152-ФЗ (например, `privacy@<домен>`) | Проверить доставку писем и SPF/DKIM/DMARC |
| 6 | `apps/website/src/data/legalDocuments.ts:25` | `rknRegistryNumber: null` | Регистрационный номер уведомления в реестре операторов ПДн РКН | Проверить точность номера по карточке РКН |
| 7 | `apps/website/src/data/legalDocuments.ts:26` | `publishedDate: null` | Фактическая дата публикации боевой редакции оферты и политики | Обновить `version` в `LEGAL_DOCUMENTS` при изменении условий |
| 8 | `apps/website/src/data/legalDocuments.ts:127` | `badge: "Проект оферты · До публикации реквизитов"` и раздел 5 оферты | Перевести из статуса проекта в действующую редакцию после юрвычитки и заполнения реквизитов | Проверить с юристом условия возврата и лицензирования |
| 9 | `apps/website/src/lib/checkoutClient.ts:6` + `deploy/rf-prod/Caddyfile:457` | `CHECKOUT_ENDPOINT = "/api/control-plane/checkout"` | Поднять `apps/control-plane` и прокси на боевом домене `dentecrm.ru` (или заменить `endpoint`) | Реальный POST с `Idempotency-Key`, ответ `201` и номер счёта; проверить блокировку админ-маршрутов на edge |
| 10 | `apps/website/src/lib/demoLinks.ts:11,28` (используется в `AbVariantPages.tsx`, `TariffsAndDemoPages.tsx`, `HomePage.tsx`, `DownloadPage.tsx`, `SeoClusterPages.tsx`) | `https://demo.dentecrm.ru/?demo=1&role=...&scale=...&preset=...` | Подтвердить, что отдельный песочный контур `demo.dentecrm.ru` развёрнут, изолирован от боевых клиник и очищается каждые 2 часа | Открыть все 3 роли (`solo_doctor`, `owner`, `admin`) и пресеты (`implant`, `ortho`, `therapy`) |
| 11 | `apps/website/src/layouts/BaseLayout.tsx:45`, `scripts/build-ssg.tsx`, `src/lib/demoLinks.ts:11` | `https://dentecrm.ru/` | Подтвердить боевой домен (`dentecrm.ru` либо заменить домен в `build-ssg.tsx`, `BaseLayout.tsx`, `demoLinks.ts` и `siteShell.js`) | Проверить `<link rel="canonical">`, `og:url`, `sitemap.xml`, `robots.txt` |
| 11а | `apps/website/src/data/downloadConfig.ts` (`setup` / `portable`) | `releaseUrl: null`, `sha256: null`, `sizeLabel: null` для `DENTE-Setup-0.1.0.exe` и `DENTE-Portable-0.1.0.exe` | После подписания и публикации сборок на HTTPS-хранилище подставить реальные `releaseUrl`, `sha256` (64 hex) и `sizeLabel`; затем синхронно обновить статью и тесты `install_windows` в `apps/web` (где сейчас стоит проверка отсутствия `dentecrm.ru/download`) | Открыть `/download`, убедиться, что появились рабочие HTTPS-ссылки и SHA-256, и проверить `websiteG2.test.tsx` |

---

## P1 — Контент, доверие и конверсия (после пилотов и запуска)

| № | Файл и место | Текущий маркер / состояние | Что подставить владельцу | Примечание |
| :---: | :--- | :--- | :--- | :--- |
| 12 | `apps/website/src/data/siteCatalog.ts:303-367` (`CASE_STUDIES`) | `3` честных расчётных сценария (`isIllustrative: true`, без отзывов и имён клиник) | Заменить на реальные кейсы пилотных клиник **только после письменного согласия владельцев** (`до/после`, период, вычет стоимости тарифа) | Не вставлять стоковые фото и придуманные цитаты |
| 13 | `apps/website/src/pages/HomePage.tsx:142-144`, `WhiteLabelPhonePreviewIsland.tsx:22,28,62` | Пример названия клиники в интерактивном превью: `Дента Люкс` | По желанию оставить как наглядный пример или заменить на нейтральный шаблон (`Ваша клиника`) | В UI это интерактивное поле ввода названия своей клиники |
| 14 | `apps/website/src/layouts/BaseLayout.tsx` + `apps/website/public/og-preview.png` | **Закрыто:** растровый `og-preview.png` (`1200×630`, `~74 КБ`) собран из реальных скриншотов 2.5D-формулы и 3D КЛКТ и подключён в `og:image` / `twitter:image` с `width`/`height` | При смене слогана или скриншотов пересобрать командой `node apps/website/scripts/generate-media.mjs` | Проверено в `build-ssg.tsx` и `websiteG2.test.tsx` (PNG-заголовок `1200×630`) |
| 15 | `apps/website/src/data/tariffsConfig.ts:110-116` (`COMPETITOR_TCO_DEFAULTS`) | Ценовые ориентиры конкурентов из атласа `2026-12-03` (`13 180 ₽`, `40 000 ₽`, `17 000 ₽`, `10 900 ₽`, `10 000 ₽`) | Перепроверять раз в квартал по актуальным публичным прайсам и хранить ссылку на источник/дату снимка | Обязательно для добросовестного сравнения (38-ФЗ) |
| 16 | `apps/website/src/data/tariffsConfig.ts:30-108` | Тарифы `0 / 2 900 / 7 900 / 19 900 ₽/мес` (скидка `15%` за год, `20%` за переезд) | Синхронизировать с `apps/control-plane/src/types/controlPlaneTypes.ts` при любом изменении цен | Проверяется автотестом `websiteG2.test.tsx` (1-в-1 BigInt сверка) |
| 17 | `apps/website/src/pages/TariffsAndDemoPages.tsx` + `apps/website/src/islands/PartnerCabinetIsland.tsx` (`Batch432`) | **Подключено (`2026-12-31`):** форма регистрации партнёра (`POST /api/control-plane/partner/register`) и проверка кабинета (`GET /api/control-plane/partner/:code` по `x-control-plane-access-token`, хранение ключа в `sessionStorage`) встроены на `/partner` | Контракт `.strict()` принимает только `partnerCode`, `partnerName`, `partnerInn`; если понадобятся `email`/`phone` при регистрации — сначала расширить `PartnerRegisterInputSchema` и миграцию Control Plane | Ссылка на `/tariffs#checkout` оставлена вторичной кнопкой, чтобы на `/partner` была 1 Primary CTA |
| 18 | `apps/website/src/pages/TariffsAndDemoPages.tsx` / футер `BaseLayout.tsx` | Нет публичного телефона, Telegram и почты поддержки | `[PLACEHOLDER: телефон / email поддержки / Telegram-бот]` — добавить после регистрации рабочих контактов | Не ставить `+7 (999) 555-35-35` или личные номера без согласия |
| 19 | `apps/website/src/layouts/BaseLayout.tsx` + `deploy/rf-prod/Caddyfile` | Аналитика / счётчики не подключены (`0` внешних скриптов) | Если понадобится Яндекс Метрика или self-hosted аналитика — явно указать в `/legal/privacy`, обновить CSP и добавить осознанный выбор cookie | Без согласия/политики сторонние трекеры не включать |
| 20 | `apps/website/src/pages/AbVariantPages.tsx` + `SelfServiceCheckoutIsland.tsx` + `apps/control-plane/src/types/controlPlaneTypes.ts:51-74` | A/B-варианты `/ab/a`, `/ab/b`, `/ab/c`, `/ab/d` (`noindex,follow`) | **Закрыто:** `SaasCheckoutInputSchema` уже принимает `abVariant`, `utmSource`, `utmMedium`, `utmCampaign`, `utmContent`, `utmTerm` (`.strict()`); клиент читает их из `sessionStorage` и передаёт в payload | При запуске прод-рекламы проверить сквозную запись атрибуции в БД заказов |
| 21 | `apps/website/public/showcase/*.webp` + `ProductProofSwitcher.tsx` | **Закрыто:** 8 оптимизированных zero-PHI `WebP` (`1280×800`, `40–74 КБ` каждый, `< 150 КБ`) реального интерфейса встроены в переключатель 6 экранов на `/` и в Darkroom-блоки | При обновлении кадров в `docs/screenshots/showcase/` пересобрать `node apps/website/scripts/generate-media.mjs` | Без ПДн реальных пациентов; размеры и отсутствие битых `<img src>` проверяются в `build-ssg.tsx` и `websiteG2.test.tsx` |
| 22 | `apps/website/src/data/siteCatalog.ts:369-406` (`CHANGELOG_ENTRIES`) | `3` записи за ноябрь–декабрь `2026` | Обновлять при каждом релизе (дата, версия, понятная польза без тех-жаргона) | Заменить даты только на фактические даты публичных релизов |
| 23 | `apps/website/src/islands/SelfServiceCheckoutIsland.tsx` (`Batch426` `aad1a8953b`) | **Закрыто (`2026-12-31`):** `invalidateConfirmed` на всех полях формы, `acceptedMarketing` удалён, честная подпись «СБП», статус заказа в `sessionStorage`, ссылка `pay.dentecrm.ru` скрыта | Подключить эквайринг карт (`yookassa`) и боевой домен оплаты только после его добавления в `deploy/rf-prod/Caddyfile` | До включения оплаты картой оставить честный вариант «СБП» и безналичный счёт |

---

## Что проверено как НЕ выдуманное (чисто)

- Тарифы и формулы скидок (`-15%` за год, `-20%` за переезд) **1-в-1 совпадают** с `apps/control-plane/src/types/controlPlaneTypes.ts:calculateSaasOrderPricingKopecksBigInt`.
- Выдуманных ИНН, ОГРН, адресов, телефонов, фамилий клиентов и отзывов в `apps/website/src` нет (`LEGAL_OPERATOR_CONFIG.* === null`, `CASE_STUDIES[*].isIllustrative === true`).
- `apps/website/dist` не содержит внешних CDN, сторонних шрифтов, рекламных пикселей и исполняемых inline `<script>` (`script-src 'self'`).
- На всех 4 `/ab/*` страницах разные `<title>`, общий `canonical=https://dentecrm.ru/`, стоит `<meta name="robots" content="noindex,follow">`, а `sitemap.xml` исключает `/ab/*` (`43` URL в sitemap, `47` всего страниц, `93` HTML-файла с парными `.html`, включая `/download`).
- `apps/website/src/lib/money.ts` реэкспортирует `packages/shared/src/money.ts` и форматирует суммы через чистый BigInt `formatKopecksCompactRu` (0 float `/ 100` и 0 тихого обнуления выше `Number.MAX_SAFE_INTEGER`).
- Страница `/download` честно показывает статус публикации `DENTE-Setup-0.1.0.exe` и `DENTE-Portable-0.1.0.exe` (`electron/electron-builder.json`) без мёртвых `#` кнопок, выдуманных URL и SHA-256, и ведёт напрямую в живое веб-демо без контакт-волла.
