'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  onSnapshot,
} from 'firebase/firestore';
import { getDb, getActiveConfig, saveStoredConfig } from '../lib/firebase';

const LS_SETTINGS_CACHE = 'absensi-settings-v1';
const LS_SESSION = 'absensi-session-v1';

const DEFAULT_SETTINGS = {
  officeName: 'Kantor Pemerintah Desa Kalitengkek',
  officeLat: -7.58514,
  officeLng: 109.99364,
  radius: 150,
  jamMasuk: '08:00',
  adminUser: 'admin',
  adminPass: 'admin123',
  titikTerkunci: false,
};

// Jarak (meter) antara dua titik koordinat — rumus Haversine.
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.sqrt(a));
}

function fmtDateKey(d) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
  return p; // YYYY-MM-DD
}

function fmtTime(d) {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).format(d);
}

function fmtDateLong(d) {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(d);
}

function fmtDateShort(key) {
  const [y, m, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  }).format(new Date(y, m - 1, day));
}

function minutesBetween(t1, t2) {
  // Jam tersimpan bisa berformat "11.39.27" (locale id-ID, pemisah titik)
  // atau "08:00:00" (dari pengaturan). Samakan dulu ke pemisah ':'.
  const norm = (t) => String(t).replace(/\./g, ':');
  const [h1, m1, s1] = norm(t1).split(':').map(Number);
  const [h2, m2, s2] = norm(t2).split(':').map(Number);
  return (h2 * 60 + m2 + s2 / 60) - (h1 * 60 + m1 + s1 / 60);
}

function fmtDuration(min) {
  if (min == null || isNaN(min) || min < 0) return '—';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h > 0 ? `${h} jam ${m} mnt` : `${m} mnt`;
}

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('unsupported'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(pos),
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  });
}

// Sapaan berdasarkan jam WIB.
function greetingFor(d) {
  const h = Number(new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', hour: 'numeric', hourCycle: 'h23',
  }).format(d));
  if (h >= 5 && h < 11) return 'Selamat Pagi';
  if (h >= 11 && h < 15) return 'Selamat Siang';
  if (h >= 15 && h < 19) return 'Selamat Sore';
  return 'Selamat Malam';
}

