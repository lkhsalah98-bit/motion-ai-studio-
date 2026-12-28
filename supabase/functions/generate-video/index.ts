import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const DEMO_MEDIA: Record<string, string> = {
  "text-to-video": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  "image-to-video": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
  "effects": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { mode = "text-to-video", prompt, source_url = null } = await req.json();

    if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
      return new Response(
        JSON.stringify({ error: "Prompt is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const cleanPrompt = prompt.trim();
    const apiUrl = Deno.env.get("AI_VIDEO_API_URL");
    const apiKey = Deno.env.get("AI_VIDEO_API_KEY");

    let status = "ready";
    let jobId = crypto.randomUUID();
    let videoUrl = DEMO_MEDIA[mode] || DEMO_MEDIA["text-to-video"];
    let providerSource = "demo_template";

    if (apiUrl && apiKey) {
      const providerRes = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ mode, prompt: cleanPrompt, source_url }),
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

    if (supabaseUrl && serviceRoleKey) {
      const admin = createClient(supabaseUrl, serviceRoleKey);
      const payload: Record<string, unknown> = {
        title: cleanPrompt.slice(0, 60),
        video_url: videoUrl,
      };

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

    return new Response(
      JSON.stringify({
        status,
        source: providerSource,
        job_id: jobId,
        video_url: videoUrl,
        mode,
        creation: insertedRow,
        db_warning: dbWarning,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
