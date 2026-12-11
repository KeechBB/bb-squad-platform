import { redirect } from "next/navigation";

export default function VipPaySuccessPage() {
  redirect("/vip?pay=ok");
}
