import React,{useEffect,useState} from "react";
import { Bell, Plus } from "@phosphor-icons/react";
import { characters,characterById } from "./characters";
import { Native,isAndroid,refreshReminders,changeReminder } from "./platform";
import { defaultReminderOptions,localDateTime } from "./reminders.mjs";

export default function Reminders({settings,changeSettings,character,user,notify}) {
  const options={...defaultReminderOptions,...settings.reminders};
  const [items,setItems]=useState([]),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  async function load() {
    if (!user) return;
    const reminders=await refreshReminders({force:true});
    setItems(reminders);
  }
  useEffect(()=>{
    let active=true;
    if (!user) {setLoading(false);return;}
    refreshReminders({force:true}).then(result=>{if(active)setItems(result);})
      .catch(error=>{if(active)notify(error.message);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[user]);
  async function perform(work) {
    if(busy)return;
    setBusy(true);
    try { await work(); } catch(error){notify(error.message);} finally {setBusy(false);}
  }
  function update(change){ changeSettings({reminders:{...options,...change}}); }
  function enable() {
    perform(async()=>{
      if(!options.enabled){
        if(!isAndroid)throw Error("Local notifications are available in the Android app.");
        if(!user)throw Error("Sign in to enable reminders.");
        const {granted}=await Native.reminderPermission({request:true});
        if(!granted)throw Error("Allow Anime Buddy notifications in Android Settings, then try again.");
      }
      update({enabled:!options.enabled});
    });
  }
  const newDraft=()=>setDraft({character:character.id,message:"",dueAt:localDateTime(Date.now()+60*60000),kind:"reminder"});
  async function save(event){
    event.preventDefault();
    await perform(async()=>{
      const due=new Date(draft.dueAt);
      if(!draft.message.trim() || !Number.isFinite(+due) || +due<=Date.now())throw Error("Enter a message and a future date.");
      const result=await changeReminder(draft.id?"edit":"save",{...draft,dueAt:due.toISOString(),previous:draft.updated_at,requestKey:draft.id?undefined:crypto.randomUUID()});
      if(!result.saved)throw Error("Reminder could not be saved.");
      setDraft(null);
      await load();
      notify("Reminder saved.");
    });
  }
  function remove(item){
    perform(async()=>{
      await changeReminder("delete",{id:item.id,previous:item.updated_at});
      await load();
      notify("Reminder deleted.");
    });
  }
  return <div className="page-body settings reminder-page">
    <button className="setting-row" role="switch" aria-checked={options.enabled} onClick={enable} disabled={busy}>
      <Bell/><span>Conversation notifications</span><span className={`toggle ${options.enabled?"on":""}`}><span/></span>
    </button>
    <p className="small">Ask your buddy to remind you about a task or follow up on a conversation. Notifications are delivered on this device, even when voice is off.</p>
    <div className="reminder-options">
      <label>Quiet hours <span><input aria-label="Quiet hours start" type="time" value={options.quietStart} onChange={e=>e.target.value&&update({quietStart:e.target.value})}/> – <input aria-label="Quiet hours end" type="time" value={options.quietEnd} onChange={e=>e.target.value&&update({quietEnd:e.target.value})}/></span></label>
      <label>Daily follow-up limit <select value={options.followUpLimit} onChange={e=>update({followUpLimit:Number(e.target.value)})}>{[0,1,2,3].map(n=><option key={n} value={n}>{n===0?"Off":n}</option>)}</select></label>
      <label>Daily greeting <input type="checkbox" checked={options.dailyGreeting} onChange={e=>update({dailyGreeting:e.target.checked})}/></label>
    </div>
    <p className="small">Quiet hours delay alerts. The daily limit applies to follow-ups and greetings. Android may deliver alerts later to save battery. Changes on another device sync when you reopen the app.</p>
    <div className="reminder-heading"><h2>Reminders</h2><button className="outline compact" disabled={!user||busy} onClick={newDraft}><Plus/> Add</button></div>
    {draft&&<form className="memory-note reminder-edit" onSubmit={save}>
      <label>From <select value={draft.character} onChange={e=>setDraft({...draft,character:e.target.value})}>{characters.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Message <textarea value={draft.message} maxLength={180} rows={3} required onChange={e=>setDraft({...draft,message:e.target.value})}/></label>
      <label>Date and time <input type="datetime-local" value={draft.dueAt} required onChange={e=>setDraft({...draft,dueAt:e.target.value})}/></label>
      <div className="memory-note-actions"><button type="submit" className="text-button" disabled={busy}>Save</button><button type="button" className="text-button" onClick={()=>setDraft(null)}>Cancel</button></div>
    </form>}
    {loading?<p>Loading reminders…</p>:!items.length?<p className="small">{user?"No reminders yet.":"Sign in to view your reminders."}</p>:items.map(item=><article key={item.id} className="memory-note">
      <small>{characterById(item.character).name} · {new Date(item.due_at).toLocaleString([], {dateStyle:"medium",timeStyle:"short"})}</small>
      <p>{item.message}</p>
      <div className="memory-note-actions"><button className="text-button" disabled={busy} onClick={()=>setDraft({...item,dueAt:localDateTime(Math.max(Date.now()+60000,Date.parse(item.due_at)))})}>Edit</button><button className="text-button" disabled={busy} onClick={()=>remove(item)}>Delete</button></div>
    </article>)}
  </div>;
}
