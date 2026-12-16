"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { Suspense, useEffect, useId, useMemo, useState } from "react";
import {
  isVipPlanId,
  isVipTermId,
  vipPriceRub,
  VIP_TERM_LABEL,
  type VipPlanId,
  type VipTermId,
} from "@/lib/vipCatalog";

export type { VipPlanId, VipTermId };

const TERMS: { id: VipTermId; label: string; short: string }[] = [
  { id: "1m", label: VIP_TERM_LABEL["1m"], short: "1 мес." },
  { id: "3m", label: VIP_TERM_LABEL["3m"], short: "3 мес." },
  { id: "12m", label: VIP_TERM_LABEL["12m"], short: "12 мес." },
];

function priceRub(planId: VipPlanId, termId: VipTermId): number {
  return vipPriceRub(planId, termId);
}

function formatRub(n: number): string {
  return `${n.toLocaleString("ru-RU")} ₽`;
}

const PLANS: {
  id: VipPlanId;
  title: string;
  server: string;
  blurb: string;
  accent: string;
  icon: string;
  iconAlt: string;
}[] = [
  {
    id: "pb1",
    title: "Яблоко",
    server: "Фруктовый сад #1",
    blurb: "Приоритет и смена команды на первом паблике.",
    accent: "is-pb1",
    icon: "/vip/apple.svg",
    iconAlt: "Яблоко",
  },
  {
    id: "pb2",
    title: "Киви",
    server: "Фруктовый сад #2",
    blurb: "Приоритет и смена команды на втором паблике.",
    accent: "is-pb2",
    icon: "/vip/kiwi.svg",
    iconAlt: "Киви",
  },
  {
    id: "both",
    title: "Банан",
    server: "Оба сада · PB1 + PB2",
    blurb: "Один VIP сразу на оба фруктовых сада.",
    accent: "is-both",
    icon: "/vip/banana.svg",
    iconAlt: "Банан",
  },
];

const PERKS = [
  "Полный доступ ко всему сайту, статистике и аналитике",
  "Приоритет очереди на выбранный сервер(а)",
  "Смена команды без учёта баланса",
  "VIP пишется в сервер сразу после оплаты; в игре начинает действовать после конца текущего раунда",
];

type MyVipStatus = {
  active: boolean;
  planId?: VipPlanId;
  title?: string;
  server?: string;
  icon?: string;
  accent?: string;
  forever?: boolean;
  termLabel?: string;
  endsAt?: string | null;
};

