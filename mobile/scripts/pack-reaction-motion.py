"""Build motion-compensated in-betweens from the existing approved pose banks.

No generated characters or Blender rigs: the idle and three painted keyframes
remain exact. Flow is estimated on the registered art; premultiplied sampling
keeps the silhouette crisp and the matte free of transparent double images.
"""
import argparse
import json
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / 'mobile/assets'
OUT = ASSETS / 'reaction-motion'
QA = ROOT / 'mobile/qa/reaction-motion'
IDLE = {'seraphina':'idle.png','gothic_red':'crimson/idle.png','demon_queen':'demon-queen/idle.png'}
STEPS = 4


def ground_center(cel, queen):
    alpha = np.asarray(cel)[:,:,3] > 210
    h,w = alpha.shape
    yy,xx = np.indices(alpha.shape)
    # Estimate the leg/hip axis above the soles, not the single lowest boot.
    # Wing tips and the Queen's staff are excluded from this body reference.
    band = alpha & (yy >= h*.73) & (yy <= h*.91) & (abs(xx-w/2) < w*(.22 if queen else .30))
    ys,xs = np.nonzero(band)
    ground = alpha & (abs(xx-w/2)<w*(.22 if queen else .34))
    gy,_ = np.nonzero(ground)
    return float(np.median(xs)) if len(xs) else w/2, int(gy.max()) if len(gy) else h-1


def shift(cel, dx, dy):
    result = Image.new('RGBA',cel.size)
    result.alpha_composite(cel,(dx,dy))
    return result


