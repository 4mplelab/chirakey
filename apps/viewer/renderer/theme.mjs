export const palettes={
 light:{background:'#f5f5f2',keyFill:'#ffffff',keyStroke:'#5b6068',pressedFill:'#ffd7df',pressedStroke:'#ac1936',tap:'#202124',hold:'#165a88',shifted:'#975900',inherited:'#356b96'},
 dark:{background:'#202124',keyFill:'#3e4146',keyStroke:'#c5c8cc',pressedFill:'#a50018',pressedStroke:'#ffc8cf',tap:'#ffffff',hold:'#8ecfff',shifted:'#ffc880',inherited:'#9bcfff'}
};
export function resolvedTheme(preference,systemDark=false){return preference==='dark'||preference==='system'&&systemDark?'dark':'light';}
export function resolveStyle(raw,theme='light'){
 if(raw.paletteMode==='theme'){
  raw={...raw};for(const k of ['background','keyFill','keyStroke','pressedFill','pressedStroke','inheritedColor'])raw[k]='auto';
  for(const k of ['tap','hold','shifted'])raw[k]={...raw[k],color:'auto'};
  raw.combo={...raw.combo,fill:'auto',stroke:'auto',color:'auto'};
  raw.categoryColors=Object.fromEntries(Object.keys(raw.categoryColors||{}).map(k=>[k,'auto']));
 }
 const p=palettes[theme]||palettes.light,s={...raw};
 for(const k of ['background','keyFill','keyStroke','pressedFill','pressedStroke'])s[k]=raw[k]==='auto'?p[k]:raw[k];
 for(const k of ['tap','hold','shifted'])s[k]={...raw[k],color:raw[k].color==='auto'?p[k]:raw[k].color};
 s.inheritedColor=raw.inheritedColor==='auto'?p.inherited:raw.inheritedColor;
 // Top/bottom labels: as far from the key edge as left/right ones (the default puts the text's centre there).
 s.edgeInset=0.35;
 const colors=theme==='dark'?{normal:p.keyFill,modifier:'#3c5572',layer:'#524579',mouse:'#315e57',media:'#665036',system:'#693e47',macro:'#684e70',composite:'#345c72',none:'#303238'}:{normal:p.keyFill,modifier:'#d8e8fa',layer:'#e4dbfa',mouse:'#d7eee5',media:'#fae9ce',system:'#f5dce1',macro:'#efdbf4',composite:'#d7edf5',none:'#e5e6e8'};
 s.categoryColors=Object.fromEntries(Object.entries(raw.categoryColors||{}).map(([k,v])=>[k,v==='auto'?colors[k]:v]));
 s.combo={...raw.combo};for(const [k,v]of Object.entries({fill:theme==='dark'?'#23477b':'#d4e5ff',stroke:theme==='dark'?'#9eb8dd':'#5677a8',color:theme==='dark'?'#ffffff':'#17345c'}))if(s.combo[k]==='auto')s.combo[k]=v;
 return s;
}
// Until the first edit, entering custom starts from the current theme. Edited colors are never reseeded.
export function setPaletteMode(style,mode,theme='light'){
 const next={...style,paletteMode:mode==='custom'?'custom':'theme'};
 if(next.paletteMode!=='custom')return next;
 const seed=!style.customInitialized||style.paletteMode!=='custom'&&!style.customEdited;
 const resolved=resolveStyle({...style,paletteMode:seed?'theme':'custom'},theme);
 for(const k of ['background','keyFill','keyStroke','pressedFill','pressedStroke','inheritedColor'])next[k]=resolved[k];
 for(const k of ['tap','hold','shifted'])next[k]={...style[k],color:resolved[k].color};
 next.combo={...style.combo};for(const k of ['fill','stroke','color'])next.combo[k]=resolved.combo[k];
 next.categoryColors={...resolved.categoryColors};next.customInitialized=true;next.customEdited=style.customEdited===true;return next;
}
export {chromeColors} from '@4mplelab/keebline-render/chrome-colors';
