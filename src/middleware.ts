import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";

function isPublicAsset(pathname: string): boolean {
  if (pathname.startsWith("/_next")) return true;
  if (pathname.startsWith("/kv-static")) return true;
  if (pathname.startsWith("/api/auth")) return true;
  if (pathname.startsWith("/api/ingest")) return true;
  if (pathname.startsWith("/api/sessions/ingest")) return true;
  if (/\.[a-zA-Z0-9]+$/.test(pathname)) return true;
  return false;
}

/** Гость: главная, паблик, BP, лендинги фракций, документы ПДн. */
function guestAllowed(pathname: string): boolean {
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

function withPathHeader(req: NextRequest, pathname: string) {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-bb-pathname", pathname);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname === "/staging-gate" || pathname.startsWith("/api/staging-gate")) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  if (pathname === "/profile/web" || pathname.startsWith("/profile/web/")) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  // Старый кириллический URL менеджмента → стабильный /management
  const mgmtCyrillic = pathname.match(/^(\/factions\/[^/]+)\/менеджмент\/?$/);
  if (mgmtCyrillic) {
    const url = req.nextUrl.clone();
    url.pathname = `${mgmtCyrillic[1]}/management`;
    return NextResponse.redirect(url);
  }

  if (isPublicAsset(pathname)) {
    return withPathHeader(req, pathname);
  }

  if (pathname.startsWith("/api/")) {
    return withPathHeader(req, pathname);
  }

  const token = await getToken({
    req,
    secret: process.env.NEXTAUTH_SECRET,
  });

  const isAuthed = Boolean(token?.steamId);
  const complete = Boolean(token?.profileComplete);

  if (!isAuthed) {
    if (guestAllowed(pathname)) {
      return withPathHeader(req, pathname);
    }
    const url = new URL("/", req.url);
    url.searchParams.set("login", "1");
    return NextResponse.redirect(url);
  }

  if (!complete) {
    if (pathname.startsWith("/register")) {
      return withPathHeader(req, pathname);
    }
    // гости+регистрация: те же публичные страницы + анкета
    if (guestAllowed(pathname)) {
      return withPathHeader(req, pathname);
    }
    return NextResponse.redirect(new URL("/register", req.url));
  }

  if (pathname.startsWith("/register")) {
    return NextResponse.redirect(new URL("/profile", req.url));
  }

  return withPathHeader(req, pathname);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
