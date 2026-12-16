# 🏗️ DENTE Dental CRM — Comprehensive Architecture Specification

> 📌 **КАНОНИЧЕСКИЙ АРХИТЕКТУРНЫЙ ДОКУМЕНТ (SSOT) — [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** («Архитектурный манифест», назначен каноническим 2026-12-16).
>
> Этот файл ранее дублировал системную спецификацию (топология, 3-Tier эргономика, движок планов лечения, MPR, фискальные инварианты, БД) и расходился с другими форками в числах (устаревшие «771 эндпоинт», «195 таблиц», «последняя миграция 0346»). Содержимое снято в пользу SSOT: системное описание живёт в `docs/ARCHITECTURE.md`, инженерное дополнение (роут-фабрики, фоновые воркеры, speech-gating, фронтенд-оболочка) — в [`.agents/ARCHITECTURE.md`](.agents/ARCHITECTURE.md), жёсткие счётчики — в «Актуальном срезе БД» [`.agents/DATABASE.md`](.agents/DATABASE.md) и статус-шапке [`.agents/API_ROUTES_CATALOG.md`](.agents/API_ROUTES_CATALOG.md).

> Навигационный блок:<br/>
> 🏛️ Каноническая спецификация (SSOT): **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**<br/>
> 🗺️ Главный Индекс Документации: **[.agents/INDEX.md](.agents/INDEX.md)**<br/>
> 🏛️ Системная Архитектура (.agents): **[.agents/ARCHITECTURE.md](.agents/ARCHITECTURE.md)**<br/>
> 📚 База Знаний и Документация: **[docs/README.md](docs/README.md)**<br/>
> 🗄️ Реестр Базы Данных: **[.agents/DATABASE.md](.agents/DATABASE.md)**<br/>
> 📋 Каталог API Маршрутов: **[.agents/API_ROUTES_CATALOG.md](.agents/API_ROUTES_CATALOG.md)**<br/>
> 🖥️ Карта Экранов Фронтенда: **[.agents/FRONTEND_VIEWS_MAP.md](.agents/FRONTEND_VIEWS_MAP.md)**<br/>
> ⚠️ Высшая Конституция (THE HAMMER): **[.agents/THE_HAMMER_MASTER_PROMPT.md](.agents/THE_HAMMER_MASTER_PROMPT.md)**
