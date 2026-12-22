/** Гость: главная, паблик, BP, лендинги фракций, документы ПДн. */
export function guestAllowed(pathname: string): boolean {
  if (pathname === "/") return true;
  if (pathname === "/sitemap" || pathname.startsWith("/sitemap/")) return true;
  if (pathname === "/privacy" || pathname.startsWith("/privacy/")) return true;
  if (pathname === "/consent" || pathname.startsWith("/consent/")) return true;
  if (pathname === "/offer" || pathname.startsWith("/offer/")) return true;
  if (pathname === "/public" || pathname.startsWith("/public/")) return true;
  if (pathname === "/clans" || pathname.startsWith("/clans/")) return true;
  if (pathname === "/aim" || pathname.startsWith("/aim/")) return true;
  if (pathname === "/battle-pass" || pathname.startsWith("/battle-pass/")) return true;
  if (pathname === "/marketplace" || pathname.startsWith("/marketplace/")) return true;
  if (pathname === "/vip" || pathname.startsWith("/vip/")) return true;
  // Лендинг фракции открыт всем; база/менеджмент — только после входа.
  if (pathname === "/factions" || pathname === "/factions/me") return true;
  if (pathname.startsWith("/factions/")) {
    if (pathname.includes("/management") || pathname.includes("/base")) return false;
    return true;
  }
  return false;
}
