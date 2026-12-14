import { BB_CLAN_MARKET_EXTRAS_STUB } from "@/lib/marketBbClanStubText";

type Props = {
  title: string;
};

/** Заглушка вкладок «Кейсы» / «Банк» для игроков вне ClanMember [BB]. */
export function MarketBbClanStub({ title }: Props) {
  return (
    <section className="market-cases market-cases-wip" aria-label={title}>
      <div className="market-cases-wip-dialog" role="status">
        <p className="market-cases-kicker">Торговая площадка</p>
        <h2>{title}</h2>
        <p className="market-note">{BB_CLAN_MARKET_EXTRAS_STUB}</p>
      </div>
    </section>
  );
}
