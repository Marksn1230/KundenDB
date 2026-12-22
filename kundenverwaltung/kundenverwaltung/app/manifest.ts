import type {MetadataRoute} from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/', name: 'Kundenraum', short_name: 'Kundenraum', lang: 'de',
    description: 'Kunden, Servicezeiträume und Zahlungen verwalten.',
    start_url: '/', scope: '/', display: 'standalone',
    background_color: '#f5f8f5', theme_color: '#123d31',
    icons: [
      {src:'/app-192.png', sizes:'192x192', type:'image/png'},
      {src:'/app-512.png', sizes:'512x512', type:'image/png'},
      {src:'/app-maskable.png', sizes:'512x512', type:'image/png', purpose:'maskable'},
    ],
  };
}
