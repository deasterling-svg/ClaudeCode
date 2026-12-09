// Supabase client. Without VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY the app runs in demo mode (browser-only data).
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabase: SupabaseClient | null = url && key ? createClient(url, key, { auth: { persistSession: true, detectSessionInUrl: true } }) : null
export const cloudMode = Boolean(supabase)
