import { voiceSession } from "../_shared/voice-session.ts";

export function authorize(request: Request) {
  return voiceSession(request, (session) => Response.json(session));
}

export function balanceRequest(user: string, id: string, action: string) {
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    return fetch(
      Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/android_voice_access",
      {
        method: "POST",
        headers: {
          apikey: service,
          Authorization: "Bearer " + service,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_user_id: user,
          p_session_id: id,
          p_meter: action === "meter",
          p_end: action === "end",
        }),
        signal: AbortSignal.timeout(4000),
      },
    );
}
