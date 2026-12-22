import Link from "next/link";

const YEAR = new Date().getFullYear();

/** Реквизиты продавца — канон оферты /offer §12 (Robokassa: в подвале сайта). */
export const SELLER = {
  name: "ИП Локтев Александр Андреевич",
  inn: "771314702937",
  ogrnip: "325774600425062",
  email: "aalokte1@yandex.ru",
  phone: "+7 926 454-36-45",
  site: "bb-squad.ru",
} as const;

type Props = {
  betaLabel?: string;
};

export function SiteFooter({ betaLabel }: Props) {
  return (
    <footer className="site-footer">
      <div className="site-footer-brand">
        {/* plain img — без next/image, меньше client exceptions при soft-nav */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/blackberry.png"
          alt=""
          width={36}
          height={36}
          className="site-footer-logo"
          draggable={false}
        />
        <div className="site-footer-brand-text">
          <p className="site-footer-name">BLACKBERRY</p>
          <p className="site-footer-tag">
            Официальный портал сообщества · Squad
          </p>
        </div>
      </div>

      <nav className="site-footer-nav" aria-label="Подвал">
        <Link href="/">Главная</Link>
        <Link href="/public">Рейтинг паблика</Link>
        <Link href="/vip">VIP Доступ</Link>
        <Link href="/battle-pass">Battle Pass</Link>
        <Link href="/clans">Кланы</Link>
        <Link href="/sitemap">Карта сайта</Link>
        <Link href="/offer">Оферта</Link>
        <Link href="/privacy">Политика ПДн</Link>
        <Link href="/consent">Согласие ПДн</Link>
      </nav>

      <div className="site-footer-legal" aria-label="Реквизиты продавца">
        <p className="site-footer-legal-line">
          <strong>{SELLER.name}</strong>
          {" · "}
          ИНН {SELLER.inn}
          {" · "}
          ОГРНИП {SELLER.ogrnip}
        </p>
        <p className="site-footer-legal-line">
          Связь и возвраты:{" "}
          <a href={`mailto:${SELLER.email}`}>{SELLER.email}</a>
          {" · "}
          <a href={`tel:${SELLER.phone.replace(/\s/g, "")}`}>{SELLER.phone}</a>
          {" · "}
          <Link href="/offer">Оферта</Link>
          {" · "}
          <Link href="/privacy">Политика ПДн</Link>
          {" · "}
          <Link href="/consent">Согласие ПДн</Link>
        </p>
        <p className="site-footer-legal-line site-footer-legal-meta">
          {betaLabel ? (
            <span className="site-footer-beta">{betaLabel}</span>
          ) : null}
          {betaLabel ? " · " : null}
          <span className="site-footer-copy">
            © 2023–{YEAR} BlackBerry Squad · {SELLER.site}
          </span>
        </p>
      </div>
    </footer>
  );
}
