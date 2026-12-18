"""Bundle licensed Inter coverage masks for deterministic result cards.

Pillow is used only at build time. Edge Functions load small immutable masks,
not font engines, native modules, network fonts or image services.

Usage: python3 scripts/generate-subscriber-media-display-font.py [Inter/font/directory]
The directory must contain Inter_400Regular.ttf, Inter_700Bold.ttf and OFL.txt.
"""
import base64
import hashlib
import json
from pathlib import Path
import sys

from PIL import Image, ImageDraw, ImageFont

font_root = Path(sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/truetype/artifacts/inter')
target_root = Path(__file__).resolve().parents[1] / 'supabase/functions/_shared'
faces = {}
hashes = {}
for weight, filename, size in [('regular', 'Inter_400Regular.ttf', 96), ('bold', 'Inter_700Bold.ttf', 192)]:
    font_path = font_root / filename
    hashes[weight] = hashlib.sha256(font_path.read_bytes()).hexdigest()
    font = ImageFont.truetype(str(font_path), size)
    cap_top, cap_bottom = font.getbbox('H')[1::2]
    glyphs = {}
    for char in [*(chr(i) for i in range(32, 127)), '·']:
        left, top, right, bottom = font.getbbox(char)
        width, height = right - left, bottom - top
        image = Image.new('L', (max(1, width), max(1, height)))
        ImageDraw.Draw(image).text((-left, -top), char, font=font, fill=255)
        coverage = [round(value / 17) for value in image.tobytes()] if width and height else []
        encoded = []
        at = 0
        while at < len(coverage):
            count = 1
            while count < 16 and at + count < len(coverage) and coverage[at + count] == coverage[at]:
                count += 1
            encoded.append(((count - 1) << 4) | coverage[at])
            at += count
        glyphs[char] = [width, height, left, top - cap_top, round(font.getlength(char), 4), base64.b64encode(bytes(encoded)).decode()]
    faces[weight] = {'capHeight': cap_bottom - cap_top, 'glyphs': glyphs}

target = target_root / 'subscriber-media-display-font.ts'
target.write_text('''/** Generated Inter antialiased coverage atlas. License: subscriber-media-display-font.LICENSE.txt.
 * Rebuild: python3 scripts/generate-subscriber-media-display-font.py [font-directory].
 * Source SHA-256: ''' + json.dumps(hashes, separators=(',', ':')) + '''
 * No runtime font, network, native image engine or model dependency.
 */
export type MediaFontWeight = 'regular'|'bold';
type Atlas = {capHeight:number;glyphs:Record<string,[number,number,number,number,number,string]>};
const faces:Record<MediaFontWeight,Atlas> = ''' + json.dumps(faces, separators=(',', ':')) + ''';
export interface MediaDisplayGlyph {width:number;height:number;left:number;top:number;advance:number;capHeight:number;alpha:Uint8Array}
const cache=new Map<string,MediaDisplayGlyph>();
export function mediaDisplayGlyph(char:string,weight:MediaFontWeight='regular'):MediaDisplayGlyph {
 const face=faces[weight],key=face.glyphs[char]?char:'?',cacheKey=weight+':'+key,prior=cache.get(cacheKey);if(prior)return prior;
 const [width,height,left,top,advance,encoded]=face.glyphs[key],alpha=new Uint8Array(width*height);let at=0;
 for(const byte of atob(encoded)){const value=byte.charCodeAt(0),count=(value>>>4)+1;if(at+count>alpha.length)throw Error('MEDIA_FONT_ATLAS_INVALID');alpha.fill((value&15)*17,at,at+count);at+=count;}
 if(at!==alpha.length)throw Error('MEDIA_FONT_ATLAS_INVALID');
 const result={width,height,left,top,advance,capHeight:face.capHeight,alpha};cache.set(cacheKey,result);return result;
}
''')
(target_root / 'subscriber-media-display-font.LICENSE.txt').write_text((font_root / 'OFL.txt').read_text())
print(f'{target.name}: {target.stat().st_size:,} bytes; faces {hashes}')
