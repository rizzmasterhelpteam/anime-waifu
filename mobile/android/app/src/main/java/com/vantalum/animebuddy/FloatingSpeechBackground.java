package com.vantalum.animebuddy;

import android.graphics.*;
import android.graphics.drawable.Drawable;

final class FloatingSpeechBackground extends Drawable {
    private final float density;
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private int tail;

    FloatingSpeechBackground(float density){this.density=density;}

    void setTail(int direction){
        if(tail!=direction){tail=direction;invalidateSelf();}
    }

    @Override public void draw(Canvas canvas){
        Rect bounds=getBounds();
        float edge=3*density, length=9*density;
        RectF body=new RectF(bounds.left+edge+(tail<0?length:0), bounds.top+edge,
            bounds.right-edge-(tail>0?length:0), bounds.bottom-edge);
        if(body.isEmpty())return;
        float radius=Math.min(18*density,body.height()/2);
        Path outline=new Path();
        outline.addRoundRect(body,radius,radius,Path.Direction.CW);
        if(tail!=0){
            float side=tail>0?body.right:body.left, mid=body.centerY();
            Path pointer=new Path();
            pointer.moveTo(side-tail*6*density,mid-5*density);
            pointer.quadTo(side+tail*2*density,mid+2*density,side+tail*length,mid+5*density);
            pointer.quadTo(side+tail*2*density,mid+7*density,side-tail*6*density,mid+5*density);
            pointer.close();
            outline.op(pointer,Path.Op.UNION);
        }
        paint.setStyle(Paint.Style.FILL);
        paint.setShader(new LinearGradient(0,body.top,0,body.bottom,0xff46355e,0xff241b38,Shader.TileMode.CLAMP));
        canvas.drawPath(outline,paint);
        paint.setShader(null);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setStrokeWidth(4*density);
        paint.setColor(0x528652e0);
        canvas.drawPath(outline,paint);
        paint.setStrokeWidth(1.15f*density);
        paint.setColor(0xffe8c9ff);
        canvas.drawPath(outline,paint);
    }

    @Override public void setAlpha(int alpha){}
    @Override public void setColorFilter(ColorFilter colorFilter){}
    @Override public int getOpacity(){return PixelFormat.TRANSLUCENT;}
}
