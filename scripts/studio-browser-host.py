#!/usr/bin/env python3
"""Install only the selected browser's per-user Native Messaging host registration."""
import argparse,base64,hashlib,json,os,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
HOST='works.simplelab.keymap_viewer.studio_bridge'
def extension_id():
 key=base64.b64decode(json.loads((ROOT/'extensions/studio-handoff/manifest.json').read_text(encoding='utf-8'))['key'])
 return ''.join(chr(ord('a')+int(c,16)) for c in hashlib.sha256(key).hexdigest()[:32])
def destination(browser,home=Path.home(),platform=sys.platform):
 if platform=='darwin':
  parent={'chrome':'Google/Chrome','vivaldi':'Vivaldi','edge':'Microsoft Edge'}[browser]
  return home/'Library/Application Support'/parent/'NativeMessagingHosts'/(HOST+'.json')
 if platform=='win32':return home/'AppData/Local/Chirakey/Browser'/browser/(HOST+'.json')
 parent={'chrome':'google-chrome','vivaldi':'vivaldi','edge':'microsoft-edge'}[browser]
 return Path(os.environ.get('XDG_CONFIG_HOME',str(home/'.config')))/parent/'NativeMessagingHosts'/(HOST+'.json')
def main():
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('action',choices=['plan','install','uninstall']);parser.add_argument('--browser',choices=['chrome','vivaldi','edge'],required=True);parser.add_argument('--app',type=Path)
 args=parser.parse_args();dest=destination(args.browser)
 # Other hosts in the directory are never read or changed.
 if args.action=='uninstall':
  if dest.exists():dest.unlink()
  if sys.platform=='win32':
   import winreg
   vendor={'chrome':'Google\\Chrome','vivaldi':'Vivaldi','edge':'Microsoft\\Edge'}[args.browser]
   try:winreg.DeleteKey(winreg.HKEY_CURRENT_USER,'Software\\'+vendor+'\\NativeMessagingHosts\\'+HOST)
   except FileNotFoundError:pass
  print('Removed:',dest);return
 if not args.app:parser.error('--app is required')
 executable=args.app.expanduser().resolve()
 if executable.suffix=='.app':executable=executable/'Contents/MacOS/keymap-viewer'
 if not executable.is_file():parser.error('Viewer executable not found: '+str(executable))
 manifest={'name':HOST,'description':'Chirakey connection handoff with ZMK settings apps','path':str(executable),'type':'stdio','allowed_origins':['chrome-extension://'+extension_id()+'/']}
 if args.action=='plan':print(json.dumps({'file':str(dest),'manifest':manifest},ensure_ascii=False,indent=2));return
 dest.parent.mkdir(parents=True,exist_ok=True);temporary=dest.with_suffix('.tmp');temporary.write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8');temporary.replace(dest)
 if sys.platform=='win32':
  import winreg
  vendor={'chrome':'Google\\Chrome','vivaldi':'Vivaldi','edge':'Microsoft\\Edge'}[args.browser]
  with winreg.CreateKey(winreg.HKEY_CURRENT_USER,'Software\\'+vendor+'\\NativeMessagingHosts\\'+HOST)as key:winreg.SetValueEx(key,'',0,winreg.REG_SZ,str(dest))
 print('Registered:',dest)
if __name__=='__main__':main()
