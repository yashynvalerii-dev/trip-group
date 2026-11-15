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

## Технические отчёты (v0.2.0)

1. Firestore → Data → **Start collection** → id `access` → документ `owner` → поле `email` (string) =
   почта владельца **маленькими буквами** → Save. (Так почта не попадает в Git.)
2. Опубликовать новый `firestore.rules` (Firestore → Rules → заменить всё → Publish).
3. Читатель для GitHub (один раз): https://console.cloud.google.com/?project=tripgroup → значок **>_** (Cloud Shell) →
   вставить блок ниже → Enter → прислать скриншот. Вторая строка должна напечатать `776539599245`.

```
P=tripgroup; N=776539599245; SA=trip-reports-reader; POOL=github; PROV=trip-group-gh; REPO=yashynvalerii-dev/trip-group
gcloud config set project $P
gcloud projects describe $P --format='value(projectNumber)'
gcloud services enable iamcredentials.googleapis.com sts.googleapis.com iam.googleapis.com
gcloud iam service-accounts create $SA --display-name="$SA (read-only)"
gcloud projects add-iam-policy-binding $P --member="serviceAccount:$SA@$P.iam.gserviceaccount.com" --role="roles/datastore.viewer" --condition=None
gcloud iam workload-identity-pools create $POOL --location=global --display-name="GitHub"
gcloud iam workload-identity-pools providers create-oidc $PROV --location=global --workload-identity-pool=$POOL --display-name="$PROV" --issuer-uri="https://token.actions.githubusercontent.com" --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" --attribute-condition="assertion.repository_owner=='yashynvalerii-dev'"
gcloud iam service-accounts add-iam-policy-binding $SA@$P.iam.gserviceaccount.com --role=roles/iam.workloadIdentityUser --member="principalSet://iam.googleapis.com/projects/$N/locations/global/workloadIdentityPools/$POOL/attribute.repository/$REPO"
echo DONE
```
