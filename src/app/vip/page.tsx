import type { Metadata } from "next";
import { VipAccessClient } from "@/components/VipAccessClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "VIP Доступ · BlackBerry Squad",
  description:
    "VIP на PB1, PB2 или оба сервера: полный доступ к сайту, приоритет очереди и смена команды без баланса.",
};

export default function VipAccessPage() {
  return <VipAccessClient />;
}
