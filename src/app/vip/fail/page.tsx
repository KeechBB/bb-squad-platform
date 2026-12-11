import { redirect } from "next/navigation";

export default function VipPayFailPage() {
  redirect("/vip?pay=fail");
}
