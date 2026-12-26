# `@dental/website` — Публичный сайт-витрина клиники и дистрибутива

Пакет статического сайта (SSG) и витрины DENTE CRM (`apps/website`). Собирается в статический HTML через `tsx scripts/build-ssg.tsx`.

---

## Команды

Запуск из корня монорепозитория:

```bash
# Локальный dev-сервер (http://127.0.0.1:4321)
npm run dev -w @dental/website

# Генерация статики (SSG)
npm run build -w @dental/website

# Предпросмотр собранного сайта
npm run preview -w @dental/website

# Проверка типов и тесты
npm run typecheck -w @dental/website
npm run test -w @dental/website
```

---

## Связанные файлы

- [Чеклист замен перед боевым запуском](PLACEHOLDERS_CHECKLIST.md)
- [Корень репозитория](../../README.md)
- [Документация развёртывания](../../deploy/README.md)
