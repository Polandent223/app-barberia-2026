import {auth,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,signOut,sendPasswordResetEmail} from "./firebase-core.js";
let authUser=null,listener=null;
export function observeFirebaseAuth(cb){if(listener)listener();listener=onAuthStateChanged(auth,u=>{authUser=u||null;cb?.(authUser)});return listener}
export async function firebaseLogin(email,password){const c=await signInWithEmailAndPassword(auth,email,password);authUser=c.user;return c.user}
export async function firebaseCreateFirstAdmin(email,password){const c=await createUserWithEmailAndPassword(auth,email,password);authUser=c.user;return c.user}
export async function firebaseLogout(){await window.SambrixPush?.disable?.();await signOut(auth);authUser=null}

export async function firebaseSendPasswordReset(email){await sendPasswordResetEmail(auth,String(email||"").trim());return true}
