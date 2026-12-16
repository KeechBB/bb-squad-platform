import { createHash } from "crypto";
import {
  VIP_PLAN_LABEL,
  VIP_TERM_LABEL,
  type VipPlanId,
  type VipTermId,
} from "@/lib/vipCatalog";

const PAY_URL = "https://auth.robokassa.ru/Merchant/Index.aspx";

export type RobokassaConfig = {
  merchantLogin: string;
  password1: string;
  password2: string;
  isTest: boolean;
};

export function loadRobokassaConfig(): RobokassaConfig | null {
  const merchantLogin = String(process.env.ROBOKASSA_MERCHANT_LOGIN || "").trim();
  const isTest = String(process.env.ROBOKASSA_IS_TEST || "1").trim() !== "0";
  const password1 = String(
    (isTest
      ? process.env.ROBOKASSA_TEST_PASSWORD1
      : process.env.ROBOKASSA_PASSWORD1) || ""
  ).trim();
  const password2 = String(
    (isTest
      ? process.env.ROBOKASSA_TEST_PASSWORD2
      : process.env.ROBOKASSA_PASSWORD2) || ""
  ).trim();
  if (!merchantLogin || !password1 || !password2) return null;
  return { merchantLogin, password1, password2, isTest };
}

export function robokassaConfigured(): boolean {
  return loadRobokassaConfig() != null;
}

function md5(s: string): string {
  return createHash("md5").update(s, "utf8").digest("hex");
}

/** OutSum always with 2 decimals for stable signature. */
export function formatOutSum(rubles: number): string {
  return `${Math.round(rubles)}.00`;
}

export function buildReceiptJson(opts: {
  planId: VipPlanId;
  termId: VipTermId;
  rubles: number;
}): string {
  const name =
    `VIP ${VIP_PLAN_LABEL[opts.planId]} · ${VIP_TERM_LABEL[opts.termId]}`.slice(
      0,
      128
    );
  const receipt = {
    items: [
      {
        name,
        quantity: 1,
        sum: opts.rubles,
        payment_method: "full_payment",
        payment_object: "service",
        tax: "none",
      },
    ],
  };
  return JSON.stringify(receipt);
}

export function buildPaymentUrl(opts: {
  invId: number;
  rubles: number;
  planId: VipPlanId;
  termId: VipTermId;
  description?: string;
}): { ok: true; url: string; outSum: string } | { ok: false; error: string } {
  const cfg = loadRobokassaConfig();
  if (!cfg) return { ok: false, error: "Robokassa не настроена" };

  const outSum = formatOutSum(opts.rubles);
  const invId = String(opts.invId);
  const receiptJson = buildReceiptJson({
    planId: opts.planId,
    termId: opts.termId,
    rubles: opts.rubles,
  });
  // Receipt in request must be URL-encoded; signature uses the same encoded value.
  const receiptEnc = encodeURIComponent(receiptJson);
  const signStr = `${cfg.merchantLogin}:${outSum}:${invId}:${receiptEnc}:${cfg.password1}`;
  const signature = md5(signStr);
  const desc = (
    opts.description ||
    `VIP ${VIP_PLAN_LABEL[opts.planId]} · ${VIP_TERM_LABEL[opts.termId]}`
  ).slice(0, 100);

  const q = new URLSearchParams();
  q.set("MerchantLogin", cfg.merchantLogin);
  q.set("OutSum", outSum);
  q.set("InvId", invId);
  q.set("Description", desc);
  q.set("SignatureValue", signature);
  q.set("Culture", "ru");
  q.set("Encoding", "utf-8");
  q.set("Receipt", receiptJson); // URLSearchParams encodes once
  if (cfg.isTest) q.set("IsTest", "1");

  // Receipt signed as encodeURIComponent(json); URLSearchParams will encode again —
  // Robokassa expects Receipt param = urlencoded JSON once. Build URL manually for Receipt.
  const base = new URLSearchParams({
    MerchantLogin: cfg.merchantLogin,
    OutSum: outSum,
    InvId: invId,
    Description: desc,
    SignatureValue: signature,
    Culture: "ru",
    Encoding: "utf-8",
  });
  if (cfg.isTest) base.set("IsTest", "1");
  const url = `${PAY_URL}?${base.toString()}&Receipt=${receiptEnc}`;
  return { ok: true, url, outSum };
}

/** ResultURL: OutSum:InvId:Password#2 (+ Shp_* if any). */
export function verifyResultSignature(opts: {
  outSum: string;
  invId: string;
  signatureValue: string;
}): boolean {
  const cfg = loadRobokassaConfig();
  if (!cfg) return false;
  const expect = md5(`${opts.outSum}:${opts.invId}:${cfg.password2}`);
  return expect.toLowerCase() === String(opts.signatureValue || "").toLowerCase();
}
