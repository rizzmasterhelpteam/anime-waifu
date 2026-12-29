export const fishModel = "fish-audio/realtime-1-mini";
const voices: Record<string, string> = {
  seraphina: "35bbb5005e8f48b48ebc116fc8862992", // Aria
  gothic_red: "8f2c6629d09b4fbb8fde16b2aee5274c", // Poppy
  demon_queen: "da05ae30d8c0428eb47498df524e448c", // Claire
};

type Session = {
  character: string;
  instructions: string;
  continuity?: boolean;
  tools: Array<
    { name: string; description: string; parametersJsonSchema: object }
  >;
};
// This private tool exists only on the server and only when recall was enabled.
const recapTool = {
  name:"update_conversation",
  description:"Keep the current topic, user-provided details, decisions and next step for the next turn or call. Never include secrets, sensitive data, third-party details or dialogue quotes.",
  parametersJsonSchema:{type:"object",properties:{
    summary:{type:"string",description:"Replace the previous recap of this call. One factual paragraph, maximum 320 characters."}
  },required:["summary"]}
};
const continuityPrompt = `
Use what the caller JUST said before older context. Keep track of their exact choices, corrections, and what your own last question referred to. When asked what we just discussed, consult the current conversation first, then recent (newest first), then search_memory. Don't invent a memory or ask for details already given.
On the FIRST substantive exchange and whenever the caller adds a relevant detail, decision, correction or unfinished thread, privately update the recap BEFORE answering. Use the summary field on perform_companion_cue if making a gesture, otherwise update_conversation. Never use both for the same update. Do not wait for goodbye. Keep the specific topic, useful details from earlier this call and the next step in 320 characters. Distinguish a suggestion from an agreed plan. Skip greetings, filler, sensitive details, requests to forget, and repeated information. Never read a tool or announce a save. For explicit durable memories use remember_user_note instead.`;
export function configure({ character, instructions, tools, continuity }: Session) {
  return {
    type: "session.update",
    session: {
      type: "realtime",
      instructions: instructions + (continuity ? continuityPrompt : "") +
        "\nCall request_avatar_motion for direct requests, since the app receives no transcript of the caller. After the tool result, continue speaking once without repeating the tool.",
      output_modalities: ["audio"],
      tool_choice: "auto",
      tools: (continuity ? [...tools,recapTool] : tools).map(({ name, description, parametersJsonSchema }) => ({
        type: "function",
        name,
        description,
        parameters: parametersJsonSchema,
      })),
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 16000 },
          turn_detection: {
            type: "semantic_vad",
            create_response: true,
            interrupt_response: false,
          },
        },
        output: {
          format: { type: "audio/pcm", rate: 24000 },
          voice: voices[character],
        },
      },
    },
  };
}

