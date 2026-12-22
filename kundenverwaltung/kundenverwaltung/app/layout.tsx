import {AppRuntime} from '@/components/pwa';
import type { Metadata, Viewport } from 'next';
import './globals.css';
export const viewport:Viewport={width:'device-width',initialScale:1,viewportFit:'cover',themeColor:'#123d31'};
export const metadata:Metadata={
  applicationName:'Kundenraum', appleWebApp:{capable:true,title:'Kundenraum',statusBarStyle:'default'},
  icons:{icon:'/app-192.png',apple:'/apple-touch-icon.png'},formatDetection:{telephone:false},
  title:'Kundenraum · Dein Service. Organisiert.',description:'Kundenkonten, Servicezeiträume und Zahlungen sicher verwalten.'};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="de"><body><AppRuntime>{children}</AppRuntime></body></html>;}
