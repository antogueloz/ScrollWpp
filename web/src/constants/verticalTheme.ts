import { modeToArmFlags, type TenantSummary } from '../api/client';

export type VerticalThemeKey = 'medical' | 'barber' | 'hotel' | 'restaurant' | 'events' | 'sales';

export interface VerticalTheme {
  key: VerticalThemeKey;
  badgeLabel: string;
  icon: string;
  pageBg: string;
  topAccentGradient: string;
  sidebarClass: string;
  sidebarHeaderBorder: string;
  sidebarTitleClass: string;
  mobileHeaderClass: string;
  mobileDrawerSurfaceClass: string;
  mobileIconBtnClass: string;
  navActiveClass: string;
  navInactiveClass: string;
  navIconActiveClass: string;
  footerBorderClass: string;
  footerNotifClass: string;
  footerNotifIconClass: string;
  footerLogoutClass: string;
  avatarGradient: string;
  sidebarBadgePillClass: string;
  headerBadgePillClass: string;
  headerBadgeIconClass: string;
  welcomeBarGradient: string;
  welcomeIconGradient: string;
  welcomeStep1Class: string;
  welcomeStep2Class: string;
  welcomeStep3Class: string;
}

const THEMES: Record<VerticalThemeKey, VerticalTheme> = {
  medical: {
    key: 'medical',
    badgeLabel: 'Salud & Consultorio',
    icon: 'lucide:stethoscope',
    pageBg: 'bg-[#eaf3f8]',
    topAccentGradient: 'from-sky-500 via-cyan-500 to-teal-500',
    sidebarClass: 'bg-[#dfedf5] border-[#c8dfec]',
    sidebarHeaderBorder: 'border-[#c8dfec]',
    sidebarTitleClass: 'text-slate-900',
    mobileHeaderClass: 'bg-[#dfedf5]/95 border-[#c8dfec]',
    mobileDrawerSurfaceClass: 'bg-[#dfedf5]',
    mobileIconBtnClass: 'border-[#b9d6e7] text-sky-800 hover:bg-[#edf6fb]',
    navActiveClass: 'bg-[#f9fdff] text-sky-950 ring-1 ring-cyan-300/80 font-semibold shadow-xs',
    navInactiveClass: 'text-slate-700 hover:bg-[#edf6fb] hover:text-sky-950',
    navIconActiveClass: 'text-cyan-700',
    footerBorderClass: 'border-[#c8dfec]',
    footerNotifClass: 'text-slate-700 hover:bg-[#edf6fb]',
    footerNotifIconClass: 'text-cyan-700',
    footerLogoutClass: 'text-rose-700 hover:bg-rose-100/70',
    avatarGradient: 'from-sky-500 via-cyan-500 to-teal-500',
    sidebarBadgePillClass: 'border border-[#b2d9ec] bg-[#d2eaf6] text-[#0c4a6e]',
    headerBadgePillClass: 'border border-[#b2d9ec] bg-[#d2eaf6] text-[#0c4a6e] shadow-2xs',
    headerBadgeIconClass: 'text-cyan-700',
    welcomeBarGradient: 'from-sky-500 via-cyan-500 to-teal-500',
    welcomeIconGradient: 'from-sky-500 to-cyan-600',
    welcomeStep1Class: 'bg-cyan-100 text-cyan-800',
    welcomeStep2Class: 'bg-sky-100 text-sky-800',
    welcomeStep3Class: 'bg-teal-100 text-teal-800',
  },
  barber: {
    key: 'barber',
    badgeLabel: 'Barber & Centro Estético',
    icon: 'lucide:scissors',
    pageBg: 'bg-[#efece7]',
    topAccentGradient: 'from-amber-600 via-amber-400 to-stone-400',
    sidebarClass: 'bg-[#2f2c2a] text-[#f4efe9] border-[#423d3a]',
    sidebarHeaderBorder: 'border-[#423d3a]',
    sidebarTitleClass: 'text-[#faf6f0]',
    mobileHeaderClass: 'bg-[#2f2c2a]/95 text-[#f4efe9] border-[#423d3a]',
    mobileDrawerSurfaceClass: 'bg-[#2f2c2a] text-[#f4efe9]',
    mobileIconBtnClass: 'border-[#524c47] text-amber-300 hover:bg-white/10',
    navActiveClass: 'bg-amber-400/18 text-[#fef3d6] ring-1 ring-amber-300/40 font-semibold shadow-xs',
    navInactiveClass: 'text-[#cbc4bc] hover:bg-white/8 hover:text-white',
    navIconActiveClass: 'text-amber-300',
    footerBorderClass: 'border-[#423d3a]',
    footerNotifClass: 'text-[#e8e1d9] hover:bg-white/8',
    footerNotifIconClass: 'text-amber-300',
    footerLogoutClass: 'text-rose-300 hover:bg-rose-950/40',
    avatarGradient: 'from-stone-700 via-amber-700 to-amber-500',
    sidebarBadgePillClass: 'border border-[#574f46] bg-[#3c3733] text-[#f5dfb3]',
    headerBadgePillClass: 'border border-[#49433e] bg-[#35312e] text-[#f6e2b8] shadow-xs',
    headerBadgeIconClass: 'text-amber-400',
    welcomeBarGradient: 'from-stone-700 via-amber-500 to-stone-600',
    welcomeIconGradient: 'from-stone-700 to-amber-600',
    welcomeStep1Class: 'bg-amber-100 text-amber-900',
    welcomeStep2Class: 'bg-stone-200 text-stone-900',
    welcomeStep3Class: 'bg-orange-100 text-orange-900',
  },
  hotel: {
    key: 'hotel',
    badgeLabel: 'Hotelería & Hospedaje',
    icon: 'lucide:building-2',
    pageBg: 'bg-[#eceff5]',
    topAccentGradient: 'from-sky-400 via-indigo-400 to-amber-300',
    sidebarClass: 'bg-[#253247] text-[#edf2f9] border-[#364762]',
    sidebarHeaderBorder: 'border-[#364762]',
    sidebarTitleClass: 'text-[#f8fafc]',
    mobileHeaderClass: 'bg-[#253247]/95 text-[#edf2f9] border-[#364762]',
    mobileDrawerSurfaceClass: 'bg-[#253247] text-[#edf2f9]',
    mobileIconBtnClass: 'border-[#425677] text-sky-200 hover:bg-white/10',
    navActiveClass: 'bg-white/15 text-white ring-1 ring-sky-300/35 font-semibold shadow-xs',
    navInactiveClass: 'text-[#c6d2e3] hover:bg-white/8 hover:text-white',
    navIconActiveClass: 'text-sky-200',
    footerBorderClass: 'border-[#364762]',
    footerNotifClass: 'text-[#dfe8f4] hover:bg-white/8',
    footerNotifIconClass: 'text-sky-200',
    footerLogoutClass: 'text-rose-300 hover:bg-rose-950/40',
    avatarGradient: 'from-slate-700 via-indigo-800 to-sky-600',
    sidebarBadgePillClass: 'border border-[#425778] bg-[#30405a] text-[#dceafb]',
    headerBadgePillClass: 'border border-[#384c6b] bg-[#2a3951] text-[#eef4fc] shadow-xs',
    headerBadgeIconClass: 'text-sky-300',
    welcomeBarGradient: 'from-slate-700 via-indigo-500 to-sky-500',
    welcomeIconGradient: 'from-slate-700 to-indigo-600',
    welcomeStep1Class: 'bg-slate-200 text-slate-900',
    welcomeStep2Class: 'bg-indigo-100 text-indigo-800',
    welcomeStep3Class: 'bg-emerald-100 text-emerald-800',
  },
  restaurant: {
    key: 'restaurant',
    badgeLabel: 'Restaurante & Carta',
    icon: 'lucide:utensils',
    pageBg: 'bg-[#f3ebe2]',
    topAccentGradient: 'from-orange-700 via-amber-600 to-rose-700',
    sidebarClass: 'bg-[#ebe0d3] border-[#dcccb9]',
    sidebarHeaderBorder: 'border-[#dcccb9]',
    sidebarTitleClass: 'text-[#2c1d13]',
    mobileHeaderClass: 'bg-[#ebe0d3]/95 border-[#dcccb9]',
    mobileDrawerSurfaceClass: 'bg-[#ebe0d3]',
    mobileIconBtnClass: 'border-[#d6c2ac] text-orange-800 hover:bg-[#f5ede3]',
    navActiveClass: 'bg-[#fcf9f5] text-[#6b2a0e] ring-1 ring-orange-300/80 font-semibold shadow-xs',
    navInactiveClass: 'text-[#574a3f] hover:bg-[#f4ece2] hover:text-[#3b2518]',
    navIconActiveClass: 'text-orange-700',
    footerBorderClass: 'border-[#dcccb9]',
    footerNotifClass: 'text-[#4d3f34] hover:bg-[#f4ece2]',
    footerNotifIconClass: 'text-orange-700',
    footerLogoutClass: 'text-rose-700 hover:bg-rose-100/70',
    avatarGradient: 'from-orange-700 via-amber-600 to-rose-700',
    sidebarBadgePillClass: 'border border-[#d8bfa4] bg-[#e6d5c3] text-[#6b2a0e]',
    headerBadgePillClass: 'border border-[#d8bfa4] bg-[#e6d5c3] text-[#6b2a0e] shadow-2xs',
    headerBadgeIconClass: 'text-orange-700',
    welcomeBarGradient: 'from-orange-700 via-amber-500 to-rose-700',
    welcomeIconGradient: 'from-orange-600 to-rose-700',
    welcomeStep1Class: 'bg-orange-100 text-orange-800',
    welcomeStep2Class: 'bg-amber-100 text-amber-800',
    welcomeStep3Class: 'bg-rose-100 text-rose-800',
  },
  events: {
    key: 'events',
    badgeLabel: 'Eventos & Salones',
    icon: 'lucide:users',
    pageBg: 'bg-[#efedf7]',
    topAccentGradient: 'from-indigo-600 via-violet-600 to-fuchsia-500',
    sidebarClass: 'bg-[#e5e1f2] border-[#d3cce8]',
    sidebarHeaderBorder: 'border-[#d3cce8]',
    sidebarTitleClass: 'text-slate-900',
    mobileHeaderClass: 'bg-[#e5e1f2]/95 border-[#d3cce8]',
    mobileDrawerSurfaceClass: 'bg-[#e5e1f2]',
    mobileIconBtnClass: 'border-[#c7bce6] text-violet-800 hover:bg-[#f0edf9]',
    navActiveClass: 'bg-[#faf9fe] text-violet-950 ring-1 ring-violet-300/80 font-semibold shadow-xs',
    navInactiveClass: 'text-slate-700 hover:bg-[#f0edf9] hover:text-violet-950',
    navIconActiveClass: 'text-violet-700',
    footerBorderClass: 'border-[#d3cce8]',
    footerNotifClass: 'text-slate-700 hover:bg-[#f0edf9]',
    footerNotifIconClass: 'text-violet-700',
    footerLogoutClass: 'text-rose-700 hover:bg-rose-100/70',
    avatarGradient: 'from-indigo-600 to-violet-600',
    sidebarBadgePillClass: 'border border-[#c7bce6] bg-[#ddd6f2] text-[#3b1d7a]',
    headerBadgePillClass: 'border border-[#c7bce6] bg-[#ddd6f2] text-[#3b1d7a] shadow-2xs',
    headerBadgeIconClass: 'text-violet-700',
    welcomeBarGradient: 'from-indigo-600 via-violet-600 to-fuchsia-500',
    welcomeIconGradient: 'from-indigo-600 to-violet-600',
    welcomeStep1Class: 'bg-violet-100 text-violet-800',
    welcomeStep2Class: 'bg-indigo-100 text-indigo-800',
    welcomeStep3Class: 'bg-fuchsia-100 text-fuchsia-800',
  },
  sales: {
    key: 'sales',
    badgeLabel: 'ARM Ventas & Catálogo',
    icon: 'lucide:shopping-bag',
    pageBg: 'bg-[#eaeff6]',
    topAccentGradient: 'from-blue-600 via-indigo-600 to-emerald-500',
    sidebarClass: 'bg-[#dfe6f0] border-[#cbd5e4]',
    sidebarHeaderBorder: 'border-[#cbd5e4]',
    sidebarTitleClass: 'text-slate-900',
    mobileHeaderClass: 'bg-[#dfe6f0]/95 border-[#cbd5e4]',
    mobileDrawerSurfaceClass: 'bg-[#dfe6f0]',
    mobileIconBtnClass: 'border-[#bccae0] text-blue-800 hover:bg-[#ebf0f7]',
    navActiveClass: 'bg-[#f9fbff] text-blue-950 ring-1 ring-blue-300/80 font-semibold shadow-xs',
    navInactiveClass: 'text-slate-700 hover:bg-[#ebf0f7] hover:text-slate-950',
    navIconActiveClass: 'text-blue-600',
    footerBorderClass: 'border-[#cbd5e4]',
    footerNotifClass: 'text-slate-700 hover:bg-[#ebf0f7]',
    footerNotifIconClass: 'text-blue-600',
    footerLogoutClass: 'text-rose-700 hover:bg-rose-100/70',
    avatarGradient: 'from-blue-600 via-indigo-600 to-emerald-600',
    sidebarBadgePillClass: 'border border-[#b9cde8] bg-[#d5e3f5] text-[#1e3a8a]',
    headerBadgePillClass: 'border border-[#b9cde8] bg-[#d5e3f5] text-[#1e3a8a] shadow-2xs',
    headerBadgeIconClass: 'text-blue-700',
    welcomeBarGradient: 'from-blue-600 via-indigo-500 to-emerald-500',
    welcomeIconGradient: 'from-blue-600 to-emerald-600',
    welcomeStep1Class: 'bg-emerald-100 text-emerald-700',
    welcomeStep2Class: 'bg-violet-100 text-violet-700',
    welcomeStep3Class: 'bg-amber-100 text-amber-700',
  },
};

