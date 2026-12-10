import {onThemeChange,setAppTheme} from './theme-runtime.mjs';
const field=document.querySelector('#app-theme'),status=document.querySelector('#theme-status');
onThemeChange(value=>{field.value=value.preference;});
field.addEventListener('change',async()=>{field.disabled=true;try{await setAppTheme(field.value);status.textContent='';}catch(error){status.textContent=String(error.message||error);}finally{field.disabled=false;}});
