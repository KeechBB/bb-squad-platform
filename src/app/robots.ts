import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/siteMap";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/api/public/"],
      disallow: [
        "/admin",
        "/api/",
        "/kv-static/",
        "/vip/success",
        "/vip/fail",
        "/staging-gate",
        "/profile$",
        "/profile/",
        "/players",
        "/tournaments",
        "/rating",
        "/register",
        "/clans/new",
        "/cw",
        "/tm",
        "/map$",
        "/map/",
        "/lessons",
        "/replays",
        "/wip",
        "/base$",
        "/base/",
        "/tiers-fit",
        "/bb-report",
        "/factions/*/base",
        "/factions/*/management",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
