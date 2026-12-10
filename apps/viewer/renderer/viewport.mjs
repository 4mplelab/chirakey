const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
export function viewportBox(bounds,view){
 const zoom=clamp(view.zoom,1,5),width=bounds.width/zoom,height=bounds.height/zoom;
 return{x:bounds.x+(bounds.width-width)*clamp(view.x,0,1),y:bounds.y+(bounds.height-height)*clamp(view.y,0,1),width,height};
}
export function zoomAt(bounds,view,factor,px=.5,py=.5){
 const old=viewportBox(bounds,view),zoom=clamp(view.zoom*factor,1,5),width=bounds.width/zoom,height=bounds.height/zoom;
 return{zoom,x:zoom===1?.5:clamp((old.x+old.width*px-width*px-bounds.x)/(bounds.width-width),0,1),y:zoom===1?.5:clamp((old.y+old.height*py-height*py-bounds.y)/(bounds.height-height),0,1)};
}
export function panBy(bounds,view,dx,dy){const b=viewportBox(bounds,view);return{...view,x:b.width===bounds.width?.5:clamp(view.x-dx/(bounds.width-b.width),0,1),y:b.height===bounds.height?.5:clamp(view.y-dy/(bounds.height-b.height),0,1)};}
