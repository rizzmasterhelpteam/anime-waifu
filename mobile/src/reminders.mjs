import { characterById } from "./characters.js";

export const defaultReminderOptions = { enabled:false, dailyGreeting:false, quietStart:"22:00", quietEnd:"08:00", followUpLimit:1 };

const greetingMessages = {
  seraphina: ["Morning, bestie! Hope today treats you kindly.","Hey, bestie. Take a moment for yourself today!","Good morning! You’ve got this, bestie."],
  gothic_red: ["Good morning, Big Brother! Have a great day!","Big Brother, I hope something amazing happens today!","Ohayō, Big Brother! Remember to take breaks!"],
  demon_queen: ["Rise, puny mortal. May your endeavors succeed today.","A new dawn, mortal. Make it count.","Good morning, mortal. The court expects a productive day."],
};

function minutes(value) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}
function dayKey(date) {
  return `${date.getFullYear()}-${date.getMonth()+1}-${date.getDate()}`;
}
export function afterQuietHours(date, options) {
  const start = minutes(options.quietStart), end = minutes(options.quietEnd);
  const current = date.getHours() * 60 + date.getMinutes();
  if (start === end || (start < end ? current < start || current >= end : current < start && current >= end)) return date;
  const result = new Date(date);
  if (start > end && current >= start) result.setDate(result.getDate()+1);
  result.setHours(Math.floor(end/60),end%60,0,0);
  return result;
}
export function planNotifications(reminders, options, character, now = new Date()) {
  if (!options.enabled) return [];
  const queue = [], count = new Map();
  function add(item, proactive) {
    const time = afterQuietHours(new Date(item.at),options);
    if (!Number.isFinite(+time) || +time < +now-12*60*60*1000) return;
    const day = dayKey(time);
    if (proactive && (count.get(day)||0) >= options.followUpLimit) return;
    if (proactive) count.set(day,(count.get(day)||0)+1);
    queue.push({...item,at:+time});
  }
  for (const reminder of [...reminders].sort((a,b)=>Date.parse(a.due_at)-Date.parse(b.due_at))) {
    add({key:`${reminder.id}:${reminder.updated_at}`,title:characterById(reminder.character).name,message:reminder.message,at:Date.parse(reminder.due_at)},reminder.kind!=="reminder");
  }
  if (options.dailyGreeting && options.followUpLimit>0) {
    for (let day=0; day<30; day++) {
      const date = new Date(now);
      date.setDate(date.getDate()+day);
      date.setHours(9,0,0,0);
      if (date<=now) continue;
      add({key:`greeting:${dayKey(date)}`,title:characterById(character).name,message:(greetingMessages[character]||greetingMessages.seraphina)[date.getDate()%3],at:+date},true);
    }
  }
  return queue.sort((a,b)=>a.at-b.at);
}

export function localDateTime(value) {
  const date = new Date(value);
  const local = new Date(date.getTime()-date.getTimezoneOffset()*60000);
  return local.toISOString().slice(0,16);
}
