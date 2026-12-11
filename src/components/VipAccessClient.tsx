"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { Suspense, useEffect, useId, useState } from "react";

export type VipPlanId = "pb1" | "pb2" | "both";

function isVipPlanId(v: string | null): v is VipPlanId {
  return v === "pb1" || v === "pb2" || v === "both";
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
];

function VipAccessInner() {
  const { data: session, status } = useSession();
  const searchParams = useSearchParams();
  const router = useRouter();
  const titleId = useId();
  const [plan, setPlan] = useState<VipPlanId | null>(null);
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const authed = Boolean(session?.user?.steamId);
  const active = PLANS.find((p) => p.id === plan) || null;

  useEffect(() => {
    const buy = searchParams.get("buy");
    if (!isVipPlanId(buy)) return;
    setPlan(buy);
    setConsent(false);
    setNotice(null);
    router.replace("/vip", { scroll: false });
  }, [searchParams, router]);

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

  function onContinue() {
    if (!consent || !active) return;
    if (!authed) {
      void signIn("steam", {
        callbackUrl: `/vip?buy=${encodeURIComponent(active.id)}`,
      });
      return;
    }
    setNotice(
      "Steam привязан. Оплату и выдачу VIP подключим следующим шагом — пока заявка не списывается."
    );
  }

  return (
    <main className="vip-access-page">
      <header className="vip-access-hero">
        <p className="vip-access-kicker">Паблик · три фрукта</p>
        <h1>VIP Доступ</h1>
        <p className="vip-access-lead">
          Один функционал — разные сады. Выбери Яблоко, Киви или Банан. Покупка
          привязывается к Steam ID после входа. Условия:{" "}
          <Link href="/offer">публичная оферта</Link>.
        </p>
        <ul className="vip-access-perks" aria-label="Что даёт любой VIP">
          {PERKS.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </header>

      <section className="vip-access-plans" aria-label="Тарифы VIP">
        {PLANS.map((p) => (
          <article key={p.id} className={`vip-access-plan ${p.accent}`}>
            <div className="vip-access-plan-head">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={p.icon}
                alt={p.iconAlt}
                width={44}
                height={44}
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
            <button
              type="button"
              className="vip-access-buy"
              onClick={() => openBuy(p.id)}
            >
              Купить
            </button>
          </article>
        ))}
      </section>

      {active ? (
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
            <p className="vip-buy-modal-kicker">{active.title}</p>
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
                disabled={!consent || status === "loading"}
                onClick={onContinue}
              >
                {authed ? "Продолжить" : "Войти через Steam"}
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
