/**
 * Создаёт скрытую фракцию «Нора», кладёт Keech главой, сидит казну.
 * Идемпотентно.
 */
const { PrismaClient } = require("@prisma/client");

const NAME = "Нора";
const SLUG = "nora";
const LOGO = "/faction-base/nora-logo.jpg";
/** Только при create. На update казну НЕ трогаем (иначе снова 50M и валит курс). */
const SEED_BD = 2_000_000;
const KEECH_STEAM = "76561198028435874";

async function main() {
  const p = new PrismaClient();
  const bb = await p.clan.findFirst({
    where: { tag: "BB", isExternal: false },
    select: { id: true },
  });
  if (!bb) throw new Error("BB clan missing");

  const keech = await p.user.findUnique({
    where: { steamId: KEECH_STEAM },
    select: { id: true, nick: true },
  });
  if (!keech) throw new Error("Keech user missing");

  let faction = await p.faction.findUnique({ where: { slug: SLUG } });
  if (!faction) {
    faction = await p.faction.create({
      data: {
        clanId: bb.id,
        name: NAME,
        slug: SLUG,
        logoUrl: LOGO,
        info: "Скрытый полигон. Не для публичных списков.",
        blueberryBalance: SEED_BD,
      },
    });
    console.log("created faction", faction.id);
  } else {
    faction = await p.faction.update({
      where: { id: faction.id },
      data: {
        name: NAME,
        logoUrl: LOGO,
        info: "Скрытый полигон. Не для публичных списков.",
        // казну не трогаем — автодолив ломал FX (2M → 50M)
      },
    });
    console.log("updated faction", faction.id, "treasury", faction.blueberryBalance);
  }

  // Deputy role stub like other factions
  let deputy = await p.factionRole.findFirst({
    where: { factionId: faction.id, isDeputy: true },
  });
  if (!deputy) {
    deputy = await p.factionRole.create({
      data: {
        factionId: faction.id,
        name: "Зам. Фракции",
        isDeputy: true,
        sortOrder: 0,
      },
    });
  }

  const existing = await p.factionMember.findUnique({ where: { userId: keech.id } });
  if (existing && existing.factionId !== faction.id) {
    console.log("Keech already in another faction:", existing.factionId, "— skip membership move");
  } else if (!existing) {
    await p.factionMember.create({
      data: {
        factionId: faction.id,
        userId: keech.id,
        seat: "LEADER",
      },
    });
    console.log("Keech → LEADER of Нора");
  } else {
    await p.factionMember.update({
      where: { id: existing.id },
      data: { seat: "LEADER", roleId: null },
    });
    console.log("Keech already in Нора — seat LEADER");
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        factionId: faction.id,
        slug: SLUG,
        name: NAME,
        treasury: faction.blueberryBalance,
        keech: keech.nick,
      },
      null,
      2,
    ),
  );
  await p.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
