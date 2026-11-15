# Firebase для Trip Group — шаги владельца

Основано на `dev-hub/guides/FIREBASE_GOOGLE_SIGNIN.md` и опыте Radar Fox (деплой через GitHub Actions).
Ключи, пароли и почту в чат и в Git не присылать — только **ID проекта**.

## Этап 1 — бесплатный план Spark (без банковской карты)

1. **Создать проект.** https://console.firebase.google.com → Add project → имя `Trip Group`.
   Запомнить **Project ID** (под именем; `trip-group` может быть занят — тогда будет с суффиксом).
   Google Analytics — выключить.
2. **Вход.** Build → Authentication → Get started → Sign-in method:
   - **Google** → Enable → почта поддержки → Save;
   - **Anonymous** → Enable → Save.
3. **Realtime Database** (позиции). Build → Realtime Database → Create database →
   регион **europe-west1 (Belgium)** → **Start in locked mode**.
4. **Firestore** (группы, точки). Build → Firestore Database → Create database →
   **Production mode**, регион **europe-west3 (Frankfurt)** — как у Radar Fox.
5. **Веб-приложение.** ⚙ Project settings → General → Your apps → **</>** → имя `trip-group-web` → Register.
   Галочку Hosting ставить не обязательно. Показанный код конфигурации копировать не нужно.
6. **Hosting.** Build → Hosting → Get started → пройти мастер кнопками Next/Continue (команды из мастера не выполнять).
7. **Ключ для автодеплоя из GitHub** (как у Radar Fox):
   1. https://console.cloud.google.com → вверху выбрать проект Trip Group →
      IAM & Admin → Service Accounts → **Create service account** → имя `github-deploy` → Create and continue.
   2. Роли (Add another role для каждой): **Firebase Hosting Admin**, **Firebase Authentication Admin**,
      **Cloud Run Viewer**, **API Keys Viewer** → Done.
   3. Открыть `github-deploy` → Keys → Add key → Create new key → **JSON** → скачается файл.
   4. GitHub → репозиторий `trip-group` → Settings → Secrets and variables → Actions → New repository secret:
      имя **`FIREBASE_SERVICE_ACCOUNT_TRIP_GROUP`**, значение — **всё содержимое** JSON-файла → Add secret.
   5. JSON-файл после этого удалить с компьютера.
8. **Прислать в чат только Project ID.** Правила баз данных Claude пришлёт текстом в чат — вставить их
   в Realtime Database → Rules и Firestore → Rules → Publish.

## Позже — что потребует плана Blaze (решение владельца, не сейчас)

- **Cloud Storage** (фото и видео-кружочки): с 2026 года Firebase Storage работает только на Blaze
  (привязанная карта; бесплатная квота остаётся). Понадобится на этапе 3.
- Напоминания об удалении (push + письмо) можно сделать **без Blaze**: ежедневная проверка в GitHub Actions.
  Для писем понадобится почтовый ящик-отправитель (пароль приложения — только в секретах GitHub).
