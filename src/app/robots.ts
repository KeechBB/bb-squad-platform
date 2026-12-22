import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/siteMap";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/api/", "/vip/success", "/vip/fail", "/staging-gate"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: "bb-squad.ru",
  };
}
