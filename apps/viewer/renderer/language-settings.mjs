import {currentLanguage,errorText,onLanguageChange,setLanguage} from './i18n-runtime.mjs';
const field=document.querySelector('#app-language'),status=document.querySelector('#language-status');
const show=()=>{field.value=currentLanguage().preference;};
onLanguageChange(show);show();
field.addEventListener('change',async()=>{field.disabled=true;try{await setLanguage(field.value);status.textContent='';}catch(error){status.textContent=errorText(error);show();}finally{field.disabled=false;}});
