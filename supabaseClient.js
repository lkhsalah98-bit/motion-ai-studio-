import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://qmcukqgqeerwfypkomoy.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_kkvbLGneozwlkWVRDrpzQ_FjMyrZE7";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export async function fetchCreations() {
  const { data, error } = await supabase
    .from("creations")
    .select("*")
    .order("id", { ascending: false });

  if (error) throw error;
  return data;
}

export async function fetchStudios() {
  const { data, error } = await supabase
    .from("studios")
    .select("*")
    .order("id", { ascending: false });

  if (error) throw error;
  return data;
}

export async function invokeGenerateVideo(payload) {
  const { data, error } = await supabase.functions.invoke("generate-video", {
    body: payload,
  });

  if (error) throw error;
  return data;
}
