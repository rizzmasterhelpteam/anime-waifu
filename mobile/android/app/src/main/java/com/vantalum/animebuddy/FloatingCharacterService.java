package com.vantalum.animebuddy;

import android.app.*;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.*;
import android.graphics.PixelFormat;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import android.provider.Settings;
import androidx.webkit.WebViewAssetLoader;
import androidx.core.app.NotificationCompat;

public class FloatingCharacterService extends Service {
    private WindowManager windowManager;
    private View container;
    private WebView web;
    private static FloatingCharacterService displayed;
    // Keep the connection state across overlay recreation, never persist it across process restarts.
    private static final Handler signalHandler=new Handler(Looper.getMainLooper());
    private static String connection="off";
    private static final Runnable clearFailure=()->setSignal("off");
    static void signal(String state) {
        signalHandler.post(()->setSignal(state));
    }
    static void captureStopped() {
        if (!"failed".equals(connection)) setSignal("off");
    }
    private static void setSignal(String state) {
        if ("thinking".equals(state)) {
            if ("on".equals(connection) && displayed!=null) displayed.renderSignal(state);
            return;
        }
        signalHandler.removeCallbacks(clearFailure);
        switch(state) {
            case "starting": case "on": case "reconnecting": connection=state; break;
            case "blocked": case "permission":
                connection="failed";
                signalHandler.postDelayed(clearFailure,5200);
                break;
            default: connection="off";
        }
        if(displayed!=null) displayed.renderSignal(connection);
    }
    private void renderSignal(String state) {
        if(web!=null) web.evaluateJavascript("window.floatingSignal?.("+org.json.JSONObject.quote(state)+")",null);
    }
    private boolean dragging;
    private boolean playful;
    private boolean menuOpen;
    private Runnable closeMenu;
    private Runnable openMenu;
    private LinearLayout controls;
    private Button micControl;
    private WindowManager.LayoutParams activeParams,menuParams,micParams,bubbleParams;
    private TextView bubbleView;
    private FloatingSpeechBackground speechBackground;
    private Runnable hideBubble;
    private int overlayGap;
    private int controlFaceInset;
    private int dragSlop;
    private float characterSizeDp;
    private Rect availableBounds;
    private int gestureId,gestureStartX,gestureStartY;
    private float rawStartX,rawStartY,rawLatestX,rawLatestY;
    private boolean pointerDown,dragCommitted,pointerMoved,pointerHeld;
    private long gestureStartedAt,lastTapAt,burstQuietUntil;
    private int tapCount,firstTapToken;
    private static final long SWIPE_TIME_MS=190, HOLD_TIME_MS=500, TAP_WINDOW_MS=250, BURST_QUIET_MS=520;
    private int walkStep;
    private int walkStartX;
    private int walkTarget;
    private long nextWalk;
    private long lastDragFrame;
    private int lastWalkX,lastWalkY;
    private final Handler motionHandler = new Handler(Looper.getMainLooper());
    private final Runnable finishDragStep = () -> animateWalk(false,0,0);
    private final Runnable delayedDrag = () -> {if(pointerDown&&pointerMoved)commitDrag();};
    private final Runnable finishTap = this::finishTapChain;
    private final Runnable holdGesture = () -> {
        if(!pointerDown||pointerMoved)return;
        pointerHeld=true;clearTapChain();
        if(web!=null)web.evaluateJavascript("window.floatingHold?.()",null);
    };
    private final Handler expiryHandler=new Handler(Looper.getMainLooper());
    private final String channel="floating-character";
    @Override public IBinder onBind(Intent intent){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent!=null&&"HIDE".equals(intent.getAction())){
            getSharedPreferences("assistant-native",MODE_PRIVATE).edit().putBoolean("overlay",false).apply();
            MainActivity.sendOverlayEvent("assistant-voice-stop");
            stopSelf();return START_NOT_STICKY;
        }
        NotificationManager notifications=getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=26)notifications.createNotificationChannel(new NotificationChannel(channel,"Floating character",NotificationManager.IMPORTANCE_LOW));
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent hide=PendingIntent.getService(this,1,new Intent(this,FloatingCharacterService.class).setAction("HIDE"),PendingIntent.FLAG_IMMUTABLE);
        Notification notification=new NotificationCompat.Builder(this,channel).setSmallIcon(android.R.drawable.ic_dialog_info)
            .setLargeIcon(android.graphics.BitmapFactory.decodeResource(getResources(),R.drawable.assistant_icon))
            .setContentTitle("Anime Buddy is floating").setContentText("Tap to return to your world.")
            .setContentIntent(open).addAction(android.R.drawable.ic_menu_close_clear_cancel,"Hide",hide).setOngoing(true).build();
        startForeground(42,notification);
        var prefs=getSharedPreferences("assistant-native",MODE_PRIVATE);
        long remaining=prefs.getLong("overlayUntil",0)-System.currentTimeMillis();
        // Even rejected starts must complete Android's foreground-service handshake.
        if(!prefs.getBoolean("overlay",false)||!Settings.canDrawOverlays(this)||remaining<=0||MainActivity.shouldHideFloating()){stopSelf();return START_NOT_STICKY;}
        expiryHandler.removeCallbacksAndMessages(null);
        expiryHandler.postDelayed(()->stopSelf(),remaining);
        if(container==null)showCharacter();
        return START_STICKY;
    }
    private void showCharacter(){
        var prefs=getSharedPreferences("assistant-native",MODE_PRIVATE);
        float density=getResources().getDisplayMetrics().density;
        characterSizeDp=prefs.getInt("size",140);
        int size=Math.round(characterSizeDp*density);
        overlayGap=Math.round(Math.max(4,characterSizeDp*.035f)*density);
        dragSlop=Math.max(ViewConfiguration.get(this).getScaledTouchSlop(),Math.round(12*density));
        windowManager=(WindowManager)getSystemService(WINDOW_SERVICE);
        FrameLayout frame=new FrameLayout(this);container=frame;
        web=new WebView(this);web.setBackgroundColor(Color.TRANSPARENT);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);web.getSettings().setAllowContentAccess(false);
        web.addJavascriptInterface(new TouchBridge(),"AssistantTouch");
        WebViewAssetLoader loader=new WebViewAssetLoader.Builder().addPathHandler("/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient(){
            @Override public void onPageFinished(WebView view,String url){
                if(view==web) renderSignal(connection);
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){return loader.shouldInterceptRequest(request.getUrl());}
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){return true;}
        });
        int controlFaceHeight = Math.round(Math.max(26,Math.min(34,characterSizeDp*.18f))*density);
        int controlsHeight = Math.max(Math.round(48*density),controlFaceHeight);
        controlFaceInset=(controlsHeight-controlFaceHeight)/2;
        int artWidth = Math.round(size * ("demon_queen".equals(prefs.getString("character","seraphina")) ? 1.15f : .88f));
        int menuWidth = Math.min(placementBounds().width()-2*overlayGap,
            Math.round(Math.max(104,Math.min(138,characterSizeDp*.73f))*density));
        FrameLayout.LayoutParams art = new FrameLayout.LayoutParams(artWidth, size, Gravity.TOP|Gravity.LEFT);
        frame.addView(web, art);
        String character=prefs.getString("character","seraphina");
        if(!java.util.Arrays.asList("seraphina","gothic_red","demon_queen").contains(character))character="seraphina";
        web.loadUrl("https://appassets.androidplatform.net/public/overlay.html?character="+character);
        WindowManager.LayoutParams params=companionWindow(artWidth,size,0);
        params.setTitle("Anime Buddy character");
        Rect available=placementBounds();
        params.x=available.right-params.width-overlayGap;
        params.y=available.bottom-params.height-overlayGap;
        activeParams=params;
        View drag=new View(this);frame.addView(drag,new FrameLayout.LayoutParams(artWidth,size,Gravity.TOP|Gravity.LEFT));
        drag.setContentDescription("Drag character or tap to show floating controls");
        drag.setClickable(true);
        drag.setOnTouchListener(new View.OnTouchListener(){
            @Override public boolean onTouch(View view,MotionEvent event){
                int action=event.getActionMasked();
                if(action==MotionEvent.ACTION_DOWN){
                    if (closeMenu!=null) motionHandler.removeCallbacks(closeMenu);
                    if(tapCount>0&&event.getEventTime()-lastTapAt>TAP_WINDOW_MS)finishTapChain();
                    motionHandler.removeCallbacks(finishTap);
                    motionHandler.removeCallbacks(delayedDrag);
                    motionHandler.removeCallbacks(finishDragStep);
                    gestureId++;rawStartX=rawLatestX=event.getRawX();rawStartY=rawLatestY=event.getRawY();
                    gestureStartX=params.x;gestureStartY=params.y;gestureStartedAt=event.getEventTime();lastDragFrame=0;
                    pointerDown=true;dragCommitted=false;pointerMoved=false;pointerHeld=false;dragging=true;walkStep=0;animateWalk(false,0,0);
                    forwardTouch("down",view,event,density);
                    motionHandler.postDelayed(holdGesture,HOLD_TIME_MS);return true;
                }
                if(action==MotionEvent.ACTION_MOVE && pointerDown){
                    updateDragPointer(view,event,density);
                    if(dragCommitted)moveDraggedWindow();
                    else if(pointerMoved){
                        float dx=rawLatestX-rawStartX,dy=rawLatestY-rawStartY;
                        long age=event.getEventTime()-gestureStartedAt;
                        if(Math.abs(dy)>Math.abs(dx)*.65f||age>=SWIPE_TIME_MS)commitDrag();
                        else {motionHandler.removeCallbacks(delayedDrag);motionHandler.postDelayed(delayedDrag,SWIPE_TIME_MS-age);}
                    }
                    return true;
                }
                if(action==MotionEvent.ACTION_POINTER_DOWN||action==MotionEvent.ACTION_CANCEL){
                    if(pointerDown)forwardTouch("cancel",view,event,density);
                    clearTapChain();
                    finishGesture(false);
                    if(menuOpen)scheduleMenuClose();return true;
                }
                if(action==MotionEvent.ACTION_UP&&pointerDown){
                    updateDragPointer(view,event,density);
                    long age=event.getEventTime()-gestureStartedAt;
                    if(pointerMoved){
                        float dx=rawLatestX-rawStartX,dy=rawLatestY-rawStartY;
                        boolean swipe=!dragCommitted&&age<=SWIPE_TIME_MS&&Math.abs(dx)>=36*density&&Math.abs(dy)<=Math.abs(dx)*.65f;
                        if(swipe&&web!=null)web.evaluateJavascript("window.floatingSwipe?.("+Integer.signum(Math.round(dx))+")",null);
                        else if(dragCommitted)moveDraggedWindow();
                    }else{
                        forwardTouch("up",view,event,density);
                        if(!pointerHeld&&age<HOLD_TIME_MS)registerTap(event.getEventTime());
                    }
                    finishGesture(true);
                    if(menuOpen)scheduleMenuClose();
                    return true;
                }
                return true;
            }
        });
        controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.VERTICAL);
        LinearLayout modes = new LinearLayout(this);
        float radius=controlFaceHeight/2f;
        var track=rounded(0xff292343,radius,0xffa68ae8);
        modes.setBackground(new android.graphics.drawable.InsetDrawable(track,0,controlFaceInset,0,controlFaceInset));
        int trackPadding=Math.round(3*density);
        modes.setPadding(trackPadding,0,trackPadding,0);
        controls.addView(modes,new LinearLayout.LayoutParams(-1,controlsHeight));
        menuParams=companionWindow(menuWidth,controlsHeight,0);
        menuParams.setTitle("Anime Buddy controls");
        int micSize=Math.round(Math.max(48,characterSizeDp*.30f)*density);
        micParams=companionWindow(micSize,micSize,0);
        micParams.setTitle("Anime Buddy mic");
        closeMenu = () -> setMenuVisible(false);
        openMenu = () -> {setMenuVisible(true);if(menuOpen)scheduleMenuClose();};
        drag.setOnClickListener(view -> {
            // Accessibility clicks still have the same user-visible action.
            if(web!=null)web.evaluateJavascript("window.floatingAccessibilityTap?.()",null);
            openMenu.run();
        });
        Button calm = addControl(modes,"Calm",false);
        Button play = addControl(modes,"Playful",false);
        Button mic = addControl(null,"",true);
        micControl=mic;
        setMicIcon(mic,false);
        playful = !"calm".equals(prefs.getString("behavior","playful"));
        View.OnClickListener selectMode = clicked -> {
            playful = clicked == play;
            String mode = playful ? "playful" : "calm";
            prefs.edit().putString("behavior",mode).apply();
            MainActivity.sendOverlayEvent("assistant-mode-"+mode);
            walkStep=0;nextWalk=SystemClock.uptimeMillis()+1200;animateWalk(false,0,0);
            closeMenu.run();
        };
        calm.setOnClickListener(selectMode);
        play.setOnClickListener(selectMode);
        mic.setOnClickListener(view -> {
            closeMenu.run();
            if (VoiceCaptureService.active) {
                setSignal("off");
                MainActivity.floatingVoiceRequested=false;
                MainActivity.sendOverlayEvent("assistant-voice-stop");
                stopService(new Intent(this,VoiceCaptureService.class));
            } else {
                setSignal("starting");
                try { startActivity(new Intent(this,FloatingMicActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
                catch(RuntimeException error) { voiceNotice("Android could not open the microphone."); }
            }
        });
        try { windowManager.addView(container,params); }
        catch(RuntimeException error) { stopSelf(); return; }
        displayed=this;
        nextWalk=SystemClock.uptimeMillis()+2800;
        motionHandler.post(new Runnable() {
            @Override public void run() {
                if (container == null) return;
                boolean talking = VoiceCaptureService.active;
                if(mic.isSelected()!=talking){mic.setSelected(talking);setMicIcon(mic,talking);}
                mic.setContentDescription(talking ? "End live voice" : "Start live voice");
                calm.setSelected(!playful);
                play.setSelected(playful);
                if (!dragging) {
                    if (talking && walkStep > 0) { walkStep=0; animateWalk(false,0,0); }
                    if (!menuOpen && playful && !talking) wander(params,density);
                }
                motionHandler.postDelayed(this,walkStep>0 ? 33 : 250);
            }
        });
    }
    private void scheduleMenuClose() {
        motionHandler.removeCallbacks(closeMenu);
        motionHandler.postDelayed(closeMenu,5000);
    }
    private void forwardTouch(String type,View view,MotionEvent event,float density){
        if(web==null)return;
        float nx=event.getX()/Math.max(1f,view.getWidth()),ny=event.getY()/Math.max(1f,view.getHeight());
        String data="{type:"+org.json.JSONObject.quote(type)+",id:"+gestureId+",x:"+(event.getRawX()/density)+",y:"+(event.getRawY()/density)+",nx:"+nx+",ny:"+ny+"}";
        web.evaluateJavascript("window.floatingTouch?.("+data+")",null);
    }

    private void updateDragPointer(View view,MotionEvent event,float density){
        rawLatestX=event.getRawX();rawLatestY=event.getRawY();
        if(!pointerMoved&&Math.hypot(rawLatestX-rawStartX,rawLatestY-rawStartY)>dragSlop){
            pointerMoved=true;
            motionHandler.removeCallbacks(holdGesture);clearTapChain();
            // The native view owns movement; cancel the pending WebView tap/hold.
            forwardTouch("cancel",view,event,density);
        }
    }

    private void commitDrag(){
        if(!pointerDown||dragCommitted)return;
        motionHandler.removeCallbacks(delayedDrag);
        dragCommitted=true;
        lastWalkX=gestureStartX;
        lastWalkY=gestureStartY;
        removeBubble();
        if(menuOpen)setMenuVisible(false);
        if(web!=null)web.evaluateJavascript("window.floatingDrag?.(true)",null);
        moveDraggedWindow();
    }

    private void finishGesture(boolean released){
        motionHandler.removeCallbacks(delayedDrag);
        motionHandler.removeCallbacks(finishDragStep);
        motionHandler.removeCallbacks(holdGesture);
        if(dragCommitted&&web!=null)web.evaluateJavascript("window.floatingDrag?.(false,"+released+")",null);
        pointerDown=false;dragCommitted=false;pointerMoved=false;dragging=false;
        nextWalk=SystemClock.uptimeMillis()+4000;
        animateWalk(false,0,0);
    }

    private void clearTapChain(){
        motionHandler.removeCallbacks(finishTap);
        tapCount=0;
    }

    private void registerTap(long now){
        if(now<burstQuietUntil){burstQuietUntil=now+BURST_QUIET_MS;return;}
        if(tapCount==0)firstTapToken=gestureId;
        lastTapAt=now;tapCount++;
        if(tapCount>=3){burstQuietUntil=now+BURST_QUIET_MS;motionHandler.post(finishTap);}
        else motionHandler.postDelayed(finishTap,TAP_WINDOW_MS);
    }

    private void finishTapChain(){
        int count=tapCount,token=firstTapToken;
        clearTapChain();
        if(count==0)return;
        if(web!=null)web.evaluateJavascript("window.floatingTap?.("+count+","+token+")",null);
        if(!pointerDown&&openMenu!=null)openMenu.run();
    }

    private void moveDraggedWindow(){
        if(activeParams==null||container==null)return;
        var params=activeParams;
        float dx=rawLatestX-rawStartX,dy=rawLatestY-rawStartY;
        int oldX=params.x,oldY=params.y;
        Rect available=placementBounds();
        params.x=clampPosition(gestureStartX+Math.round(dx),available.left,available.right-params.width);
        params.y=clampPosition(gestureStartY+Math.round(dy),available.top,available.bottom-params.height);
        if(params.x!=oldX||params.y!=oldY){windowManager.updateViewLayout(container,params);positionOverlays();}
        long now=SystemClock.uptimeMillis();
        if(now-lastDragFrame>=32||lastDragFrame==0){
            float density=getResources().getDisplayMetrics().density;
            // The window moves on every event. Sample the entire distance
            // since the last WebView update, including skipped pointer events.
            float stepX=(params.x-lastWalkX)/density,stepY=(params.y-lastWalkY)/density;
            if(stepX==0 && stepY==0)return;
            long elapsed=lastDragFrame==0?32:Math.min(140,now-lastDragFrame);
            int speed=Math.max(25,Math.min(130,Math.round((float)Math.hypot(stepX,stepY)*1000/elapsed)));
            if(web!=null)web.evaluateJavascript("window.floatingDragStep?.("+stepX+","+stepY+","+speed+")",null);
            lastWalkX=params.x;lastWalkY=params.y;lastDragFrame=now;
            motionHandler.removeCallbacks(finishDragStep);
            motionHandler.postDelayed(finishDragStep,140);
        }
    }

    // The local asset WebView can request only its bounded speech bubble.
    public final class TouchBridge {
        @JavascriptInterface public void bubble(String text,int milliseconds){
            if(text==null||text.length()>100||milliseconds<0||milliseconds>6000)return;
            motionHandler.post(()->{if(container==null)return;if(text.isEmpty()||milliseconds==0)removeBubble();else showTouchBubble(text,milliseconds);});
        }
    }

    private void showTouchBubble(String text,int milliseconds){
        if(dragCommitted||windowManager==null||activeParams==null)return;
        float density=getResources().getDisplayMetrics().density;
        boolean newBubble=bubbleView==null;
        if(newBubble){
            bubbleView=new TextView(this);bubbleView.setTextColor(0xfffffaff);
            bubbleView.setTypeface(android.graphics.Typeface.create("sans-serif-medium",android.graphics.Typeface.NORMAL));
            bubbleView.setTextSize(Math.max(11,Math.min(14,characterSizeDp*.072f)));
            bubbleView.setMaxLines(3);
            bubbleView.setEllipsize(android.text.TextUtils.TruncateAt.END);bubbleView.setGravity(Gravity.CENTER);
            bubbleView.setIncludeFontPadding(false);
            bubbleView.setLineSpacing(density,1f);
            bubbleView.setBreakStrategy(android.text.Layout.BREAK_STRATEGY_BALANCED);
            int horizontalPadding=Math.round(Math.max(8,characterSizeDp*.05f)*density);
            int verticalPadding=Math.round(Math.max(5,characterSizeDp*.028f)*density);
            speechBackground=new FloatingSpeechBackground(density);
            bubbleView.setBackground(speechBackground);
            int tailSpace=Math.round(9*density);
            bubbleView.setPadding(horizontalPadding+tailSpace,verticalPadding,horizontalPadding+tailSpace,verticalPadding);
            bubbleParams=companionWindow(0,0,WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
            bubbleParams.setTitle("Anime Buddy speech");
            bubbleParams.alpha=.78f;
        }
        bubbleView.setText(text);
        int maxWidth=Math.min(placementBounds().width()-2*overlayGap,
            Math.round(Math.max(136,characterSizeDp*1.05f)*density));
        bubbleView.measure(View.MeasureSpec.makeMeasureSpec(maxWidth,View.MeasureSpec.AT_MOST),
            View.MeasureSpec.makeMeasureSpec(0,View.MeasureSpec.UNSPECIFIED));
        bubbleParams.width=bubbleView.getMeasuredWidth();
        bubbleParams.height=bubbleView.getMeasuredHeight();
        positionBubble();
        if(newBubble){
            try{windowManager.addView(bubbleView,bubbleParams);}catch(RuntimeException error){bubbleView=null;bubbleParams=null;return;}
        }
        if(hideBubble!=null)motionHandler.removeCallbacks(hideBubble);
        hideBubble=this::removeBubble;motionHandler.postDelayed(hideBubble,milliseconds);
        nextWalk=Math.max(nextWalk,SystemClock.uptimeMillis()+milliseconds+350);
    }

    private WindowManager.LayoutParams companionWindow(int width,int height,int flags){
        var params=new WindowManager.LayoutParams(width,height,WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            flags|WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE|WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,PixelFormat.TRANSLUCENT);
        params.gravity=Gravity.TOP|Gravity.LEFT;
        if(Build.VERSION.SDK_INT>=30){
            // Apply the safe display area ourselves so Android does not re-clamp each window differently.
            params.setFitInsetsTypes(0);
            params.layoutInDisplayCutoutMode=WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        }
        return params;
    }

    private Rect placementBounds(){
        if(availableBounds!=null)return availableBounds;
        if(Build.VERSION.SDK_INT>=30){
            var metrics=windowManager.getCurrentWindowMetrics();
            var insets=metrics.getWindowInsets().getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
            Rect bounds=metrics.getBounds();
            return availableBounds=new Rect(bounds.left+insets.left,bounds.top+insets.top,
                bounds.right-insets.right,bounds.bottom-insets.bottom);
        }
        var screen=getResources().getDisplayMetrics();
        return availableBounds=new Rect(0,0,screen.widthPixels,screen.heightPixels);
    }

    private static int clampPosition(int value,int min,int max){return Math.max(min,Math.min(max,value));}

    @Override public void onConfigurationChanged(Configuration configuration){
        super.onConfigurationChanged(configuration);
        availableBounds=null;
        if(container==null||activeParams==null)return;
        Rect available=placementBounds();
        var art=activeParams;
        art.x=clampPosition(art.x,available.left,available.right-art.width);
        art.y=clampPosition(art.y,available.top,available.bottom-art.height);
        windowManager.updateViewLayout(container,art);
        positionOverlays();
    }

    private void positionOverlays(){
        if(menuOpen)positionMenu();
        positionBubble();
    }

    private void positionMenu(){
        var p=activeParams;
        Rect available=placementBounds();
        int y=p.y+Math.round(p.height*.10f)-menuParams.height;
        int x=p.x+p.width/2-menuParams.width/2;
        int inset=Math.round(p.width*.13f);
        int right=p.x+p.width-inset;
        int left=p.x+inset-micParams.width;
        int micX=right+micParams.width<=available.right-overlayGap?right:left;
        int micY=p.y+Math.round(p.height*.20f)-micParams.height/2;
        if(y<available.top+overlayGap){
            x=micX>=p.x?micX:micX+micParams.width-menuParams.width;
            y=micY+micParams.height+overlayGap;
        }
        positionWindow(controls,menuParams,x,y);
        positionWindow(micControl,micParams,micX,micY);
    }

    private void positionBubble(){
        if(bubbleView==null||bubbleParams==null||activeParams==null)return;
        var art=activeParams;
        Rect available=placementBounds();
        // The sprite canvas has clear space beside the head. Place the label
        // there at mouth height, away from the face and the controls.
        int headInset=Math.round(art.width*.17f);
        int leftEdge=art.x+headInset;
        int rightEdge=art.x+art.width-headInset;
        int roomLeft=leftEdge-available.left-overlayGap;
        int roomRight=available.right-overlayGap-rightEdge;
        if(Math.max(roomLeft,roomRight)>=bubbleParams.width){
            boolean onRight=roomRight>=roomLeft;
            speechBackground.setTail(onRight?-1:1);
            int x=onRight?rightEdge:leftEdge-bubbleParams.width;
            int y=art.y+Math.round(art.height*.355f)-bubbleParams.height/2;
            if(menuOpen&&x<micParams.x+micParams.width&&x+bubbleParams.width>micParams.x
                &&y<micParams.y+micParams.height&&y+bubbleParams.height>micParams.y){
                int other=onRight?leftEdge-bubbleParams.width:rightEdge;
                if((onRight?roomLeft:roomRight)>=bubbleParams.width){x=other;speechBackground.setTail(onRight?1:-1);}
                else y=micParams.y+micParams.height+overlayGap;
            }
            positionWindow(bubbleView,bubbleParams,x,y);
            return;
        }

        speechBackground.setTail(0);
        int top=art.y,bottom=art.y+art.height;
        if(menuOpen){
            if(menuParams.y<top)top=menuParams.y;
            else bottom=menuParams.y+menuParams.height;
        }
        int y=top-overlayGap-bubbleParams.height;
        if(y<available.top+overlayGap)y=bottom+overlayGap;
        positionWindow(bubbleView,bubbleParams,art.x+(art.width-bubbleParams.width)/2,y);
    }

    private void positionWindow(View view,WindowManager.LayoutParams params,int x,int y){
        Rect available=placementBounds();
        params.x=clampPosition(x,available.left+overlayGap,available.right-params.width-overlayGap);
        params.y=clampPosition(y,available.top+overlayGap,available.bottom-params.height-overlayGap);
        if(view.isAttachedToWindow())windowManager.updateViewLayout(view,params);
    }

    private void removeBubble(){
        if(hideBubble!=null){motionHandler.removeCallbacks(hideBubble);hideBubble=null;}
        if(bubbleView!=null&&windowManager!=null)try{windowManager.removeView(bubbleView);}catch(RuntimeException ignored){}
        bubbleView=null;bubbleParams=null;
    }
    private void setMenuVisible(boolean visible) {
        if (menuOpen==visible || container==null) return;
        motionHandler.removeCallbacks(closeMenu);
        // Opening controls must never resize or reposition the character window.
        if(visible){
            positionMenu();
            try{
                windowManager.addView(controls,menuParams);
                windowManager.addView(micControl,micParams);
            }catch(RuntimeException error){removeMenu();return;}
        }else removeMenu();
        menuOpen=visible;
        walkStep=0;
        nextWalk=SystemClock.uptimeMillis()+2000;
        animateWalk(false,0,0);
        positionBubble();
    }
    private void removeMenu(){
        if(controls!=null&&controls.isAttachedToWindow())windowManager.removeViewImmediate(controls);
        if(micControl!=null&&micControl.isAttachedToWindow())windowManager.removeViewImmediate(micControl);
    }
    private android.graphics.drawable.GradientDrawable rounded(int fill,float radius,int outline){
        var shape=new android.graphics.drawable.GradientDrawable();
        shape.setColor(fill);shape.setCornerRadius(radius);
        if(outline!=0)shape.setStroke(Math.max(1,Math.round(getResources().getDisplayMetrics().density)),outline);
        return shape;
    }

    private Button addControl(LinearLayout row,String label,boolean voice) {
        float density=getResources().getDisplayMetrics().density;
        Button button=new Button(this);
        button.setText(label);
        button.setTextSize(Math.max(11,Math.min(13,characterSizeDp*.068f)));
        button.setTypeface(android.graphics.Typeface.create("sans-serif-medium",android.graphics.Typeface.NORMAL));
        button.setLetterSpacing(0);
        button.setStateListAnimator(null);
        button.setAllCaps(false);
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        int rowHeight=voice?micParams.height:menuParams.height;
        int micInset=voice?Math.round(3*density):0;
        float radius=voice?(rowHeight-2*micInset)/2f:(rowHeight-2*controlFaceInset)/2f;
        int inset=voice?0:controlFaceInset+Math.round(3*density);
        var background = new android.graphics.drawable.StateListDrawable();
        background.addState(new int[]{android.R.attr.state_selected},rounded(voice?0xff6b315e:0xffd3b7ff,radius,0xfff7ebff));
        background.addState(new int[]{},rounded(voice?0xff302348:Color.TRANSPARENT,radius,voice?0xffd8b5ff:0));
        var ripple=new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x308f71be),background,rounded(Color.WHITE,radius,0));
        button.setBackground(new android.graphics.drawable.InsetDrawable(ripple,micInset,inset+micInset,micInset,inset+micInset));
        button.setPadding(0,0,0,0);
        button.setTextColor(new android.content.res.ColorStateList(
            new int[][]{new int[]{android.R.attr.state_selected},new int[]{}},
            new int[]{0xff241634,0xfff6edff}));
        var layout=new LinearLayout.LayoutParams(0,-1,1);
        if(row!=null)row.addView(button,layout);
        return button;
    }

    private void setMicIcon(Button button,boolean talking){
        var icon=getDrawable(talking?android.R.drawable.ic_menu_close_clear_cancel:android.R.drawable.ic_btn_speak_now).mutate();
        icon.setTint(0xffead7ff);
        button.setForegroundGravity(Gravity.CENTER);
        button.setForeground(icon);
    }
    static void voiceNotice(String message) {
        signal("blocked");
        var service=displayed;
        if(service!=null)service.motionHandler.post(()->{
            if(service.container!=null)service.showTouchBubble(message,3500);
        });
    }
    private void wander(WindowManager.LayoutParams params,float density) {
        long now=SystemClock.uptimeMillis();
        if (walkStep==0) {
            if (now<nextWalk) return;
            walkStartX=params.x;
            Rect available=placementBounds();
            int maxX=available.right-params.width;
            int direction=params.x>(available.left+maxX)/2 ? -1 : 1;
            walkTarget=clampPosition(params.x+direction*Math.round(92*density),available.left,maxX);
            if (walkTarget==walkStartX) { nextWalk=now+4500; return; }
        }
        float progress=++walkStep/45f;
        float eased=progress*progress*(3-2*progress);
        params.x=walkStartX+Math.round((walkTarget-walkStartX)*eased);
        windowManager.updateViewLayout(container,params);
        positionOverlays();
        animateWalk(walkStep<45,Integer.signum(walkTarget-walkStartX),55);
        if (walkStep>=45) { walkStep=0; nextWalk=now+4500; }
    }
    private void animateWalk(boolean moving,int direction,int speed) {
        if (web!=null) web.evaluateJavascript("window.floatingWalk?.("+moving+","+direction+","+speed+")",null);
    }
    static void hideRunning() {
        // An in-flight start will check activity state after startForeground().
        if(displayed!=null)displayed.stopSelf();
    }
    static void showMouth(String character, double openness, String face) {
        FloatingCharacterService service=displayed;
        if (service!=null && service.web!=null && Double.isFinite(openness)) {
            double value=Math.max(0,Math.min(1,openness));
            String script="window.floatingMouth?.("+value+","+org.json.JSONObject.quote(face)+","+org.json.JSONObject.quote(character)+")";
            service.web.post(() -> {
                if (service.web!=null) service.web.evaluateJavascript(script,null);
            });
        }
    }
    static void showReaction(String character, String command, double duration, double intensity,boolean explicit, double speechLeadMs) {
        FloatingCharacterService service=displayed;
        if (service==null || service.web==null || !Double.isFinite(duration) || !Double.isFinite(intensity)) return;
        var prefs=service.getSharedPreferences("assistant-native",MODE_PRIVATE);
        if (!character.equals(prefs.getString("character","seraphina"))) return;
        boolean face=java.util.Arrays.asList("expression:neutral","expression:smile","expression:smirk","expression:wink","expression:eye_roll","expression:proud","expression:blush","expression:shy","expression:embarrassed","expression:mad","expression:pout","expression:laugh","expression:surprised","expression:confused","expression:thinking").contains(command);
        boolean motion=java.util.Arrays.asList("motion:nod","motion:head_shake","motion:tilt","motion:lean_in","motion:chuckle","motion:regal_lift","motion:wing_flare","motion:fold_arms","motion:turn_away","motion:look_back","motion:point","motion:victory","motion:present","motion:heart_pose","motion:bow","motion:stretch","motion:ignore","motion:jump","motion:staff_slam","motion:refuse_dance").contains(command);
        var poses=java.util.Arrays.asList("listen","laugh","shy","surprised","confused","upset","thinking","greeting","signature");
        boolean prepare=command.startsWith("prepare:") && (poses.contains(command.substring(8)) ||
            java.util.Arrays.asList("idle","staff_slam","refuse_dance").contains(command.substring(8)));
        if (!face && !motion && !prepare && !poses.contains(command) &&
                !java.util.Arrays.asList("cancel","stop","dance").contains(command)) return;
        if ("dance".equals(command)&&!"seraphina".equals(character)&&!"gothic_red".equals(character)) return;
        // The command is allowlisted and safely quoted before crossing into JS.
        String script="window.floatingReaction?.("+org.json.JSONObject.quote(command)+","+
            Math.max(face?.4:.9,Math.min("dance".equals(command)?10:6,duration))+","+Math.max(.1,Math.min(1,intensity))+","+explicit+","+
            (Double.isFinite(speechLeadMs) && speechLeadMs >= 0 ? Math.min(500, speechLeadMs) : "null")+")";
        service.web.post(()->{
            if(service.web==null)return;
            if(!prepare&&!"cancel".equals(command)&&!"stop".equals(command)&&!service.dragging){
                service.nextWalk=Math.max(service.nextWalk,SystemClock.uptimeMillis()+(long)(Math.min(10,duration)*1000)+350);
                if(service.walkStep>0){service.walkStep=0;service.animateWalk(false,0,0);}
            }
            service.web.evaluateJavascript(script,null);
        });
    }
    @Override public void onDestroy(){
        expiryHandler.removeCallbacksAndMessages(null);
        motionHandler.removeCallbacksAndMessages(null);
        removeBubble();
        removeMenu();
        if (displayed==this) displayed=null;
        if(container!=null&&windowManager!=null){try{windowManager.removeView(container);}catch(IllegalArgumentException ignored){}}
        if(web!=null){web.removeJavascriptInterface("AssistantTouch");web.loadUrl("about:blank");web.destroy();}web=null;container=null;controls=null;activeParams=null;menuParams=null;
        super.onDestroy();
    }
}
