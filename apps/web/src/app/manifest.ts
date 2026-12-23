import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'VoxSol',
    short_name: 'VoxSol',
    description: 'Talk to your Solana wallet in Hindi, English or Hinglish.',
    start_url: '/wallet',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0d0e0e',
    theme_color: '#0d0e0e',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
