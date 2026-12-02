import { initializeApp } from "firebase/app";
import { getFirestore, doc, getDoc, setDoc, onSnapshot, updateDoc, setLogLevel, deleteDoc } from "firebase/firestore";
setLogLevel("silent");
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged, User } from "firebase/auth";

// Parse the firebase configuration injected by the platform
const config = {
  projectId: "semiotic-coil-0dpgw",
  appId: "1:1006345114106:web:a33abb945e8cafdab89443",
  apiKey: "AIzaSyDPN_ck_fuaPQ4zjpsHAKddIY4vzbC7u5o",
  authDomain: "semiotic-coil-0dpgw.firebaseapp.com",
  storageBucket: "semiotic-coil-0dpgw.firebasestorage.app",
  messagingSenderId: "1006345114106",
};

// Initialize Firebase
const app = initializeApp(config);
const db = getFirestore(app, "ai-studio-dailyquestwod-5a7c1dfe-0328-445d-a245-16fb4391de17");
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export { app, db, auth, googleProvider, signInWithPopup, signOut, onAuthStateChanged, doc, getDoc, setDoc, onSnapshot, updateDoc, deleteDoc };
export type { User };
