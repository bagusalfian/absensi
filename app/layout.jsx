import './globals.css';

export const metadata = {
  title: 'Absensi Kehadiran',
  description: 'Absensi kehadiran & kepulangan berbasis titik lokasi kantor — check-in hanya valid di dalam area kantor.',
  manifest: '/manifest.webmanifest',
};

export const viewport = {
  themeColor: '#16a34a',
};

export default function RootLayout({ children }) {
  return (
    <html lang="id">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
