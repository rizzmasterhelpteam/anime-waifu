export const questions = [
  { title:"What should Seraphina call you?", choices:[] },
  { title:"What brings you here?", choices:["Daily catch-ups","Funny banter","Wind down"] },
  { title:"How should Seraphina talk with you?", choices:["Gentle","Playful","Sarcastic"] },
  { title:"What’s something you’re proud of lately?", choices:["I learned something new","I stuck with a goal","I did something that scared me"] },
  { title:"What should Seraphina ask about next time?", choices:["How my project is going","How my week went","Something I’m looking forward to"] },
];
export function parseAnswers(input) {
  if (!Array.isArray(input) || input.length !== questions.length ||
      input.some((value,i)=>typeof value!=="string" || Array.from(value).length>(i===0?32:80))) return null;
  return input.map(value=>value.replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim());
}
/** @param {string[]} answers */
export function greeting(answers) {
  const [name,reason,tone,pride,followUp]=answers;
  const hello=name ? "Hey, "+name+"! I’m Seraphina." : "Hey, bestie! I’m Seraphina.";
  const style=tone === "Gentle" || reason === "Wind down" ? "I’ll keep our chats easygoing and give you room to unwind."
    : tone === "Sarcastic" ? "Expect a little sarcasm and a lot of cheering you on."
    : tone === "Playful" || reason === "Funny banter" ? "I’ll bring the banter. You bring the good stories."
    : "We can catch up, share stories, and see where the conversation goes.";
  const detail= followUp === "How my project is going" ? "Next time, tell me how your project is going."
    : followUp === "How my week went" ? "Next time, I’ll ask how your week went."
    : followUp === "Something I’m looking forward to" ? "Next time, tell me what you’re looking forward to."
    : followUp ? "Here’s what you want us to talk about next time: “"+followUp+"”."
    : pride ? "I’d love to hear more about this win: “"+pride+"”." : "";
  return [hello,style,detail,"Ready to hang out?"].filter(Boolean).join(" ");
}
