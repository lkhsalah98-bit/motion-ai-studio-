import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// mode -> (value allowed in creations.tool, demo video)
const MODES: Record<string, { tool: string; demo: string }> = {
  "text-to-video": {
    tool: "Text to video",
    demo: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  },
  "image-to-video": {
    tool: "Image to video",
    demo: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
  },
  "face-swap": {
    tool: "Face swap",
    demo: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoy.mp4",
  },
  "effects": {
    tool: "Video effects",
    demo: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
  },
};

const STYLES = ["Cinematic", "Natural", "Film35", "Studio", "Macro"];
const FORMATS = ["Portrait", "Landscape", "Square"];

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) ?? {};
    } catch {
      return json({ error: "Request body must be valid JSON" }, 400);
    }

    const mode = text(body.mode) || "text-to-video";
    if (!Object.hasOwn(MODES, mode)) return json({ error: "Unknown mode" }, 400);

    const prompt = text(body.prompt);
    const sourceUrl = text(body.source_url) || null;
    const targetUrl = text(body.target_url) || null;
    const consent = body.consent === true || body.consent === "true";

    if (mode !== "face-swap" && !prompt) {
      return json({ error: "Prompt is required" }, 400);
    }
    if (mode === "image-to-video" && !sourceUrl) {
      return json({ error: "source_url is required" }, 400);
    }
    if (mode === "face-swap") {
      if (!sourceUrl || !targetUrl) {
        return json({ error: "source_url and target_url are required" }, 400);
      }
      if (!consent) return json({ error: "Consent is required for face swap" }, 403);
    }

    const style = STYLES.includes(text(body.style)) ? text(body.style) : "Cinematic";
    const format = FORMATS.includes(text(body.format)) ? text(body.format) : "Portrait";
    const length = Math.min(60, Math.max(5, Math.round(Number(body.length_seconds) || 5)));

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    let userId: string | null = null;
    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "").trim();
    if (token) {
      const { data } = await admin.auth.getUser(token);
      userId = data.user?.id ?? null;
    }

    const apiUrl = Deno.env.get("AI_VIDEO_API_URL");
    const apiKey = Deno.env.get("AI_VIDEO_API_KEY");
    const realProvider = Boolean(apiUrl && apiKey);

    // A paid provider is only available to signed-in users
    if (realProvider && !userId) return json({ error: "Login required" }, 401);

    let status = "Ready";
    let source = "demo_template";
    let jobId: string = crypto.randomUUID();
    let videoUrl: string | null = "https://qmcukqgqeerwfypkomoy.supabase.co/storage/v1/object/public/Demo/SVID_20261212_005026_1.mp4";

    if (realProvider) {
      source = "external_api";
      const res = await fetch(apiUrl!, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          mode,
          prompt,
          style,
          format,
          length_seconds: length,
          source_url: sourceUrl,
          target_url: targetUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      jobId = data.id || data.job_id || jobId;
      videoUrl = res.ok ? data.video_url || data.output_url || null : null;
      status = !res.ok ? "Failed" : videoUrl ? "Ready" : "Processing";
    }

    const title = (prompt || MODES[mode].tool).slice(0, 60);

    const { data: creation, error } = await admin
      .from("creations")
      .insert({
        user_id: userId,
        title,
        tool: MODES[mode].tool,
        prompt,
        style,
        format,
        length_seconds: length,
        mode,
        status,
        progress: status === "Ready" ? 100 : 0,
        video_url: videoUrl,
        job_id: jobId,
        consent,
      })
      .select()
      .single();

    return json(
      {
        status,
        source,
        mode,
        job_id: jobId,
        video_url: videoUrl,
        creation,
        db_warning: error?.message ?? null,
      },
      status === "Failed" ? 502 : 200,
    );
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
