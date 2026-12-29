import { openRouterVoiceKey } from "../_shared/voice-session.ts";
import * as backend from "./backend.ts";
import { serveFish } from "./relay.ts";

Deno.serve((req) => serveFish(req, openRouterVoiceKey(), backend));
