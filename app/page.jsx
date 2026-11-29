'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const LS_SETTINGS = 'absensi-settings-v1';
const LS_HISTORY = 'absensi-history-v1';

const DEFAULT_SETTINGS = {
  nama: 'Karyawan',
  officeName: 'Kantor Pemerintah Desa Kalitengkek',
  officeLat: -7.58514,
  officeLng: 109.99364,
  radius: 150,
  jamMasuk: '08:00',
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
  const [h1, m1, s1] = t1.split(':').map(Number);
  const [h2, m2, s2] = t2.split(':').map(Number);
  return (h2 * 60 + m2 + s2 / 60) - (h1 * 60 + m1 + s1 / 60);
}

function fmtDuration(min) {
  if (min == null || min < 0) return '—';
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

  // Muat data tersimpan.
  useEffect(() => {
    try {
      const s = localStorage.getItem(LS_SETTINGS);
      if (s) setSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(s) });
      const h = localStorage.getItem(LS_HISTORY);
      if (h) setHistory(JSON.parse(h));
    } catch (e) { /* abaikan */ }
    setLoaded(true);
  }, []);

  // Jam berjalan.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const persistSettings = (next) => {
    setSettings(next);
    try { localStorage.setItem(LS_SETTINGS, JSON.stringify(next)); } catch (e) {}
  };

  const persistHistory = (next) => {
    setHistory(next);
    try { localStorage.setItem(LS_HISTORY, JSON.stringify(next)); } catch (e) {}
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

  // Ambil lokasi saat pertama buka beranda.
  useEffect(() => {
    if (loaded && tab === 'beranda' && loc.status === 'idle') refreshLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, tab]);

  const todayKey = fmtDateKey(now);
  const today = history.find((r) => r.tanggal === todayKey);

  const doAbsen = async (jenis) => {
    setMsg(null);
    if (!officeSet) {
      setMsg({ type: 'error', text: 'Titik kantor belum disetel. Buka tab Pengaturan dan tentukan titik kantor dulu.' });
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
      let next;
      if (jenis === 'masuk') {
        const lateMin = Math.round(minutesBetween(settings.jamMasuk + ':00', jam));
        const status = lateMin > 0 ? `Terlambat ${lateMin} menit` : 'Tepat Waktu';
        const rec = {
          tanggal: todayKey,
          masukJam: jam, masukLat: lat, masukLng: lng, masukJarak: Math.round(d),
          masukStatus: status, pulangJam: null, pulangLat: null, pulangLng: null, pulangJarak: null,
        };
        next = [rec, ...history.filter((r) => r.tanggal !== todayKey)];
        setMsg({ type: 'ok', text: `Check-in berhasil pukul ${jam} — ${status} (jarak ${Math.round(d)} m dari kantor).` });
      } else {
        if (!today || !today.masukJam) {
          setMsg({ type: 'error', text: 'Belum ada check-in hari ini. Lakukan check-in "Hadir" dulu sebelum pulang.' });
          return;
        }
        const rec = {
          ...today,
          pulangJam: jam, pulangLat: lat, pulangLng: lng, pulangJarak: Math.round(d),
        };
        next = history.map((r) => (r.tanggal === todayKey ? rec : r));
        const dur = fmtDuration(minutesBetween(today.masukJam, jam));
        setMsg({ type: 'ok', text: `Check-out berhasil pukul ${jam} — durasi kerja hari ini ${dur} (jarak ${Math.round(d)} m dari kantor).` });
      }
      persistHistory(next);
    } catch (err) {
      let error = 'Lokasi tidak bisa didapatkan. Pastikan GPS aktif dan coba lagi.';
      if (err && err.message === 'unsupported') {
        error = 'Perangkat/browser ini tidak mendukung lokasi GPS. Absensi membutuhkan perangkat dengan GPS dan koneksi HTTPS.';
      } else if (err && err.code === 1) {
        error = 'Izin lokasi DITOLAK. Absensi membutuhkan izin lokasi — aktifkan izin lokasi untuk situs ini di pengaturan browser, lalu coba lagi.';
      } else if (err && err.code === 3) {
        error = 'Waktu pengambilan lokasi habis. Pastikan sinyal GPS bagus, lalu coba lagi.';
      }
      setLoc({ status: 'denied', lat: null, lng: null, accuracy: null, error });
      setMsg({ type: 'error', text: error });
    } finally {
      setBusy(false);
    }
  };

  const setOfficeFromCurrent = async () => {
    setSaveNote('');
    setBusy(true);
    try {
      const pos = await getPosition();
      const next = {
        ...settingsRef.current,
        officeLat: Number(pos.coords.latitude.toFixed(6)),
        officeLng: Number(pos.coords.longitude.toFixed(6)),
      };
      persistSettings(next);
      setLoc({ status: 'ok', lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, error: '' });
      setSaveNote(`Titik kantor disetel ke posisi saat ini (${next.officeLat}, ${next.officeLng}).`);
    } catch (err) {
      setSaveNote('Gagal mengambil lokasi. Pastikan GPS aktif dan izin lokasi diizinkan, lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  const deleteRecord = (tanggal) => {
    if (!window.confirm(`Hapus absensi tanggal ${fmtDateShort(tanggal)}?`)) return;
    persistHistory(history.filter((r) => r.tanggal !== tanggal));
  };

  const exportCsv = () => {
    // CSV untuk Excel Indonesia: pemisah titik koma (;) + BOM UTF-8.
    const esc = (v) => {
      const s = v == null ? '' : String(v);
      return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [];
    rows.push(['Tanggal', 'Nama', 'Jam Masuk', 'Jam Pulang', 'Durasi Kerja', 'Status', 'Jarak saat absen (meter)', 'Keterangan lokasi'].map(esc).join(';'));
    [...history].sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1)).forEach((r) => {
      const status = !r.masukJam
        ? '-'
        : !r.pulangJam
          ? `${r.masukStatus || '-'} (Belum Pulang)`
          : (r.masukStatus || '-');
      const ket = r.masukJarak != null && r.masukJarak <= settings.radius ? 'Di dalam area' : 'Di luar area';
      rows.push([
        fmtDateShort(r.tanggal),
        settings.nama || 'Karyawan',
        r.masukJam ? `${r.masukJam} WIB` : '-',
        r.pulangJam ? `${r.pulangJam} WIB` : '-',
        r.pulangJam ? fmtDuration(minutesBetween(r.masukJam, r.pulangJam)) : '-',
        status,
        r.masukJarak != null ? r.masukJarak : '-',
        ket,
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
    const lines = [];
    lines.push('ABSENSI KEHADIRAN');
    lines.push(`Karyawan: ${settings.nama || 'Karyawan'}`);
    lines.push(`Titik kantor: ${officeSet ? `${settings.officeName || 'Kantor'} (${settings.officeLat}, ${settings.officeLng}, radius ${settings.radius} m)` : 'belum disetel'}`);
    lines.push(`Jam masuk kerja: ${settings.jamMasuk} WIB`);
    lines.push(`Diekspor: ${fmtDateLong(new Date())} ${fmtTime(new Date())} WIB`);
    lines.push('='.repeat(48));
    if (history.length === 0) {
      lines.push('Belum ada data absensi.');
    } else {
      [...history].sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1)).forEach((r) => {
        lines.push('');
        lines.push(fmtDateShort(r.tanggal));
        lines.push(`  Masuk : ${r.masukJam || '-'} WIB — ${r.masukStatus || '-'} (jarak ${r.masukJarak != null ? r.masukJarak + ' m' : '-'})`);
        lines.push(`  Pulang: ${r.pulangJam ? r.pulangJam + ' WIB' : '-'} (jarak ${r.pulangJarak != null ? r.pulangJarak + ' m' : '-'})`);
        lines.push(`  Durasi kerja: ${r.pulangJam ? fmtDuration(minutesBetween(r.masukJam, r.pulangJam)) : 'belum pulang'}`);
      });
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `absensi-${settings.nama ? settings.nama.replace(/\s+/g, '-').toLowerCase() : 'karyawan'}-${fmtDateKey(new Date())}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (!loaded) return null;

  const locBoxClass =
    loc.status === 'ok' && officeSet && inArea ? 'loc-box loc-ok' :
    loc.status === 'ok' && officeSet && !inArea ? 'loc-box loc-bad' :
    loc.status === 'loading' ? 'loc-box loc-idle' :
    loc.status === 'idle' ? 'loc-box loc-idle' :
    'loc-box loc-warn';

  const canAbsen = officeSet && loc.status === 'ok' && inArea && !busy;

  return (
    <div className="app">
      <header className="header">
        <div className="logo-row">
          <div className="logo">📍</div>
          <div>
            <h1>Absensi Kehadiran</h1>
            <p>Check-in &amp; check-out berbasis lokasi kantor</p>
          </div>
        </div>
      </header>

      {tab === 'beranda' && (
        <>
          <div className="card">
            <div className="clock">
              <div className="time">{fmtTime(now)}</div>
              <div className="date">{fmtDateLong(now)} WIB</div>
              <div className="who">👤 {settings.nama || 'Karyawan'}</div>
              <div className="who">🏢 Kantor: {settings.officeName || 'Belum dinamai'}</div>
            </div>

            {!officeSet && (
              <div className="msg msg-error">
                ⚠️ <b>Titik kantor belum disetel.</b> Absensi tidak bisa dilakukan sebelum titik kantor ditentukan. Buka tab <b>Pengaturan</b> → tekan “Gunakan Lokasi Saat Ini” saat kamu berada di kantor, atau isi latitude/longitude manual.
              </div>
            )}

            <div className={locBoxClass}>
              {loc.status === 'loading' && <>📡 Mengambil lokasi GPS…</>}
              {loc.status === 'idle' && <>📡 Lokasi belum diambil. Tekan “Perbarui Lokasi”.</>}
              {loc.status === 'ok' && officeSet && (
                <>
                  {inArea ? '✅ Di dalam area kantor' : '❌ Di luar area kantor'}
                  <span className="dist">Jarak: {Math.round(distance)} m <span style={{ fontSize: 14 }}>(batas {settings.radius} m)</span></span>
                  <span className="coords">GPS: {loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}{loc.accuracy != null ? ` • akurasi ±${Math.round(loc.accuracy)} m` : ''}</span>
                </>
              )}
              {loc.status === 'ok' && !officeSet && (
                <>
                  📍 Lokasi ditemukan
                  <span className="coords">GPS: {loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}{loc.accuracy != null ? ` • akurasi ±${Math.round(loc.accuracy)} m` : ''}</span>
                </>
              )}
              {(loc.status === 'denied' || loc.status === 'unavailable' || loc.status === 'unsupported') && (
                <>{loc.error}</>
              )}
            </div>

            <button className="btn btn-ghost btn-block" onClick={refreshLocation} disabled={loc.status === 'loading'}>
              🔄 Perbarui Lokasi
            </button>

            <div className="btn-row">
              <button
                className="btn btn-primary"
                disabled={!canAbsen || (today && today.masukJam)}
                onClick={() => doAbsen('masuk')}
              >
                {busy ? '…' : '✅ Hadir'}
              </button>
              <button
                className="btn btn-dark"
                disabled={!canAbsen || !today || !today.masukJam || today.pulangJam}
                onClick={() => doAbsen('pulang')}
              >
                {busy ? '…' : '🏠 Pulang'}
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

            {today && (
              <div className="today-box">
                <p className="kicker">Absensi Hari Ini</p>
                <div className="today-row">
                  <span className="label">Masuk</span>
                  <span className="value">{today.masukJam ? `${today.masukJam} WIB` : '—'}</span>
                  {today.masukStatus && (
                    <span className={`badge ${today.masukStatus === 'Tepat Waktu' ? 'badge-green' : 'badge-red'}`}>{today.masukStatus}</span>
                  )}
                </div>
                <div className="today-row">
                  <span className="label">Pulang</span>
                  <span className="value">{today.pulangJam ? `${today.pulangJam} WIB` : '—'}</span>
                </div>
                <div className="today-row">
                  <span className="label">Durasi kerja</span>
                  <span className="value">{today.pulangJam ? fmtDuration(minutesBetween(today.masukJam, today.pulangJam)) : '—'}</span>
                </div>
              </div>
            )}
          </div>

          <div className="note">
            <b>Catatan:</b> Absensi memakai GPS perangkat dan membutuhkan izin lokasi serta koneksi HTTPS.
            Check-in dan check-out hanya tercatat bila kamu berada dalam radius {settings.radius} m dari titik kantor.
            Aplikasi ini berbasis kepercayaan + radius lokasi — GPS yang dipalsukan (mock location) tidak dapat dideteksi oleh aplikasi web sederhana ini.
          </div>
        </>
      )}

      {tab === 'riwayat' && (
        <div className="card">
          <p className="kicker">Riwayat</p>
          <h2>Riwayat Absensi</h2>
          <p className="sub">{history.length} hari tercatat • {settings.nama || 'Karyawan'}</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary btn-small" onClick={exportCsv} disabled={history.length === 0}>
              ⬇️ Unduh Excel (.csv)
            </button>
            <button className="btn btn-ghost btn-small" onClick={exportTxt} disabled={history.length === 0}>
              Unduh .txt
            </button>
          </div>
          <p className="hint" style={{ fontSize: 12, color: '#6b7280', fontWeight: 500, marginTop: 8, lineHeight: 1.5 }}>
            File .csv bisa langsung dibuka di Microsoft Excel (pemisah titik koma, sesuai Excel Indonesia).
          </p>
          {history.length === 0 ? (
            <div className="empty">Belum ada data absensi.<br />Lakukan check-in “Hadir” di tab Beranda saat berada di kantor.</div>
          ) : (
            <div style={{ marginTop: 8 }}>
              {[...history].sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1)).map((r) => (
                <div className="hist-item" key={r.tanggal}>
                  <div className="hist-head">
                    <span className="d">{fmtDateShort(r.tanggal)}</span>
                    <span>
                      <span className={`badge ${r.masukStatus === 'Tepat Waktu' ? 'badge-green' : 'badge-red'}`}>{r.masukStatus || '—'}</span>{' '}
                      <button className="del-btn" onClick={() => deleteRecord(r.tanggal)}>Hapus</button>
                    </span>
                  </div>
                  <div className="hist-grid">
                    <div className="cell"><span className="k">Masuk</span><span className="v">{r.masukJam ? `${r.masukJam} WIB` : '—'}</span></div>
                    <div className="cell"><span className="k">Pulang</span><span className="v">{r.pulangJam ? `${r.pulangJam} WIB` : '—'}</span></div>
                    <div className="cell"><span className="k">Durasi kerja</span><span className="v">{r.pulangJam ? fmtDuration(minutesBetween(r.masukJam, r.pulangJam)) : 'Belum pulang'}</span></div>
                    <div className="cell"><span className="k">Jarak saat absen</span><span className="v">{r.masukJarak != null ? `${r.masukJarak} m` : '—'}</span></div>
                  </div>
                  <div className="hist-meta">
                    Lokasi masuk: {r.masukLat != null ? `${r.masukLat.toFixed(5)}, ${r.masukLng.toFixed(5)}` : '—'}
                    {r.pulangLat != null && <> • Lokasi pulang: {r.pulangLat.toFixed(5)}, {r.pulangLng.toFixed(5)}</>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'pengaturan' && (
        <>
          <div className="card">
            <p className="kicker">Pengaturan</p>
            <h2>Profil &amp; Kantor</h2>
            <p className="sub">Disimpan di perangkat ini (localStorage).</p>

            <div className="field">
              <label>Nama karyawan</label>
              <input
                type="text"
                value={settings.nama}
                onChange={(e) => persistSettings({ ...settings, nama: e.target.value })}
                placeholder="Nama karyawan"
              />
            </div>

            <div className="field">
              <label>Nama kantor</label>
              <input
                type="text"
                value={settings.officeName || ''}
                onChange={(e) => persistSettings({ ...settings, officeName: e.target.value })}
                placeholder="Nama kantor"
              />
            </div>

            <div className="field">
              <label>Titik lokasi kantor (barometer absensi)</label>
              <button className="btn btn-primary btn-block" onClick={setOfficeFromCurrent} disabled={busy} style={{ marginTop: 0 }}>
                📍 Gunakan Lokasi Saat Ini
              </button>
              <p className="hint">Tekan saat kamu sedang berada di kantor — posisi HP saat itu akan dijadikan titik kantor.</p>
              <p className="hint">Titik awal sudah diisi dari link Google Maps: <b>Kantor Pemerintah Desa Kalitengkek</b> (-7.58514, 109.99364). Bila kurang tepat, tekan tombol di atas saat kamu berada di kantor untuk mengunci titik yang persis.</p>
            </div>

            <div className="field-row">
              <div className="field">
                <label>Latitude kantor</label>
                <input
                  type="number" step="any"
                  value={settings.officeLat ?? ''}
                  onChange={(e) => persistSettings({ ...settings, officeLat: e.target.value === '' ? null : Number(e.target.value) })}
                  placeholder="-7.571667"
                />
              </div>
              <div className="field">
                <label>Longitude kantor</label>
                <input
                  type="number" step="any"
                  value={settings.officeLng ?? ''}
                  onChange={(e) => persistSettings({ ...settings, officeLng: e.target.value === '' ? null : Number(e.target.value) })}
                  placeholder="109.932861"
                />
              </div>
            </div>

            <div className="field-row">
              <div className="field">
                <label>Radius area (meter)</label>
                <input
                  type="number" min="10" step="10"
                  value={settings.radius}
                  onChange={(e) => persistSettings({ ...settings, radius: Math.max(10, Number(e.target.value) || 100) })}
                />
                <p className="hint">Absen hanya valid di dalam radius ini dari titik kantor.</p>
              </div>
              <div className="field">
                <label>Jam masuk kerja</label>
                <input
                  type="time"
                  value={settings.jamMasuk}
                  onChange={(e) => persistSettings({ ...settings, jamMasuk: e.target.value || '08:00' })}
                />
                <p className="hint">Check-in setelah jam ini = terlambat.</p>
              </div>
            </div>

            {saveNote && <div className="msg msg-ok">{saveNote}</div>}

            <div className="msg msg-info" style={{ marginTop: 16 }}>
              Status titik kantor: <b>{officeSet ? `${settings.officeName || 'Kantor'} (${settings.officeLat}, ${settings.officeLng}) • radius ${settings.radius} m` : 'Belum disetel'}</b>
            </div>
          </div>

          <div className="note">
            <b>Tentang lokasi:</b> Aplikasi memakai GPS perangkat lewat browser dan membutuhkan izin lokasi
            serta halaman yang dibuka lewat HTTPS. Jarak dihitung dengan rumus Haversine dari titik kantor.
            Akurasi GPS HP biasanya ±5–20 meter — di dalam gedung bisa lebih besar, jadi atur radius secukupnya
            (mis. 100–200 m). Aplikasi ini tidak dapat mendeteksi lokasi GPS yang dipalsukan (mock location).
          </div>
        </>
      )}

      <nav className="nav">
        <button className={tab === 'beranda' ? 'active' : ''} onClick={() => setTab('beranda')}>🏠 Beranda</button>
        <button className={tab === 'riwayat' ? 'active' : ''} onClick={() => setTab('riwayat')}>🗓️ Riwayat</button>
        <button className={tab === 'pengaturan' ? 'active' : ''} onClick={() => setTab('pengaturan')}>⚙️ Pengaturan</button>
      </nav>
    </div>
  );
}
