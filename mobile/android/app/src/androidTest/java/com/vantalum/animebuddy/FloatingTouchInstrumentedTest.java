package com.vantalum.animebuddy;

import static org.junit.Assert.*;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.TextView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.lang.reflect.Field;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Exercises the installed app's actual native floating touch surface. */
@RunWith(AndroidJUnit4.class)
public final class FloatingTouchInstrumentedTest {
    private final Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
    private final Context context=instrumentation.getTargetContext();
    private FloatingCharacterService service;
    private WebView web;
    private View drag;
    private long downTime;
    private final int[] touchOrigin = new int[2];

    private Object field(Object target,String key) throws Exception {
        Field f=FloatingCharacterService.class.getDeclaredField(key);f.setAccessible(true);return f.get(target);
    }
    private <T>T ui(java.util.concurrent.Callable<T> work) throws Exception {
        AtomicReference<T> result=new AtomicReference<>();AtomicReference<Exception> error=new AtomicReference<>();
        instrumentation.runOnMainSync(()->{try{result.set(work.call());}catch(Exception e){error.set(e);}});
        if(error.get()!=null)throw error.get();return result.get();
    }
    private String eval(String script) throws Exception {
        CountDownLatch complete=new CountDownLatch(1);AtomicReference<String> result=new AtomicReference<>();
        ui(()->{web.evaluateJavascript(script,v->{result.set(v);complete.countDown();});return null;});
        assertTrue("WebView evaluation timed out",complete.await(5,TimeUnit.SECONDS));return result.get();
    }
    private void until(java.util.concurrent.Callable<Boolean> condition,String detail,int ms) throws Exception {
        long end=SystemClock.uptimeMillis()+ms;while(SystemClock.uptimeMillis()<end){if(condition.call())return;SystemClock.sleep(65);}
        String state=web==null?"":eval("(()=>({visible:document.visibilityState,paused:typeof actor==='undefined'?null:actor.paused,active:typeof actor==='undefined'?null:actor.touchPlayer.active?.id,events:window.__floatingEvents,qa:window.__floatingQA}))()");
        fail("Timed out: "+detail+" "+state);
    }
    private void input(int action,float[] point) throws Exception {
        if(action==MotionEvent.ACTION_DOWN){downTime=SystemClock.uptimeMillis();ui(()->{drag.getLocationOnScreen(touchOrigin);return null;});}
        MotionEvent event=MotionEvent.obtain(downTime,SystemClock.uptimeMillis(),action,touchOrigin[0]+point[0],touchOrigin[1]+point[1],0);
        event.setSource(android.view.InputDevice.SOURCE_TOUCHSCREEN);
        try{assertTrue(instrumentation.getUiAutomation().injectInputEvent(event,false));}finally{event.recycle();}
    }
    private void tap(float[] point) throws Exception {input(MotionEvent.ACTION_DOWN,point);SystemClock.sleep(40);input(MotionEvent.ACTION_UP,point);}
    private void swipe(float[] start,float[] end) throws Exception {
        int[] origin=ui(()->{int[] p=new int[2];drag.getLocationOnScreen(p);return p;});
        String command=String.format(java.util.Locale.ROOT,"input swipe %d %d %d %d 90",
            Math.round(origin[0]+start[0]),Math.round(origin[1]+start[1]),Math.round(origin[0]+end[0]),Math.round(origin[1]+end[1]));
        // Produce all motion events on the emulator clock, avoiding scheduling
        // gaps between separate input-injection binder calls.
        try(java.io.InputStream stream=new android.os.ParcelFileDescriptor.AutoCloseInputStream(instrumentation.getUiAutomation().executeShellCommand(command))){
            byte[] buffer=new byte[1024];while(stream.read(buffer)!=-1){}
        }
    }
    private float[] point(String character,String zone) throws Exception {
        int[] xy=zone.equals("head")?new int[]{230,120}:zone.equals("hand")?
            (character.equals("seraphina")?new int[]{171,392}:character.equals("gothic_red")?new int[]{145,425}:new int[]{336,333}):new int[]{230,410};
        String script="(()=>{const a=actor,g=a.touchGeometry,r=a.canvas.getBoundingClientRect();for(let dy of [0,-4,4,-8,8])for(let dx of [0,-4,4,-8,8]){const xx=("+xy[0]+"+dx-230)*g.h/600*g.sx,yy=(("+xy[1]+"+dy)/600-1)*g.h*g.sy;const px=g.x+xx*Math.cos(g.roll)-yy*Math.sin(g.roll),py=g.y+xx*Math.sin(g.roll)+yy*Math.cos(g.roll);const cx=r.left+px*r.width/a.canvas.width,cy=r.top+py*r.height/a.canvas.height;if(a.getTouchZone(cx,cy)==="+JSONObject.quote(zone)+")return [cx/innerWidth,cy/innerHeight]}return null})()";
        JSONArray p=new JSONArray(eval(script));return ui(()->new float[]{(float)p.getDouble(0)*drag.getWidth(),(float)p.getDouble(1)*drag.getHeight()});
    }
    private void begin() throws Exception {eval("window.__floatingQA={keys:{},last:0}");}
    private void check(String character,String id,boolean finish) throws Exception {
        if(id.equals("drag"))until(()->"true".equals(eval("actor.dragging&&!!__floatingQA.walk")),"normal walking during drag",7000);
        else if(id.equals("release"))until(()->"true".equals(eval("!actor.dragging&&actor.walkAmount<.02")),"idle after drag",7000);
        else until(()->"true".equals(eval("Object.keys(__floatingQA.keys).some(k=>k.startsWith('touch_"+id+"_'))")),character+"/"+id,7000);
        if(id.equals("drag")||id.equals("release"))assertEquals("false",eval("Object.keys(__floatingQA.keys).some(k=>k.startsWith('touch_drag')||k.startsWith('touch_release'))"));
        until(()->ui(()->field(service,"bubbleView")!=null),"native speech bubble",2000);
        String text=ui(()->((TextView)field(service,"bubbleView")).getText().toString());
        assertEquals("true",eval("WAIFU_TOUCH.dialogue["+JSONObject.quote(character)+"]["+JSONObject.quote(id)+"].includes("+JSONObject.quote(text)+")"));
        assertTrue(ui(()->(((WindowManager.LayoutParams)field(service,"bubbleParams")).flags&WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE)!=0));
        if(finish&&!id.equals("release"))until(()->"true".equals(eval("!actor.touchPlayer.active&&performance.now()-__floatingQA.last>160")),"idle recovery",7000);
        android.util.Log.i("AnimeTouchQA",character+" / "+id+" / "+text);
    }
    private int[] position() throws Exception {return ui(()->{WindowManager.LayoutParams p=(WindowManager.LayoutParams)field(service,"activeParams");return new int[]{p.x,p.y};});}
    private void stopOverlay() throws Exception {
        ui(()->{context.stopService(new Intent(context,FloatingCharacterService.class));return null;});
        until(()->ui(()->field(null,"displayed")==null),"overlay cleanup",4000);
    }

