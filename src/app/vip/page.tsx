import Link from "next/link";
import type { Metadata } from "next";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "VIP Доступ · BlackBerry Squad",
  description:
    "Приоритет очереди на паблике BlackBerry: что даёт VIP и как оформить доступ.",
};

const PERKS = [
  {
    title: "Приоритет очереди",
    text: "QueuePriority на паблике: быстрее проходите очередь, когда сервер полный.",
  },
  {
    title: "Смена команды",
    text: "На паблике можно спокойнее балансировать / менять сторону без лишней возни.",
  },
  {
    title: "Срок на выбор",
    text: "День, неделя, месяц, квартал, год или бессрочно — как договоритесь со штабом.",
  },
];

export default function VipAccessPage() {
  return (
    <main className="vip-access-page">
      <section className="vip-access-hero">
        <p className="vip-access-kicker">Паблик · PB1 / PB2</p>
        <h1>VIP Доступ</h1>
        <p className="vip-access-lead">
          Приоритет очереди на фруктовом саде. Страница открыта всем — регистрация
          на сайте не нужна, чтобы узнать условия и написать в Discord.
        </p>
        <div className="vip-access-cta-row">
          <a
            className="vip-access-cta"
            href="https://discord.gg/TwUtf5zfWB"
            target="_blank"
            rel="noopener noreferrer"
          >
            Оформить в Discord
          </a>
          <Link className="vip-access-secondary" href="/public">
            Рейтинг паблика
          </Link>
        </div>
      </section>

      <section className="vip-access-grid" aria-label="Что даёт VIP">
        {PERKS.map((p) => (
          <article key={p.title} className="vip-access-card">
            <h2>{p.title}</h2>
            <p>{p.text}</p>
          </article>
        ))}
      </section>

      <section className="vip-access-how">
        <h2>Как получить</h2>
        <ol>
          <li>Зайди на Discord BlackBerry (кнопка справа в шапке сайта).</li>
          <li>Напиши штабу / ответственному за VIP, что нужен приоритет очереди.</li>
          <li>
            Укажи Steam ID (7656…) и срок. После оплаты VIP появляется в Admins.cfg —
            обычно без перезахода на сервер.
          </li>
        </ol>
        <p className="vip-access-note">
          Актуальная цена и свободные слоты — только в Discord, чтобы не было
          устаревших цифр на сайте.
        </p>
      </section>
    </main>
  );
}
