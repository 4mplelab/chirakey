import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

// Execute the production lifecycle with a queued-timer model on macOS/Linux.
// The Windows CI build separately compiles the complete bridge against Win32.
test('Windows layout monitoring does no polling while OFF, refreshes on enable and cancels queued timer work', {skip:process.platform==='win32'},()=>{
 const source=fs.readFileSync(new URL('../native/desktop-layout/windows.c',import.meta.url),'utf8');
 const start=source.indexOf('static void (*changed)(void *);');assert.ok(start>=0);
 const mock=`
#include <assert.h>
#include <stdint.h>
#include <stddef.h>
typedef void VOID;
#define CALLBACK
typedef void *HWND;
typedef uintptr_t HKL;
typedef unsigned UINT;
typedef uintptr_t UINT_PTR;
typedef unsigned long DWORD;
typedef void (*TimerProc)(HWND,UINT,UINT_PTR,DWORD);
static unsigned queries,notifications,starts,stops,interval,fail_timer;
static UINT_PTR next_id=1,active_id;
static HKL selected=1;
static TimerProc queued;
static HKL current_layout(void){++queries;return selected;}
static UINT_PTR SetTimer(HWND w,UINT_PTR id,UINT ms,TimerProc proc){
 (void)w;(void)id;++starts;interval=ms;queued=proc;
 if(fail_timer)return 0;
 active_id=next_id++;return active_id;
}
static int KillTimer(HWND w,UINT_PTR id){(void)w;assert(id==active_id);active_id=0;++stops;return 1;}
`;
 const checks=`
static void notify(void *context){assert(context==(void*)42);++notifications;}
int main(void){
 kv_desktop_layout_watch(notify,(void*)42);
 assert(queries==0 && starts==0 && !kv_desktop_layout_is_enabled());
 assert(kv_desktop_layout_set_enabled(0));assert(queries==0 && starts==0);
 assert(kv_desktop_layout_set_enabled(1));
 assert(queries==1 && notifications==1 && starts==1 && interval==5000);
 assert(kv_desktop_layout_set_enabled(1));assert(queries==1 && starts==1);
 UINT_PTR old=active_id;TimerProc old_callback=queued;
 queued(NULL,0,active_id,0);assert(queries==2 && notifications==1);
 selected=2;queued(NULL,0,active_id,0);assert(queries==3 && notifications==2);
 assert(kv_desktop_layout_set_enabled(0));assert(stops==1 && active_id==0 && !kv_desktop_layout_is_enabled());
 old_callback(NULL,0,old,0);assert(queries==3 && notifications==2);
 assert(kv_desktop_layout_set_enabled(0));assert(stops==1);
 assert(kv_desktop_layout_set_enabled(1));assert(queries==4 && notifications==3 && starts==2);
 old_callback(NULL,0,old,0);assert(queries==4);
 assert(kv_desktop_layout_set_enabled(0));fail_timer=1;
 assert(!kv_desktop_layout_set_enabled(1));assert(!kv_desktop_layout_is_enabled());assert(queries==4 && notifications==3);
 return 0;
}
`;
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'keymap-layout-monitor-'));
 try{
  const executable=path.join(dir,'monitor');
  const built=spawnSync('cc',['-std=c11','-Wall','-Wextra','-Werror','-x','c','-','-o',executable],{input:mock+source.slice(start)+checks,encoding:'utf8'});
  assert.equal(built.status,0,built.error?.message||built.stderr);
  const result=spawnSync(executable,[],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
