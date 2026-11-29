// Inisialisasi Firebase (Cloud Firestore) untuk aplikasi Absensi Kehadiran.
//
// CARA MENGISI CONFIG ASLI:
// 1. Buat proyek Firebase di console.firebase.google.com, aktifkan Firestore,
//    lalu tambahkan Web App dan salin objek config-nya.
// 2. Tempel config itu ke FIREBASE_CONFIG di bawah (ganti nilai PLACEHOLDER),
//    ATAU tempel JSON config di tab Pengaturan aplikasi (admin) — config di
//    Pengaturan (localStorage) mengalahkan konstanta ini bila terisi.
// Sampai config asli diisi, aplikasi menampilkan "Firebase belum disambungkan"
// dan TIDAK membolehkan login (tidak ada login lokal).

import { initializeApp, getApps, deleteApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';

// Config Web App Firebase asli — proyek "Absensi Kalitengkek"
// (akun Google: bagusvian774@gmail.com, plan Spark, Analytics OFF,
// Firestore asia-southeast2 Jakarta, rules terbuka sudah di-publish).
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBIvxBT3SieC_akNhR-2Fq1MD5v0m9kfqs',
  authDomain: 'absensi-kalitengkek.firebaseapp.com',
  projectId: 'absensi-kalitengkek',
  storageBucket: 'absensi-kalitengkek.firebasestorage.app',
  messagingSenderId: '839466931211',
  appId: '1:839466931211:web:b587a53763bd8d1560e30e',
};

const LS_FIREBASE_CONFIG = 'absensi-firebase-config-v1';

export function getStoredConfig() {
  try {
    if (typeof window === 'undefined') return null;
    const raw = localStorage.getItem(LS_FIREBASE_CONFIG);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.apiKey === 'string' && parsed.apiKey
      && typeof parsed.projectId === 'string' && parsed.projectId) {
      return parsed;
    }
    return null;
  } catch (e) {
    return null;
  }
}

export function saveStoredConfig(config) {
  try {
    localStorage.setItem(LS_FIREBASE_CONFIG, JSON.stringify(config));
  } catch (e) {}
}

export function clearStoredConfig() {
  try {
    localStorage.removeItem(LS_FIREBASE_CONFIG);
  } catch (e) {}
}

// Config yang berlaku: override dari Pengaturan (localStorage) bila ada,
// kalau tidak pakai FIREBASE_CONFIG di file ini.
export function getActiveConfig() {
  const stored = getStoredConfig();
  if (stored) return { ...stored, _source: 'pengaturan' };
  if (FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId) {
    return { ...FIREBASE_CONFIG, _source: 'kode' };
  }
  return null;
}

let currentKey = null;
let currentDb = null;

// Mengembalikan instance Firestore, atau null bila config belum diisi.
export function getDb() {
  try {
    const cfg = getActiveConfig();
    if (!cfg) return null;
    const key = JSON.stringify({
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain,
      projectId: cfg.projectId,
      storageBucket: cfg.storageBucket,
      messagingSenderId: cfg.messagingSenderId,
      appId: cfg.appId,
    });
    if (currentDb && currentKey === key) return currentDb;
    // Config berubah: hapus app lama lalu inisialisasi ulang.
    const existing = getApps();
    if (existing.length > 0) {
      // deleteApp bersifat async; app lama dibiarkan terhapus di background,
      // app baru dibuat dengan nama unik supaya tidak bentrok.
      existing.forEach((a) => { deleteApp(a).catch(() => {}); });
    }
    const app = initializeApp(
      {
        apiKey: cfg.apiKey,
        authDomain: cfg.authDomain,
        projectId: cfg.projectId,
        storageBucket: cfg.storageBucket,
        messagingSenderId: cfg.messagingSenderId,
        appId: cfg.appId,
      },
      `absensi-${Date.now()}`,
    );
    currentKey = key;
    currentDb = getFirestore(app);
    return currentDb;
  } catch (e) {
    return null;
  }
}
