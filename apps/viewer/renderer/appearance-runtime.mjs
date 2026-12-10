import './host.mjs';
import {watchLayoutPreference} from './keyboard-layout.mjs';
import {createProfileStore} from './profile-store.mjs';
export const profileStore=createProfileStore({read:()=>window.viewer.profiles(),write:value=>window.viewer.saveProfiles(value)});

watchLayoutPreference(profileStore);
window.viewer.onViewport?.(value=>profileStore.setViewport(value));
