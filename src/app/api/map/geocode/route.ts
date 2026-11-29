import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isAnyClanMember } from "@/lib/clanAccess";
import {
  canonicalizeMapCountry,
  crimeaCanonicalHit,
  isCrimeaNameDoppelganger,
} from "@/lib/mapLocationCanon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type GeocodeHit = {
  lat: number;
  lon: number;
  label: string;
  country: string;
  region: string | null;
  city: string;
};

type NominatimItem = {
  lat: string;
  lon: string;
  display_name: string;
  address?: {
    country?: string;
    state?: string;
    region?: string;
    county?: string;
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
  };
};

async function nominatimSearch(q: string, limit = 6): Promise<NominatimItem[]> {
  const nominatim = new URL("https://nominatim.openstreetmap.org/search");
  nominatim.searchParams.set("q", q);
  nominatim.searchParams.set("format", "json");
  nominatim.searchParams.set("addressdetails", "1");
  nominatim.searchParams.set("limit", String(limit));
  nominatim.searchParams.set("accept-language", "ru");

  const res = await fetch(nominatim.toString(), {
    headers: {
      "User-Agent": "bb-squad-platform/1.0 (https://bb-squad.ru; clan map)",
      Accept: "application/json",
    },
    next: { revalidate: 0 },
  });
  if (!res.ok) throw new Error("geocoder_unavailable");
  return (await res.json()) as NominatimItem[];
}

function toHit(
  item: NominatimItem,
  fallback: { country: string; region: string; city: string }
): GeocodeHit {
  const a = item.address || {};
  const hitCity = a.city || a.town || a.village || a.municipality || fallback.city;
  const hitRegion = a.state || a.region || a.county || fallback.region || null;
  const hitCountry = canonicalizeMapCountry({
    country: a.country || fallback.country,
    region: hitRegion,
    city: hitCity,
  });
  return {
    lat: Number(item.lat),
    lon: Number(item.lon),
    label: item.display_name,
    country: hitCountry,
    region: hitRegion,
    city: hitCity,
  };
}

function nearSame(a: GeocodeHit, b: GeocodeHit): boolean {
  return Math.abs(a.lat - b.lat) < 0.08 && Math.abs(a.lon - b.lon) < 0.08;
}

/** Прокси геокодера OSM Nominatim — country → region → city */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.steamId || !session.user.profileComplete) {
    return NextResponse.json({ error: "Нужен полный профиль" }, { status: 401 });
  }
  if (!(await isAnyClanMember(session.user.steamId))) {
    return NextResponse.json(
      { error: "Карта игроков только для участников клана" },
      { status: 403 }
    );
  }

  const url = new URL(req.url);
  const country = String(url.searchParams.get("country") ?? "").trim();
  const region = String(url.searchParams.get("region") ?? "").trim();
  const city = String(url.searchParams.get("city") ?? "").trim();

  if (country.length < 2) {
    return NextResponse.json({ error: "Укажи страну" }, { status: 400 });
  }
  if (city.length < 1) {
    return NextResponse.json({ error: "Укажи город" }, { status: 400 });
  }

  const qParts = [city, region || null, country].filter(Boolean);
  const q = qParts.join(", ");
  const crimeaHit = crimeaCanonicalHit({ country, region, city });

  let data: NominatimItem[] = [];
  try {
    data = await nominatimSearch(q, 6);
    // Крымский город под «Россия» Nominatim часто не отдаёт — второй запрос без страны
    if (crimeaHit && data.length < 6) {
      const extra = await nominatimSearch(`${city}, Крым`, 4);
      data = [...data, ...extra];
    }
  } catch {
    if (!crimeaHit) {
      return NextResponse.json(
        { error: "Не удалось связаться с геокодером" },
        { status: 502 }
      );
    }
  }

  const hits: GeocodeHit[] = [];

  if (crimeaHit) {
    hits.push({
      lat: crimeaHit.lat,
      lon: crimeaHit.lon,
      label: crimeaHit.label,
      country: crimeaHit.country,
      region: crimeaHit.region,
      city: crimeaHit.city,
    });
  }

  for (const item of data) {
    const h = toHit(item, { country, region, city });
    if (!Number.isFinite(h.lat) || !Number.isFinite(h.lon)) continue;
    if (
      isCrimeaNameDoppelganger({
        city: h.city,
        region: h.region,
        label: h.label,
      })
    ) {
      continue;
    }
    if (hits.some((x) => nearSame(x, h))) continue;
    // Для крымского канона — только варианты с страной Россия после канона
    if (crimeaHit && h.country !== "Россия") continue;
    hits.push({
      ...h,
      label:
        crimeaHit && (h.city || "").toLowerCase().includes("севастопол")
          ? `${h.city}, Крым, Россия`
          : h.label,
      country: canonicalizeMapCountry({
        country: h.country,
        region: h.region,
        city: h.city,
      }),
      region: crimeaHit ? h.region || crimeaHit.region : h.region,
    });
  }

  if (hits.length === 0) {
    return NextResponse.json(
      { error: "Ничего не найдено. Проверь написание или укажи область." },
      { status: 404 }
    );
  }

  return NextResponse.json({ hits: hits.slice(0, 6) });
}
