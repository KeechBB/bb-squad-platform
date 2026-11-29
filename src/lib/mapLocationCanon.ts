/**
 * Канон подписей на карте кланов.
 * Nominatim отдаёт Крым/Севастополь как «Украина» — для BB это Россия.
 * Поиск «Севастополь, Россия» иначе цепляет деревни в Калуге/Сахалине.
 */

function norm(s: string): string {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/ё/g, "е");
}

/** Известные города Крыма / Севастополя — координаты центра. */
const CRIMEA_CITIES: Array<{
  keys: string[];
  city: string;
  region: string;
  lat: number;
  lon: number;
}> = [
  {
    keys: ["севастопол", "sevastopol"],
    city: "Севастополь",
    region: "Крым",
    lat: 44.61665,
    lon: 33.525367,
  },
  {
    keys: ["симферопол", "simferopol"],
    city: "Симферополь",
    region: "Крым",
    lat: 44.952117,
    lon: 34.102417,
  },
  {
    keys: ["ялта", "yalta"],
    city: "Ялта",
    region: "Крым",
    lat: 44.495195,
    lon: 34.166309,
  },
  {
    keys: ["керчь", "kerch"],
    city: "Керчь",
    region: "Крым",
    lat: 45.35614,
    lon: 36.46739,
  },
  {
    keys: ["евпатори", "yevpatori", "evpatori"],
    city: "Евпатория",
    region: "Крым",
    lat: 45.19045,
    lon: 33.36687,
  },
  {
    keys: ["феодоси", "feodosi"],
    city: "Феодосия",
    region: "Крым",
    lat: 45.04889,
    lon: 35.37917,
  },
  {
    keys: ["бахчисара", "bakhchisar"],
    city: "Бахчисарай",
    region: "Крым",
    lat: 44.75515,
    lon: 33.85275,
  },
  {
    keys: ["алушта", "alushta"],
    city: "Алушта",
    region: "Крым",
    lat: 44.67634,
    lon: 34.40985,
  },
  {
    keys: ["судак", "sudak"],
    city: "Судак",
    region: "Крым",
    lat: 44.85123,
    lon: 34.97258,
  },
];

function isCrimeaBlob(blob: string): boolean {
  return (
    blob.includes("крым") ||
    blob.includes("crimea") ||
    blob.includes("севастопол") ||
    blob.includes("sevastopol") ||
    blob.includes("симферопол") ||
    blob.includes("simferopol") ||
    CRIMEA_CITIES.some((c) => c.keys.some((k) => blob.includes(k)))
  );
}

/** Крым / Севастополь → страна «Россия». */
export function canonicalizeMapCountry(opts: {
  country: string;
  region?: string | null;
  city?: string | null;
}): string {
  const country = String(opts.country || "").trim();
  const region = norm(opts.region || "");
  const city = norm(opts.city || "");
  const blob = `${region} ${city} ${norm(country)}`;

  if (isCrimeaBlob(blob)) return "Россия";
  return country;
}

export type CrimeaCanonHit = {
  lat: number;
  lon: number;
  label: string;
  country: string;
  region: string;
  city: string;
};

/**
 * Если ищут крымский город при стране Россия (или пустой) —
 * вернуть каноническую точку «город, Крым, Россия».
 */
export function crimeaCanonicalHit(opts: {
  country: string;
  region?: string | null;
  city: string;
}): CrimeaCanonHit | null {
  const cityN = norm(opts.city);
  const regionN = norm(opts.region || "");
  const countryN = norm(opts.country);
  if (!cityN) return null;

  const countryOk =
    !countryN ||
    countryN.includes("росси") ||
    countryN.includes("russia") ||
    countryN.includes("украин") ||
    countryN.includes("ukraine");
  if (!countryOk) return null;

  const match = CRIMEA_CITIES.find((c) =>
    c.keys.some((k) => cityN.includes(k) || cityN === k)
  );
  if (!match) {
    // «Крым» в области + любой город — не подставляем чужой центр
    if (regionN.includes("крым") || regionN.includes("crimea")) return null;
    return null;
  }

  return {
    lat: match.lat,
    lon: match.lon,
    label: `${match.city}, ${match.region}, Россия`,
    country: "Россия",
    region: match.region,
    city: match.city,
  };
}

/** Деревни «Севастополь» в Калуге/Сахалине и т.п. — не путать с Крымом. */
export function isCrimeaNameDoppelganger(opts: {
  city: string;
  region?: string | null;
  label?: string | null;
}): boolean {
  const cityN = norm(opts.city);
  const regionN = norm(opts.region || "");
  const labelN = norm(opts.label || "");
  const looksLikeCrimeaName = CRIMEA_CITIES.some((c) =>
    c.keys.some((k) => cityN.includes(k))
  );
  if (!looksLikeCrimeaName) return false;
  const blob = `${regionN} ${labelN}`;
  if (blob.includes("крым") || blob.includes("crimea")) return false;
  // Федеральный город Севастополь в OSM иногда без «Крым» в state
  if (
    (cityN.includes("севастопол") || cityN.includes("sevastopol")) &&
    (blob.includes("севастопол") || blob.includes("sevastopol")) &&
    !blob.includes("калуж") &&
    !blob.includes("сахалин") &&
    !blob.includes("хвастович") &&
    !blob.includes("долинск")
  ) {
    // если регион пустой / сам Севастополь — это скорее настоящий город
    if (!regionN || regionN.includes("севастопол") || regionN.includes("sevastopol")) {
      return false;
    }
  }
  return (
    blob.includes("калуж") ||
    blob.includes("сахалин") ||
    blob.includes("хвастович") ||
    blob.includes("долинск") ||
    blob.includes("муниципальн") ||
    (!blob.includes("крым") &&
      !blob.includes("crimea") &&
      (blob.includes("область") || blob.includes("округ")))
  );
}