def sprite_cel(path,w,h):
    source=Image.open(ROOT/'assets/sprites'/path).convert('RGBA')
    source=source.resize((round(source.width*h/source.height),h),Image.Resampling.LANCZOS)
    cel=Image.new('RGBA',(w,h));cel.alpha_composite(source,((w-source.width)//2,0))
    return cel


def idle_cel(character,w,h):
    return sprite_cel(IDLE[character],w,h)


def gray(rgba):
    alpha=rgba[:,:,3:4].astype(np.float32)/255
    rgb=rgba[:,:,:3]*alpha+126*(1-alpha)
    return cv.cvtColor(np.uint8(rgb),cv.COLOR_RGB2GRAY)


def flow_between(a,b):
    # Dense inverse motion in both directions. DIS performs well on crisp
    # character drawings, including large changes of limb position.
    flow=cv.DISOpticalFlow_create(cv.DISOPTICAL_FLOW_PRESET_MEDIUM)
    flow.setFinestScale(0)
    ga,gb=gray(a),gray(b)
    f=flow.calc(ga,gb,None);g=flow.calc(gb,ga,None)
    # Smooth noisy tracking vectors without blurring the painted pixels. The
    # limit prevents optical-flow folds in completely disoccluded regions.
    for field in (f,g):
        for i in range(2):field[:,:,i]=cv.GaussianBlur(field[:,:,i],(0,0),2.2)
        magnitude=np.linalg.norm(field,axis=-1,keepdims=True)
        field*=np.minimum(1,50/np.maximum(magnitude,1e-6))
    return f,g


def warp(pixels, flow, amount, grid):
    # Invert the forward field iteratively rather than moving every pixel by
    # a single global scale/rotation. This moves the actual painted limbs.
    m=grid-amount*flow
    for _ in range(3):
        sample=cv.remap(flow,m,None,cv.INTER_LINEAR,borderMode=cv.BORDER_REPLICATE)
        m=grid-amount*sample
    return cv.remap(pixels,m,None,cv.INTER_LINEAR,borderMode=cv.BORDER_CONSTANT,borderValue=0)


def preserve_face(field, mouth, character):
    if not mouth:return field
    x,y,w,h=mouth;hh,ww=field.shape[:2];cx=x+w*.5;cy=y-h*.8
    # A face is one solid surface. Use a single local translation for its
    # eyes/nose/mouth, with a smooth falloff into the bangs and shoulders.
    yy,xx=np.indices((hh,ww),dtype=np.float32)
    radius_x=36 if character=='demon_queen' else 40
    radius_y=34 if character=='demon_queen' else 38
    weight=np.clip(1-(np.square((xx-cx)/radius_x)+np.square((yy-cy)/radius_y)),0,1)
    inner=weight>.64
    if inner.any():
        translation=np.median(field[inner],axis=0)
        weight=np.clip(weight*2.6,0,1);weight=weight*weight*(3-2*weight)
        field=field*(1-weight[:,:,None])+translation*weight[:,:,None]
    return field.astype(np.float32)


def inbetweens(first,last,ma=None,mb=None,character='seraphina'):
    a=np.array(first);b=np.array(last)
    h,w=a.shape[:2]
    f,g=flow_between(a,b);f=preserve_face(f,ma,character);g=preserve_face(g,mb,character)
    grid=np.stack(np.meshgrid(np.arange(w,dtype=np.float32),np.arange(h,dtype=np.float32)),axis=-1)
    aa=a[:,:,3].astype(np.float32)/255;ba=b[:,:,3].astype(np.float32)/255
    ap=np.concatenate([a[:,:,:3].astype(np.float32)*aa[:,:,None],aa[:,:,None]],axis=-1)
    bp=np.concatenate([b[:,:,:3].astype(np.float32)*ba[:,:,None],ba[:,:,None]],axis=-1)
    output=[];rois=[]
    ax,ay=ground_center(first,character=='demon_queen');bx,by=ground_center(last,character=='demon_queen')
    for i in range(1,STEPS):
        t=i/STEPS
        # A single painted silhouette per cel. In large pose changes a mixed
        # correspondence can paint two hands, horns or eyes. Follow the near
        # keyframe's motion field and use its own alpha throughout instead.
        source,field,amount,roi=(ap,f,t,ma) if t<.5 else (bp,g,1-t,mb)
        sample=warp(source,field,amount,grid)
        alpha=sample[:,:,3]
        rgb=np.divide(sample[:,:,:3],np.maximum(alpha[:,:,None],1e-6))
        alpha=np.where(alpha>.95,1,alpha)
        rgba=np.concatenate([np.clip(rgb,0,255),alpha[:,:,None]*255],axis=-1).astype(np.uint8)
        rgba[rgba[:,:,3]==0]=0
        cel=Image.fromarray(rgba,'RGBA');gx,gy=ground_center(cel,character=='demon_queen')
        dx=int(np.clip(round(ax+(bx-ax)*t-gx),-8,8));dy=int(np.clip(round(ay+(by-ay)*t-gy),-8,8))
        output.append(shift(cel,dx,dy))
        if roi:
            mx,my,mw,mh=roi;cx=min(w-1,mx+mw//2);cy=min(h-1,my+mh//2)
            u,v=field[cy,cx]*amount
            mx=round(mx+u+dx);my=round(my+v+dy)
            rois.append([mx,my,mw,mh] if 0<=mx<=w-mw and 0<=my<=h-mh else None)
        else:rois.append(None)
    return output,rois


def load_bank(character,bank):
    directory=ASSETS/('reactions' if bank=='reaction' else 'touch-poses')
    meta=json.loads((directory/f'{character}.json').read_text())
    atlas=Image.open(directory/f'{character}.webp').convert('RGBA')
    w,h=meta['width'],meta['height']
    idle=idle_cel(character,w,h)
    target_x,target_y=ground_center(idle,character=='demon_queen')
    clips={}
    for i,base in enumerate(meta['frames'][:9]):
        id=base['id']
        if bank=='touch' and id in ('drag','release'): continue
        sprites=[idle];mouths=[None]
        for j in range(3):
            frame=meta['frames'][i+j*9]
            x,y=frame['x'],frame['y'];cel=atlas.crop((x,y,x+w,y+h))
            axis,ground=ground_center(cel,character=='demon_queen')
            # Correct unintentional whole-body skating. Retain the actual
            # authored lean/sway and never move a pose by a large amount.
            dx=int(np.clip(round(target_x-axis),-10,10));dy=int(np.clip(target_y-ground,-5,5))
            if j and id in ('double_tap','swipe','signature'):dx=int(dx*.55)
            sprites.append(shift(cel,dx,dy))
            roi=frame.get('mouth');mouths.append([roi[0]+dx,roi[1]+dy,roi[2],roi[3]] if roi else None)
        clips[id]=(sprites,mouths)
    if character=='demon_queen' and bank=='reaction':
        poses=[idle];mouths=[None]
        for n in range(3):
            src=Image.open(ROOT/f'assets/sprites/demon-queen/staffStamp_{n}.png').convert('RGBA')
            src=src.resize((round(src.width*h/src.height),h),Image.Resampling.LANCZOS)
            cel=Image.new('RGBA',(w,h));cel.alpha_composite(src,((w-src.width)//2,0))
            axis,ground=ground_center(cel,True)
            poses.append(shift(cel,int(np.clip(round(target_x-axis),-8,8)),int(np.clip(target_y-ground,-5,5))))
            mouths.append(None)
        clips['staff_slam']=(poses+[idle],mouths+[None])
    return meta,clips


def reuse_greeting(character, touch_meta, preview_only):
    """Use the Activities wave for the tap, including the three-pose fallback."""
    w,h=touch_meta['width'],touch_meta['height']
    manifest=json.loads((OUT/character/'reaction.json').read_text())
    assert (manifest['width'],manifest['height'])==(w,h)
    descriptor=manifest['clips']['greeting']
    columns=descriptor['columns']
    with Image.open(ROOT/'mobile'/descriptor['path']) as packed:
        frames=[packed.crop((i%columns*w,i//columns*h,(i%columns+1)*w,(i//columns+1)*h)).convert('RGBA')
                for i in range(descriptor['count'])]
    if not preview_only:
        touch_path=ASSETS/'touch-poses'/f'{character}.webp'
        reaction_path=ASSETS/'reactions'/f'{character}.webp'
        reaction_meta=json.loads(reaction_path.with_suffix('.json').read_text())
        greeting={frame['phase']:frame for frame in reaction_meta['frames'] if frame['id']=='greeting'}
        with Image.open(touch_path) as source:
            touch_atlas=source.convert('RGBA')
        with Image.open(reaction_path) as source:
            for frame in touch_meta['frames']:
                if frame['id']!='tap':continue
                original=greeting[frame['phase']]
                x,y=original['x'],original['y']
                touch_atlas.paste(source.crop((x,y,x+w,y+h)).convert('RGBA'),(frame['x'],frame['y']))
                frame['mouth']=original['mouth']
        touch_atlas.save(touch_path,'WEBP',lossless=True,method=3)
        touch_path.with_suffix('.json').write_text(json.dumps(touch_meta,separators=(',',':')),encoding='utf-8')
    return frames,descriptor


def build(character,bank,only=None,preview_only=False):
    meta,clips=load_bank(character,bank);w,h=meta['width'],meta['height']
    dst=OUT/character;dst.mkdir(parents=True,exist_ok=True);QA.mkdir(parents=True,exist_ok=True)
    index={};names=[id for id in clips if not only or id==only]
    preview=Image.new('RGB',((17 if 'staff_slam' in names else 13)*105,len(names)*150),'#302d37');draw=ImageDraw.Draw(preview)
    for row,id in enumerate(names):
        keys,mouths=clips[id];frames=[keys[0]];rois=[mouths[0]]
        shared_greeting=character=='seraphina' and bank=='touch' and id=='tap'
        if shared_greeting:
            frames,index[id]=reuse_greeting(character,meta,preview_only)
        for phase in range(0 if shared_greeting else len(keys)-1):
            ma,mb=mouths[phase:phase+2]
            tween,regions=inbetweens(keys[phase],keys[phase+1],ma,mb,character)
            frames.extend(tween);frames.append(keys[phase+1]);rois.extend(regions)
            rois.append(mb)
        cols=4;atlas=Image.new('RGBA',(w*cols,h*((len(frames)+cols-1)//cols)))
        for n,frame in enumerate(frames):
            atlas.alpha_composite(frame,(n%cols*w,n//cols*h))
            pic=frame.copy();pic.thumbnail((101,133));preview.paste(pic,(n*105+(105-pic.width)//2,row*150+15),pic)
            draw.text((n*105+3,row*150+2),id if n==0 else str(n),fill='white')
        if not preview_only and not shared_greeting:
            filename=f'{bank}-{id}.webp';atlas.save(dst/filename,'WEBP',quality=93,alpha_quality=100,method=3)
            index[id]={'path':f'assets/reaction-motion/{character}/{filename}','columns':cols,'count':len(frames),'mouths':rois,'forward':id=='staff_slam'}
        print(character,bank,id,flush=True)
    preview.save(QA/f'{character}-{bank}{"-"+only if only else ""}.png')
    if not preview_only:
        manifest=dst/f'{bank}.json'
        if only and manifest.exists():index={**json.loads(manifest.read_text())['clips'],**index}
        manifest.write_text(json.dumps({'character':character,'bank':bank,'width':w,'height':h,'steps':STEPS,'clips':index},separators=(',',':')),encoding='utf-8')


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--character',choices=list(IDLE));p.add_argument('--bank',choices=['reaction','touch']);p.add_argument('--id');p.add_argument('--preview-only',action='store_true');args=p.parse_args()
    for character in ([args.character] if args.character else IDLE):
        for bank in ([args.bank] if args.bank else ['reaction','touch']):build(character,bank,args.id,args.preview_only)
