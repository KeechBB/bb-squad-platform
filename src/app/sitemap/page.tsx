import type { Metadata } from "next";
import Link from "next/link";
import {
  SITE_MAP_ACCESS_LABEL,
  SITE_MAP_SECTIONS,
  loadClanLinks,
  loadFactionInnerLinks,
  loadPublicFactionLinks,
  type SiteMapItem,
} from "@/lib/siteMap";
import "./sitemap.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Карта сайта · BlackBerry Squad",
  description: "Структура bb-squad.ru: какие разделы есть на сайте и кому они открыты.",
};

function MapList({ items }: { items: SiteMapItem[] }) {
  return (
    <ul className="sitemap-list">
      {items.map((item) => (
        <li key={`${item.href}-${item.title}`}>
          <Link href={item.href}>{item.title}</Link>
          <span className={`sitemap-access is-${item.access}`}>
            {SITE_MAP_ACCESS_LABEL[item.access]}
          </span>
          <p>{item.note}</p>
        </li>
      ))}
    </ul>
  );
}

export default async function SitemapPage() {
  const [factions, factionInner, clans] = await Promise.all([
    loadPublicFactionLinks(),
    loadFactionInnerLinks(),
    loadClanLinks(),
  ]);

  return (
    <main className="sitemap-page">
      <section className="hero">
        <p className="eyebrow">bb-squad.ru</p>
        <h1>Карта сайта</h1>
        <p className="lead">
          Все основные разделы BlackBerry Squad. У каждой ссылки указано, открыта
          она всем или нужен вход.
        </p>
        <p className="sitemap-xml-line">
          Для поисковых роботов:{" "}
          <a href="/sitemap.xml">sitemap.xml</a>
        </p>
      </section>

      {SITE_MAP_SECTIONS.map((section) => (
        <section key={section.id} className="sitemap-card card">
          <h2>{section.title}</h2>
          <p className="sitemap-lead">{section.lead}</p>
          <MapList items={section.items} />
        </section>
      ))}

      {factions.length > 0 ? (
        <section className="sitemap-card card">
          <h2>Фракции</h2>
          <p className="sitemap-lead">Страницы фракций открыты всем.</p>
          <MapList items={factions} />
        </section>
      ) : null}

      {factionInner.length > 0 ? (
        <section className="sitemap-card card">
          <h2>База и менеджмент фракций</h2>
          <p className="sitemap-lead">
            Эти экраны открываются участникам фракции после входа.
          </p>
          <MapList items={factionInner} />
        </section>
      ) : null}

      {clans.length > 0 ? (
        <section className="sitemap-card card">
          <h2>Карточки кланов</h2>
          <p className="sitemap-lead">
            Список кланов на сайте. Сама карточка открывается после входа через Steam.
          </p>
          <MapList items={clans} />
        </section>
      ) : null}
    </main>
  );
}
