import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface GenerateVideoPayload {
  studio_id?: string;
  title: string;
  tool?: string;
  prompt: string;
  style?: string;
  length_seconds?: number;
  format?: string;
  credits_cost?: number;
  consent?: boolean;
  notify_ready?: boolean;
  source_video_url?: string;
  video_base64?: string;
  file_name?: string;
}

function sanitizeFileName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 50);
}

async function getVideoBytes(payload: GenerateVideoPayload): Promise<Uint8Array> {
  if (payload.video_base64) {
    const cleanBase64 = payload.video_base64.includes(",")
      ? payload.video_base64.split(",")[1]
      : payload.video_base64;
    const binary = atob(cleanBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  if (payload.source_video_url) {
    const response = await fetch(payload.source_video_url);
    if (!response.ok) {
      throw new Error(`تعذر جلب الفيديو المصدر (${response.status})`);
    }
    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }

  throw new Error("يجب إرسال source_video_url أو video_base64 لرفع الفيديو إلى Storage");
}
serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error("مفاتيح SUPABASE_URL أو SUPABASE_SERVICE_ROLE_KEY غير مضبوطة");
    }

    const payload = (await req.json()) as GenerateVideoPayload;

    if (!payload.title || !payload.prompt) {
      return new Response(
        JSON.stringify({ error: "الحقلان title و prompt مطلوبان" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const videoBytes = await getVideoBytes(payload);
    const studioId = payload.studio_id ?? "11111111-1111-1111-1111-111111111111";
    const safeSlug = sanitizeFileName(payload.file_name ?? payload.title) || "creation";
    const storagePath = `${studioId}/${Date.now()}_${safeSlug}.mp4`;

    const { error: uploadError } = await supabaseAdmin.storage
      .from("creations")
      .upload(storagePath, videoBytes, {
        contentType: "video/mp4",
        upsert: false,
      });

    if (uploadError) {
      throw new Error(`فشل رفع الفيديو إلى Storage: ${uploadError.message}`);
    }

    const { data: publicUrlData } = supabaseAdmin.storage
      .from("creations")
      .getPublicUrl(storagePath);

    const publicVideoUrl = publicUrlData.publicUrl;

    const { data: creation, error: insertError } = await supabaseAdmin
      .from("creations")
      .insert({
        studio_id: studioId,
        title: payload.title,
        tool: payload.tool ?? "Text to video",
        prompt: payload.prompt,
        style: payload.style ?? "Cinematic",
        length_seconds: payload.length_seconds ?? 10,
        status: "completed",
        progress: 100,
        format: payload.format ?? "Landscape",
        video_url: publicVideoUrl,
        credits_cost: payload.credits_cost ?? 0,
        consent: payload.consent ?? true,
        notify_ready: payload.notify_ready ?? false,
      })
      .select("id, studio_id, title, tool, status, progress, video_url, created_at")
      .single();

    if (insertError) {
      throw new Error(`فشل الإدراج في public.creations: ${insertError.message}`);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        storage_path: storagePath,
        public_video_url: publicVideoUrl,
        creation,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "خطأ غير متوقع";
    return new Response(JSON.stringify({ ok: false, error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
