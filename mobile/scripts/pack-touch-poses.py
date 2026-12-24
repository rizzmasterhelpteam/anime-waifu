"""Normalize the approved, generated touch sprites. Reuse the expression packer's
alpha extraction and ground registration; the output is a new animation bank.
"""
import json
import runpy
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT=Path(__file__).resolve().parents[2]
shared=runpy.run_path(str(Path(__file__).with_name('pack-reaction-poses.py')))
extract,feet_anchor=shared['extract'],shared['feet_anchor']
register_cell,pose_height=shared['register_cell'],shared['pose_height']
INPUT=ROOT/'design/android-touch-poses'
OUTPUT=ROOT/'mobile/assets/touch-poses'
QA=ROOT/'mobile/qa/touch'
H=450
IDS=['tap','head_pat','hand_tap','double_tap','hold','repeated_taps','swipe','drag','release']
SPECS={
 'seraphina':('idle.png',345,[
  [(241,125),(641,125),(1046,125),(240,535),(643,535),(1048,537),(244,939),(648,938),(1049,939)],
  [(186,147),(510,148),(834,150),(184,638),(504,643),(834,643),(183,1132),(517,1138),(844,1137)],
  [(249,125),(637,129),(1025,127),(250,520),(623,526),(1021,534),(249,917),(625,921),(1025,927)],
 ]),
 'gothic_red':('crimson/idle.png',345,[
  [(191,160),(541,164),(883,158),(185,637),(540,618),(892,624),(190,1074),(550,1067),(891,1075)],
  [(198,157),(550,158),(887,157),(195,616),(532,620),(882,612),(191,1047),(553,1043),(887,1043)],
  [(233,137),(629,138),(1015,138),(239,521),(629,547),(1013,534),(244,915),(635,913),(1019,912)],
 ]),
 'demon_queen':('demon-queen/idle.png',495,[
  [(197,169),(596,176),(973,171),(210,585),(599,570),(980,601),(222,1008),(596,1015),(981,984)],
  [(235,140),(655,168),(1062,167),(252,554),(660,550),(1070,574),(267,930),(652,940),(1060,912)],
  [(212,145),(606,181),(961,173),(229,581),(599,569),(969,605),(258,993),(589,1007),(973,968)],
 ]),
}
# The raised hand is an explicit hit zone in the most recognizable wave/high
# five drawings. Other standing poses use the renderer's original anatomy map.
HANDS={
 'seraphina':{18:[(197,151,32,38),(302,250,26,30)],19:[(563,78,35,38)],20:[(1090,143,60,56),(959,238,31,32)]},
 'gothic_red':{18:[(152,151,55,56),(322,151,53,55)],19:[(698,96,34,42)],20:[(926,143,70,68),(1071,195,35,37)]},
 'demon_queen':{19:[(534,116,42,50)],20:[(870,195,78,76),(1043,224,34,42)],23:[(884,660,65,63),(1060,630,33,45)]},
}

def pack(character,spec):
 idle_path,w,mouths=spec
 seed=np.array(Image.open(ROOT/'assets/sprites'/idle_path).convert('RGBA'))
 core=seed[:,:,3]>215
 sx,sy=feet_anchor(core,character=='demon_queen')
 goal=(np.ptp(np.where(core)[0])+1)*H/600
 target_x=w/2+(sx-230)*H/600;target_y=sy*H/600
 atlas=Image.new('RGBA',(w*3,H*9));frames=[]
 for j,phase in enumerate(['prep','entry','peak']):
  sprites=extract(INPUT/f'{character}-{phase}.png')
  for i,(sprite,mask,x0,y0,_) in enumerate(sprites):
   cel,row_scale,dx,dy=register_cell(sprite,mask,w,goal,target_x,target_y,
     pose_height(character,'touch',IDS[i],j),character=='demon_queen')
   x=i%3*w;y=(j*3+i//3)*H;atlas.alpha_composite(cel,(x,y))
   def map_roi(cx,cy,rw,rh):
    px=round(dx+(cx-x0)*row_scale);py=round(dy+(cy-y0)*row_scale)
    rw,rh=round(rw*row_scale),round(rh*row_scale)
    box=[px-rw//2,py-rh//2,rw,rh]
    if not(0<=box[0] and 0<=box[1] and box[0]+rw<=w and box[1]+rh<=H):return None
    return box
   mouth=map_roi(*mouths[j][i],28,20) if mouths[j][i] else None
   hands=[b for b in (map_roi(*p) for p in HANDS.get(character,{}).get(j*9+i,[])) if b]
   frames.append({'x':x,'y':y,'id':IDS[i],'phase':phase,'mouth':mouth,'hands':hands})
 OUTPUT.mkdir(parents=True,exist_ok=True);QA.mkdir(parents=True,exist_ok=True)
 atlas.save(OUTPUT/f'{character}.webp','WEBP',quality=94,alpha_quality=100,method=5)
 (OUTPUT/f'{character}.json').write_text(json.dumps({'character':character,'width':w,'height':H,'registered':True,'frames':frames},separators=(',',':')),encoding='utf8')
 preview=Image.new('RGB',(4*220,9*244),'#34303b');draw=ImageDraw.Draw(preview)
 roi_preview=Image.new('RGB',(3*180,9*100),'#34303b');rd=ImageDraw.Draw(roi_preview)
 for i in range(9):
  idle=Image.open(ROOT/'assets/sprites'/idle_path).convert('RGBA')
  if character=='demon_queen':
   wide=Image.new('RGBA',(660,600));wide.alpha_composite(idle,(100,0));idle=wide
  idle.thumbnail((215,220));preview.paste(idle,((220-idle.width)//2,i*244+20),idle);draw.text((4,i*244+3),IDS[i],fill='white')
  for j in range(3):
   f=frames[i+j*9];cel=atlas.crop((f['x'],f['y'],f['x']+w,f['y']+H))
   thumb=cel.copy();thumb.thumbnail((215,220));preview.paste(thumb,((j+1)*220+(220-thumb.width)//2,i*244+20),thumb);draw.text(((j+1)*220+6,i*244+3),f['phase'],fill='white')
   if f['mouth']:
    mx,my,mw,mh=f['mouth'];piece=cel.crop((mx-20,my-20,mx+mw+20,my+mh+20));xx=j*180+(180-piece.width)//2;yy=i*100
    roi_preview.paste(piece,(xx,yy),piece);rd.rectangle((xx+20,yy+20,xx+20+mw,yy+20+mh),outline='#00ffac')
 preview.save(QA/f'{character}-preview.png');roi_preview.save(QA/f'{character}-mouths.png')
 print(character,atlas.size,(OUTPUT/f'{character}.webp').stat().st_size)

if __name__=='__main__':
 for character,spec in SPECS.items():pack(character,spec)
