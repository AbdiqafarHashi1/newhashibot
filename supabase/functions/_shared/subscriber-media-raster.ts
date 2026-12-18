/** Small, deterministic RGB renderer. All artwork and licensed glyphs are local. */
import {mediaDisplayGlyph,type MediaFontWeight} from './subscriber-media-display-font.ts';

export type MediaColor = readonly [number,number,number];
export const MEDIA_COLORS = {
  navy:[5,13,26], panel:[12,24,39], white:[248,246,235], muted:[153,170,185],
  gold:[223,184,102], paleGold:[255,232,164], green:[116,237,174], red:[255,102,113],
} satisfies Record<string,MediaColor>;
const safeText=(value:string)=>value.replace(/[–—]/g,'-').replace(/•/g,'·').replace(/[^\x20-\x7e\u00b7]/g,'?');
const glyphCache=new Map<string,ReturnType<typeof scaledGlyph>>();
function scaledGlyph(char:string,size:number,weight:MediaFontWeight) {
  const raw=mediaDisplayGlyph(char,weight),ratio=size/raw.capHeight;
  const width=Math.ceil(raw.width*ratio),height=Math.ceil(raw.height*ratio),alpha=new Uint8Array(width*height);
  const sample=(x:number,y:number)=>{
    const xx=Math.floor(x),yy=Math.floor(y),fx=x-xx,fy=y-yy;
    const get=(a:number,b:number)=>a<0||b<0||a>=raw.width||b>=raw.height?0:raw.alpha[b*raw.width+a];
    return get(xx,yy)*(1-fx)*(1-fy)+get(xx+1,yy)*fx*(1-fy)+get(xx,yy+1)*(1-fx)*fy+get(xx+1,yy+1)*fx*fy;
  };
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    let sum=0;for(const dy of [.25,.75])for(const dx of [.25,.75])sum+=sample((x+dx)/ratio-.5,(y+dy)/ratio-.5);
    alpha[y*width+x]=Math.round(sum/4);
  }
  return {width,height,alpha,left:Math.round(raw.left*ratio),top:Math.round(raw.top*ratio),advance:raw.advance*ratio};
}
function glyphAt(char:string,size:number,weight:MediaFontWeight) {
  const key=weight+':'+size+':'+char;let result=glyphCache.get(key);
  if(!result){result=scaledGlyph(char,size,weight);if(glyphCache.size>=384)glyphCache.delete(glyphCache.keys().next().value!);glyphCache.set(key,result);}return result;
}

