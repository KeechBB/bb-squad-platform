"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { ageFromBirthDate, formatBirthDateInput } from "@/lib/validation";
import { PD_CONSENT_VERSION } from "@/lib/personalData";

export function RegisterForm() {
  const router = useRouter();
  const { data: session, update } = useSession();
  const [name, setName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [pdConsent, setPdConsent] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const steamNick = session?.user?.steamName || "";

  const previewAge = useMemo(
    () => (birthDate.length === 10 ? ageFromBirthDate(birthDate) : null),
    [birthDate]
  );

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!pdConsent) {
      setError("Нужно согласие на обработку персональных данных");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          birthDate,
          pdConsent: true,
          pdConsentVersion: PD_CONSENT_VERSION,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Ошибка");
        return;
      }
      await update({
        name: data.user.name,
        nick: data.user.nick,
        age: data.user.age,
        profileComplete: true,
      });
      router.push("/profile");
      router.refresh();
    } catch {
      setError("Сеть или сервер недоступны");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form className="card form" onSubmit={onSubmit}>
      <label className="field">
        <span>Steam ID</span>
        <input value={session?.user?.steamId || ""} readOnly disabled />
      </label>
      <label className="field">
        <span>Ник в Steam</span>
        <input value={steamNick || "—"} readOnly disabled />
        <span className="field-hint">
          Берётся из Steam автоматически. Если сменишь ник в Steam — на сайте
          обновится после следующего входа.
        </span>
      </label>
      <label className="field">
        <span>Имя</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Как вас зовут"
          maxLength={40}
          required
        />
        <span className="field-hint">Как вас зовут в жизни / как обращаться.</span>
      </label>
      <label className="field">
        <span>Дата рождения</span>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="bday"
          placeholder="ДД.ММ.ГГГГ"
          value={birthDate}
          onChange={(e) => setBirthDate(formatBirthDateInput(e.target.value))}
          maxLength={10}
          required
        />
        <span className="field-hint">
          Формат ДД.ММ.ГГГГ, точки можно ставить. Возраст посчитается сам
          {previewAge != null ? `: ${previewAge} лет` : " (от 14 до 99)"}.
        </span>
      </label>

      <label className="field pd-consent-field">
        <span className="pd-consent-row">
          <input
            type="checkbox"
            checked={pdConsent}
            onChange={(e) => setPdConsent(e.target.checked)}
            required
          />
          <span>
            Согласен на{" "}
            <Link href="/consent" target="_blank" rel="noreferrer">
              обработку персональных данных
            </Link>{" "}
            (версия {PD_CONSENT_VERSION}). Политика:{" "}
            <Link href="/privacy" target="_blank" rel="noreferrer">
              /privacy
            </Link>
            .
          </span>
        </span>
      </label>

      {error ? <p className="error">{error}</p> : null}
      <button
        className="btn primary"
        type="submit"
        disabled={loading || !pdConsent}
      >
        {loading ? "Сохраняем…" : "Создать аккаунт"}
      </button>
    </form>
  );
}