function VipAccessInner() {
  const { data: session, status } = useSession();
  const searchParams = useSearchParams();
  const router = useRouter();
  const titleId = useId();
  const [plan, setPlan] = useState<VipPlanId | null>(null);
  const [terms, setTerms] = useState<Record<VipPlanId, VipTermId>>({
    pb1: "1m",
    pb2: "1m",
    both: "1m",
  });
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [myVip, setMyVip] = useState<MyVipStatus | null>(null);
  const authed = Boolean(session?.user?.steamId);
  const active = PLANS.find((p) => p.id === plan) || null;
  const activeTerm = plan ? terms[plan] : "1m";
  const activePrice = useMemo(
    () => (plan ? priceRub(plan, activeTerm) : 0),
    [plan, activeTerm]
  );
  const activeTermLabel =
    TERMS.find((t) => t.id === activeTerm)?.label || "1 месяц";

  useEffect(() => {
    const buy = searchParams.get("buy");
    if (!isVipPlanId(buy)) return;
    const termRaw = searchParams.get("term");
    setPlan(buy);
    if (isVipTermId(termRaw)) {
      setTerms((prev) => ({ ...prev, [buy]: termRaw }));
    }
    setConsent(false);
    setNotice(null);
    router.replace("/vip", { scroll: false });
  }, [searchParams, router]);

  useEffect(() => {
    if (status === "loading") return;
    if (!authed) {
      setMyVip(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/vip/status", { cache: "no-store" });
        const json = (await res.json().catch(() => ({}))) as MyVipStatus & {
          ok?: boolean;
        };
        if (cancelled) return;
        if (json?.active) {
          setMyVip({
            active: true,
            planId: isVipPlanId(json.planId) ? json.planId : "pb1",
            title: json.title,
            server: json.server,
            icon: json.icon,
            accent: json.accent,
            forever: json.forever,
            termLabel: json.termLabel,
            endsAt: json.endsAt,
          });
        } else {
          setMyVip({ active: false });
        }
      } catch {
        if (!cancelled) setMyVip({ active: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authed, status]);

  function setTerm(id: VipPlanId, term: VipTermId) {
    setTerms((prev) => ({ ...prev, [id]: term }));
  }

  function openBuy(id: VipPlanId) {
    setPlan(id);
    setConsent(false);
    setNotice(null);
  }

  function closeModal() {
    setPlan(null);
    setConsent(false);
    setNotice(null);
  }

  async function onContinue() {
    if (!consent || !active || !plan || busy) return;
    const term = terms[plan];
    if (!authed) {
      void signIn("steam", {
        callbackUrl: `/vip?buy=${encodeURIComponent(active.id)}&term=${encodeURIComponent(term)}`,
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/vip/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: plan,
          termId: term,
          consent: true,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        payUrl?: string | null;
        payForm?: {
          action: string;
          method: "POST";
          fields: Record<string, string>;
        } | null;
        payReady?: boolean;
        order?: { invId?: number };
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Не удалось создать заказ");
      }
      if (json.payForm?.action && json.payForm.fields) {
        const form = document.createElement("form");
        form.method = json.payForm.method || "POST";
        form.action = json.payForm.action;
        form.acceptCharset = "UTF-8";
        form.style.display = "none";
        for (const [name, value] of Object.entries(json.payForm.fields)) {
          const input = document.createElement("input");
          input.type = "hidden";
          input.name = name;
          input.value = value;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
        return;
      }
      if (json.payUrl) {
        window.location.href = json.payUrl;
        return;
      }
      const inv =
        json.order?.invId != null ? ` · заказ №${json.order.invId}` : "";
      setNotice(
        json.message ||
          `Заказ создан${inv} · ${active.title} · ${activeTermLabel} · ${formatRub(activePrice)}. Ссылка оплаты недоступна.`
      );
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Ошибка заказа");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="vip-access-page">
      <header
        className={`vip-access-hero${myVip?.active ? " has-status" : ""}`}
      >
        <div className="vip-access-hero-main">
          <p className="vip-access-kicker">Паблик · три фрукта</p>
          <h1>VIP Доступ</h1>
          <p className="vip-access-lead">
            Один функционал — разные сады. Выбери Яблоко, Киви или Банан и срок.
            Покупка привязывается к Steam ID после входа. Условия:{" "}
            <Link href="/offer">публичная оферта</Link>.
          </p>
          <ul className="vip-access-perks" aria-label="Что даёт любой VIP">
            {PERKS.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="vip-access-payinfo" aria-label="Сценарий оплаты">
            <p>
              <strong>Что оплачивается:</strong> цифровая привилегия VIP на
              публичные серверы сообщества (приоритет очереди, смена команды,
              доступ к разделам сайта в объёме VIP) на выбранный срок.
            </p>
            <p>
              <strong>Сценарий:</strong> вход через Steam → выбор тарифа и срока →
              согласие с офертой и ПДн → разовая оплата через Robokassa (карты РФ,
              СБП и иные доступные способы) → VIP сразу пишется в Admins.cfg на
              выбранный сервер. В самой игре привилегия вступает в силу после
              окончания текущего раунда (перезагрузка конфига / новый матч).
            </p>
            <p>
              <strong>Платежи:</strong> только разовые, без автопродления и без
              рекуррентных списаний. Возвраты — по оферте, контакт в подвале
              сайта.
            </p>
            <p className="vip-access-payinfo-prices">
              <strong>Цены:</strong> Яблоко/Киви — 499 / 1 199 / 3 999 ₽ (1 / 3 /
              12 мес.); Банан (оба сервера) — 799 / 1 999 / 4 999 ₽.
            </p>
          </div>
        </div>

        {myVip?.active ? (
          <aside
            className={`vip-access-status ${myVip.accent || "is-pb1"}`}
            aria-label="Твой активный VIP"
          >
            <p className="vip-access-status-kicker">Твой VIP</p>
            <div className="vip-access-status-head">
              {myVip.icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={myVip.icon}
                  alt=""
                  width={52}
                  height={52}
                  className="vip-access-status-icon"
                  draggable={false}
                />
              ) : null}
              <div className="vip-access-status-titles">
                <p className="vip-access-status-server">
                  {myVip.server || "Паблик"}
                </p>
                <h2>{myVip.title || "VIP"}</h2>
              </div>
            </div>
            <p className="vip-access-status-term">
              <span className="vip-access-status-term-label">Срок</span>
              <strong>{myVip.termLabel || "активен"}</strong>
            </p>
            {myVip.forever ? (
              <p className="vip-access-status-note">Бессрочный доступ</p>
            ) : myVip.endsAt ? (
              <p className="vip-access-status-note">
                В cfg уже записан. В игре — после конца текущего раунда
              </p>
            ) : (
              <p className="vip-access-status-note">
                Активен на Steam ID · в игре после конца раунда
              </p>
            )}
          </aside>
        ) : null}
      </header>

      <section className="vip-access-plans" aria-label="Тарифы VIP">
        {PLANS.map((p) => {
          const term = terms[p.id];
          const price = priceRub(p.id, term);
          return (
            <article key={p.id} className={`vip-access-plan ${p.accent}`}>
              <div className="vip-access-plan-head">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p.icon}
                  alt={p.iconAlt}
                  width={56}
                  height={56}
                  className="vip-access-plan-icon"
                  draggable={false}
                />
                <div className="vip-access-plan-titles">
                  <p className="vip-access-plan-server">{p.server}</p>
                  <h2>{p.title}</h2>
                </div>
              </div>
              <p className="vip-access-plan-blurb">{p.blurb}</p>
              <ul className="vip-access-plan-list">
                {PERKS.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>

              <div
                className="vip-access-terms"
                role="group"
                aria-label={`Срок VIP ${p.title}`}
              >
                {TERMS.map((t) => {
                  const rub = priceRub(p.id, t.id);
                  const on = term === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`vip-access-term${on ? " is-on" : ""}`}
                      aria-pressed={on}
                      onClick={() => setTerm(p.id, t.id)}
                    >
                      <span className="vip-access-term-label">{t.short}</span>
                      <span className="vip-access-term-price">
                        {formatRub(rub)}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="vip-access-price-row">
                <span className="vip-access-price-now">{formatRub(price)}</span>
                <span className="vip-access-price-term">
                  {TERMS.find((t) => t.id === term)?.label}
                </span>
              </div>

              <button
                type="button"
                className="vip-access-buy"
                onClick={() => openBuy(p.id)}
              >
                Купить · {formatRub(price)}
              </button>
            </article>
          );
        })}
      </section>

      {active && plan ? (
        <div
          className="vip-buy-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={closeModal}
        >
          <div
            className="vip-buy-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="vip-buy-modal-x"
              aria-label="Закрыть"
              onClick={closeModal}
            >
              ×
            </button>
            <p className="vip-buy-modal-kicker">
              {active.title} · {activeTermLabel} · {formatRub(activePrice)}
            </p>
            <h2 id={titleId}>Нужен вход через Steam</h2>
            <p className="vip-buy-modal-text">
              Чтобы купить VIP, зайди через Steam — так мы привяжем доступ к твоему
              Steam ID и выдадим приоритет на{" "}
              <strong>{active.server}</strong>. Без входа купить нельзя: иначе
              нельзя понять, кому активировать VIP.
            </p>
            {authed ? (
              <p className="vip-buy-modal-steam">
                Сейчас:{" "}
                <strong>
                  {session?.user?.nick ||
                    session?.user?.steamName ||
                    "аккаунт Steam"}
                </strong>
                {session?.user?.steamId ? (
                  <>
                    {" "}
                    · <span className="mono">{session.user.steamId}</span>
                  </>
                ) : null}
              </p>
            ) : (
              <p className="vip-buy-modal-text muted">
                Статус: не авторизован. После Steam вернёшься на эту страницу.
              </p>
            )}

            <label className="vip-buy-consent">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                Согласен(на) с{" "}
                <Link href="/offer" target="_blank">
                  офертой
                </Link>
                , на обработку персональных данных (Steam ID, ник, аватар) для
                выдачи VIP в соответствии с{" "}
                <Link href="/privacy" target="_blank">
                  политикой ПДн
                </Link>{" "}
                и{" "}
                <Link href="/consent" target="_blank">
                  согласием
                </Link>{" "}
                (152‑ФЗ).
              </span>
            </label>

            {notice ? <p className="vip-buy-notice">{notice}</p> : null}

            <div className="vip-buy-actions">
              <button
                type="button"
                className="btn primary"
                disabled={!consent || status === "loading" || busy}
                onClick={() => void onContinue()}
              >
                {authed
                  ? `Продолжить · ${formatRub(activePrice)}`
                  : "Войти через Steam"}
              </button>
              <button type="button" className="btn" onClick={closeModal}>
                Отмена
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

export function VipAccessClient() {
  return (
    <Suspense fallback={<main className="vip-access-page" />}>
      <VipAccessInner />
    </Suspense>
  );
}