export class MediaRaster {
  readonly pixels:Uint8Array;
  constructor(readonly width:number,readonly height:number,accent:MediaColor) {
    this.pixels=new Uint8Array(width*height*3);
    // Smooth navy shading and quiet event-color light. No synthetic market trace is drawn.
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const glow=Math.max(0,1-((x-width*.53)/(width*.64))**2-((y-height*.42)/(height*.49))**2);
      const edge=Math.max(0,1-((x-width*.97)/(width*.4))**2-((y-height*.03)/(height*.42))**2);
      const sweep=height-23-88*((x-width/2)/(width/2))**2;
      const goldLine=Math.max(0,1.4-Math.abs(y-sweep))*0.54;
      const at=(y*width+x)*3;
      for(let c=0;c<3;c++)this.pixels[at+c]=Math.round(Math.min(255,MEDIA_COLORS.navy[c]+accent[c]*(glow*.055+edge*.035)+MEDIA_COLORS.gold[c]*goldLine));
    }
  }
  blend(x:number,y:number,color:MediaColor,alpha=1) {
    if(x<0||y<0||x>=this.width||y>=this.height||alpha<=0)return;
    const at=(y*this.width+x)*3,a=Math.min(1,alpha);
    for(let c=0;c<3;c++)this.pixels[at+c]=Math.round(this.pixels[at+c]*(1-a)+color[c]*a);
  }
  rect(x:number,y:number,width:number,height:number,color:MediaColor,opacity=1) {
    for(let yy=Math.max(0,Math.round(y));yy<Math.min(this.height,Math.round(y+height));yy++)
      for(let xx=Math.max(0,Math.round(x));xx<Math.min(this.width,Math.round(x+width));xx++)this.blend(xx,yy,color,opacity);
  }
  roundRect(x:number,y:number,width:number,height:number,radius:number,color:MediaColor,opacity=1) {
    for(let yy=Math.max(0,Math.floor(y));yy<Math.min(this.height,Math.ceil(y+height));yy++)
      for(let xx=Math.max(0,Math.floor(x));xx<Math.min(this.width,Math.ceil(x+width));xx++){
        const dx=Math.max(x+radius-(xx+.5),0,(xx+.5)-(x+width-radius));
        const dy=Math.max(y+radius-(yy+.5),0,(yy+.5)-(y+height-radius));
        this.blend(xx,yy,color,Math.max(0,Math.min(1,radius+.5-Math.hypot(dx,dy)))*opacity);
      }
  }
  line(x1:number,y1:number,x2:number,y2:number,width:number,color:MediaColor,opacity=1) {
    const dx=x2-x1,dy=y2-y1,len=dx*dx+dy*dy,radius=width/2;
    for(let y=Math.max(0,Math.floor(Math.min(y1,y2)-radius-1));y<Math.min(this.height,Math.ceil(Math.max(y1,y2)+radius+1));y++)
      for(let x=Math.max(0,Math.floor(Math.min(x1,x2)-radius-1));x<Math.min(this.width,Math.ceil(Math.max(x1,x2)+radius+1));x++){
        const t=len?Math.max(0,Math.min(1,((x+.5-x1)*dx+(y+.5-y1)*dy)/len)):0;
        this.blend(x,y,color,Math.max(0,Math.min(1,radius+.5-Math.hypot(x+.5-x1-t*dx,y+.5-y1-t*dy)))*opacity);
      }
  }
  ring(cx:number,cy:number,radius:number,width:number,color:MediaColor) {
    for(let y=Math.max(0,Math.floor(cy-radius-width));y<Math.min(this.height,Math.ceil(cy+radius+width));y++)
      for(let x=Math.max(0,Math.floor(cx-radius-width));x<Math.min(this.width,Math.ceil(cx+radius+width));x++)
        this.blend(x,y,color,Math.max(0,Math.min(1,width/2+.5-Math.abs(Math.hypot(x+.5-cx,y+.5-cy)-radius))));
  }
  polygon(points:readonly (readonly [number,number])[],color:MediaColor,opacity=1) {
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    const inside=(x:number,y:number)=>{
      let result=false;for(let i=0,j=points.length-1;i<points.length;j=i++){
        const a=points[i],b=points[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])result=!result;
      }return result;
    };
    for(let y=Math.max(0,Math.floor(Math.min(...ys)));y<Math.min(this.height,Math.ceil(Math.max(...ys)));y++)
      for(let x=Math.max(0,Math.floor(Math.min(...xs)));x<Math.min(this.width,Math.ceil(Math.max(...xs)));x++){
        let covered=0;for(const oy of [.25,.75])for(const ox of [.25,.75])if(inside(x+ox,y+oy))covered++;
        this.blend(x,y,color,covered/4*opacity);
      }
  }
  measure(value:string,size:number,weight:MediaFontWeight='regular',tracking=0) {
    const chars=[...safeText(value)];
    // Fitting a long symbol needs metrics only; do not rasterize every rejected font size.
    return chars.reduce((width,char)=>{const glyph=mediaDisplayGlyph(char,weight);return width+glyph.advance*size/glyph.capHeight;},0)+Math.max(0,chars.length-1)*tracking;
  }
  fit(value:string,width:number,preferred:number,weight:MediaFontWeight='regular',tracking=0) {
    let size=preferred;while(size>8&&this.measure(value,size,weight,tracking)>width)size--;
    if(this.measure(value,size,weight,tracking)>width)throw Error('MEDIA_TEXT_OVERFLOW');return size;
  }
  text(value:string,x:number,y:number,size:number,color:MediaColor,weight:MediaFontWeight='regular',tracking=0,maxWidth=this.width-x) {
    const safe=safeText(value);if(this.measure(safe,size,weight,tracking)>maxWidth+.01)throw Error('MEDIA_TEXT_OVERFLOW');let xx=x;
    for(const char of safe){const glyph=glyphAt(char,size,weight);
      for(let gy=0;gy<glyph.height;gy++)for(let gx=0;gx<glyph.width;gx++)
        this.blend(Math.round(xx)+glyph.left+gx,Math.round(y)+glyph.top+gy,color,glyph.alpha[gy*glyph.width+gx]/255);
      xx+=glyph.advance+tracking;
    }
  }
  center(value:string,y:number,size:number,color:MediaColor,weight:MediaFontWeight='regular',tracking=0,maxWidth=this.width-112) {
    const fitted=this.fit(value,maxWidth,size,weight,tracking);this.text(value,(this.width-this.measure(value,fitted,weight,tracking))/2,y,fitted,color,weight,tracking,maxWidth);
  }
  goldRule(x:number,y:number,width:number,opacity=1) {
    for(let xx=0;xx<width;xx++)this.rect(x+xx,y,1,2,MEDIA_COLORS.gold,Math.min(1,xx/48,(width-xx)/48)*opacity);
  }
}

/** Original public/icons/icon.svg shield and lightning geometry, with the approved gold palette. */
export function drawHashibotLogo(r:MediaRaster,x:number,y:number,height:number) {
  const scale=height/300,point=(a:number,b:number):[number,number]=>[x+(a-128)*scale,y+(b-96)*scale];
  const shield=[[256,96],[384,168],[384,320],[256,396],[128,320],[128,168]].map(p=>point(p[0],p[1]));
  r.polygon(shield,MEDIA_COLORS.panel);
  for(let i=0;i<shield.length;i++)r.line(...shield[i],...shield[(i+1)%shield.length],2.5,MEDIA_COLORS.gold);
  r.polygon([[276,140],[184,272],[244,272],[224,372],[328,236],[268,236]].map(p=>point(p[0],p[1])),MEDIA_COLORS.gold);
  r.polygon([[276,140],[232,236],[268,236],[224,372],[236,296],[184,272]].map(p=>point(p[0],p[1])),MEDIA_COLORS.paleGold,.7);
}

const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes:Uint8Array) {let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0;}
function concat(parts:Uint8Array[]) {const out=new Uint8Array(parts.reduce((sum,x)=>sum+x.length,0));let offset=0;for(const part of parts){out.set(part,offset);offset+=part.length;}return out;}
function chunk(type:string,data:Uint8Array) {
  const out=new Uint8Array(data.length+12),view=new DataView(out.buffer);view.setUint32(0,data.length);out.set(new TextEncoder().encode(type),4);out.set(data,8);view.setUint32(data.length+8,crc32(out.subarray(4,data.length+8)));return out;
}
export async function encodeMediaPng(r:MediaRaster):Promise<Uint8Array> {
  const stride=r.width*3,scanlines=new Uint8Array((stride+1)*r.height);
  for(let y=0;y<r.height;y++)scanlines.set(r.pixels.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);
  const compressed=new Uint8Array(await new Response(new Blob([scanlines]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr=new Uint8Array(13),view=new DataView(ihdr.buffer);view.setUint32(0,r.width);view.setUint32(4,r.height);ihdr[8]=8;ihdr[9]=2;
  return concat([new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',compressed),chunk('IEND',new Uint8Array())]);
}
