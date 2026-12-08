"use client";

import { useEffect, useState } from "react";

type SurveyFields = {
  cpu: string;
  gpu: string;
  fpsApprox: string;
  ramAmount: string;
  ramType: string;
  joinedClanYm: string;
  squadHours: string;
};

const EMPTY: SurveyFields = {
  cpu: "",
  gpu: "",
  fpsApprox: "",
  ramAmount: "",
  ramType: "",
  joinedClanYm: "",
  squadHours: "",
};

type Boot = {
  nick: string;
  joinedAtHint: string;
  canExport: boolean;
  survey: SurveyFields | null;
  stats: { total: number; filled: number; missing: number } | null;
};

export function PcSurveyForm() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [form, setForm] = useState<SurveyFields>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/survey/pc", { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) {
          if (!cancelled) {
            setError(data.error || "Не удалось загрузить анкету");
            setLoading(false);
          }
          return;
        }
        if (cancelled) return;
        const b = data as Boot;
        setBoot(b);
        setForm({
          ...EMPTY,
          ...(b.survey || {}),
          joinedClanYm:
            b.survey?.joinedClanYm || b.joinedAtHint || "",
        });
        setLoading(false);
      } catch {
        if (!cancelled) {
          setError("Сеть недоступна");
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setOk("");
    try {
      const res = await fetch("/api/survey/pc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Ошибка сохранения");
        setSaving(false);
        return;
      }
      setOk("Сохранено. Спасибо!");
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              survey: { ...form },
              stats: prev.stats
                ? {
                    ...prev.stats,
                    filled: prev.survey
                      ? prev.stats.filled
                      : prev.stats.filled + 1,
                    missing: prev.survey
                      ? prev.stats.missing
                      : Math.max(0, prev.stats.missing - 1),
                  }
                : prev.stats,
            }
          : prev,
      );
      setSaving(false);
    } catch {
      setError("Сеть недоступна");
      setSaving(false);
    }
  }

  function setField<K extends keyof SurveyFields>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  if (loading) {
    return (
      <section className="card">
        <p className="lead">Загрузка…</p>
      </section>
    );
  }

  if (!boot && error) {
    return (
      <section className="card">
        <p className="error">{error}</p>
      </section>
    );
  }

  return (
    <>
      <section className="card">
        <div className="profile-edit-head">
          <h2>Анкета ПК</h2>
          {boot?.nick ? (
            <p className="field-hint">Игрок: {boot.nick}</p>
          ) : null}
        </div>
        <form className="form profile-edit-form" onSubmit={onSubmit}>
          <label className="field">
            <span>1. Процессор</span>
            <input
              value={form.cpu}
              onChange={(e) => setField("cpu", e.target.value)}
              placeholder="например Ryzen 5 5600 / i5-12400F"
              maxLength={120}
              required
            />
          </label>
          <label className="field">
            <span>2. Видеокарта</span>
            <input
              value={form.gpu}
              onChange={(e) => setField("gpu", e.target.value)}
              placeholder="например RTX 3060 / RX 6700 XT"
              maxLength={120}
              required
            />
          </label>
          <label className="field">
            <span>3. Сколько примерно кадров в Squad</span>
            <input
              value={form.fpsApprox}
              onChange={(e) => setField("fpsApprox", e.target.value)}
              placeholder="например 60–80 / ~100"
              maxLength={40}
              required
            />
          </label>
          <label className="field">
            <span>4a. Объём ОЗУ</span>
            <input
              value={form.ramAmount}
              onChange={(e) => setField("ramAmount", e.target.value)}
              placeholder="например 32 ГБ"
              maxLength={40}
              required
            />
          </label>
          <label className="field">
            <span>4b. Тип памяти</span>
            <input
              value={form.ramType}
              onChange={(e) => setField("ramType", e.target.value)}
              placeholder="DDR4 / DDR5"
              maxLength={40}
              required
            />
          </label>
          <label className="field">
            <span>5. Дата вступления в клан (месяц и год)</span>
            <input
              value={form.joinedClanYm}
              onChange={(e) => setField("joinedClanYm", e.target.value)}
              placeholder="например 03.2025"
              maxLength={20}
              required
            />
            {boot?.joinedAtHint ? (
              <span className="field-hint">
                По сайту: {boot.joinedAtHint} — поправь, если неверно
              </span>
            ) : null}
          </label>
          <label className="field">
            <span>6. Часов в Squad сейчас</span>
            <input
              value={form.squadHours}
              onChange={(e) => setField("squadHours", e.target.value)}
              placeholder="из Steam → Squad → время в игре"
              maxLength={40}
              required
            />
          </label>
          {error ? <p className="error">{error}</p> : null}
          {ok ? <p className="ok-msg">{ok}</p> : null}
          <div className="avatar-actions">
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? "…" : boot?.survey ? "Обновить" : "Отправить"}
            </button>
            {boot?.canExport ? (
              <a className="btn ghost" href="/api/survey/pc?export=1">
                Скачать таблицу CSV
              </a>
            ) : null}
          </div>
        </form>
      </section>
      {boot?.stats ? (
        <section className="card" style={{ marginTop: "1rem" }}>
          <p className="lead" style={{ margin: 0 }}>
            Заполнили: {boot.stats.filled} / {boot.stats.total} · не сдали:{" "}
            {boot.stats.missing}
          </p>
          <p className="field-hint">
            CSV открывается в Excel. По запросу «дай таблицу ПК» — выгрузка
            готова по кнопке выше.
          </p>
        </section>
      ) : null}
    </>
  );
}
