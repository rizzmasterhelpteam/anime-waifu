import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guardedScreen, hasAccess, ownsCharacter, signedInScreen } from "../src/access.mjs";

const valid={active:true,expiresAt:new Date(Date.now()+60000).toISOString(),remainingSeconds:0};
const expired={...valid,expiresAt:new Date(Date.now()-5000).toISOString()};
const unpaid={active:false,ownedCharacters:["seraphina"],remainingSeconds:500};

test("starter ownership, onboarding flags and history never substitute for paid access",()=>{
  for(const state of [null,unpaid,expired,{active:true},{...unpaid,onboardingEnabled:true,onboardingComplete:true},
    {...unpaid,purchasedSeconds:900},{...unpaid,active:"true"}]){
    for(const screen of ["characters","world","settings","shop","account","membership","floating","balance"]){
      assert.equal(guardedScreen(screen,"user",state,"seraphina"),"onboarding-plans");
    }
    assert.equal(ownsCharacter(state,"seraphina"),false);
  }
  assert.equal(signedInScreen({...unpaid,onboardingEnabled:true}),"onboarding");
  assert.equal(guardedScreen("world",null,valid,"seraphina",true),"auth");
  assert.equal(guardedScreen("help",null,null,"seraphina"),"help");
  assert.equal(guardedScreen("world","user",unpaid,"seraphina",true),"onboarding-plans");
});
test("current membership, voice exhaustion and paid packs keep separate character permissions",()=>{
  assert.equal(guardedScreen("world","user",valid,"demon_queen"),"world");
  const pack={...unpaid,checkoutEnabled:true,commerceVersion:1,purchasedSeconds:150};
  assert.ok(hasAccess(pack));
  assert.equal(guardedScreen("world","user",pack,"seraphina"),"world");
  assert.equal(guardedScreen("world","user",pack,"gothic_red"),"characters");
  assert.equal(guardedScreen("floating","user",pack,"demon_queen"),"characters");
  assert.equal(hasAccess({...pack,purchasedSeconds:0}),false);
  assert.equal(hasAccess({...pack,purchasedSeconds:"50"}),false);
});
test("Android has no developer world entry and checks restored routes against the current user",()=>{
  const source=readFileSync(new URL("../src/main.jsx",import.meta.url),"utf8");
  assert.doesNotMatch(source,/setPreview\(true\)|Developer preview/);
  assert.match(source,/verified\?\.userId === userId/);
  assert.match(source,/screen = guardedScreen\(requestedScreen/);
});
