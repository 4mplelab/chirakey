/**
 * The string literals of a JavaScript or Rust source, without its comments. Every interpolated value is `{}`, so a
 * message can be compared with a catalog entry whatever its placeholders are called.
 */
export function stringLiterals(source,rust=false){
 const found=[];let i=0,line=1,last='';
 const step=()=>{if(source[i]==='\n')line++;i++;};
 const until=end=>{while(i<source.length&&!source.startsWith(end,i))step();for(const _ of end)step();};
 const escaped=()=>{
  step();const c=source[i];
  // Rust: a backslash at the end of a line joins it with the next one.
  if(rust&&c==='\n'){while(/\s/.test(source[i]))step();return'';}
  step();return c==='n'?'\n':c==='t'?'\t':c;
 };
 function quoted(quote){
  const at=line;let text='';step();
  while(i<source.length&&source[i]!==quote){
   if(source[i]==='\\')text+=escaped();
   else if(quote==='`'&&source.startsWith('${',i)){step();step();code('}');text+='{}';}
   else{text+=source[i];step();}
  }
  step();found.push({line:at,text:rust?text.replace(/\{\w*(:[^{}]*)?\}/g,'{}'):text});
 }
 function code(end){
  for(let depth=0;i<source.length;){
   const c=source[i];
   if(source.startsWith('//',i)){until('\n');continue;}
   if(source.startsWith('/*',i)){until('*/');continue;}
   if(rust&&/^r#*"/.test(source.slice(i,i+4))&&!/\w/.test(source[i-1]||'')){
    const hashes=/^r(#*)"/.exec(source.slice(i,i+4))[1],at=line,start=i+hashes.length+2;until(`"${hashes}`);found.push({line:at,text:source.slice(start,i-hashes.length-1)});last='"';continue;
   }
   // Rust: 'a' is a character, 'a without the closing quote a lifetime.
   if(rust&&c==="'"){const char=/^'(\\.[^']*|[^\\'])'/u.exec(source.slice(i,i+12));for(let n=char?char[0].length:1;n;n--)step();last=c;continue;}
   if(c==='"'||(!rust&&(c==="'"||c==='`'))){quoted(c);last=c;continue;}
   if(!rust&&c==='/'&&!/[\w)\]'"`]/.test(last)){
    for(let set=false;step(),source[i]!=='/'||set;){if(source[i]==='\\')step();else if(source[i]==='[')set=true;else if(source[i]===']')set=false;}
    step();last='/';continue;
   }
   if(c==='{')depth++;
   if(c==='}'){if(end==='}'&&!depth){step();return;}depth--;}
   if(!/\s/.test(c))last=c;step();
  }
 }
 code();return found;
}
