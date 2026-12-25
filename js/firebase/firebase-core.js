import {firebaseConfig,FIREBASE_SDK_VERSION} from "./firebase-config.js";
import {initializeApp} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,signOut,sendPasswordResetEmail} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import {getFirestore,doc,getDoc,setDoc,onSnapshot,serverTimestamp,writeBatch} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
// Separate persisted Auth instances for installed apps; accounts and Firestore project remain unchanged.
const scope=window.SambrixAppScope;
const firebaseApp=scope?initializeApp(firebaseConfig,"sambrix-"+scope):initializeApp(firebaseConfig),auth=getAuth(firebaseApp),firestore=getFirestore(firebaseApp);
export {FIREBASE_SDK_VERSION,firebaseApp,auth,firestore,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,signOut,sendPasswordResetEmail,doc,getDoc,setDoc,onSnapshot,serverTimestamp,writeBatch};
