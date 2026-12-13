"""Build the tiny glyph atlas once. Pillow is a development-only tool; Edge has no font dependency.

Usage: python3 scripts/generate-subscriber-media-font.py [path/to/DejaVuSans.ttf]
The font's redistribution notice is in subscriber-media-font.LICENSE.txt.
"""
import base64
import hashlib
import json
from pathlib import Path
import sys
from PIL import Image, ImageDraw, ImageFont

font_path = Path(sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
font = ImageFont.truetype(str(font_path), 64)
cap_top, cap_bottom = font.getbbox('H')[1::2]
data = {}
for char in (chr(i) for i in range(32, 127)):
    left, top, right, bottom = font.getbbox(char)
    width, height = right-left, bottom-top
    image = Image.new('L', (max(1,width), max(1,height)))
    ImageDraw.Draw(image).text((-left,-top), char, font=font, fill=255)
    # Four-bit coverage and short runs keep the bundled atlas small without jagged binary edges.
    coverage = [round(value/17) for value in image.tobytes()] if width and height else []
    encoded = []
    at = 0
    while at < len(coverage):
        count = 1
        while count < 16 and at+count < len(coverage) and coverage[at+count] == coverage[at]:
            count += 1
        encoded.append(((count-1)<<4)|coverage[at])
        at += count
    data[char] = [width,height,left,top-cap_top,round(font.getlength(char),4),base64.b64encode(bytes(encoded)).decode()]

target = Path(__file__).resolve().parents[1]/'supabase/functions/_shared/subscriber-media-font.ts'
target.write_text('''/** Generated DejaVu Sans coverage atlas. See subscriber-media-font.LICENSE.txt.
 * Rebuild with scripts/generate-subscriber-media-font.py; no runtime font/network dependency.
 * Source font SHA-256: '''+hashlib.sha256(font_path.read_bytes()).hexdigest()+'''
 */
export const MEDIA_FONT_CAP_HEIGHT = '''+str(cap_bottom-cap_top)+''';
const atlas: Record<string,[number,number,number,number,number,string]> = '''+json.dumps(data,separators=(',',':'))+''';
export interface MediaGlyph { width:number;height:number;left:number;top:number;advance:number;alpha:Uint8Array }
const cache=new Map<string,MediaGlyph>();
export function mediaGlyph(char:string):MediaGlyph {
 const key=atlas[char]?char:'?',prior=cache.get(key);if(prior)return prior;
 const [width,height,left,top,advance,encoded]=atlas[key],alpha=new Uint8Array(width*height);let at=0;
 for(const byte of atob(encoded)){const value=byte.charCodeAt(0),count=(value>>>4)+1;alpha.fill((value&15)*17,at,at+count);at+=count;}
 if(at!==alpha.length)throw Error('MEDIA_FONT_ATLAS_INVALID');
 const result={width,height,left,top,advance,alpha};cache.set(key,result);return result;
}
''')
print(f'{target}: {target.stat().st_size} bytes; font sha256 {hashlib.sha256(font_path.read_bytes()).hexdigest()}')
