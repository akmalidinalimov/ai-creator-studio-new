// Telegram Login Widget callback. Verifies HMAC, finds the profile linked to this Telegram id (never by @username),
// then issues a magic link and redirects the user to it (signing them in).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { logHealthOnce } from "../_shared/edge.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

type TgPayload = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
};

function verify(payload: TgPayload, botToken: string): boolean {
  const { hash, ...fields } = payload;
  const dataCheckString = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${(fields as any)[k]}`)
    .join("\n");
  const secret = createHash("sha256").update(botToken).digest();
  const computed = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  const a = new TextEncoder().encode(computed), b = new TextEncoder().encode(String(hash || ""));
  return a.length === b.length && timingSafeEqual(a, b); // constant-time
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    const payload = (await req.json()) as { tg: TgPayload; redirectTo?: string };
    const tg = payload.tg;
    if (!tg?.hash || !tg?.auth_date || !tg?.id) {
      return new Response(JSON.stringify({ error: "Invalid Telegram payload" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Reject if older than 24h
    const ageSec = Math.floor(Date.now() / 1000) - Number(tg.auth_date);
    if (ageSec > 86400) {
      return new Response(JSON.stringify({ error: "Telegram auth expired, please try again" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Read bot token from platform_settings
    const { data: setting } = await admin.from("platform_settings").select("value").eq("key", "telegram").maybeSingle();
    const botToken = (setting?.value as any)?.bot_token as string | undefined;
    if (!botToken) {
      return new Response(JSON.stringify({ error: "Telegram bot is not configured. Ask your admin." }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    if (!verify(tg, botToken)) {
      return new Response(JSON.stringify({ error: "Invalid Telegram signature" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Match by telegram_id ONLY (2026-12-03 audit, F2). This endpoint used to fall back to matching a profile with no
    // telegram_id by @username — with no membership or role check — and then link it and hand out a magic link. A
    // username is not owned: anyone who renamed to a pre-created student's or teacher's @ and signed in with the
    // Telegram widget got that account. Nothing in the web app calls this function any more; first-time linking lives
    // in the bot and the Mini App, which gate it. A refusal is DB-visible (an empty admin_actions trail would hide probing).
    const { data: profile } = await admin.from("profiles").select("id, email, telegram_id, telegram_username, status")
      .eq("telegram_id", tg.id).maybeSingle();
    if (!profile || (profile.status && profile.status !== "active")) {
      // one row per Telegram id per day: a signed widget payload is replayable for 24 h
      await logHealthOnce(admin, "telegram_web_login_refused", String(tg.id),
        { telegram_id: tg.id, telegram_username: tg.username || null, archived: !!profile }, { source: "telegram-auth" });
      return new Response(JSON.stringify({ error: "Bu Telegram hisobi hali platformaga ulanmagan. Botga /start yozing yoki adminga murojaat qiling." }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (tg.username && (profile.telegram_username || "").toLowerCase() !== tg.username.toLowerCase()) {
      await admin.from("profiles").update({ telegram_username: tg.username }).eq("id", profile.id);
    }

    // Generate magic link
    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: profile.email,
      // fixed landing page: a caller-chosen redirectTo is not honoured (nothing in the app calls this function)
      options: { redirectTo: `${(Deno.env.get("SITE_URL") || "https://aicreator.academy").replace(/\/$/, "")}/dashboard` },
    });
    if (linkErr) {
      return new Response(JSON.stringify({ error: linkErr.message }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    return new Response(JSON.stringify({ ok: true, url: linkData.properties?.action_link }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
