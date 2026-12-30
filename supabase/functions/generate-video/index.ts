import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEMO_MEDIA: Record<string, string> = {
  "text-to-video": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  "image-to-video": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
  "effects": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse({ error: "Request body must be valid JSON" }, 400);
    }

    const body = (rawBody && typeof rawBody === "object")
      ? rawBody as Record<string, unknown>
      : {};

    const mode = typeof body.mode === "string" && body.mode in DEMO_MEDIA
      ? body.mode
      : "text-to-video";
    const prompt = body.prompt;
    const sourceUrl = typeof body.source_url === "string" ? body.source_url : null;

    if (typeof prompt !== "string" || !prompt.trim()) {
      return jsonResponse({ error: "Prompt is required" }, 400);
    }

    const cleanPrompt = prompt.trim();
    const apiUrl = Deno.env.get("AI_VIDEO_API_URL");
    const apiKey = Deno.env.get("AI_VIDEO_API_KEY");

    let status = "ready";
    let jobId = crypto.randomUUID();
    let videoUrl = DEMO_MEDIA[mode];
    let providerSource = "demo_template";

    if (apiUrl && apiKey) {
      const providerRes = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ mode, prompt: cleanPrompt, source_url: sourceUrl }),
      });

      const providerData = await providerRes.json().catch(() => ({}));
      if (providerRes.ok) {
        providerSource = "external_api";
        jobId = providerData.id || providerData.job_id || jobId;
        videoUrl = providerData.video_url || providerData.output_url || videoUrl;
        status = providerData.video_url || providerData.output_url ? "ready" : "processing";
      } else {
        providerSource = "demo_fallback";
        status = "demo_fallback";
      }
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    let insertedRow = null;
    let dbWarning = null;
    let userId: string | null = null;

    if (supabaseUrl && serviceRoleKey) {
      const admin = createClient(supabaseUrl, serviceRoleKey);

      const authHeader = req.headers.get("Authorization");
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.replace("Bearer ", "").trim();
        const { data: userData } = await admin.auth.getUser(token);
        userId = userData.user?.id ?? null;
      }

      const payload: Record<string, unknown> = {
        title: cleanPrompt.slice(0, 60),
        video_url: videoUrl,
        mode,
        status,
        job_id: jobId,
      };
      if (userId) {
        payload.user_id = userId;
      }

      const { data, error } = await admin
        .from("creations")
        .insert(payload)
        .select()
        .single();

      if (error) {
        dbWarning = error.message;
      } else {
        insertedRow = data;
      }
    }

    return jsonResponse({
      status,
      source: providerSource,
      job_id: jobId,
      video_url: videoUrl,
      mode,
      creation: insertedRow,
      db_warning: dbWarning,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});