    @Test public void allNineGesturesOnAllThreeFloatingCharacters() throws Exception {
        assertTrue("Floating overlay permission is required for this device check",Settings.canDrawOverlays(context));
        SharedPreferences prefs=context.getSharedPreferences("assistant-native",Context.MODE_PRIVATE);
        Map<String,?> previous=prefs.getAll();
        Activity activity=instrumentation.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        SystemClock.sleep(1200);
        ui(()->{activity.moveTaskToBack(true);return null;});
        try{
            for(String character:new String[]{"seraphina","gothic_red","demon_queen"}){
                stopOverlay();
                prefs.edit().putBoolean("overlay",true).putString("character",character).putString("behavior","calm")
                    .putBoolean("reducedMotion",false).putInt("size",140).putLong("overlayUntil",System.currentTimeMillis()+600000).commit();
                ui(()->{context.startForegroundService(new Intent(context,FloatingCharacterService.class));return null;});
                until(()->ui(()->field(null,"displayed")!=null),"overlay service",7000);
                service=ui(()->(FloatingCharacterService)field(null,"displayed"));web=ui(()->(WebView)field(service,"web"));drag=ui(()->(View)field(service,"dragView"));
                until(()->"true".equals(eval("typeof actor!=='undefined' && !!actor.touchPlayer.bitmap && !!actor.touchGeometry")),"overlay touch assets",12000);
                eval("(()=>{window.__floatingEvents=[];const t=window.floatingTouch;window.floatingTouch=e=>{__floatingEvents.push([e.type,e.id,e.nx,e.ny]);return t(e)};const p=WAIFU_TOUCH.TouchPosePlayer.prototype,d=p.draw;p.draw=function(ctx,frame,...rest){const q=window.__floatingQA;if(q){q.keys[frame.key]=(q.keys[frame.key]||0)+1;q.last=performance.now()}return d.call(this,ctx,frame,...rest)};const a=WaifuMeshAnimator.prototype,f=a.resolveActiveFrame;a.resolveActiveFrame=function(...args){const frame=f.apply(this,args);if(window.__floatingQA&&frame?.key?.startsWith('walk_'))window.__floatingQA.walk=true;return frame;};})()");
                String[] gestures="home".equals(InstrumentationRegistry.getArguments().getString("focus"))
                    ?new String[]{"tap"}:new String[]{"tap","head_pat","hand_tap","double_tap","hold","repeated_taps","swipe"};
                for(String id:gestures){
                    float[] p=point(character,id.equals("head_pat")?"head":id.equals("hand_tap")?"hand":"body");begin();
                    if(id.equals("hold")){input(MotionEvent.ACTION_DOWN,p);SystemClock.sleep(650);check(character,id,false);input(MotionEvent.ACTION_UP,p);until(()->"true".equals(eval("performance.now()-__floatingQA.last>160")),"hold recovery",5000);continue;}
                    if(id.equals("double_tap")||id.equals("repeated_taps")){int count=id.equals("double_tap")?2:3;for(int i=0;i<count;i++){tap(p);SystemClock.sleep(65);}}
                    else if(id.equals("swipe")){float density=context.getResources().getDisplayMetrics().density;float[] end={p[0]-48*density,p[1]};swipe(p,end);}
                    else tap(p);
                    check(character,id,true);
                    if(id.equals("tap"))assertTrue(ui(()->(Boolean)field(service,"menuOpen")));
                }
                float density=context.getResources().getDisplayMetrics().density;float[] p=point(character,"body"),end={p[0]-24*density,p[1]-36*density};int[] before=position();begin();
                input(MotionEvent.ACTION_DOWN,p);SystemClock.sleep(210);input(MotionEvent.ACTION_MOVE,end);check(character,"drag",false);
                int[] moved=position();assertFalse(Arrays.equals(before,moved));begin();input(MotionEvent.ACTION_UP,end);check(character,"release",true);assertArrayEquals(moved,position());
                stopOverlay();
            }
        } finally {
            try{stopOverlay();}catch(Exception ignored){}
            SharedPreferences.Editor editor=prefs.edit();
            for(String key:new String[]{"overlay","character","behavior","reducedMotion","size","overlayUntil"}){
                Object v=previous.get(key);if(v==null)editor.remove(key);else if(v instanceof Boolean)editor.putBoolean(key,(Boolean)v);else if(v instanceof String)editor.putString(key,(String)v);else if(v instanceof Integer)editor.putInt(key,(Integer)v);else if(v instanceof Long)editor.putLong(key,(Long)v);
            }
            editor.commit();
        }
    }
}
