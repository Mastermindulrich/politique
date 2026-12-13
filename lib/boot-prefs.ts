/**
 * The few marks the page needs before it is painted, set by an inline script in <head>
 * (app/layout.tsx) from the visitor's cookies and phone:
 *  - `in-app` inside the iPhone/Android app (user agent PolitiqueApp): native look and behaviour;
 *  - `android` on every Android phone: Material 3 bars instead of the iPhone's glass capsule;
 *  - `glass-lite` on Android phones with 4 GB of memory or less, or 4 cores or fewer, and on Data
 *    Saver: the Liquid Glass shapes without the live blur (globals.css, "Glass fallbacks");
 *  - `data-theme` and `lang` from the theme and language cookies. On its first launch the app has
 *    no language cookie yet: it takes the phone's language (English, or French for everything
 *    else) and remembers it, to match what lib/lang.ts answered on the server.
 *
 * Plain ES5 on purpose: it runs before any of the site's code, on every engine, old web views of
 * Android phones that are never updated included. Safe to run twice (BootPrefs does, see below).
 */
export const BOOT_PREFS =
  "(function(){try{var c=document.cookie,d=document.documentElement;if(/PolitiqueApp/.test(navigator.userAgent))d.classList.add('in-app');var n=navigator,m=n.deviceMemory,h=n.hardwareConcurrency,k=n.connection;if(/Android/.test(n.userAgent))d.classList.add('android');if((/Android/.test(n.userAgent)&&((m&&m<=4)||(h&&h<=4)))||(k&&k.saveData))d.classList.add('glass-lite');var t=c.match(/(?:^|; )theme=(light|dark|system)/),l=c.match(/(?:^|; )lang=(fr|en)/);if(t)d.setAttribute('data-theme',t[1]);if(l)d.lang=l[1];else if(/PolitiqueApp/.test(n.userAgent)&&/^en/i.test(n.language||'')){d.lang='en';document.cookie='lang=en; path=/; max-age=31536000; samesite=lax'}}catch(e){}})()";