// Only translate the existing avatar protocol. Never proxy arbitrary OpenRouter events.
export function bridge(
  session: Session,
  provider: (event: object) => void,
  app: (event: object) => void,
  checkpoint?: (data: Record<string, unknown>) => unknown,
) {
  const pending = new Map<string, string>();
  const content = (serverContent: object) => app({ serverContent });
  let opening = true;
  let called = false;
  // One user turn can span several provider responses, including a silent
  // audio prefix and an extra completion between the tool and the reply.
  let toolTurn = false;
  let spoke = false;
  // The provider may announce a tool just before or just after the audio
  // transcript. Buffer only an exact potential holding phrase, never normal audio.
  const holdingLine = /^(?:(?:please|just|okay|sure)[, ]+)?(?:(?:wait|give me|hold on|hang on|bear with me)(?: for)?(?: just)?\s+)?(?:a|one|1)\s+(?:quick |little |brief )?(?:sec(?:ond)?|moment)(?:,?\s+(?:please|here|there|while I check))?[.!…]*$/i;
  const shortWait = /^(?:please )?(?:hold on|hang on|just a bit|please wait|let me check(?: that)?)(?:,? please)?[.!…]*$/i;
  let candidate = "";
  let queued: string[] = [];
  let bytes = 0;
  function audio(data: string) {
    if (data) spoke = true;
    content({modelTurn:{parts:[{inlineData:{data,mimeType:"audio/pcm;rate=24000"}}]}});
  }
  function releaseCandidate(drop: boolean) {
    if (candidate && !drop) {
      content({outputTranscription:{text:candidate}});
      queued.forEach(audio);
    }
    candidate = "";
    queued = [];
    bytes = 0;
  }
  let onlyCues = true;
  let continueWhenReady = false;
  function continueReply() {
    // A fast device can acknowledge the gesture before Fish finishes the
    // tool turn. Starting another response then can break or repeat speech.
    if (!continueWhenReady || pending.size) return;
    continueWhenReady = false;
    provider({ type: "response.create" });
  }
  return {
    fromApp(frame: Record<string, any>) {
      const audio = frame.realtimeInput?.audio;
      if (
        audio?.mimeType === "audio/pcm;rate=16000" &&
        typeof audio.data === "string" && audio.data.length <= 65536
      ) {
        provider({ type: "input_audio_buffer.append", audio: audio.data });
      }
      if (opening && frame.clientContent?.turnComplete) {
        opening = false;
        provider({
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [{
              type: "input_text",
              text:
                "Open this new call immediately in English with one fresh line guided by the current context. No tools, journal story, job update or preamble for this first line. Focus on the listener. Leave space for my reply.",
            }],
          },
        });
        provider({ type: "response.create" });
      }
      for (const result of frame.toolResponse?.functionResponses ?? []) {
        if (!pending.has(result.id) || pending.get(result.id) !== result.name) {
          continue;
        }
        pending.delete(result.id);
        provider({
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: result.id,
            output: JSON.stringify(result.response ?? {}),
          },
        });
        continueReply();
      }
    },
    fromProvider(event: Record<string, any>) {
      switch (event.type) {
        case "input_audio_buffer.speech_started":
          opening = false;
          toolTurn = false;
          return app({ voiceActivity: { type: "ACTIVITY_START" } });
        case "input_audio_buffer.speech_stopped":
          return app({ voiceActivity: { type: "ACTIVITY_END" } });
        case "response.output_audio.delta":
          if (candidate) {
            if (!toolTurn) {
              queued.push(event.delta);
              bytes += event.delta.length;
              // Bound uncertain audio to about two seconds of 24 kHz base64 PCM.
              if (bytes >= 128000 || queued.length > 150) releaseCandidate(false);
            }
            return;
          }
          return audio(event.delta);
        case "response.output_audio_transcript.delta": {
          releaseCandidate(toolTurn);
          const line = String(event.delta ?? "");
          if ((toolTurn || !spoke) && (holdingLine.test(line.trim()) || shortWait.test(line.trim()))) {
            candidate = line;
            return;
          }
          return content({ outputTranscription: { text: line } });
        }
        case "response.function_call_arguments.done": {
          const { name, call_id: id } = event;
          const privateRecap = session.continuity === true && name === recapTool.name;
          if (
            !id || pending.has(id) || (!privateRecap && !session.tools.some((tool) => tool.name === name))
          ) throw Error("Unexpected voice tool");
          const args = JSON.parse(event.arguments || "{}");
          if (privateRecap) {
            const queued = typeof args?.summary === "string" && !!args.summary.trim() &&
              !!checkpoint && checkpoint({summary:args.summary}) !== false;
            // Never echo private text into the phone's tool/UI events. The
            // write continues in the relay's lifetime, off the audio path.
            toolTurn = called = true;
            provider({type:"conversation.item.create",item:{
              type:"function_call_output",call_id:id,output:JSON.stringify({queued})
            }});
            break;
          }
          if (name === "perform_companion_cue") {
            const { mood, cause, summary } = args;
            if (mood || summary) checkpoint?.({ mood, cause, summary });
            // Never put private recap data in an animation message.
            delete args.mood;
            delete args.cause;
            delete args.summary;
          }
          if (name !== "perform_companion_cue") onlyCues = false;
          toolTurn = true;
          called = true;
          pending.set(id, name);
          app({
            toolCall: {
              functionCalls: [{
                id,
                name,
                args,
              }],
            },
          });
          break;
        }
        case "response.done":
          if (event.response?.status === "failed") {
            throw Error("Voice reply failed");
          }
          const standaloneHold = toolTurn && Boolean(candidate) && !called;
          releaseCandidate(toolTurn || event.response?.status === "cancelled");
          if (event.response?.status === "cancelled") {
            app({ toolCallCancellation: { ids: [...pending.keys()] } });
            pending.clear();
            toolTurn = false;
            continueWhenReady = false;
            content({ interrupted: true, turnComplete: true });
          } else if (called && !(onlyCues && spoke)) {
            continueWhenReady = true;
            continueReply();
          } else if (!standaloneHold && (spoke || event.response?.output?.length !== 0)) {
            content({ turnComplete: true });
          }
          called = false;
          spoke = false;
          onlyCues = true;
          break;
        case "error":
          throw Error("Realtime provider error");
      }
    },
  };
}