export function resolveVerticalTheme(tenant: TenantSummary): VerticalTheme {
  const armFlags = modeToArmFlags(tenant.business_profile?.modo_negocio);
  if (!armFlags.reservas) {
    return THEMES.sales;
  }

  const vertical = tenant.business_profile?.reservas?.tipo_reserva;
  if (vertical === 'clinica_medica' || tenant.business_profile?.reservas?.captura_historial_clinico) {
    return THEMES.medical;
  }
  if (vertical === 'barber_estetica') return THEMES.barber;
  if (vertical === 'hotel_hospedaje') return THEMES.hotel;
  if (vertical === 'restaurante') return THEMES.restaurant;
  if (vertical === 'salon_servicio') return THEMES.events;

  const haystack = `${tenant.business_profile?.rubro ?? ''} ${tenant.name ?? ''}`;
  if (/cl[ií]nic|consultori|m[eé]dic|odontol|dental|psicol|salud/i.test(haystack)) return THEMES.medical;
  if (/barber|est[eé]tic|peluquer|manicur|pedicur|belleza/i.test(haystack)) return THEMES.barber;
  if (/hotel|hoteler|hostal|hospedaj|resort|caba[ñn]a/i.test(haystack)) return THEMES.hotel;
  if (/restauran|cevich|parrill|chifa|poller|cafeter|bistr/i.test(haystack)) return THEMES.restaurant;
  if (/reuni|evento|sal[oó]n|taller/i.test(haystack)) return THEMES.events;

  return THEMES.sales;
}
