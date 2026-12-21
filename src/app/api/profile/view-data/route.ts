import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { readStoredProfileView } from "@/lib/profileViewSnapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Part =
  | "train-pwr"
  | "public-head"
  | "head"
  | "training"
  | "stats"
  | "hist"
  | "all";

function parsePart(raw: string | null): Part {
  const v = String(raw || "all").trim().toLowerCase();
  if (
    v === "train-pwr" ||
    v === "public-head" ||
    v === "head" ||
    v === "training" ||
    v === "stats" ||
    v === "hist"
  ) {
    return v;
  }
  return "all";
}

const hdr = {
  "Cache-Control": "private, max-age=15, stale-while-revalidate=60",
};

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.steamId || !session.user.profileComplete) {
    return NextResponse.json({ error: "auth" }, { status: 401 });
  }

  const url = new URL(req.url);
  const part = parsePart(url.searchParams.get("part"));
  const nickParam = String(url.searchParams.get("nick") || "").trim();
  const nick = nickParam || session.user.nick || "";

  // Все части профиля — из готового файла. Пересчёт на клике не запускается.
  const payload = await readStoredProfileView(nick, { live: false });

  if (part === "train-pwr") {
    return NextResponse.json({ trainPwr: payload.trainPwr }, { headers: hdr });
  }

  if (part === "public-head" || part === "head") {
    return NextResponse.json(
      { trainPwr: payload.trainPwr, publicSummary: payload.publicSummary },
      { headers: hdr }
    );
  }

  if (part === "stats") {
    return NextResponse.json(
      {
        trainPwr: payload.trainPwr,
        publicSummary: payload.publicSummary,
        stats: payload.stats,
      },
      { headers: hdr }
    );
  }

  if (part === "hist") {
    return NextResponse.json({ histories: payload.histories }, { headers: hdr });
  }

  if (part === "training") {
    return NextResponse.json(
      {
        training: payload.training,
        publicAtt: payload.publicAtt,
        cwAtt: payload.cwAtt,
      },
      { headers: hdr }
    );
  }

  return NextResponse.json(payload, { headers: hdr });
}
