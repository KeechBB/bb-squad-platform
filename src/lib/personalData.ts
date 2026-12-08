/** Технический канон текстов 152‑ФЗ для bb-squad.ru (оператор — физлицо). */

export const PD_CONSENT_VERSION = "2026-12-08";

export const PD_OPERATOR_LABEL =
  "физическое лицо — владелец сервиса bb-squad.ru (сообщество BlackBerry Squad)";

export const PD_CONTACT =
  "через техподдержку на сайте (виджет «Техподдержка») или раздел профиля";

export function pdConsentSummary(): string {
  return (
    "Я даю согласие на обработку персональных данных (имя, дата рождения, " +
    "идентификаторы Steam, данные профиля и техническая информация об использовании сайта) " +
    `в целях регистрации и работы сервиса bb-squad.ru. Версия согласия: ${PD_CONSENT_VERSION}.`
  );
}
