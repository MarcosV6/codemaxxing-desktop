// Palette values remain the creative source of truth. The semantic foregrounds
// are corrected only when necessary for readable content on real surfaces.
type RGB=[number,number,number]
function parse(value:string):RGB|null{
 const match=/^#([0-9a-f]{6})$/i.exec(value)
 return match?[0,2,4].map(i=>parseInt(match[1].slice(i,i+2),16)) as RGB:null
}
function toHex(rgb:RGB):string{return '#'+rgb.map(n=>Math.round(n).toString(16).padStart(2,'0')).join('')}
function l(rgb:RGB):number{
 const a=rgb.map(v=>{const s=v/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4})
 return a[0]*.2126+a[1]*.7152+a[2]*.0722
}
export function contrastRatio(a:string,b:string):number{
 const x=parse(a),y=parse(b)
 if(!x||!y)return 0
 const [lo,hi]=[l(x),l(y)].sort((m,n)=>m-n)
 return (hi+.05)/(lo+.05)
}
export function mixHex(a:string,b:string,amount:number):string{
 const x=parse(a),y=parse(b)
 if(!x||!y)return a
 return toHex(x.map((n,i)=>n+(y[i]-n)*amount) as RGB)
}
export function readableForeground(foreground:string,backgrounds:string[],target=4.5):string{
 if(!parse(foreground)||backgrounds.some(v=>!parse(v)))return foreground
 const meets=(color:string)=>backgrounds.every(bg=>contrastRatio(color,bg)>=target)
 if(meets(foreground))return foreground
 for(let step=1;step<=100;step++){
  const white=mixHex(foreground,'#ffffff',step/100),black=mixHex(foreground,'#000000',step/100)
  if(meets(white))return white
  if(meets(black))return black
 }
 return ['#ffffff','#000000'].sort((x,y)=>Math.min(...backgrounds.map(b=>contrastRatio(y,b)))-Math.min(...backgrounds.map(b=>contrastRatio(x,b))))[0]
}
export function accentForeground(accent:string,preferred:string):string{
 return readableForeground(preferred,[accent])
}
