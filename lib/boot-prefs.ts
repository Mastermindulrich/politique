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
 *  - `os-ios` on an iPhone or iPad, and `get-app` on any phone reading the website in its browser
 *    (not in the app, not from the home screen) that has not closed the "get the app" card: once
 *    closed it stays away 30 days, closed twice for good (app/components/get-app-bar.tsx).
 *
 * It also takes out the blank text the Android app's bridge leaves at the top of <head>. On web
 * views without document-start scripts (Chrome 83 and other web views that are never updated,
 * Android 11 and older), Capacitor puts its bridge into the page by editing the HTML: it writes
 * "\n<script>…</script>\n" right after <head> (JSInjector.getInjectedStream). The script is
 * harmless, but React expects nothing but elements in <head> and stops at the line breaks: React
 * #418 on every page load, then the whole page drawn a second time (seen on the small emulator,
 * 2026-12-18; reproduced in Chromium by adding the same text to the server's HTML). The server
 * never writes blank text in <head>, so removing it gives React the head it sent. On the site
 * side, so phones that already have the app are fixed without a new build.
 *
 * Plain ES5 on purpose: it runs before any of the site's code, on every engine, old web views of
 * Android phones that are never updated included. Safe to run twice (BootPrefs does, see below).
 */
/** "<times closed>:<when, ms>" in localStorage. */
export const GET_APP_KEY = "get-app-closed";

export const BOOT_PREFS =
  "(function(){try{for(var x=document.head&&document.head.firstChild;x;){var y=x.nextSibling;if(x.nodeType===3&&!/\\S/.test(x.nodeValue))x.parentNode.removeChild(x);x=y}}catch(e){}try{var c=document.cookie,d=document.documentElement;if(/PolitiqueApp/.test(navigator.userAgent))d.classList.add('in-app');var n=navigator,m=n.deviceMemory,h=n.hardwareConcurrency,k=n.connection;if(/Android/.test(n.userAgent))d.classList.add('android');if((/Android/.test(n.userAgent)&&((m&&m<=4)||(h&&h<=4)))||(k&&k.saveData))d.classList.add('glass-lite');var t=c.match(/(?:^|; )theme=(light|dark|system)/),l=c.match(/(?:^|; )lang=(fr|en)/);if(t)d.setAttribute('data-theme',t[1]);if(l)d.lang=l[1];else if(/PolitiqueApp/.test(n.userAgent)&&/^en/i.test(n.language||'')){d.lang='en';document.cookie='lang=en; path=/; max-age=31536000; samesite=lax'}}catch(e){}try{var u=navigator.userAgent,r=document.documentElement,o=/iPhone|iPad|iPod/.test(u)||(/Macintosh/.test(u)&&navigator.maxTouchPoints>1);if(o)r.classList.add('os-ios');if((o||/Android/.test(u))&&!/PolitiqueApp/.test(u)&&!navigator.standalone&&!(typeof matchMedia==='function'&&matchMedia('(display-mode: standalone)').matches)){var q=null;try{q=localStorage.getItem('get-app-closed')}catch(e){}q=q?q.split(':'):[0,0];if(!(q[0]>1)&&!(q[0]>0&&Date.now()-q[1]<2592e6))r.classList.add('get-app')}}catch(e){}})()";
