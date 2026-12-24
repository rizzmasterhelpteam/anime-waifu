import { createVoiceRelay } from "./main.ts";
import assert from "node:assert/strict";

Deno.test("relay consumes tickets once, reserves time and settles at zero", async () => {
  const ticket = "10000000-1111-1111-1111-111111111111";
  let ticketAvailable = true;
  let reserves = 0, releases = 0, clientAudio = 0;
  let usage: Record<string,unknown> | undefined;
  const mock = Deno.serve({ hostname:"127.0.0.1", port:0, onListen(){} }, async request => {
    const url = new URL(request.url);
    if (url.pathname === "/provider") {
      assert.equal(url.searchParams.get("access_token"),"upstream-secret");
      const {socket,response} = Deno.upgradeWebSocket(request);
      socket.onmessage = event => {
        if (JSON.parse(event.data).setup) socket.send(JSON.stringify({setupComplete:{}}));
        else {clientAudio++;socket.send(JSON.stringify({usageMetadata:{promptTokenCount:42,totalTokenCount:52},serverContent:{turnComplete:true}}));}
      };
      return response;
    }
    if (url.pathname.endsWith("/android_relay_tickets")) {
      if (!ticketAvailable || url.searchParams.get("token")!=="eq."+ticket) return Response.json([]);
      ticketAvailable=false;
      return Response.json([{user_id:"test-user",session_id:"test-session",character:"seraphina",provider_token:"upstream-secret"}]);
    }
    if (url.pathname.endsWith("/buddy_ai_usage")) {usage=await request.json();return Response.json({ok:true});}
    const {p_action} = await request.json();
    if (p_action === "release") { releases++; return Response.json({released:true}); }
    reserves++;
    return Response.json({
      monthlySeconds:0,purchasedSeconds:0,authorizedMs:reserves===1?300:0,
      paidUntil:new Date(Date.now()+300).toISOString(),
    });
  });
  const port=(mock.addr as Deno.NetAddr).port;
  const relay=Deno.serve({hostname:"127.0.0.1",port:0,onListen(){}},
    createVoiceRelay("http://127.0.0.1:"+port,"service-secret","ws://127.0.0.1:"+port+"/provider"));
  try {
    const socket=new WebSocket("ws://127.0.0.1:"+(relay.addr as Deno.NetAddr).port+"/voice?access_token="+ticket);
    const events: string[]=[];
    const closed=new Promise<number>((resolve,reject)=>{
      socket.onopen=()=>socket.send(JSON.stringify({setup:{model:"models/gemini-live-1"}}));
      socket.onerror=()=>reject(Error("Relay test socket failed"));
      socket.onmessage=({data})=>{
        const frame=JSON.parse(data);
        if(frame.setupComplete) {
          events.push("setup");
          socket.send(JSON.stringify({realtimeInput:{audio:"test"}}));
        }
        if(frame.buddyBalance)events.push(frame.buddyBalance.exhausted?"exhausted":"reserved");
      };
      socket.onclose=event=>resolve(event.code);
    });
    assert.equal(await closed,4002);
    assert.deepEqual(events,["reserved","setup","exhausted"]);
    assert.equal(clientAudio,1);
    await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(releases,1);
    assert.equal(reserves,2);
    assert.equal(ticketAvailable,false);
    assert.equal(usage?.user_id,"test-user");
    assert.equal(usage?.model,"gemini-live-1");
    assert.deepEqual(usage?.reported,{reports:[{promptTokenCount:42,totalTokenCount:52}]});
  } finally {
    await relay.shutdown();
    await mock.shutdown();
  }
});
