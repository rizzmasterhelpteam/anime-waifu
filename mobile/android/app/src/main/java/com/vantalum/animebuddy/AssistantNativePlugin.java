package com.vantalum.animebuddy;

import android.content.Intent;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.android.billingclient.api.*;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.util.*;

@CapacitorPlugin(name="AssistantNative",permissions={@Permission(alias="notifications",strings={android.Manifest.permission.POST_NOTIFICATIONS})})
public class AssistantNativePlugin extends Plugin implements PurchasesUpdatedListener {
    private static final String PRODUCT = "anime_assistant_plus";
    private static final String PRO = "anime_buddy_pro";
    private static final Set<String> ITEMS = new HashSet<>(Arrays.asList(
        "buddy_crimson", "buddy_demon_queen", "buddy_voice_1h", "buddy_voice_3h", "buddy_voice_6h"));
    private BillingClient billing;
    private PluginCall pendingPurchase;
    private SharedPreferences preferences() {return getContext().getSharedPreferences("assistant-native", Context.MODE_PRIVATE);}
    @Override public void load() {
        billing = BillingClient.newBuilder(getContext()).setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection().build();
    }
    @PluginMethod public void status(PluginCall call) {
        JSObject result=new JSObject();result.put("debug",BuildConfig.DEBUG);
        result.put("versionCode",BuildConfig.VERSION_CODE);
        result.put("overlayEnabled",preferences().getBoolean("overlay",false)&&Settings.canDrawOverlays(getContext())&&preferences().getLong("overlayUntil",0)>System.currentTimeMillis());
        call.resolve(result);
    }
    @PluginMethod public void reminderPermission(PluginCall call) {
        if (Boolean.TRUE.equals(call.getBoolean("request",false)) && android.os.Build.VERSION.SDK_INT >= 33 &&
            getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "reminderPermissionResult");
            return;
        }
        reminderPermissionResult(call);
    }
    @PermissionCallback private void reminderPermissionResult(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", BuddyReminderReceiver.permitted(getContext()));
        call.resolve(result);
    }
    @PluginMethod public void syncReminders(PluginCall call) {
        try {
            String user = call.getString("user", "");
            JSArray entries = call.getArray("entries", new JSArray());
            if (entries.length()>120 || user.length()>80) { call.reject("Invalid reminder queue."); return; }
            BuddyReminderReceiver.sync(getContext(), user, entries, Boolean.TRUE.equals(call.getBoolean("verifyOnly",false)),
                call.getString("quietStart","22:00"),call.getString("quietEnd","08:00"));
            JSObject result = new JSObject();
            result.put("granted", BuddyReminderReceiver.permitted(getContext()));
            call.resolve(result);
        } catch (RuntimeException error) { call.reject("Android could not schedule notifications."); }
    }

    @PluginMethod public void takeFloatingVoiceRequest(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject result = new JSObject();
            result.put("requested", MainActivity.floatingVoiceRequested);
            MainActivity.floatingVoiceRequested = false;
            call.resolve(result);
        });
    }

    @PluginMethod public void setBehavior(PluginCall call) {
        String mode = "calm".equals(call.getString("behavior")) ? "calm" : "playful";
        preferences().edit().putString("behavior", mode)
            .remove("reducedMotion").apply();
        call.resolve();
    }

    @PluginMethod public void backgroundVoice(PluginCall call) {
        Intent service = new Intent(getContext(), VoiceCaptureService.class);
        if (Boolean.TRUE.equals(call.getBoolean("enabled"))) {
            try {
                if (!VoiceCaptureService.active) getContext().startForegroundService(service);
            } catch (RuntimeException error) {
                call.reject("Android could not keep the microphone on in the background.");
                return;
            }
        } else getContext().stopService(service);
        call.resolve();
    }

    @PluginMethod public void floatingInput(PluginCall call) {
        String id=call.getString("id","");
        if(id.isEmpty()){call.reject("Missing microphone session");return;}
        if(!Boolean.TRUE.equals(call.getBoolean("enabled"))) {
            VoiceCaptureService.stopCapture(id);
            call.resolve();
            return;
        }
        try {
            VoiceCaptureService.capture(id,pcm->{
                JSObject frame=new JSObject();
                frame.put("id",id);
                if(pcm!=null) frame.put("pcm",pcm);
                notifyListeners("floatingAudio",frame);
            });
            call.resolve();
        } catch(RuntimeException error) {
            call.reject("Android could not open the microphone.");
        }
    }

    @PluginMethod public void floatingSignal(PluginCall call) {
        FloatingCharacterService.signal(call.getString("state","off"));
        call.resolve();
    }

    @PluginMethod public void floatingMouth(PluginCall call) {
        FloatingCharacterService.showMouth(call.getString("character", ""), call.getDouble("openness", 0.0), call.getString("face", ""));
        call.resolve();
    }

    @PluginMethod public void floatingVoiceUnavailable(PluginCall call) {
        getContext().stopService(new Intent(getContext(),VoiceCaptureService.class));
        FloatingCharacterService.voiceNotice("Live voice needs a paid membership with time remaining.");
        call.resolve();
    }

    @PluginMethod public void floatingReaction(PluginCall call) {
        FloatingCharacterService.showReaction(call.getString("character", ""), call.getString("command", ""),
            call.getDouble("duration", 2.5), call.getDouble("intensity", 1.0), Boolean.TRUE.equals(call.getBoolean("explicit",false)),
            call.getDouble("speechLeadMs", -1.0));
        call.resolve();
    }

    @PluginMethod public void setOverlay(PluginCall call) {
        if(Boolean.TRUE.equals(call.getBoolean("enabled",false))&&android.os.Build.VERSION.SDK_INT>=33&&
            !preferences().getBoolean("notificationAsked",false)) {
            preferences().edit().putBoolean("notificationAsked",true).apply();
            requestPermissionForAlias("notifications",call,"notificationPermissionResult");return;
        }
        applyOverlay(call);
    }
    @PermissionCallback private void notificationPermissionResult(PluginCall call) {applyOverlay(call);}
    private void applyOverlay(PluginCall call) {
        boolean enabled=Boolean.TRUE.equals(call.getBoolean("enabled",false));
        long validUntil=System.currentTimeMillis()+86400000L;
        if(enabled&&!BuildConfig.DEBUG){
            try {validUntil=Math.min(validUntil,java.time.Instant.parse(call.getString("expiresAt","")).toEpochMilli());}
            catch(Exception error){call.reject("Verify your membership before enabling floating mode.");return;}
            if(validUntil<=System.currentTimeMillis()){call.reject("Your membership has expired.");return;}
        }
        if(enabled&&!Settings.canDrawOverlays(getContext())) {
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:"+getContext().getPackageName())));
            JSObject result=new JSObject();result.put("enabled",false);result.put("permissionRequired",true);call.resolve(result);return;
        }
        String character=call.getString("character","seraphina");
        if(!Arrays.asList("seraphina","gothic_red","demon_queen").contains(character))character="seraphina";
        int size=Math.max(90,Math.min(200,call.getInt("size",140)));
        preferences().edit().putBoolean("overlay",enabled).putString("character",character).putInt("size",size).putLong("overlayUntil",validUntil).apply();
        if(!enabled)getActivity().runOnUiThread(FloatingCharacterService::hideRunning);
        JSObject result=new JSObject();result.put("enabled",enabled);call.resolve(result);
    }
    private void connected(PluginCall call,Runnable work) {
        if(billing.isReady()){work.run();return;}
        billing.startConnection(new BillingClientStateListener(){
            @Override public void onBillingSetupFinished(BillingResult result){
                if(result.getResponseCode()==BillingClient.BillingResponseCode.OK)work.run();
                else call.reject("Google Play billing is unavailable. Install the app through a Play testing track with a configured product.");
            }
            @Override public void onBillingServiceDisconnected() {}
        });
    }
    private void productDetails(PluginCall call,java.util.function.Consumer<ProductDetails> done) {
        String sku = call.getString("sku", PRODUCT);
        boolean item = ITEMS.contains(sku);
        if (!item && !PRODUCT.equals(sku) && !PRO.equals(sku)) {
            call.reject("Unknown product.");
            return;
        }
        connected(call,()->billing.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder()
            .setProductList(Collections.singletonList(QueryProductDetailsParams.Product.newBuilder()
                .setProductId(sku).setProductType(item ? BillingClient.ProductType.INAPP : BillingClient.ProductType.SUBS).build())).build(),(result,response)->{
            if(result.getResponseCode()!=BillingClient.BillingResponseCode.OK||response.getProductDetailsList().isEmpty()){
                call.reject("The monthly plan is not available yet. Configure anime_assistant_plus with a monthly base plan in Google Play Console.");return;
            }
            done.accept(response.getProductDetailsList().get(0));
        }));
    }
    private ProductDetails.SubscriptionOfferDetails monthly(ProductDetails details) {
        if(details.getSubscriptionOfferDetails()==null)return null;
        for(ProductDetails.SubscriptionOfferDetails offer:details.getSubscriptionOfferDetails()) {
            if(offer.getOfferId()!=null)continue;
            for(ProductDetails.PricingPhase phase:offer.getPricingPhases().getPricingPhaseList())
                if("P1M".equals(phase.getBillingPeriod()))return offer;
        }
        return null;
    }
    private ProductDetails.OneTimePurchaseOfferDetails itemOffer(ProductDetails details) {
        var offers = details.getOneTimePurchaseOfferDetailsList();
        return offers == null || offers.isEmpty() ? null : offers.get(0);
    }
    @PluginMethod public void product(PluginCall call) {
        productDetails(call,details->{
            ProductDetails.SubscriptionOfferDetails offer=monthly(details);
            var item = itemOffer(details);
            if (offer == null && item == null) { call.reject("No eligible offer is available."); return; }
            var phase = offer == null ? null : offer.getPricingPhases().getPricingPhaseList().get(0);
            JSObject result = new JSObject();
            result.put("price", phase == null ? item.getFormattedPrice() : phase.getFormattedPrice());
            result.put("micros", phase == null ? item.getPriceAmountMicros() : phase.getPriceAmountMicros());
            result.put("currency", phase == null ? item.getPriceCurrencyCode() : phase.getPriceCurrencyCode());
            call.resolve(result);
        });
    }
    @PluginMethod public void purchase(PluginCall call) {
        if(pendingPurchase!=null){call.reject("A purchase is already in progress.");return;}
        String userId=call.getString("userId");
        if(userId==null){call.reject("Sign in before purchasing.");return;}
        productDetails(call,details->{
            ProductDetails.SubscriptionOfferDetails offer=monthly(details);
            var item = itemOffer(details);
            if (offer == null && item == null) { call.reject("No eligible offer is available."); return; }
            String accountId;
            try{
                byte[] hash=MessageDigest.getInstance("SHA-256").digest(userId.getBytes(StandardCharsets.UTF_8));
                StringBuilder text=new StringBuilder();for(byte b:hash)text.append(String.format("%02x",b));accountId=text.toString();
            }catch(Exception error){call.reject("Unable to associate this purchase with your account.");return;}
            var selected = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details);
            String offerToken = offer == null ? item.getOfferToken() : offer.getOfferToken();
            if (offerToken != null && !offerToken.isEmpty()) selected.setOfferToken(offerToken);
            var flow = BillingFlowParams.newBuilder().setObfuscatedAccountId(accountId);
            String oldToken = call.getString("oldToken");
            if (PRO.equals(details.getProductId()) && oldToken != null) {
                flow.setSubscriptionUpdateParams(BillingFlowParams.SubscriptionUpdateParams.newBuilder()
                    .setOldPurchaseToken(oldToken)
                    .setSubscriptionReplacementMode(BillingFlowParams.SubscriptionUpdateParams.ReplacementMode.CHARGE_PRORATED_PRICE)
                    .build());
            }
            BillingFlowParams params = flow.setProductDetailsParamsList(Collections.singletonList(selected.build())).build();
            getActivity().runOnUiThread(()->{
                if (pendingPurchase != null) { call.reject("A purchase is already in progress."); return; }
                pendingPurchase=call;
                BillingResult result=billing.launchBillingFlow(getActivity(),params);
                if(result.getResponseCode()!=BillingClient.BillingResponseCode.OK){pendingPurchase=null;call.reject("Google Play could not start checkout. Please try again.");}
            });
        });
    }
    @Override public void onPurchasesUpdated(BillingResult result,List<Purchase> purchases) {
        PluginCall call=pendingPurchase;pendingPurchase=null;
        if(call==null){notifyListeners("purchaseUpdated",serialize(purchases));return;}
        if(result.getResponseCode()==BillingClient.BillingResponseCode.USER_CANCELED){JSObject cancelled=new JSObject();cancelled.put("cancelled",true);call.resolve(cancelled);return;}
        if(result.getResponseCode()==BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED){restore(call);return;}
        if(result.getResponseCode()!=BillingClient.BillingResponseCode.OK){call.reject("Payment was not completed. Please try again.");return;}
        call.resolve(serialize(purchases));
    }
    @PluginMethod public void restore(PluginCall call) {
        connected(call,()->billing.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build(),(result,purchases)->{
            if(result.getResponseCode()!=BillingClient.BillingResponseCode.OK){call.reject("Google Play could not restore purchases.");return;}
            billing.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(), (itemsResult, items) -> {
                if (itemsResult.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                    call.reject("Google Play could not restore purchases."); return;
                }
                List<Purchase> owned = new ArrayList<>(purchases);
                owned.addAll(items);
                call.resolve(serialize(owned));
            });
        }));
    }
    private JSObject serialize(List<Purchase> purchases) {
        JSArray values=new JSArray();
        if(purchases!=null)for(Purchase purchase:purchases){
            JSObject item=new JSObject();item.put("token",purchase.getPurchaseToken());
            item.put("state",purchase.getPurchaseState());item.put("products",new JSArray(purchase.getProducts()));values.put(item);
        }
        JSObject result=new JSObject();result.put("purchases",values);return result;
    }
    @Override protected void handleOnDestroy(){if(billing!=null)billing.endConnection();}
}
