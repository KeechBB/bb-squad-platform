import type { HomeBirthday } from "@/lib/homeBirthdays";

const BULBS = Array.from({ length: 9 }, (_, i) => i);

export function HomeBirthdays({ items }: { items: HomeBirthday[] }) {
  return (
    <section className="home-birthdays is-ny" aria-label="Дни рождения BlackBerry">
      <div className="home-birthdays-garland" aria-hidden="true">
        {BULBS.map((i) => (
          <span
            key={i}
            className={`home-birthdays-bulb is-c${(i % 5) + 1}`}
            style={{ animationDelay: `${(i % 6) * 0.18}s` }}
          />
        ))}
      </div>
      <p className="home-birthdays-kicker">Зимний сад · New Year</p>
      <h2 className="home-birthdays-title">Дни рождения BlackBerry</h2>
      <p className="home-birthdays-sub">Ближайшая неделя</p>
      {items.length === 0 ? (
        <p className="home-birthdays-empty">На этой неделе дней рождения нет</p>
      ) : (
        <ul className="home-birthdays-list">
          {items.map((item, i) => (
            <li key={`${item.nick}-${item.days}`} className={`is-c${(i % 5) + 1}`}>
              <span className="home-birthdays-nick">{item.nick}</span>
              <span className="home-birthdays-when">{item.when}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