// Ikon inline SVG (tanpa emoji).
function SvgIcon({ size = 22, children }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
  );
}
function IconHome({ size = 22 }) {
  return (<SvgIcon size={size}><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v10h13V10" /></SvgIcon>);
}
function IconHistory({ size = 22 }) {
  return (<SvgIcon size={size}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></SvgIcon>);
}
function IconRekap({ size = 22 }) {
  return (<SvgIcon size={size}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 2.5h6V6H9z" /><path d="M9 11h6M9 15h4" /></SvgIcon>);
}
function IconSettings({ size = 22 }) {
  return (<SvgIcon size={size}><circle cx="12" cy="12" r="3.2" /><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8" /></SvgIcon>);
}
function IconUsers({ size = 22 }) {
  return (<SvgIcon size={size}><circle cx="9" cy="8" r="3.5" /><path d="M3.5 20c.6-3.4 2.8-5 5.5-5s4.9 1.6 5.5 5" /><circle cx="17" cy="9" r="2.6" /><path d="M15.8 14.6c2.7-.3 4.3 1.3 4.7 4.4" /></SvgIcon>);
}
function IconPin({ size = 22 }) {
  return (<SvgIcon size={size}><path d="M12 21s-6.5-5.4-6.5-10.5a6.5 6.5 0 1 1 13 0C18.5 15.6 12 21 12 21z" /><circle cx="12" cy="10.5" r="2.3" /></SvgIcon>);
}
function IconCheck({ size = 22 }) {
  return (<SvgIcon size={size}><path d="M4.5 12.5l5 5 10-11" /></SvgIcon>);
}
function IconCamera({ size = 22 }) {
  return (<SvgIcon size={size}><path d="M4 8h3l2-2.5h6L17 8h3v11H4V8z" /><circle cx="12" cy="13" r="3.2" /></SvgIcon>);
}
function IconExit({ size = 22 }) {
  return (<SvgIcon size={size}><path d="M14 4h5v16h-5" /><path d="M3 12h11M10 8l4 4-4 4" /></SvgIcon>);
}

export default function Page() {
  const [tab, setTab] = useState('beranda');
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [history, setHistory] = useState([]);
  const [now, setNow] = useState(new Date());
  const [loc, setLoc] = useState({ status: 'idle', lat: null, lng: null, accuracy: null, error: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { type: 'error'|'ok'|'info', text }
  const [saveNote, setSaveNote] = useState('');
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // --- Firebase ---
  const [fbStatus, setFbStatus] = useState('checking'); // checking | no-config | error | ready
  const [fbError, setFbError] = useState('');
  const [fbProject, setFbProject] = useState('');
  const [settingsDocExists, setSettingsDocExists] = useState(false);
  const [liveOn, setLiveOn] = useState(false); // onSnapshot aktif?

  // --- Login & peran (data akun dari Firestore, BUKAN localStorage) ---
  const [users, setUsers] = useState([]); // karyawan dari koleksi `karyawan`
  const [session, setSession] = useState(null); // { username, nama, role } — hanya sesi yang disimpan lokal
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [filterUser, setFilterUser] = useState('semua');
  const [newUser, setNewUser] = useState({ nama: '', username: '', password: '' });
  const [userNote, setUserNote] = useState(null);
  const [pwChange, setPwChange] = useState({ lama: '', baru: '', konfirmasi: '' });
  const [pwNote, setPwNote] = useState(null);
  const [rowPw, setRowPw] = useState({}); // username -> password baru (di Kelola Karyawan)
  const [cfgText, setCfgText] = useState('');
  const [cfgNote, setCfgNote] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const isAdmin = session && session.role === 'admin';
  const adminIsDefault = settings.adminUser === 'admin' && settings.adminPass === 'admin123';

  // Muat pengaturan + daftar karyawan dari Firestore; pulihkan sesi login.
  useEffect(() => {
    let cancelled = false;
    // Salinan terakhir pengaturan (tampilan saja) dari cache lokal.
    try {
      const cached = localStorage.getItem(LS_SETTINGS_CACHE);
      if (cached) setSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(cached) });
    } catch (e) {}
    const db = getDb();
    if (!db) {
      setFbStatus('no-config');
      setLoaded(true);
      return undefined;
    }
    const cfg = getActiveConfig();
    if (cfg) setFbProject(cfg.projectId || '');
    (async () => {
      try {
        const sSnap = await getDoc(doc(db, 'pengaturan', 'utama'));
        if (cancelled) return;
        if (sSnap.exists()) {
          const data = sSnap.data();
          setSettingsDocExists(true);
          setSettings((prev) => {
            const next = { ...DEFAULT_SETTINGS, ...prev, ...data };
            try { localStorage.setItem(LS_SETTINGS_CACHE, JSON.stringify(next)); } catch (e) {}
            return next;
          });
        }
        const kSnap = await getDocs(collection(db, 'karyawan'));
        if (cancelled) return;
        setUsers(kSnap.docs.map((d) => ({ username: d.id, ...d.data() })));
        // Pulihkan sesi login (hanya identitas; data tetap dari server).
        try {
          const sess = localStorage.getItem(LS_SESSION);
          if (sess) {
            const parsed = JSON.parse(sess);
            if (parsed.role === 'admin') {
              const st = sSnap.exists() ? sSnap.data() : DEFAULT_SETTINGS;
              if (parsed.username === (st.adminUser || 'admin')) {
                setSession({ username: parsed.username, nama: 'Administrator', role: 'admin' });
              }
            } else {
              const found = kSnap.docs.map((d) => ({ username: d.id, ...d.data() }))
                .find((x) => x.username === parsed.username);
              if (found) setSession({ username: found.username, nama: found.nama, role: 'karyawan' });
            }
          }
        } catch (e) {}
        setFbStatus('ready');
      } catch (err) {
        if (cancelled) return;
        setFbStatus('error');
        setFbError(err && err.message ? String(err.message) : 'Tidak bisa terhubung ke Firebase.');
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Langganan real-time koleksi absensi (+ karyawan) setelah Firebase siap.
  useEffect(() => {
    if (fbStatus !== 'ready') return undefined;
    const db = getDb();
    if (!db) return undefined;
    let unsubAbs = null;
    let unsubKar = null;
    try {
      unsubAbs = onSnapshot(
        collection(db, 'absensi'),
        (snap) => {
          setHistory(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          setLiveOn(true);
        },
        () => { setLiveOn(false); },
      );
      unsubKar = onSnapshot(
        collection(db, 'karyawan'),
        (snap) => setUsers(snap.docs.map((d) => ({ username: d.id, ...d.data() }))),
        () => {},
      );
    } catch (e) {
      setLiveOn(false);
    }
    return () => {
      if (unsubAbs) unsubAbs();
      if (unsubKar) unsubKar();
    };
  }, [fbStatus]);

  // Jam berjalan.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Karyawan tidak boleh berada di tab admin.
  useEffect(() => {
    if (loaded && session && session.role !== 'admin' && (tab === 'pengaturan' || tab === 'karyawan' || tab === 'rekap')) {
      setTab('beranda');
    }
  }, [loaded, session, tab]);

  const refreshFromServer = useCallback(async () => {
    const db = getDb();
    if (!db) return;
    setRefreshing(true);
    try {
      const aSnap = await getDocs(collection(db, 'absensi'));
      setHistory(aSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      const kSnap = await getDocs(collection(db, 'karyawan'));
      setUsers(kSnap.docs.map((d) => ({ username: d.id, ...d.data() })));
      const sSnap = await getDoc(doc(db, 'pengaturan', 'utama'));
      if (sSnap.exists()) {
        setSettingsDocExists(true);
        const next = { ...DEFAULT_SETTINGS, ...sSnap.data() };
        setSettings(next);
        try { localStorage.setItem(LS_SETTINGS_CACHE, JSON.stringify(next)); } catch (e) {}
      }
      setMsg({ type: 'ok', text: 'Data terbaru dari server sudah dimuat.' });
    } catch (err) {
      setMsg({ type: 'error', text: 'Gagal memuat data dari server. Periksa koneksi internet, lalu coba lagi.' });
    } finally {
      setRefreshing(false);
    }
  }, []);

  const doLogin = async (e) => {
    if (e) e.preventDefault();
    setLoginError('');
    const db = getDb();
    if (!db || fbStatus !== 'ready') {
      setLoginError('Butuh internet & Firebase belum disambungkan — hubungi admin.');
      return;
    }
    const username = loginForm.username.trim();
    if (!username || !loginForm.password) {
      setLoginError('Isi username dan password.');
      return;
    }
    setLoginBusy(true);
    try {
      // Cocokkan dengan data server terbaru (bukan cache lokal).
      const sSnap = await getDoc(doc(db, 'pengaturan', 'utama'));
      const st = sSnap.exists() ? { ...DEFAULT_SETTINGS, ...sSnap.data() } : DEFAULT_SETTINGS;
      if (username === (st.adminUser || 'admin')) {
        if (loginForm.password === st.adminPass) {
          const sess = { username, nama: 'Administrator', role: 'admin' };
          setSession(sess);
          try { localStorage.setItem(LS_SESSION, JSON.stringify(sess)); } catch (err) {}
          setSettings(st);
          setLoginForm({ username: '', password: '' });
          setTab('beranda');
          return;
        }
        setLoginError('Username atau password salah. Coba lagi.');
        return;
      }
      const kSnap = await getDocs(collection(db, 'karyawan'));
      const found = kSnap.docs.map((d) => ({ username: d.id, ...d.data() }))
        .find((u) => u.username === username);
      if (found && found.password === loginForm.password) {
        const sess = { username: found.username, nama: found.nama, role: 'karyawan' };
        setSession(sess);
        try { localStorage.setItem(LS_SESSION, JSON.stringify(sess)); } catch (err) {}
        setSettings(st);
        setLoginForm({ username: '', password: '' });
        setTab('beranda');
      } else {
        setLoginError('Username atau password salah. Coba lagi.');
      }
    } catch (err) {
      setLoginError('Tidak bisa terhubung ke Firebase. Periksa koneksi internet, lalu coba lagi.');
    } finally {
      setLoginBusy(false);
    }
  };

  const doLogout = () => {
    setSession(null);
    try { localStorage.removeItem(LS_SESSION); } catch (e) {}
    setTab('beranda');
    setMsg(null);
  };

  const officeSet =
    settings.officeLat != null && settings.officeLng != null &&
    !Number.isNaN(settings.officeLat) && !Number.isNaN(settings.officeLng);

  const distance =
    loc.status === 'ok' && officeSet
      ? haversineMeters(loc.lat, loc.lng, settings.officeLat, settings.officeLng)
      : null;

  const inArea = distance != null && distance <= settings.radius;

  const refreshLocation = useCallback(async () => {
    setLoc((p) => ({ ...p, status: 'loading', error: '' }));
    try {
      const pos = await getPosition();
      setLoc({
        status: 'ok',
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        error: '',
      });
    } catch (err) {
      let error = 'Lokasi tidak bisa didapatkan. Pastikan GPS aktif dan coba lagi.';
      let status = 'unavailable';
      if (err && err.message === 'unsupported') {
        error = 'Perangkat/browser ini tidak mendukung lokasi GPS. Absensi membutuhkan perangkat dengan GPS dan koneksi HTTPS.';
        status = 'unsupported';
      } else if (err && err.code === 1) {
        error = 'Izin lokasi DITOLAK. Absensi membutuhkan izin lokasi — aktifkan izin lokasi untuk situs ini di pengaturan browser, lalu coba lagi.';
        status = 'denied';
      } else if (err && err.code === 3) {
        error = 'Waktu pengambilan lokasi habis. Pastikan sinyal GPS bagus (di luar ruangan lebih akurat), lalu coba lagi.';
      }
      setLoc({ status, lat: null, lng: null, accuracy: null, error });
    }
  }, []);

  // Ambil lokasi saat pertama buka beranda (setelah login).
  useEffect(() => {
    if (loaded && session && tab === 'beranda' && loc.status === 'idle') refreshLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, session, tab]);

  const todayKey = fmtDateKey(now);
  // Riwayat yang boleh dilihat akun ini (disaring dari data server).
  const visibleHistory = isAdmin
    ? history
    : history.filter((r) => r.username === (session ? session.username : ''));
  const filteredHistory = isAdmin && filterUser !== 'semua'
    ? visibleHistory.filter((r) => r.username === filterUser)
    : visibleHistory;
  const today = session
    ? history.find((r) => r.tanggal === todayKey && r.username === session.username)
    : undefined;

  const saveSettingsToServer = async (next) => {
    const db = getDb();
    if (!db) {
      setSaveNote('Firebase belum tersambung — pengaturan tidak tersimpan ke server.');
      return false;
    }
    try {
      await setDoc(doc(db, 'pengaturan', 'utama'), {
        officeName: next.officeName,
        officeLat: next.officeLat,
        officeLng: next.officeLng,
        radius: next.radius,
        jamMasuk: next.jamMasuk,
        adminUser: next.adminUser,
        adminPass: next.adminPass,
        titikTerkunci: !!next.titikTerkunci,
      }, { merge: true });
      setSettingsDocExists(true);
      try { localStorage.setItem(LS_SETTINGS_CACHE, JSON.stringify(next)); } catch (e) {}
      return true;
    } catch (err) {
      setSaveNote('Gagal menyimpan pengaturan ke server. Periksa koneksi internet, lalu coba lagi.');
      return false;
    }
  };

  const doAbsen = async (jenis) => {
    if (!session) return;
    setMsg(null);
    const db = getDb();
    if (!db) {
      setMsg({ type: 'error', text: 'Firebase belum tersambung — absen tidak bisa dikirim. Hubungi admin.' });
      return;
    }
    if (!officeSet) {
      setMsg({ type: 'error', text: 'Titik kantor belum disetel. Minta admin untuk menyetelnya di tab Pengaturan.' });
      return;
    }
    setBusy(true);
    try {
      const pos = await getPosition();
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const d = haversineMeters(lat, lng, settings.officeLat, settings.officeLng);
      setLoc({ status: 'ok', lat, lng, accuracy: pos.coords.accuracy, error: '' });

      if (d > settings.radius) {
        setMsg({
          type: 'error',
          text: `Di luar area kantor (jarak ${Math.round(d)} m dari titik kantor, batas ${settings.radius} m). Absen ${jenis === 'masuk' ? 'masuk' : 'pulang'} DITOLAK dan tidak tercatat. Mendekatlah ke kantor lalu coba lagi.`,
        });
        return;
      }

      const jam = fmtTime(new Date());
      const docId = `${todayKey}_${session.username}`;
      const ref = doc(db, 'absensi', docId);
      if (jenis === 'masuk') {
        if (today && today.jamMasuk) {
          setMsg({ type: 'error', text: 'Kamu sudah check-in hari ini.' });
          return;
        }
        const lateMin = Math.round(minutesBetween(settings.jamMasuk + ':00', jam));
        const status = lateMin > 0 ? `Terlambat ${lateMin} menit` : 'Tepat Waktu';
        await setDoc(ref, {
          tanggal: todayKey,
          username: session.username,
          nama: session.nama,
          jamMasuk: jam,
          jamPulang: null,
          durasiKerja: null,
          status,
          jarak: Math.round(d),
          keteranganLokasi: 'Di dalam area',
          masukLat: lat,
          masukLng: lng,
          pulangLat: null,
          pulangLng: null,
          dibuatPada: new Date().toISOString(),
        });
        setMsg({ type: 'ok', text: `Check-in berhasil pukul ${jam} — ${status} (jarak ${Math.round(d)} m dari kantor). Data tersimpan di server.` });
      } else {
        if (!today || !today.jamMasuk) {
          setMsg({ type: 'error', text: 'Belum ada check-in hari ini. Lakukan check-in "Hadir" dulu sebelum pulang.' });
          return;
        }
        const dur = fmtDuration(minutesBetween(today.jamMasuk, jam));
        await updateDoc(ref, {
          jamPulang: jam,
          durasiKerja: dur,
          pulangLat: lat,
          pulangLng: lng,
        });
        setMsg({ type: 'ok', text: `Check-out berhasil pukul ${jam} — durasi kerja hari ini ${dur} (jarak ${Math.round(d)} m dari kantor). Data tersimpan di server.` });
      }
    } catch (err) {
      let error = 'Gagal mengirim absen ke server. Periksa koneksi internet, lalu coba lagi. Absen TIDAK tercatat.';
      if (err && err.message === 'unsupported') {
        error = 'Perangkat/browser ini tidak mendukung lokasi GPS. Absensi membutuhkan perangkat dengan GPS dan koneksi HTTPS.';
      } else if (err && err.code === 1) {
        error = 'Izin lokasi DITOLAK. Absensi membutuhkan izin lokasi — aktifkan izin lokasi untuk situs ini di pengaturan browser, lalu coba lagi.';
      } else if (err && err.code === 3) {
        error = 'Waktu pengambilan lokasi habis. Pastikan sinyal GPS bagus, lalu coba lagi.';
      }
      setLoc((p) => (p.status === 'ok' ? p : { status: 'denied', lat: null, lng: null, accuracy: null, error }));
      setMsg({ type: 'error', text: error });
    } finally {
      setBusy(false);
    }
  };

  const setOfficeFromCurrent = async () => {
    setSaveNote('');
    if (settingsRef.current.titikTerkunci) {
      setSaveNote('Titik kantor sedang TERKUNCI — buka dulu kuncinya di bawah ini sebelum mengubah titik kantor.');
      return;
    }
    setBusy(true);
    try {
      const pos = await getPosition();
      const next = {
        ...settingsRef.current,
        officeLat: Number(pos.coords.latitude.toFixed(6)),
        officeLng: Number(pos.coords.longitude.toFixed(6)),
      };
      setSettings(next);
      const ok = await saveSettingsToServer(next);
      setLoc({ status: 'ok', lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, error: '' });
      setSaveNote(ok
        ? `Titik kantor disetel ke posisi saat ini (${next.officeLat}, ${next.officeLng}) dan tersimpan di server.`
        : 'Titik kantor diubah di layar ini, tetapi GAGAL tersimpan ke server.');
    } catch (err) {
      setSaveNote('Gagal mengambil lokasi. Pastikan GPS aktif dan izin lokasi diizinkan, lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  const saveSettingsForm = async () => {
    setSaveNote('');
    setBusy(true);
    const ok = await saveSettingsToServer(settingsRef.current);
    setSaveNote(ok ? 'Pengaturan tersimpan di server.' : 'Gagal menyimpan pengaturan ke server.');
    setBusy(false);
  };

  const deleteRecord = async (tanggal, username) => {
    if (!isAdmin) return;
    const db = getDb();
    if (!db) return;
    if (!window.confirm(`Hapus absensi tanggal ${fmtDateShort(tanggal)} (${username}) dari server?`)) return;
    try {
      await deleteDoc(doc(db, 'absensi', `${tanggal}_${username}`));
    } catch (err) {
      setMsg({ type: 'error', text: 'Gagal menghapus dari server. Periksa koneksi internet.' });
    }
  };

  // --- Kelola karyawan (admin, data di Firestore) ---
  const addUser = async (e) => {
    if (e) e.preventDefault();
    const db = getDb();
    if (!db) {
      setUserNote({ type: 'error', text: 'Firebase belum tersambung.' });
      return;
    }
    const nama = newUser.nama.trim();
    const username = newUser.username.trim();
    const password = newUser.password;
    if (!nama || !username || !password) {
      setUserNote({ type: 'error', text: 'Nama, username, dan password wajib diisi.' });
      return;
    }
    if (password.length < 4) {
      setUserNote({ type: 'error', text: 'Password minimal 4 karakter.' });
      return;
    }
    if (users.some((u) => u.username.toLowerCase() === username.toLowerCase()) || username.toLowerCase() === (settings.adminUser || 'admin').toLowerCase()) {
      setUserNote({ type: 'error', text: `Username "${username}" sudah dipakai. Pilih username lain.` });
      return;
    }
    try {
      await setDoc(doc(db, 'karyawan', username), {
        username, nama, password, dibuatPada: new Date().toISOString(),
      });
      setNewUser({ nama: '', username: '', password: '' });
      setUserNote({ type: 'ok', text: `Karyawan "${nama}" (@${username}) berhasil ditambahkan ke server.` });
    } catch (err) {
      setUserNote({ type: 'error', text: 'Gagal menambah karyawan. Periksa koneksi internet, lalu coba lagi.' });
    }
  };

  const resetUserPassword = async (username) => {
    const db = getDb();
    if (!db) return;
    const baru = (rowPw[username] || '').trim();
    if (baru.length < 4) {
      setUserNote({ type: 'error', text: 'Password baru minimal 4 karakter.' });
      return;
    }
    try {
      await updateDoc(doc(db, 'karyawan', username), { password: baru });
      setRowPw((p) => ({ ...p, [username]: '' }));
      setUserNote({ type: 'ok', text: `Password @${username} berhasil diubah.` });
    } catch (err) {
      setUserNote({ type: 'error', text: 'Gagal mengubah password. Periksa koneksi internet.' });
    }
  };

  const removeUser = async (username) => {
    if (username === (settings.adminUser || 'admin')) return;
    if (username === session.username) return;
    const db = getDb();
    if (!db) return;
    const target = users.find((u) => u.username === username);
    if (!window.confirm(`Hapus akun karyawan "${target ? target.nama : username}" (@${username}) dari server? Riwayat absensinya tetap tersimpan dan masih bisa dilihat admin.`)) return;
    try {
      await deleteDoc(doc(db, 'karyawan', username));
      setUserNote({ type: 'ok', text: `Akun @${username} dihapus dari server.` });
    } catch (err) {
      setUserNote({ type: 'error', text: 'Gagal menghapus akun. Periksa koneksi internet.' });
    }
  };

  // --- Ganti password admin sendiri (disimpan di pengaturan/utama) ---
  const changeOwnPassword = async (e) => {
    if (e) e.preventDefault();
    const db = getDb();
    if (!db) {
      setPwNote({ type: 'error', text: 'Firebase belum tersambung.' });
      return;
    }
    if (pwChange.lama !== settings.adminPass) {
      setPwNote({ type: 'error', text: 'Password lama salah.' });
      return;
    }
    if (pwChange.baru.length < 4) {
      setPwNote({ type: 'error', text: 'Password baru minimal 4 karakter.' });
      return;
    }
    if (pwChange.baru !== pwChange.konfirmasi) {
      setPwNote({ type: 'error', text: 'Konfirmasi password baru tidak cocok.' });
      return;
    }
    try {
      await setDoc(doc(db, 'pengaturan', 'utama'), { adminPass: pwChange.baru }, { merge: true });
      setSettings((p) => ({ ...p, adminPass: pwChange.baru }));
      setPwChange({ lama: '', baru: '', konfirmasi: '' });
      setPwNote({ type: 'ok', text: 'Password berhasil diubah. Gunakan password baru saat login berikutnya.' });
    } catch (err) {
      setPwNote({ type: 'error', text: 'Gagal mengubah password. Periksa koneksi internet.' });
    }
  };

  // --- Config Firebase (admin, disimpan lokal; tanpa rebuild) ---
  const saveFirebaseConfig = () => {
    setCfgNote(null);
    let parsed = null;
    try {
      parsed = JSON.parse(cfgText);
    } catch (e) {
      setCfgNote({ type: 'error', text: 'Teks bukan JSON yang valid. Tempel objek config Firebase persis seperti dari Firebase Console.' });
      return;
    }
    if (!parsed.apiKey || !parsed.projectId) {
      setCfgNote({ type: 'error', text: 'Config harus berisi apiKey dan projectId.' });
      return;
    }
    saveStoredConfig(parsed);
    setCfgNote({ type: 'ok', text: `Config tersimpan (project: ${parsed.projectId}). Halaman akan dimuat ulang untuk menyambung ke Firebase baru…` });
    setTimeout(() => { window.location.reload(); }, 1200);
  };

  const exportCsv = () => {
    if (!isAdmin) return;
    // CSV untuk Excel Indonesia: pemisah titik koma (;) + BOM UTF-8.
    const esc = (v) => {
      const s = v == null ? '' : String(v);
      return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [];
    rows.push(['Tanggal', 'Nama', 'Username', 'Jam Masuk', 'Jam Pulang', 'Durasi Kerja', 'Status', 'Jarak saat absen (meter)', 'Keterangan lokasi'].map(esc).join(';'));
    [...filteredHistory].sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1)).forEach((r) => {
      const status = !r.jamMasuk
        ? '-'
        : !r.jamPulang
          ? `${r.status || '-'} (Belum Pulang)`
          : (r.status || '-');
      rows.push([
        fmtDateShort(r.tanggal),
        r.nama || r.username || 'Karyawan',
        r.username || '-',
        r.jamMasuk ? `${r.jamMasuk} WIB` : '-',
        r.jamPulang ? `${r.jamPulang} WIB` : '-',
        r.jamPulang ? (r.durasiKerja || fmtDuration(minutesBetween(r.jamMasuk, r.jamPulang))) : '-',
        status,
        r.jarak != null ? r.jarak : '-',
        r.keteranganLokasi || (r.jarak != null && r.jarak <= settings.radius ? 'Di dalam area' : 'Di luar area'),
      ].map(esc).join(';'));
    });
    const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `absensi-${fmtDateKey(new Date())}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const exportTxt = () => {
    if (!isAdmin) return;
    const lines = [];
    lines.push('ABSENSI KEHADIRAN');
    lines.push(`Diekspor oleh: ${session.nama} (Admin)`);
    lines.push(`Sumber data: Firebase (project ${fbProject || '-'})`);
    lines.push(`Titik kantor: ${officeSet ? `${settings.officeName || 'Kantor'} (${settings.officeLat}, ${settings.officeLng}, radius ${settings.radius} m)` : 'belum disetel'}`);
    lines.push(`Jam masuk kerja: ${settings.jamMasuk} WIB`);
    lines.push(`Diekspor: ${fmtDateLong(new Date())} ${fmtTime(new Date())} WIB`);
    lines.push('='.repeat(48));
    if (filteredHistory.length === 0) {
      lines.push('Belum ada data absensi.');
    } else {
      [...filteredHistory].sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1)).forEach((r) => {
        lines.push('');
        lines.push(`${fmtDateShort(r.tanggal)} — ${r.nama || r.username || 'Karyawan'} (@${r.username || '-'})`);
        lines.push(`  Masuk : ${r.jamMasuk || '-'} WIB — ${r.status || '-'} (jarak ${r.jarak != null ? r.jarak + ' m' : '-'})`);
        lines.push(`  Pulang: ${r.jamPulang ? r.jamPulang + ' WIB' : '-'} (jarak ${r.pulangJarak != null ? r.pulangJarak + ' m' : '-'})`);
        lines.push(`  Durasi kerja: ${r.jamPulang ? (r.durasiKerja || fmtDuration(minutesBetween(r.jamMasuk, r.jamPulang))) : 'belum pulang'}`);
      });
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `absensi-${fmtDateKey(new Date())}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (!loaded) return null;

  // --- Layar login (wajib sebelum masuk aplikasi; data dari Firebase) ---
  if (!session) {
    return (
      <div className="app">
        <header className="hero">
          <div className="hero-logo"><img src="/logo.png" alt="Logo Absensi" /></div>
          <h1>ABSENSI KEHADIRAN</h1>
          <p>{(settings.officeName || 'Kantor Pemerintah Desa Kalitengkek').toUpperCase()}</p>
        </header>

        <div className="card overlap">
          <p className="kicker">Masuk</p>
          <h2>Login Absensi</h2>
          <p className="sub">Silakan login dengan akun Anda untuk mencatat absensi.</p>

          {fbStatus === 'checking' && (
            <div className="msg msg-info">Menghubungkan ke server…</div>
          )}
          {fbStatus === 'no-config' && (
            <div className="msg msg-error">
              <b>Server belum disambungkan.</b> Config belum diisi di aplikasi ini.
              Login tidak bisa dilakukan — hubungi admin.
            </div>
          )}
          {fbStatus === 'error' && (
            <div className="msg msg-error">
              <b>Tidak bisa terhubung ke server.</b> {fbError || 'Periksa koneksi internet, lalu muat ulang halaman.'}
            </div>
          )}

          <form onSubmit={doLogin}>
            <div className="field">
              <label>Username</label>
              <input
                type="text"
                autoComplete="username"
                value={loginForm.username}
                onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })}
                placeholder="contoh: admin"
                disabled={fbStatus !== 'ready' || loginBusy}
              />
            </div>
            <div className="field">
              <label>Password</label>
              <input
                type="password"
                autoComplete="current-password"
                value={loginForm.password}
                onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                placeholder="Password Anda"
                disabled={fbStatus !== 'ready' || loginBusy}
              />
            </div>
            {loginError && <div className="msg msg-error">{loginError}</div>}
            <button className="btn btn-primary btn-block" type="submit" disabled={fbStatus !== 'ready' || loginBusy}>
              {loginBusy ? 'Memeriksa…' : 'Masuk'}
            </button>
          </form>

          {fbStatus === 'ready' && adminIsDefault && (
            <div className="msg msg-info" style={{ marginTop: 16 }}>
              <b>Akun admin bawaan:</b> username <b>admin</b> • password <b>admin123</b><br />
              <b>Segera ganti password</b> ini di tab Pengaturan setelah login pertama, supaya hanya Anda yang bisa masuk sebagai admin.
            </div>
          )}
        </div>

        <div className="note">
          <b>Catatan keamanan:</b> Akun dan catatan absensi tersimpan di Firebase (Google Cloud)
          milik admin, sehingga absen dari HP mana pun masuk ke rekap yang sama.
          Password tersimpan sebagai teks biasa di database (bukan enkripsi) — cukup untuk
          kebutuhan kantor desa, <b>bukan pengaman tingkat bank</b>.
        </div>

        <p className="credit">Created by <b>Bagus Alfiansyah</b></p>
      </div>
    );
  }

  const locStripClass =
    loc.status === 'ok' && officeSet && inArea ? 'loc-strip ok' :
    loc.status === 'ok' && officeSet && !inArea ? 'loc-strip bad' :
    'loc-strip idle';

  const canAbsen = officeSet && loc.status === 'ok' && inArea && !busy && fbStatus === 'ready';

  // Statistik bulan berjalan (dari data yang sudah dimuat, sesuai hak lihat akun ini).
  const monthPrefix = todayKey.slice(0, 7);
  const monthRows = visibleHistory.filter((r) => r.tanggal && r.tanggal.startsWith(monthPrefix));
  const statHadir = monthRows.filter((r) => r.jamMasuk).length;
  const statTerlambat = monthRows.filter((r) => r.status && r.status.startsWith('Terlambat')).length;

  // Daftar riwayat (dipakai tab Riwayat dan tab Rekap — tampilan dan handler sama).
  const historyList = filteredHistory.length === 0 ? (
    <div className="empty">Belum ada data absensi.<br />Lakukan check-in “Hadir” di tab Beranda saat berada di kantor.</div>
  ) : (
    <div style={{ marginTop: 8 }}>
      {[...filteredHistory].sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1)).map((r) => (
        <div className="hist-item" key={`${r.tanggal}-${r.username || 'tanpa-akun'}`}>
          <div className="hist-head">
            <span className="d">{fmtDateShort(r.tanggal)}</span>
            <span>
              <span className={`badge ${r.status === 'Tepat Waktu' ? 'badge-green' : 'badge-red'}`}>{r.status || '—'}</span>{' '}
              {isAdmin && <button className="del-btn" onClick={() => deleteRecord(r.tanggal, r.username)}>Hapus</button>}
            </span>
          </div>
          {isAdmin && (
            <div className="hist-meta" style={{ marginTop: 6, marginBottom: 0 }}>
              {r.nama || r.username || 'Karyawan'} (@{r.username || '-'})
            </div>
          )}
          <div className="hist-grid">
            <div className="cell"><span className="k">Masuk</span><span className="v">{r.jamMasuk ? `${r.jamMasuk} WIB` : '—'}</span></div>
            <div className="cell"><span className="k">Pulang</span><span className="v">{r.jamPulang ? `${r.jamPulang} WIB` : '—'}</span></div>
            <div className="cell"><span className="k">Durasi kerja</span><span className="v">{r.jamPulang ? (r.durasiKerja || fmtDuration(minutesBetween(r.jamMasuk, r.jamPulang))) : 'Belum pulang'}</span></div>
            <div className="cell"><span className="k">Jarak saat absen</span><span className="v">{r.jarak != null ? `${r.jarak} m` : '—'}</span></div>
          </div>
          <div className="hist-meta">
            Lokasi masuk: {r.masukLat != null ? `${r.masukLat.toFixed(5)}, ${r.masukLng.toFixed(5)}` : '—'}
            {r.pulangLat != null && <> • Lokasi pulang: {r.pulangLat.toFixed(5)}, {r.pulangLng.toFixed(5)}</>}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="app">
      <header className="hero">
        <button className="hero-logout" onClick={doLogout}>Keluar</button>
        <div className="hero-logo"><img src="/logo.png" alt="Logo Absensi" /></div>
        <h1>ABSENSI KEHADIRAN</h1>
        <p>{(settings.officeName || 'Kantor').toUpperCase()}</p>
      </header>

      <div className="profile-card">
        <div className="avatar">{(session.nama || '?').trim().charAt(0).toUpperCase()}</div>
        <div className="profile-info">
          <div className="profile-name">{session.nama}</div>
          <div className="profile-role">{isAdmin ? 'Administrator' : 'Karyawan'} • @{session.username}</div>
          <span className="profile-badge"><span className="dot" />Aktif</span>
        </div>
        <div className="greeting">
          {greetingFor(now)},<br />{session.nama.split(' ')[0]}!
        </div>
      </div>

      {fbStatus !== 'ready' && (
        <div className="msg msg-error" style={{ marginBottom: 16 }}>
          ⚠️ <b>Tidak terhubung ke server Firebase.</b> {fbStatus === 'no-config' ? 'Config Firebase belum diisi — hubungi admin.' : 'Periksa koneksi internet, lalu muat ulang halaman.'}
        </div>
      )}

      {tab === 'beranda' && (
        <>
          <p className="section-title">Presence Status</p>
          <div className="presence-card">
            <div className="presence-label">PRESENSI HARI INI</div>
            <div className="presence-time">{fmtTime(now)} WIB</div>
            <div className="presence-date">{fmtDateLong(now)} WIB</div>

            {!officeSet && (
              <div className="msg msg-error">
                <b>Titik kantor belum disetel.</b> Absensi tidak bisa dilakukan sebelum titik kantor ditentukan. {isAdmin ? 'Buka tab Pengaturan → tekan “Gunakan Lokasi Saat Ini” saat kamu berada di kantor, atau isi latitude/longitude manual.' : 'Minta admin untuk menyetelnya di tab Pengaturan.'}
              </div>
            )}

            <div className={locStripClass}>
              {loc.status === 'loading' && (
                <span className="loc-text">Mengambil lokasi GPS…</span>
              )}
              {loc.status === 'idle' && (
                <span className="loc-text">Lokasi belum diambil. Tekan “Perbarui Lokasi”.</span>
              )}
              {loc.status === 'ok' && officeSet && (
                <>
                  <IconPin size={18} />
                  <span className="loc-text">
                    {inArea ? `Lokasi: ${settings.officeName || 'Kantor'} (Dalam Jangkauan)` : 'Di luar area kantor'}
                    <span className="loc-sub">Jarak: {Math.round(distance)} m (batas {settings.radius} m){loc.accuracy != null ? ` • akurasi ±${Math.round(loc.accuracy)} m` : ''}</span>
                    <span className="loc-sub">GPS: {loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}</span>
                  </span>
                  {inArea && <IconCheck size={20} />}
                </>
              )}
              {loc.status === 'ok' && !officeSet && (
                <>
                  <IconPin size={18} />
                  <span className="loc-text">
                    Lokasi ditemukan
                    <span className="loc-sub">GPS: {loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}{loc.accuracy != null ? ` • akurasi ±${Math.round(loc.accuracy)} m` : ''}</span>
                  </span>
                </>
              )}
              {(loc.status === 'denied' || loc.status === 'unavailable' || loc.status === 'unsupported') && (
                <span className="loc-text">{loc.error}</span>
              )}
            </div>

            <button className="btn btn-ghost btn-block" onClick={refreshLocation} disabled={loc.status === 'loading'}>
              Perbarui Lokasi
            </button>

            <div className="absen-row">
              <button
                className="absen-btn absen-masuk"
                disabled={!canAbsen || (today && today.jamMasuk)}
                onClick={() => doAbsen('masuk')}
              >
                <IconCamera size={30} />
                {busy ? '…' : 'ABSEN MASUK'}
              </button>
              <button
                className="absen-btn absen-pulang"
                disabled={!canAbsen || !today || !today.jamMasuk || today.jamPulang}
                onClick={() => doAbsen('pulang')}
              >
                <IconExit size={30} />
                {busy ? '…' : 'ABSEN PULANG'}
              </button>
            </div>

            {!officeSet ? (
              <div className="msg msg-info">Setel titik kantor dulu di tab Pengaturan untuk mengaktifkan tombol absen.</div>
            ) : loc.status !== 'ok' ? (
              <div className="msg msg-info">Tombol absen aktif setelah lokasi GPS berhasil didapatkan dan kamu berada di dalam area kantor.</div>
            ) : !inArea ? (
              <div className="msg msg-error">Kamu berada di luar area kantor ({Math.round(distance)} m). Tombol absen tidak aktif — mendekatlah ke kantor.</div>
            ) : null}

            {msg && <div className={`msg msg-${msg.type}`}>{msg.text}</div>}
          </div>

          {today && (
            <div className="card">
              <p className="kicker">Absensi Hari Ini</p>
              <div className="today-row">
                <span className="label">Masuk</span>
                <span className="value">{today.jamMasuk ? `${today.jamMasuk} WIB` : '—'}</span>
                {today.status && (
                  <span className={`badge ${today.status === 'Tepat Waktu' ? 'badge-green' : 'badge-red'}`}>{today.status}</span>
                )}
              </div>
              <div className="today-row">
                <span className="label">Pulang</span>
                <span className="value">{today.jamPulang ? `${today.jamPulang} WIB` : '—'}</span>
              </div>
              <div className="today-row">
                <span className="label">Durasi kerja</span>
                <span className="value">{today.jamPulang ? (today.durasiKerja || fmtDuration(minutesBetween(today.jamMasuk, today.jamPulang))) : '—'}</span>
              </div>
            </div>
          )}

          <p className="section-title">Riwayat Presensi</p>
          <div className="stat-grid">
            <div className="stat-cell hadir"><span className="k">Hadir</span><span className="v">{statHadir}</span></div>
            <div className="stat-cell terlambat"><span className="k">Terlambat</span><span className="v">{statTerlambat}</span></div>
          </div>
          <p className="stat-note">Bulan berjalan • {isAdmin ? 'Semua karyawan' : session.nama}{liveOn ? ' • diperbarui otomatis' : ''}</p>

          <div className="note">
            <b>Catatan:</b> Absen hanya tercatat kalau kamu berada di dalam area kantor
            (maksimal {settings.radius} m dari titik kantor). Pastikan izin lokasi di HP sudah aktif.
            Data absen langsung tersimpan di server, jadi admin bisa melihatnya secara real-time.
          </div>
        </>
      )}

      {tab === 'riwayat' && (
        <div className="card">
          <p className="kicker">Riwayat</p>
          <h2>Riwayat Absensi</h2>
          <p className="sub">
            {filteredHistory.length} hari tercatat • {isAdmin ? 'Semua karyawan' : session.nama}
            {liveOn ? ' • diperbarui otomatis' : ''}
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <button className="btn btn-ghost btn-small" onClick={refreshFromServer} disabled={refreshing}>
              {refreshing ? 'Memuat…' : 'Muat Ulang dari Server'}
            </button>
          </div>
          {historyList}
        </div>
      )}

      {tab === 'rekap' && isAdmin && (
        <div className="card">
          <p className="kicker">Rekap</p>
          <h2>Rekap Absensi</h2>
          <p className="sub">
            {filteredHistory.length} hari tercatat • Semua karyawan
            {liveOn ? ' • diperbarui otomatis' : ''}
          </p>
          <div className="field">
            <label>Filter karyawan</label>
            <select
              value={filterUser}
              onChange={(e) => setFilterUser(e.target.value)}
              style={{ width: '100%', padding: '12px 14px', fontSize: 15, fontWeight: 600, border: '1.5px solid #e5e7eb', borderRadius: 14, background: '#fff', color: '#111111', outline: 'none' }}
            >
              <option value="semua">Semua karyawan</option>
              {users.filter((u) => u.role === 'karyawan' || !u.role).map((u) => (
                <option key={u.username} value={u.username}>{u.nama} (@{u.username})</option>
              ))}
              <option value="admin">Administrator (@admin)</option>
            </select>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary btn-small" onClick={exportCsv} disabled={filteredHistory.length === 0}>
              Unduh Excel (.csv)
            </button>
            <button className="btn btn-ghost btn-small" onClick={exportTxt} disabled={filteredHistory.length === 0}>
              Unduh .txt
            </button>
          </div>
          <p className="hint" style={{ fontSize: 12, color: '#6b7280', fontWeight: 500, marginTop: 8, lineHeight: 1.5 }}>
            File .csv bisa langsung dibuka di Microsoft Excel (pemisah titik koma, sesuai Excel Indonesia). Data diambil dari server Firebase.
          </p>
          {historyList}
        </div>
      )}

      {tab === 'pengaturan' && isAdmin && (
        <>
          <div className="card">
            <p className="kicker">Pengaturan</p>
            <h2>Profil &amp; Kantor</h2>
            <p className="sub">
              Tersimpan di server Firebase{settingsDocExists ? '' : ' (dokumen pengaturan belum ada di server — tekan “Simpan Pengaturan” untuk membuatnya)'}.
              Hanya admin yang bisa membuka halaman ini.
            </p>

            <div className="field">
              <label>Nama kantor</label>
              <input
                type="text"
                value={settings.officeName || ''}
                onChange={(e) => setSettings({ ...settings, officeName: e.target.value })}
                placeholder="Nama kantor"
              />
            </div>

            <div className="field">
              <label>Titik lokasi kantor (barometer absensi)</label>
              <button className="btn btn-primary btn-block" onClick={setOfficeFromCurrent} disabled={busy || settings.titikTerkunci} style={{ marginTop: 0 }}>
                Gunakan Lokasi Saat Ini
              </button>
              <p className="hint">Tekan saat kamu sedang berada di kantor — posisi HP saat itu akan dijadikan titik kantor.</p>
              <p className="hint">Titik awal sudah diisi dari link Google Maps: <b>Kantor Pemerintah Desa Kalitengkek</b> (-7.58514, 109.99364). Bila kurang tepat, tekan tombol di atas saat kamu berada di kantor untuk mengunci titik yang persis.</p>
              <button
                type="button"
                className="btn btn-dark btn-block"
                onClick={() => setSettings({ ...settings, titikTerkunci: !settings.titikTerkunci })}
              >
                {settings.titikTerkunci ? '🔓 Buka Kunci Titik Kantor' : '🔒 Kunci Titik Kantor'}
              </button>
              <p className="hint">
                {settings.titikTerkunci
                  ? 'Titik kantor TERKUNCI — tombol lokasi dan kolom latitude/longitude tidak bisa diubah sampai kunci dibuka. Tekan “Simpan Pengaturan ke Server” supaya kunci tersimpan.'
                  : 'Kunci titik kantor supaya tidak berpindah karena tidak sengaja ketekan. Setelah dikunci, tombol lokasi dan kolom koordinat tidak bisa diubah sampai kunci dibuka.'}
              </p>
            </div>

            <div className="field-row">
              <div className="field">
                <label>Latitude kantor</label>
                <input
                  type="number" step="any"
                  value={settings.officeLat ?? ''}
                  disabled={settings.titikTerkunci}
                  onChange={(e) => setSettings({ ...settings, officeLat: e.target.value === '' ? null : Number(e.target.value) })}
                  placeholder="-7.571667"
                />
              </div>
              <div className="field">
                <label>Longitude kantor</label>
                <input
                  type="number" step="any"
                  value={settings.officeLng ?? ''}
                  disabled={settings.titikTerkunci}
                  onChange={(e) => setSettings({ ...settings, officeLng: e.target.value === '' ? null : Number(e.target.value) })}
                  placeholder="109.932861"
                />
              </div>
            </div>

            <div className="field-row">
              <div className="field">
                <label>Radius area (meter)</label>
                <input
                  type="number" min="5" step="5"
                  value={settings.radius}
                  onChange={(e) => setSettings({ ...settings, radius: Math.max(5, Number(e.target.value) || 100) })}
                />
                <p className="hint">Absen hanya valid di dalam radius ini dari titik kantor. Minimal 5 m.</p>
              </div>
              <div className="field">
                <label>Jam masuk kerja</label>
                <input
                  type="time"
                  value={settings.jamMasuk}
                  onChange={(e) => setSettings({ ...settings, jamMasuk: e.target.value || '08:00' })}
                />
                <p className="hint">Check-in setelah jam ini = terlambat.</p>
              </div>
            </div>

            <button className="btn btn-primary btn-block" onClick={saveSettingsForm} disabled={busy}>
              Simpan Pengaturan ke Server
            </button>

            {saveNote && <div className="msg msg-ok">{saveNote}</div>}

            <div className="msg msg-info" style={{ marginTop: 16 }}>
              Status titik kantor: <b>{officeSet ? `${settings.officeName || 'Kantor'} (${settings.officeLat}, ${settings.officeLng}) • radius ${settings.radius} m${settings.titikTerkunci ? ' • TERKUNCI 🔒' : ''}` : 'Belum disetel'}</b>
            </div>
          </div>

          <div className="card">
            <p className="kicker">Keamanan</p>
            <h2>Ganti Password Admin</h2>
            <p className="sub">Ganti password akun admin Anda ({settings.adminUser || 'admin'}). Tersimpan di server Firebase.</p>
            <form onSubmit={changeOwnPassword}>
              <div className="field">
                <label>Password lama</label>
                <input type="password" autoComplete="current-password" value={pwChange.lama} onChange={(e) => setPwChange({ ...pwChange, lama: e.target.value })} />
              </div>
              <div className="field-row">
                <div className="field">
                  <label>Password baru</label>
                  <input type="password" autoComplete="new-password" value={pwChange.baru} onChange={(e) => setPwChange({ ...pwChange, baru: e.target.value })} />
                </div>
                <div className="field">
                  <label>Konfirmasi password baru</label>
                  <input type="password" autoComplete="new-password" value={pwChange.konfirmasi} onChange={(e) => setPwChange({ ...pwChange, konfirmasi: e.target.value })} />
                </div>
              </div>
              {pwNote && <div className={`msg msg-${pwNote.type}`}>{pwNote.text}</div>}
              <button className="btn btn-dark btn-block" type="submit">Simpan Password Baru</button>
            </form>
            {adminIsDefault && (
              <div className="msg msg-error" style={{ marginTop: 12 }}>
                ⚠️ Password admin masih <b>admin123</b> (bawaan). Segera ganti supaya hanya Anda yang bisa masuk sebagai admin.
              </div>
            )}
          </div>

          <div className="note">
            <b>Tentang lokasi:</b> Aplikasi memakai GPS perangkat lewat browser dan membutuhkan izin lokasi
            serta halaman yang dibuka lewat HTTPS. Jarak dihitung dengan rumus Haversine dari titik kantor.
            Akurasi GPS HP biasanya ±5–20 meter — di dalam gedung bisa lebih besar, jadi atur radius secukupnya
            (mis. 100–200 m). Aplikasi ini tidak dapat mendeteksi lokasi GPS yang dipalsukan (mock location).
            <br /><br />
            <b>Tentang keamanan login:</b> Akun dan catatan absensi tersimpan di Firebase milik admin, tanpa
            server sendiri. Login ini membatasi karyawan biasa agar tidak mengubah pengaturan, tetapi password
            tersimpan sebagai teks biasa (bukan enkripsi) dan siapa pun yang memegang config Firebase bisa
            membaca/menulis data — <b>bukan pengaman tingkat bank</b>, cukup untuk kebutuhan kantor desa.
          </div>
        </>
      )}

      {tab === 'karyawan' && isAdmin && (
        <div className="card">
          <p className="kicker">Kelola Karyawan</p>
          <h2>Akun Karyawan</h2>
          <p className="sub">Buat akun login untuk karyawan (tersimpan di server Firebase). Karyawan hanya bisa absen dan melihat riwayatnya sendiri — tidak bisa membuka Pengaturan atau mengubah titik kantor.</p>

          <form onSubmit={addUser}>
            <div className="field">
              <label>Nama lengkap</label>
              <input type="text" value={newUser.nama} onChange={(e) => setNewUser({ ...newUser, nama: e.target.value })} placeholder="contoh: Budi Santoso" />
            </div>
            <div className="field-row">
              <div className="field">
                <label>Username</label>
                <input type="text" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} placeholder="contoh: budi" autoCapitalize="none" />
              </div>
              <div className="field">
                <label>Password</label>
                <input type="password" autoComplete="new-password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} placeholder="minimal 4 karakter" />
              </div>
            </div>
            {userNote && <div className={`msg msg-${userNote.type}`}>{userNote.text}</div>}
            <button className="btn btn-primary btn-block" type="submit">＋ Tambah Karyawan</button>
          </form>

          <div style={{ marginTop: 20 }}>
            {users.filter((u) => u.role === 'karyawan' || !u.role).length === 0 ? (
              <div className="empty">Belum ada akun karyawan.<br />Tambahkan karyawan lewat form di atas.</div>
            ) : (
              users.filter((u) => u.role === 'karyawan' || !u.role).map((u) => (
                <div className="hist-item" key={u.username}>
                  <div className="hist-head">
                    <span className="d">{u.nama}</span>
                    <span className="badge badge-green">Karyawan</span>
                  </div>
                  <div className="hist-meta">Username: @{u.username}</div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    <input
                      type="password"
                      placeholder="Password baru"
                      value={rowPw[u.username] || ''}
                      onChange={(e) => setRowPw((p) => ({ ...p, [u.username]: e.target.value }))}
                      style={{ flex: '1 1 160px', padding: '10px 12px', fontSize: 14, fontWeight: 600, border: '1.5px solid #e5e7eb', borderRadius: 12, outline: 'none' }}
                    />
                    <button className="btn btn-ghost btn-small" onClick={() => resetUserPassword(u.username)}>Ubah Password</button>
                    <button className="btn btn-ghost btn-small" style={{ color: '#b91c1c' }} onClick={() => removeUser(u.username)}>Hapus</button>
                  </div>
                </div>
              ))
            )}
            <div className="hist-item">
              <div className="hist-head">
                <span className="d">Administrator</span>
                <span className="badge badge-blue">Admin</span>
              </div>
              <div className="hist-meta">Username: @{settings.adminUser || 'admin'} • Akun admin tidak bisa dihapus.</div>
            </div>
          </div>
        </div>
      )}

      <nav className="nav" style={{ gridTemplateColumns: isAdmin ? 'repeat(5, 1fr)' : 'repeat(2, 1fr)' }}>
        <button className={tab === 'beranda' ? 'active' : ''} onClick={() => setTab('beranda')}><IconHome /><span>Beranda</span><span className="nav-dot" /></button>
        <button className={tab === 'riwayat' ? 'active' : ''} onClick={() => setTab('riwayat')}><IconHistory /><span>Riwayat</span><span className="nav-dot" /></button>
        {isAdmin && (
          <>
            <button className={tab === 'rekap' ? 'active' : ''} onClick={() => setTab('rekap')}><IconRekap /><span>Rekap</span><span className="nav-dot" /></button>
            <button className={tab === 'pengaturan' ? 'active' : ''} onClick={() => setTab('pengaturan')}><IconSettings /><span>Pengaturan</span><span className="nav-dot" /></button>
            <button className={tab === 'karyawan' ? 'active' : ''} onClick={() => setTab('karyawan')}><IconUsers /><span>Karyawan</span><span className="nav-dot" /></button>
          </>
        )}
      </nav>
    </div>
  );
}
