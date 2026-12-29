import { voiceSession } from "../_shared/voice-session.ts";

Deno.serve(req => voiceSession(req));
