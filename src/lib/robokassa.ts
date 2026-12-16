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
  // No special chars — Robokassa asks to escape them; keep names simple.
  const name =
    `VIP ${VIP_PLAN_LABEL[opts.planId]} / ${VIP_TERM_LABEL[opts.termId]}`
      .replace(/[()]/g, "")
      .slice(0, 128);
  const receipt = {
    items: [
      {
        name,
        quantity: 1,
        sum: Number(formatOutSum(opts.rubles)),
        payment_method: "full_payment",
        payment_object: "service",
        tax: "none",
      },
    ],
  };
  return JSON.stringify(receipt);
}

export type RobokassaPayForm = {
  action: string;
  method: "POST";
  fields: Record<string, string>;
};

/**
 * Robokassa requires Receipt in SignatureValue as URL-encoded JSON.
 * Official sample puts that same encoded string into a POST field value
 * (so after one form-decode it still matches the signature slot).
 * GET query breaks this: parsers decode Receipt to raw JSON → error 29.
 */
export function buildPaymentForm(opts: {
  invId: number;
  rubles: number;
  planId: VipPlanId;
  termId: VipTermId;
  description?: string;
}):
  | { ok: true; form: RobokassaPayForm; outSum: string }
  | { ok: false; error: string } {
  const cfg = loadRobokassaConfig();
  if (!cfg) return { ok: false, error: "Robokassa не настроена" };

  const outSum = formatOutSum(opts.rubles);
  const invId = String(opts.invId);
  const receiptJson = buildReceiptJson({
    planId: opts.planId,
    termId: opts.termId,
    rubles: opts.rubles,
  });
  const receiptEnc = encodeURIComponent(receiptJson);
  const signature = md5(
    `${cfg.merchantLogin}:${outSum}:${invId}:${receiptEnc}:${cfg.password1}`
  );
  const desc = (
    opts.description ||
    `VIP ${VIP_PLAN_LABEL[opts.planId]} / ${VIP_TERM_LABEL[opts.termId]}`
  ).slice(0, 100);

  const fields: Record<string, string> = {
    MerchantLogin: cfg.merchantLogin,
    OutSum: outSum,
    InvId: invId,
    Description: desc,
    SignatureValue: signature,
    Culture: "ru",
    Encoding: "utf-8",
    // Pre-encoded — matches signature; same as Robokassa PHP sample.
    Receipt: receiptEnc,
  };
  if (cfg.isTest) fields.IsTest = "1";

  return {
    ok: true,
    outSum,
    form: { action: PAY_URL, method: "POST", fields },
  };
}

/** @deprecated Prefer buildPaymentForm (POST). Kept for callers that need a URL. */
export function buildPaymentUrl(opts: {
  invId: number;
  rubles: number;
  planId: VipPlanId;
  termId: VipTermId;
  description?: string;
}): { ok: true; url: string; outSum: string } | { ok: false; error: string } {
  const built = buildPaymentForm(opts);
  if (!built.ok) return built;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(built.form.fields)) {
    if (k === "Receipt") continue;
    q.set(k, v);
  }
  // Still wrong for Receipt — do not use for live pay.
  return {
    ok: true,
    outSum: built.outSum,
    url: `${PAY_URL}?${q.toString()}&Receipt=${built.form.fields.Receipt}`,
  };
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
